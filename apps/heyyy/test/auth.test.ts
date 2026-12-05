import assert from "node:assert/strict";
import { test } from "node:test";
import worker from "../src/index.ts";
import { testEnv, testMailer } from "./fakes.ts";

function setup() {
  const { mailer, sent } = testMailer();
  const env = testEnv({ EMAIL: mailer });
  const call = (path: string, init: RequestInit = {}) => worker.fetch(new Request(`https://heyyy.website${path}`, init), env);
  const post = (path: string, fields: Record<string, string>, cookie = "") =>
    call(path, { method: "POST", body: new URLSearchParams(fields), headers: cookie ? { cookie } : {} });
  return { env, sent, call, post };
}

const codeIn = (text: string) => text.match(/\b(\d{6})\b/)?.[1] ?? "";
const sessionIn = (response: Response) => response.headers.get("set-cookie")?.match(/heyyy_session=([^;]*)/)?.[1] ?? "";
const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, "0");

test("the home page asks for an email, with a label a screen reader reads", async () => {
  const html = await (await setup().call("/")).text();
  assert.match(html, /<label for="email">Your email<\/label>/);
  assert.match(html, /<input id="email" name="email" type="email"/);
  assert.match(html, /Email me a sign-in code/);
});

test("signing in: email, then the emailed code typed on the same page, then signed in (#226)", async () => {
  const { sent, call, post } = setup();
  const asked = await (await post("/auth/email", { email: "  Owner@Example.com " })).text();
  assert.match(asked, /We emailed a code to <strong>owner@example\.com<\/strong>/);
  assert.match(asked, /<label for="code">The 6-digit code<\/label>\n<input id="code" name="code" type="text" inputmode="numeric" autocomplete="one-time-code"/);
  assert.match(asked, /<input type="hidden" name="email" value="owner@example\.com">/);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, "owner@example.com");
  assert.deepEqual(sent[0].from, { email: "signin@heyyy.website", name: "heyyy" });
  const code = codeIn(sent[0].text);
  assert.match(code, /^\d{6}$/);
  assert.equal(sent[0].subject, `${code} is your heyyy sign-in code`);
  // No link to open: a scanner has nothing to use up.
  assert.doesNotMatch(sent[0].text + sent[0].html, /https?:|href/);

  // Typed with a space in the middle, as people do.
  const signedIn = await post("/auth/email/verify", { email: "owner@example.com", code: `${code.slice(0, 3)} ${code.slice(3)}` });
  assert.equal(signedIn.status, 303);
  assert.match(signedIn.headers.get("set-cookie") ?? "", /HttpOnly; Secure; SameSite=Lax/);
  const home = await call("/", { headers: { cookie: `heyyy_session=${sessionIn(signedIn)}` } });
  assert.equal(home.headers.get("location"), "/new");
});

test("a code works only once, and only for its own email", async () => {
  const { sent, post } = setup();
  await post("/auth/email", { email: "owner@example.com" });
  const code = codeIn(sent[0].text);
  assert.equal((await post("/auth/email/verify", { email: "someone@example.com", code })).status, 400);
  assert.equal((await post("/auth/email/verify", { email: "owner@example.com", code })).status, 303);
  const again = await post("/auth/email/verify", { email: "owner@example.com", code });
  assert.equal(again.status, 400);
  assert.match(await again.text(), /expired or was already used/);
});

