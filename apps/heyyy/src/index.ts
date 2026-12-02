// heyyy.website. People sign in with an email link (#64, ADR 0002).
// The GitHub sign-in routes below are unlinked and go away in #66.

import {
  clearSessionCookie,
  cookie,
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
import { buildSite, type BuildBox, type BuildResult, type SiteRepos } from "./build.ts";
import { createOwnerSite, MAX_SITES, ownsSite, sitesFor } from "./owner-sites.ts";
import { escape, html, text } from "./page.ts";
import { publishSite, type Published, type SiteStore } from "./publish.ts";
import { r2Store } from "./r2-store.ts";
import { isReserved, serveSite, siteName, type SiteFiles } from "./serve.ts";
import type { Artifacts } from "./sites.ts";

// The build container and the store for built sites. worker.ts plugs in the real Sandbox; tests plug in fakes.
export const builder: { box(env: Env, name: string): BuildBox; store(env: Env): SiteStore; files(env: Env): SiteFiles } = {
  box: () => {
    throw new Error("No build container here: the Sandbox only runs on Workers.");
  },
  store: (env) => r2Store(env.SITES),
  files: (env) => r2Store(env.SITES),
};

export interface Env {
  GITHUB_CLIENT_ID: string;
  GITHUB_CLIENT_SECRET: string;
  GITHUB_APP_SLUG: string;
  ARTIFACTS: Artifacts & SiteRepos;
  DB: Database;
  EMAIL: Mailer;
  SANDBOX: DurableObjectNamespace<Sandbox>;
  SITES: R2Bucket;
}

const BUILD_PATH = /^\/sites\/([a-z0-9-]+)\/build$/;

interface Repo {
  full_name: string;
  html_url: string;
  private: boolean;
}

const STATE_COOKIE = "heyyy_state";
const API = "https://api.github.com";

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    // GitHub only accepts the registered https:// return address, so every visit moves to https first.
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
      case "/auth/login":
        return login(url, env);
      case "/auth/callback":
        return callback(request, url, env);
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
    `<h1>heyyy</h1>
<p>Build your website by asking for changes in plain English.</p>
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
<form method="post" action="/sites/${escape(site.name)}/build"><button type="submit" aria-label="Build ${escape(site.title)}">Build</button></form></li>`,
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
<form method="post" action="/auth/sign-out"><button type="submit">Sign out</button></form>`,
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
  const box = builder.box(env, name);
  let result: BuildResult;
  try {
    result = await buildSite(env.ARTIFACTS, box, name);
  } catch (error) {
    console.error("Build crashed", name, error);
    result = { ok: false, name, reason: "heyyy couldn't start the build. Please try again in a minute.", log: "" };
  }
  if (!result.ok) return html(`Build failed: ${name}`, buildReport(result), 502);
  let published: Published;
  try {
    published = await publishSite(builder.store(env), box, name, result.commit, result.files);
  } catch (error) {
    console.error("Publish failed", name, error);
    const failed: BuildResult = { ok: false, name, reason: "heyyy built the site but couldn't store it. The last stored version is unchanged.", log: String(error) };
    return html(`Build failed: ${name}`, buildReport(failed), 502);
  }
  return html(`Built ${name}`, buildReport(result, published));
}

function buildReport(result: BuildResult, published?: Published): string {
  const back = `<p><a href="/">Back to your sites</a></p>`;
  if (!result.ok) {
    console.error("Build failed", result.name, result.log);
    return `<h1>Build failed</h1>
<p role="alert"><strong>${escape(result.reason)}</strong></p>
${result.log ? `<details><summary>Details</summary><pre>${escape(result.log)}</pre></details>` : ""}
${back}`;
  }
  const seconds = (result.ms / 1000).toFixed(1);
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  return `<h1>Built ${escape(result.name)}</h1>
<p><strong>${plural(result.pages, "page")}, ${plural(result.files.length, "file")}, in ${seconds} seconds.</strong></p>
<p>From commit <code>${escape(result.commit.slice(0, 7))}</code>.</p>
${published ? `<p><strong>Live at <a href="https://${escape(result.name)}.heyyy.website/">${escape(result.name)}.heyyy.website</a></strong> (${plural(published.files, "file")}).</p>` : ""}
<h2>Built files</h2>
<ul>
${result.files.map((file) => `<li><code>${escape(file.path)}</code> (${file.size.toLocaleString("en-US")} bytes)</li>`).join("\n")}
</ul>
${back}`;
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

function login(url: URL, env: Env): Response {
  const state = crypto.randomUUID();
  const authorize = new URL("https://github.com/login/oauth/authorize");
  authorize.searchParams.set("client_id", env.GITHUB_CLIENT_ID);
  authorize.searchParams.set("redirect_uri", `${url.origin}/auth/callback`);
  authorize.searchParams.set("state", state);
  return new Response(null, {
    status: 302,
    headers: {
      location: authorize.toString(),
      "set-cookie": `${STATE_COOKIE}=${state}; Path=/auth; HttpOnly; Secure; SameSite=Lax; Max-Age=600`,
    },
  });
}

async function callback(request: Request, url: URL, env: Env): Promise<Response> {
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");

  // Right after installing, GitHub sends people here without our state, so we can't trust the code.
  if (!state) {
    return html(
      "heyyy is installed",
      `<h1>heyyy is installed</h1>
<p>Sign in once more to see your repos.</p>
<p><a class="button" href="/auth/login">Sign in with GitHub</a></p>`,
    );
  }
  if (!code || state !== cookie(request, STATE_COOKIE)) {
    return html(
      "Sign-in expired",
      `<h1>Sign-in expired</h1>
<p>That sign-in link was old or already used.</p>
<p><a class="button" href="/auth/login">Try again</a></p>`,
      400,
    );
  }

  const token = await exchange(code, `${url.origin}/auth/callback`, env);
  if (!token) {
    return html(
      "Sign-in failed",
      `<h1>Sign-in failed</h1>
<p>GitHub didn't accept the sign-in.</p>
<p><a class="button" href="/auth/login">Try again</a></p>`,
      502,
    );
  }

  const user = await github<{ login: string }>("/user", token);
  const repos = await reposFor(token);
  const install = `https://github.com/apps/${env.GITHUB_APP_SLUG}/installations/new`;

  const body = repos.length
    ? `<h1>Your repos</h1>
<p>Signed in as <strong>${escape(user.login)}</strong>. heyyy can reach ${repos.length === 1 ? "this repo" : `these ${repos.length} repos`}:</p>
<ul>
${repos.map((repo) => `<li><a href="${escape(repo.html_url)}">${escape(repo.full_name)}</a>${repo.private ? " (private)" : ""}</li>`).join("\n")}
</ul>
<p><a href="${install}">Choose which repos heyyy can reach</a></p>`
    : `<h1>No repos yet</h1>
<p>Signed in as <strong>${escape(user.login)}</strong>, but heyyy can't reach any of your repos yet.</p>
<p><a class="button" href="${install}">Install heyyy on GitHub</a></p>`;

  const response = html("Your repos", body);
  response.headers.append("set-cookie", `${STATE_COOKIE}=; Path=/auth; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
  return response;
}

async function exchange(code: string, redirectUri: string, env: Env): Promise<string | null> {
  const response = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({
      client_id: env.GITHUB_CLIENT_ID,
      client_secret: env.GITHUB_CLIENT_SECRET,
      code,
      redirect_uri: redirectUri,
    }),
  });
  if (!response.ok) return null;
  const data = (await response.json()) as { access_token?: string };
  return data.access_token ?? null;
}

async function reposFor(token: string): Promise<Repo[]> {
  const { installations } = await github<{ installations: { id: number }[] }>("/user/installations", token);
  const lists = await Promise.all(
    installations.map((installation) =>
      github<{ repositories: Repo[] }>(`/user/installations/${installation.id}/repositories?per_page=100`, token),
    ),
  );
  return lists.flatMap((list) => list.repositories).sort((a, b) => a.full_name.localeCompare(b.full_name));
}

async function github<T>(path: string, token: string): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${token}`,
      "user-agent": "heyyy",
      "x-github-api-version": "2022-11-28",
    },
  });
  if (!response.ok) throw new Error(`GitHub ${path}: ${response.status}`);
  return (await response.json()) as T;
}

