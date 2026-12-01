import assert from "node:assert/strict";
import { test } from "node:test";
import worker, { type Env } from "../src/index.ts";
import { testDatabase, testMailer, unusedArtifacts } from "./fakes.ts";

function setup() {
  const { mailer, sent } = testMailer();
  const env = {
    GITHUB_CLIENT_ID: "",
    GITHUB_CLIENT_SECRET: "",
    GITHUB_APP_SLUG: "",
    ARTIFACTS: unusedArtifacts,
    DB: testDatabase(),
    EMAIL: mailer,
  } satisfies Env;
  const call = (path: string, init: RequestInit = {}) => worker.fetch(new Request(`https://heyyy.website${path}`, init), env);
  const post = (path: string, fields: Record<string, string>, cookie = "") =>
    call(path, { method: "POST", body: new URLSearchParams(fields), headers: cookie ? { cookie } : {} });
  return { env, sent, call, post };
}

const tokenIn = (text: string) => text.match(/token=([A-Za-z0-9_-]+)/)?.[1] ?? "";
const sessionIn = (response: Response) => response.headers.get("set-cookie")?.match(/heyyy_session=([^;]*)/)?.[1] ?? "";

test("the home page asks for an email, with a label a screen reader reads", async () => {
  const html = await (await setup().call("/")).text();
  assert.match(html, /<label for="email">Your email<\/label>/);
  assert.match(html, /<input id="email" name="email" type="email"/);
  assert.doesNotMatch(html, /Sign in with GitHub/);
});

test("signing in: email, link, confirm button, then signed in", async () => {
  const { sent, call, post } = setup();

  const asked = await post("/auth/email", { email: "  Owner@Example.com " });
  assert.match(await asked.text(), /Check your email/);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, "owner@example.com");
  assert.deepEqual(sent[0].from, { email: "signin@heyyy.website", name: "heyyy" });
  assert.ok(sent[0].text && sent[0].html, "an email has both text and html");
  const token = tokenIn(sent[0].text);
  assert.ok(token.length >= 40);

  // Opening the link (or a scanner opening it) only shows a button.
  const opened = await call(`/auth/email/verify?token=${token}`);
  assert.match(await opened.text(), /<button type="submit">Sign in<\/button>/);
  assert.equal(opened.headers.get("set-cookie"), null);

  const confirmed = await post("/auth/email/verify", { token });
  assert.equal(confirmed.status, 303);
  const session = sessionIn(confirmed);
  assert.match(confirmed.headers.get("set-cookie") ?? "", /HttpOnly; Secure; SameSite=Lax/);

  const home = await call("/", { headers: { cookie: `heyyy_session=${session}` } });
  assert.match(await home.text(), /Signed in as <strong>owner@example.com<\/strong>/);
});

test("a sign-in link works only once", async () => {
  const { sent, post } = setup();
  await post("/auth/email", { email: "owner@example.com" });
  const token = tokenIn(sent[0].text);
  assert.equal((await post("/auth/email/verify", { token })).status, 303);
  assert.equal((await post("/auth/email/verify", { token })).status, 400);
});

test("a made-up token doesn't sign anyone in", async () => {
  const response = await setup().post("/auth/email/verify", { token: "not-a-real-token" });
  assert.equal(response.status, 400);
  assert.equal(response.headers.get("set-cookie"), null);
});

test("at most one link a minute goes to an address, and the page looks the same", async () => {
  const { sent, post } = setup();
  const first = await (await post("/auth/email", { email: "owner@example.com" })).text();
  const second = await (await post("/auth/email", { email: "owner@example.com" })).text();
  assert.equal(sent.length, 1);
  assert.equal(first, second);
});

test("signing out ends the session", async () => {
  const { sent, call, post } = setup();
  await post("/auth/email", { email: "owner@example.com" });
  const session = sessionIn(await post("/auth/email/verify", { token: tokenIn(sent[0].text) }));
  const cookie = `heyyy_session=${session}`;

  const out = await post("/auth/sign-out", {}, cookie);
  assert.equal(out.status, 303);
  assert.match(out.headers.get("set-cookie") ?? "", /Max-Age=0/);
  assert.doesNotMatch(await (await call("/", { headers: { cookie } })).text(), /Signed in as/);
});

test("the same email signs in to the same owner every time", async () => {
  const { env, sent, post } = setup();
  for (const minute of [0, 1]) {
    if (minute) await env.DB.prepare("UPDATE sign_in_links SET created_at = created_at - 120000").bind().run();
    await post("/auth/email", { email: "owner@example.com" });
    await post("/auth/email/verify", { token: tokenIn(sent[minute].text) });
  }
  const owners = await env.DB.prepare("SELECT COUNT(*) AS n FROM owners").bind().first<{ n: number }>();
  assert.equal(owners?.n, 1);
});

test("a bad email address gets a clear message, and no email is sent", async () => {
  const { sent, post } = setup();
  const response = await post("/auth/email", { email: "not an email" });
  assert.equal(response.status, 400);
  assert.match(await response.text(), /doesn't look like an email address/);
  assert.equal(sent.length, 0);
});
