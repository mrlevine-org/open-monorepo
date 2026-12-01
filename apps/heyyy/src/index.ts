// heyyy.website: sign in with GitHub, see the repos heyyy can reach (issue #56).
// No sessions yet: the user token is used once to draw the page, then dropped.

import { createSite, type Artifacts } from "./sites.ts";

export interface Env {
  GITHUB_CLIENT_ID: string;
  GITHUB_CLIENT_SECRET: string;
  GITHUB_APP_SLUG: string;
  ARTIFACTS: Artifacts;
  // "on" only in local `.dev.vars`, never in production: turns on routes for trying things before sign-in exists.
  DEV_ROUTES?: string;
}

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
    if (url.pathname === "/dev/sites" && env.DEV_ROUTES === "on" && request.method === "POST") {
      return devCreateSite(request, env);
    }
    if (request.method !== "GET") return text("Method not allowed", 405);
    switch (url.pathname) {
      case "/":
        return home();
      case "/auth/login":
        return login(url, env);
      case "/auth/callback":
        return callback(request, url, env);
      default:
        return text("Not found", 404);
    }
  },
};

// Dev only (issue #65): creates one site before email sign-in (#64) exists to say whose it is.
async function devCreateSite(request: Request, env: Env): Promise<Response> {
  const { name, title } = (await request.json()) as { name?: string; title?: string };
  if (!name || !title) return text("Send JSON with a name and a title.", 400);
  try {
    return Response.json(await createSite(env.ARTIFACTS, name, title));
  } catch (error) {
    return text(error instanceof Error ? error.message : String(error), 500);
  }
}

function home(): Response {
  return html(
    "heyyy",
    `<h1>heyyy</h1>
<p>Build your website by asking for changes in plain English.</p>
<p><a class="button" href="/auth/login">Sign in with GitHub</a></p>`,
  );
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

function cookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return null;
}

function escape(value: string): string {
  return value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function text(body: string, status: number): Response {
  return new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8" } });
}

function html(title: string, main: string, status = 200): Response {
  const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<style>
  body { font: 1.125rem/1.6 system-ui, sans-serif; color: #1a1a1a; background: #fff; margin: 0; }
  main { max-width: 36rem; margin: 0 auto; padding: 4rem 1rem; }
  h1 { font-size: 2.5rem; margin: 0 0 1rem; }
  a { color: #0a3d91; }
  a:focus-visible { outline: 3px solid #0a3d91; outline-offset: 3px; }
  .button { display: inline-block; padding: 0.75rem 1.25rem; background: #0a3d91; color: #fff; border-radius: 0.5rem; text-decoration: none; }
  ul { padding-left: 1.25rem; }
</style>
</head>
<body>
<main>
${main}
</main>
</body>
</html>
`;
  return new Response(page, { status, headers: { "content-type": "text/html; charset=utf-8" } });
}
