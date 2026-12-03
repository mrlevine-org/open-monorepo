// heyyy.website. People sign in with an email link (#64, ADR 0002).

import {
  clearSessionCookie,
  endSession,
  normalizeEmail,
  ownerFor,
  redeemSignInLink,
  sendSignInLink,
  sessionCookie,
  type Database,
  type Mailer,
} from "./auth.ts";
import type { Owner } from "./auth.ts";
import type { Sandbox } from "@cloudflare/sandbox";
import { workersBrain, type Ai } from "./ai.ts";
import { buildSite, type BuildBox, type BuildResult, type SiteRepos } from "./build.ts";
import { checkSite, type CheckResult } from "./check.ts";
import { makeChange, MAX_REQUEST, type Brain, type ChangeResult, type EditBox } from "./change.ts";
import { createOwnerSite, MAX_SITES, ownsSite, sitesFor } from "./owner-sites.ts";
import { escape, html, text } from "./page.ts";
import { publishSite, type Published, type SiteStore } from "./publish.ts";
import { r2Store } from "./r2-store.ts";
import { isReserved, serveSite, siteName, type SiteFiles } from "./serve.ts";
import type { Artifacts } from "./sites.ts";

// The build container and the store for built sites. worker.ts plugs in the real Sandbox; tests plug in fakes.
export const builder: { box(env: Env, name: string): BuildBox; editor(env: Env, name: string): EditBox; brain(env: Env): Brain; store(env: Env): SiteStore; files(env: Env): SiteFiles } = {
  box: () => {
    throw new Error("No build container here: the Sandbox only runs on Workers.");
  },
  editor: () => {
    throw new Error("No build container here: the Sandbox only runs on Workers.");
  },
  brain: (env) => workersBrain(env.AI),
  store: (env) => r2Store(env.SITES),
  files: (env) => r2Store(env.SITES),
};

export interface Env {
  AI: Ai;
  ARTIFACTS: Artifacts & SiteRepos;
  DB: Database;
  EMAIL: Mailer;
  SANDBOX: DurableObjectNamespace<Sandbox>;
  SITES: R2Bucket;
}

const BUILD_PATH = /^\/sites\/([a-z0-9-]+)\/build$/;
const CHANGE_PATH = /^\/sites\/([a-z0-9-]+)\/change$/;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    // Session cookies are Secure, so every visit moves to https first.
    if (url.protocol === "http:") {
      url.protocol = "https:";
      return Response.redirect(url.toString(), 301);
    }
    // <name>.heyyy.website is that owner's site (#77); www goes to heyyy itself.
    const site = siteName(url.hostname);
    if (site && isReserved(site)) return Response.redirect(`https://heyyy.website${url.pathname}${url.search}`, 301);
    if (site) return serveSite(builder.files(env), site, request);
    if (request.method === "POST") {
      const build = BUILD_PATH.exec(url.pathname);
      if (build) return buildPage(request, env, build[1]);
      const change = CHANGE_PATH.exec(url.pathname);
      if (change) return changePage(request, env, change[1]);
      switch (url.pathname) {
        case "/sites":
          return newSite(request, env);
        case "/auth/email":
          return emailLink(request, url, env);
        case "/auth/email/verify":
          return verify(request, env);
        case "/auth/sign-out":
          return signOut(request, env);
        default:
          return text("Not found", 404);
      }
    }
    if (request.method !== "GET") return text("Method not allowed", 405);
    switch (url.pathname) {
      case "/":
        return home(request, env);
      case "/auth/email/verify":
        return confirm(url);
      default:
        return text("Not found", 404);
    }
  },
};

async function home(request: Request, env: Env): Promise<Response> {
  const owner = await ownerFor(env.DB, request);
  if (owner) return dashboard(env, owner);
  return html(
    "heyyy",
    `<h1>Hey! Let's make your website.</h1>
<p>Tell heyyy what you'd like in plain English, and it changes your site for you.</p>
${emailForm()}`,
  );
}

async function dashboard(env: Env, owner: Owner, message = "", status = 200): Promise<Response> {
  const sites = await sitesFor(env.DB, owner);
  const list = sites.length
    ? `<ul>
${sites
  .map(
    (site) => `<li><strong>${escape(site.title)}</strong> (${escape(site.name)})
<form method="post" action="/sites/${escape(site.name)}/build"><button type="submit" aria-label="Build ${escape(site.title)}">Build</button></form>
<form method="post" action="/sites/${escape(site.name)}/change">
<label for="request-${escape(site.name)}">What should change on ${escape(site.title)}?</label>
<input id="request-${escape(site.name)}" name="request" type="text" maxlength="${MAX_REQUEST}" required placeholder="Change the title to Hello">
<button type="submit">Ask heyyy</button>
</form></li>`,
  )
  .join("\n")}
</ul>`
    : `<p>You don't have a site yet. Name it, and heyyy will make it.</p>`;
  const form =
    sites.length < MAX_SITES
      ? `<form method="post" action="/sites">
<label for="title">Site name</label>
<input id="title" name="title" type="text" maxlength="80" required placeholder="Grandma's Bakery">
<button type="submit">Create my site</button>
</form>`
      : `<p>You have ${MAX_SITES} sites, the most for now.</p>`;
  const alert = message ? `<p role="alert"><strong>${escape(message)}</strong></p>\n` : "";
  return html(
    sites.length ? "Your sites" : "heyyy",
    `<h1>${sites.length ? "Your sites" : "Welcome to heyyy"}</h1>
${alert}<p>Signed in as <strong>${escape(owner.email)}</strong>.</p>
${list}
${form}
<form method="post" action="/auth/sign-out"><button type="submit" class="quiet">Sign out</button></form>`,
    status,
  );
}

