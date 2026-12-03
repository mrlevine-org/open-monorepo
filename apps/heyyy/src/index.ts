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
import { checkSite } from "./check.ts";
import { makeChange, MAX_REQUEST, type Brain, type ChangeResult, type EditBox } from "./change.ts";
import { recentChanges, recordChange } from "./history.ts";
import { createOwnerSite, MAX_SITES, ownsSite, sitesFor } from "./owner-sites.ts";
import { escape, html, text } from "./page.ts";
import { publishSite, type SiteStore } from "./publish.ts";
import { backToSite, clearFlash, readFlash, sitePage, sitePicker } from "./site-page.ts";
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

const SITE_PATH = /^\/sites\/([a-z0-9-]+)$/;
const CHANGE_PATH = /^\/sites\/([a-z0-9-]+)\/change$/;
const PUBLISH_PATH = /^\/sites\/([a-z0-9-]+)\/publish$/;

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
      const change = CHANGE_PATH.exec(url.pathname);
      if (change) return changeSite(request, env, change[1]);
      const publish = PUBLISH_PATH.exec(url.pathname);
      if (publish) return republish(request, env, publish[1]);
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
    const page = SITE_PATH.exec(url.pathname);
    if (page) return showSite(request, env, page[1]);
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

const toHome = () => new Response(null, { status: 303, headers: { location: "/" } });

async function home(request: Request, env: Env): Promise<Response> {
  const owner = await ownerFor(env.DB, request);
  if (owner) return sitesHome(env, owner);
  return html(
    "heyyy",
    `<h1>Hey! Let's make your website.</h1>
<p>Tell heyyy what you'd like in plain English, and it changes your site for you.</p>
${emailForm()}`,
  );
}

// Signed in: straight to the one site, a choice of several, or a box to name the first (heyyy ADR 0010).
async function sitesHome(env: Env, owner: Owner, message = "", status = 200): Promise<Response> {
  const sites = await sitesFor(env.DB, owner);
  if (sites.length === 1 && !message) return new Response(null, { status: 303, headers: { location: `/sites/${sites[0].name}` } });
  const alert = message ? `<p role="alert"><strong>${escape(message)}</strong></p>\n` : "";
  const form =
    sites.length < MAX_SITES
      ? `<form method="post" action="/sites">
<label for="title">${sites.length ? "Make another site" : "What's your site called?"}</label>
<input id="title" name="title" type="text" maxlength="80" required placeholder="Grandma's Bakery">
<button type="submit">${sites.length ? "Make it" : "Make my site"}</button>
</form>`
      : "";
  if (sites.length === 0) {
    return html(
      "Welcome to heyyy",
      `<h1>Welcome! Let's make your site.</h1>
${alert}<p>Give it a name. You can change anything about it later, just by asking.</p>
${form}`,
      status,
      { signedIn: true },
    );
  }
  return html("Your sites", `${sitePicker(sites)}\n${alert}${form}`, status, { signedIn: true });
}

async function newSite(request: Request, env: Env): Promise<Response> {
  const owner = await ownerFor(env.DB, request);
  if (!owner) return toHome();
  const title = String((await request.formData()).get("title") ?? "");
  const result = await createOwnerSite(env.DB, env.ARTIFACTS, owner, title);
  if (!result.ok) return sitesHome(env, owner, result.reason, 400);
  // Publish the starting site straight away, so its page has something to preview.
  const live = await publish(env, result.site.name);
  return backToSite(
    result.site.name,
    live ? { kind: "done", text: "Your site is ready. Ask for your first change below." } : { kind: "notlive", text: "heyyy made your site but couldn't put it online yet." },
  );
}

async function showSite(request: Request, env: Env, name: string): Promise<Response> {
  const owner = await ownerFor(env.DB, request);
  if (!owner) return toHome();
  const sites = await sitesFor(env.DB, owner);
  const site = sites.find((s) => s.name === name);
  if (!site) return text("Not found", 404);
  const flash = readFlash(request);
  return html(site.title, sitePage(site, flash, sites.length, await recentChanges(env.DB, name)), 200, {
    signedIn: true,
    wide: true,
    headers: flash ? { "set-cookie": clearFlash(name) } : {},
  });
}

// Answers one request for an owner's site: the AI changes the files, then the site goes live (#130, #131).
async function changeSite(request: Request, env: Env, name: string): Promise<Response> {
  const owner = await ownerFor(env.DB, request);
  if (!owner) return toHome();
  if (!(await ownsSite(env.DB, owner, name))) return text("Not found", 404);
  const asked = String((await request.formData()).get("request") ?? "").replace(/\s+/g, " ").trim();
  if (!asked) return backToSite(name, { kind: "error", text: "Say what you'd like to change." });
  if (asked.length > MAX_REQUEST) return backToSite(name, { kind: "error", text: `Keep the request to ${MAX_REQUEST} characters or fewer.` });
  let result: ChangeResult;
  try {
    result = await makeChange(env.ARTIFACTS, builder.editor(env, name), builder.brain(env), name, asked);
  } catch (error) {
    console.error("Change crashed", name, error);
    result = { ok: false, name, kind: "error", reason: "heyyy couldn't start on that. Please try again in a minute." };
  }
  if (!result.ok) return backToSite(name, { kind: result.kind, text: result.reason });
  console.log("Change committed", name, result.commit, result.files.join(", "));
  // The change is in the repo now, so it's history even if it doesn't go live this time.
  try {
    await recordChange(env.DB, name, asked, result.summary, result.commit);
  } catch (error) {
    console.error("Couldn't record change", name, error);
  }
  const live = await publish(env, name);
  return backToSite(name, live ? { kind: "done", text: result.summary } : { kind: "notlive", text: result.summary });
}

// Try again, when a saved change didn't go live.
async function republish(request: Request, env: Env, name: string): Promise<Response> {
  const owner = await ownerFor(env.DB, request);
  if (!owner) return toHome();
  if (!(await ownsSite(env.DB, owner, name))) return text("Not found", 404);
  const live = await publish(env, name);
  return backToSite(name, live ? { kind: "done", text: "Your site is up to date." } : { kind: "notlive", text: "heyyy still couldn't put it online. Please try again in a few minutes." });
}

// Builds what's committed and makes it the live version (#75, #76). Details go to the logs, not the owner.
async function publish(env: Env, name: string): Promise<boolean> {
  const box = builder.box(env, name);
  let result: BuildResult;
  try {
    result = await buildSite(env.ARTIFACTS, box, name);
    // The container restarting mid-build (a deploy rolling out, say) is a one-off: the build starts fresh, so try once more.
    if (!result.ok && result.log.includes("StaleProcessHandleError")) result = await buildSite(env.ARTIFACTS, box, name);
  } catch (error) {
    console.error("Build crashed", name, error);
    return false;
  }
  if (!result.ok) {
    console.error("Build failed", name, result.reason, result.log);
    return false;
  }
  // Logged, not enforced: a change is checked before it's committed (change.ts, #131).
  try {
    const check = await checkSite(box, name);
    if (!check.ok) console.error("Check failed", name, check.log);
    else console.log("Check", name, `${check.checked}/${check.pages} pages`, check.violations.length ? JSON.stringify(check.violations) : "all pass");
  } catch (error) {
    console.error("Check crashed", name, error);
  }
  try {
    const published = await publishSite(builder.store(env), box, name, result.commit, result.files);
    console.log("Published", name, result.commit, `${published.files} files`, `${result.ms} ms`);
    return true;
  } catch (error) {
    console.error("Publish failed", name, error);
    return false;
  }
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