test("a wrong code says so and lets the owner try again on the same page", async () => {
  const { sent, post } = setup();
  await post("/auth/email", { email: "owner@example.com" });
  const code = codeIn(sent[0].text);
  const miss = await post("/auth/email/verify", { email: "owner@example.com", code: wrong(code) });
  assert.equal(miss.status, 400);
  assert.equal(miss.headers.get("set-cookie"), null);
  const html = await miss.text();
  assert.match(html, /<p role="alert" id="code-problem">That code isn&#39;t right\./);
  assert.match(html, /aria-describedby="code-problem"/);
  assert.equal((await post("/auth/email/verify", { email: "owner@example.com", code })).status, 303);
});

test("five wrong tries use up a code, even the right one after them", async () => {
  const { sent, post } = setup();
  await post("/auth/email", { email: "owner@example.com" });
  const code = codeIn(sent[0].text);
  for (let i = 0; i < 5; i++) await post("/auth/email/verify", { email: "owner@example.com", code: wrong(code) });
  const last = await post("/auth/email/verify", { email: "owner@example.com", code });
  assert.equal(last.status, 400);
  assert.match(await last.text(), /Too many wrong tries/);
});

test("ten wrong tries in an hour lock the email, across new codes", async () => {
  const { env, sent, post } = setup();
  for (let round = 0; round < 2; round++) {
    await env.DB.prepare("UPDATE sign_in_codes SET created_at = created_at - 61000").bind().run();
    await post("/auth/email", { email: "owner@example.com" });
    const code = codeIn(sent[round].text);
    for (let i = 0; i < 5; i++) await post("/auth/email/verify", { email: "owner@example.com", code: wrong(code) });
  }
  await env.DB.prepare("UPDATE sign_in_codes SET created_at = created_at - 61000").bind().run();
  await post("/auth/email", { email: "owner@example.com" });
  const locked = await post("/auth/email/verify", { email: "owner@example.com", code: codeIn(sent[2].text) });
  assert.match(await locked.text(), /Too many wrong tries/);
  // An hour on, the newest code works.
  await env.DB.prepare("UPDATE sign_in_codes SET created_at = created_at - 3600000, expires_at = expires_at + 3600000").bind().run();
  assert.equal((await post("/auth/email/verify", { email: "owner@example.com", code: codeIn(sent[2].text) })).status, 303);
});

test("a new code replaces the last one, and an expired code doesn't work", async () => {
  const { env, sent, post } = setup();
  await post("/auth/email", { email: "owner@example.com" });
  await env.DB.prepare("UPDATE sign_in_codes SET created_at = created_at - 61000").bind().run();
  await post("/auth/email", { email: "owner@example.com" });
  const [first, second] = [codeIn(sent[0].text), codeIn(sent[1].text)];
  if (first !== second) assert.equal((await post("/auth/email/verify", { email: "owner@example.com", code: first })).status, 400);
  await env.DB.prepare("UPDATE sign_in_codes SET expires_at = 0").bind().run();
  const expired = await post("/auth/email/verify", { email: "owner@example.com", code: second });
  assert.match(await expired.text(), /expired or was already used/);
});

test("at most one code a minute goes to an address, and the page looks the same", async () => {
  const { sent, post } = setup();
  const first = await (await post("/auth/email", { email: "owner@example.com" })).text();
  const second = await (await post("/auth/email", { email: "owner@example.com" })).text();
  assert.equal(sent.length, 1);
  assert.equal(first, second);
});

test("an old emailed link, or a verify with no email, goes back to the start", async () => {
  const { call, post } = setup();
  assert.equal((await call("/auth/email/verify?token=old-emailed-link")).headers.get("location"), "/");
  assert.equal((await post("/auth/email/verify", { token: "old-emailed-link" })).headers.get("location"), "/");
});

test("signing out ends the session", async () => {
  const { sent, call, post } = setup();
  await post("/auth/email", { email: "owner@example.com" });
  const session = sessionIn(await post("/auth/email/verify", { email: "owner@example.com", code: codeIn(sent[0].text) }));
  const cookie = `heyyy_session=${session}`;
  const out = await post("/auth/sign-out", {}, cookie);
  assert.equal(out.status, 303);
  assert.match(out.headers.get("set-cookie") ?? "", /Max-Age=0/);
  assert.equal((await call("/", { headers: { cookie } })).status, 200, "signed out: the sign-in page, not the start quiz");
});

test("the same email signs in to the same owner every time", async () => {
  const { env, sent, post } = setup();
  for (const round of [0, 1]) {
    if (round) await env.DB.prepare("UPDATE sign_in_codes SET created_at = created_at - 120000").bind().run();
    await post("/auth/email", { email: "owner@example.com" });
    await post("/auth/email/verify", { email: "owner@example.com", code: codeIn(sent[round].text) });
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