async function newSite(request: Request, env: Env): Promise<Response> {
  const owner = await ownerFor(env.DB, request);
  if (!owner) return new Response(null, { status: 303, headers: { location: "/" } });
  const title = String((await request.formData()).get("title") ?? "");
  const result = await createOwnerSite(env.DB, env.ARTIFACTS, owner, title);
  if (!result.ok) return dashboard(env, owner, result.reason, 400);
  return new Response(null, { status: 303, headers: { location: "/" } });
}

// Builds one of the owner's sites and stores the result as its live version (#75, #76). Serving comes in #77.
async function buildPage(request: Request, env: Env, name: string): Promise<Response> {
  const owner = await ownerFor(env.DB, request);
  if (!owner) return new Response(null, { status: 303, headers: { location: "/" } });
  if (!(await ownsSite(env.DB, owner, name))) return text("Not found", 404);
  return buildAndPublish(env, name);
}

// `saved` is what a change just did, so a failed build still says it is saved (#139).
async function buildAndPublish(env: Env, name: string, saved = ""): Promise<Response> {
  const box = builder.box(env, name);
  let result: BuildResult;
  try {
    result = await buildSite(env.ARTIFACTS, box, name);
    // The container restarting mid-build (a deploy rolling out, say) is a one-off: the build starts fresh, so try once more.
    if (!result.ok && result.log.includes("StaleProcessHandleError")) result = await buildSite(env.ARTIFACTS, box, name);
  } catch (error) {
    console.error("Build crashed", name, error);
    result = { ok: false, name, reason: "heyyy couldn't start the build. Please try again in a minute.", log: "" };
  }
  if (!result.ok) return html(`Build failed: ${name}`, buildReport(result, undefined, saved), 502);
  // Reported here, not enforced: a change is checked before it's committed (change.ts, #131), and a build
  // only publishes what's already committed.
  let check: CheckResult;
  try {
    check = await checkSite(box, name);
  } catch (error) {
    console.error("Check crashed", name, error);
    check = { ok: false, reason: "heyyy couldn't run the accessibility check.", log: String(error) };
  }
  if (!check.ok) console.error("Check failed", name, check.log);
  let published: Published;
  try {
    published = await publishSite(builder.store(env), box, name, result.commit, result.files);
  } catch (error) {
    console.error("Publish failed", name, error);
    const failed: BuildResult = { ok: false, name, reason: "heyyy built the site but couldn't store it. The last stored version is unchanged.", log: String(error) };
    return html(`Build failed: ${name}`, buildReport(failed, undefined, saved), 502);
  }
  return html(`Built ${name}`, buildReport(result, published, saved, check));
}

// Answers one request for an owner's site: the AI changes the files, then the site is rebuilt and goes live (#130).
async function changePage(request: Request, env: Env, name: string): Promise<Response> {
  const owner = await ownerFor(env.DB, request);
  if (!owner) return new Response(null, { status: 303, headers: { location: "/" } });
  if (!(await ownsSite(env.DB, owner, name))) return text("Not found", 404);
  const asked = String((await request.formData()).get("request") ?? "").replace(/\s+/g, " ").trim();
  if (!asked) return dashboard(env, owner, "Say what you'd like to change.", 400);
  if (asked.length > MAX_REQUEST) return dashboard(env, owner, `Keep the request to ${MAX_REQUEST} characters or fewer.`, 400);
  let result: ChangeResult;
  try {
    result = await makeChange(env.ARTIFACTS, builder.editor(env, name), builder.brain(env), name, asked);
  } catch (error) {
    console.error("Change crashed", name, error);
    result = { ok: false, name, kind: "error", reason: "heyyy couldn't start on that. Please try again in a minute." };
  }
  if (!result.ok) {
    const title = result.kind === "miss" ? "heyyy can't do that yet" : "That didn't work";
    return html(
      title,
      `<h1>${title}</h1>
<p role="alert"><strong>${escape(result.reason)}</strong></p>
<p>Nothing on your site changed.</p>
<p><a href="/">Back to your sites</a></p>`,
      result.kind === "miss" ? 200 : 502,
    );
  }
  return buildAndPublish(env, name, result.summary);
}

