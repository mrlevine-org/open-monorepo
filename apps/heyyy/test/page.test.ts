import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import worker, { type Env } from "../src/index.ts";

const env = { GITHUB_CLIENT_ID: "client-id", GITHUB_CLIENT_SECRET: "client-secret", GITHUB_APP_SLUG: "heyyy-website", ARTIFACTS: { create: async () => { throw new Error("unused"); }, delete: async () => false } } satisfies Env;
const get = (path: string, headers: Record<string, string> = {}) =>
  worker.fetch(new Request(`https://heyyy.website${path}`, { headers }), env);

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

// Answers GitHub's API calls by URL, and remembers what was asked.
function fakeGitHub(routes: Record<string, unknown>) {
  const calls: { url: string; body?: string }[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input.toString();
    calls.push({ url, body: init?.body?.toString() });
    const match = Object.keys(routes).find((prefix) => url.startsWith(prefix));
    if (!match) return new Response("not found", { status: 404 });
    return Response.json(routes[match]);
  }) as typeof fetch;
  return calls;
}

function accessible(html: string) {
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<title>[^<]+<\/title>/);
  assert.match(html, /<main>/);
  assert.equal(html.match(/<h1>/g)?.length, 1);
}

test("the home page offers sign-in, with what a screen reader needs", async () => {
  const response = await get("/");
  assert.equal(response.status, 200);
  const html = await response.text();
  accessible(html);
  assert.match(html, /href="\/auth\/login">Sign in with GitHub</);
});

test("sign-in sends people to GitHub with a state that matches its cookie", async () => {
  const response = await get("/auth/login");
  assert.equal(response.status, 302);
  const location = new URL(response.headers.get("location") ?? "");
  assert.equal(location.origin + location.pathname, "https://github.com/login/oauth/authorize");
  assert.equal(location.searchParams.get("client_id"), "client-id");
  assert.equal(location.searchParams.get("redirect_uri"), "https://heyyy.website/auth/callback");
  const cookie = response.headers.get("set-cookie") ?? "";
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /Secure/);
  assert.equal(cookie.match(/heyyy_state=([^;]+)/)?.[1], location.searchParams.get("state"));
});

test("a callback whose state doesn't match is refused before GitHub is asked", async () => {
  const calls = fakeGitHub({});
  const response = await get("/auth/callback?code=abc&state=one", { cookie: "heyyy_state=two" });
  assert.equal(response.status, 400);
  assert.equal(calls.length, 0);
  accessible(await response.text());
});

test("right after installing (no state), people are asked to sign in again", async () => {
  const calls = fakeGitHub({});
  const response = await get("/auth/callback?code=abc&installation_id=1&setup_action=install");
  assert.equal(response.status, 200);
  assert.equal(calls.length, 0);
  assert.match(await response.text(), /Sign in once more/);
});

test("a good callback lists the repos heyyy can reach, safely escaped", async () => {
  const calls = fakeGitHub({
    "https://github.com/login/oauth/access_token": { access_token: "user-token" },
    "https://api.github.com/user/installations/7/repositories": {
      repositories: [
        { full_name: "mrlevine-org/monorepo", html_url: "https://github.com/mrlevine-org/monorepo", private: true },
        { full_name: "mrlevine-org/<b>site</b>", html_url: "https://github.com/mrlevine-org/x", private: false },
      ],
    },
    "https://api.github.com/user/installations": { installations: [{ id: 7 }] },
    "https://api.github.com/user": { login: "mrlevine" },
  });
  const response = await get("/auth/callback?code=abc&state=s1", { cookie: "heyyy_state=s1" });
  assert.equal(response.status, 200);
  const html = await response.text();
  accessible(html);
  assert.match(html, /Signed in as <strong>mrlevine<\/strong>/);
  assert.match(html, /mrlevine-org\/monorepo<\/a> \(private\)/);
  assert.doesNotMatch(html, /<b>site<\/b>/);
  assert.match(html, /these 2 repos/);
  assert.match(response.headers.get("set-cookie") ?? "", /heyyy_state=; .*Max-Age=0/);
  assert.match(calls[0].body ?? "", /"client_secret":"client-secret"/);
});

test("with no installation yet, people get a link to install heyyy", async () => {
  fakeGitHub({
    "https://github.com/login/oauth/access_token": { access_token: "user-token" },
    "https://api.github.com/user/installations": { installations: [] },
    "https://api.github.com/user": { login: "mrlevine" },
  });
  const response = await get("/auth/callback?code=abc&state=s1", { cookie: "heyyy_state=s1" });
  const html = await response.text();
  assert.match(html, /No repos yet/);
  assert.match(html, /href="https:\/\/github.com\/apps\/heyyy-website\/installations\/new"/);
});

test("an http visit moves to https, so GitHub gets the registered return address", async () => {
  const response = await worker.fetch(new Request("http://heyyy.website/auth/login?x=1"), env);
  assert.equal(response.status, 301);
  assert.equal(response.headers.get("location"), "https://heyyy.website/auth/login?x=1");
});

test("any other path is not found", async () => {
  assert.equal((await get("/nope")).status, 404);
});