function buildReport(result: BuildResult, published?: Published, saved = "", check?: CheckResult): string {
  const back = `<p><a href="/">Back to your sites</a></p>`;
  if (!result.ok) {
    console.error("Build failed", result.name, result.log);
    return `<h1>Build failed</h1>
${saved ? `<p>Your change is saved: ${escape(saved)} Go back and press Build to publish it.</p>\n` : ""}<p role="alert"><strong>${escape(result.reason)}</strong></p>
${result.log ? `<details><summary>Details</summary><pre>${escape(result.log)}</pre></details>` : ""}
${back}`;
  }
  const seconds = (result.ms / 1000).toFixed(1);
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  return `<h1>Built ${escape(result.name)}</h1>
${saved ? `<p><strong>${escape(saved)}</strong></p>\n` : ""}<p><strong>${plural(result.pages, "page")}, ${plural(result.files.length, "file")}, in ${seconds} seconds.</strong></p>
<p>From commit <code>${escape(result.commit.slice(0, 7))}</code>.</p>
${published ? `<p><strong>Live at <a href="https://${escape(result.name)}.heyyy.website/">${escape(result.name)}.heyyy.website</a></strong> (${plural(published.files, "file")}).</p>` : ""}
${check ? accessibilityReport(check) : ""}<h2>Built files</h2>
<ul>
${result.files.map((file) => `<li><code>${escape(file.path)}</code> (${file.size.toLocaleString("en-US")} bytes)</li>`).join("\n")}
</ul>
${back}`;
}

// What the accessibility check found, in words an owner can act on.
function accessibilityReport(check: CheckResult): string {
  const heading = "<h2>Accessibility (WCAG 2.1 AA)</h2>";
  if (!check.ok) return `${heading}
<p><strong>${escape(check.reason)}</strong></p>
`;
  const pages = `${check.checked} ${check.checked === 1 ? "page" : "pages"}`;
  const skipped = check.checked < check.pages ? ` (the first ${check.checked} of ${check.pages})` : "";
  if (check.violations.length === 0) return `${heading}
<p><strong>All ${pages} pass${skipped}.</strong></p>
`;
  const items = check.violations
    .map((v) => `<li><strong>${escape(v.help)}</strong> on <code>${escape(v.page)}</code>${v.nodes > 1 ? ` (${v.nodes} places)` : ""}${v.example ? `, at <code>${escape(v.example)}</code>` : ""}</li>`)
    .join("\n");
  return `${heading}
<p><strong>${check.violations.length} ${check.violations.length === 1 ? "problem" : "problems"} on ${pages}${skipped}:</strong></p>
<ul>
${items}
</ul>
`;
}

function emailForm(value = ""): string {
  return `<form method="post" action="/auth/email">
<label for="email">Your email</label>
<input id="email" name="email" type="email" autocomplete="email" required value="${escape(value)}">
<button type="submit">Email me a sign-in link</button>
</form>`;
}

async function emailLink(request: Request, url: URL, env: Env): Promise<Response> {
  const raw = String((await request.formData()).get("email") ?? "");
  const email = normalizeEmail(raw);
  if (!email) {
    return html("Check your email address", `<h1>Check your email address</h1>\n<p>That doesn't look like an email address.</p>\n${emailForm(raw)}`, 400);
  }
  await sendSignInLink(env.DB, env.EMAIL, email, url.origin);
  // The same page whether or not a link went out, so no one can probe for accounts.
  return html(
    "Check your email",
    `<h1>Check your email</h1>
<p>If <strong>${escape(email)}</strong> can sign in, a link is on its way. It works once, for 15 minutes.</p>
<p>Nothing after a minute? Check your spam folder, or <a href="/">try again</a>.</p>`,
  );
}

// The emailed link opens this page instead of signing in straight away:
// email scanners open links before people do, and that would use up a one-time link.
function confirm(url: URL): Response {
  const token = url.searchParams.get("token") ?? "";
  return html(
    "Sign in to heyyy",
    `<h1>Sign in to heyyy</h1>
<form method="post" action="/auth/email/verify">
<input type="hidden" name="token" value="${escape(token)}">
<button type="submit">Sign in</button>
</form>`,
  );
}

async function verify(request: Request, env: Env): Promise<Response> {
  const token = String((await request.formData()).get("token") ?? "");
  const session = token ? await redeemSignInLink(env.DB, token) : null;
  if (!session) {
    return html("Link expired", `<h1>Link expired</h1>\n<p>That sign-in link was already used or is more than 15 minutes old.</p>\n${emailForm()}`, 400);
  }
  return new Response(null, { status: 303, headers: { location: "/", "set-cookie": sessionCookie(session) } });
}

async function signOut(request: Request, env: Env): Promise<Response> {
  await endSession(env.DB, request);
  return new Response(null, { status: 303, headers: { location: "/", "set-cookie": clearSessionCookie } });
}

