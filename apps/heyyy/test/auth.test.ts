import assert from "node:assert/strict";
import { test } from "node:test";
import worker from "../src/index.ts";
import { testEnv, testMailer } from "./fakes.ts";

function setup() {
  const { mailer, sent } = testMailer();
  const env = testEnv({ EMAIL: mailer });
  const call = (path: string, init: RequestInit = {}) => worker.fetch(new Request(`https://heyyy.website${path}`, init), env);
  // Like a browser: keeps the sign-in cookie heyyy sets (#280) and sends it back.
  let jar = "";
  const post = async (path: string, fields: Record<string, string>, cookie = jar) => {
    const response = await call(path, { method: "POST", body: new URLSearchParams(fields), headers: cookie ? { cookie } : {} });
    const set = response.headers.get("set-cookie")?.match(/heyyy_signin=([^;]*)/);
    if (set) jar = set[1] ? `heyyy_signin=${set[1]}` : "";
    return response;
  };
  // Another browser: no cookie of its own until heyyy sets one.
  const stranger = () => setupBrowser(call);
  return { env, sent, call, post, stranger, jar: () => jar };
}

function setupBrowser(call: (path: string, init?: RequestInit) => Promise<Response>) {
  let jar = "";
  return async (path: string, fields: Record<string, string>) => {
    const response = await call(path, { method: "POST", body: new URLSearchParams(fields), headers: jar ? { cookie: jar } : {} });
    const set = response.headers.get("set-cookie")?.match(/heyyy_signin=([^;]*)/);
    if (set) jar = set[1] ? `heyyy_signin=${set[1]}` : "";
    return response;
  };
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
  assert.match(signedIn.headers.get("set-cookie") ?? "", /heyyy_session=[^;]+; Path=\/; HttpOnly; Secure; SameSite=Lax/);
  assert.match(signedIn.headers.get("set-cookie") ?? "", /heyyy_signin=; Path=\/auth;[^,]*Max-Age=0/);
  const home = await call("/", { headers: { cookie: `heyyy_session=${sessionIn(signedIn)}` } });
  assert.equal(home.status, 200);
  assert.match(await home.text(), /<h1>Your site isn't here yet<\/h1>/);
});

test("a code works only once, and only for its own email", async () => {
  const { sent, post, jar } = setup();
  await post("/auth/email", { email: "owner@example.com" });
  const code = codeIn(sent[0].text);
  assert.equal((await post("/auth/email/verify", { email: "someone@example.com", code })).status, 400);
  // Signing in clears the browser's sign-in cookie; even with it kept, the code is used up.
  const kept = jar();
  assert.equal((await post("/auth/email/verify", { email: "owner@example.com", code })).status, 303);
  const again = await post("/auth/email/verify", { email: "owner@example.com", code }, kept);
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

test("three wrong tries use up a code, even the right one after them, and a new code works", async () => {
  const { env, sent, post } = setup();
  await post("/auth/email", { email: "owner@example.com" });
  const code = codeIn(sent[0].text);
  for (let i = 0; i < 3; i++) await post("/auth/email/verify", { email: "owner@example.com", code: wrong(code) });
  const last = await post("/auth/email/verify", { email: "owner@example.com", code });
  assert.equal(last.status, 400);
  assert.match(await last.text(), /That code had too many wrong tries\. Send a new one below\./);
  await env.DB.prepare("UPDATE sign_in_codes SET created_at = created_at - 61000").bind().run();
  await post("/auth/email", { email: "owner@example.com" });
  assert.equal((await post("/auth/email/verify", { email: "owner@example.com", code: codeIn(sent[1].text) })).status, 303);
});

test("a stranger guessing at an owner's email can't use up or spoil the owner's code (#280)", async () => {
  const { env, sent, post, stranger } = setup();
  await post("/auth/email", { email: "owner@example.com" });
  const code = codeIn(sent[0].text);
  const other = stranger();
  // Guesses with no code of their own, then with codes they asked for (which go to the owner's inbox).
  for (let i = 0; i < 5; i++) assert.match(await (await other("/auth/email/verify", { email: "owner@example.com", code: wrong(code) })).text(), /hasn&#39;t asked for a code/);
  for (let round = 0; round < 3; round++) {
    await env.DB.prepare("UPDATE sign_in_codes SET created_at = created_at - 61000").bind().run();
    await other("/auth/email", { email: "owner@example.com" });
    for (let i = 0; i < 3; i++) await other("/auth/email/verify", { email: "owner@example.com", code: wrong(code) });
  }
  // Even guessing the owner's own code from another browser doesn't sign in.
  assert.equal((await other("/auth/email/verify", { email: "owner@example.com", code })).status, 400);
  assert.equal((await post("/auth/email/verify", { email: "owner@example.com", code })).status, 303);
});

test("an email gets at most 6 codes an hour, one a minute, and the page says why none came", async () => {
  const { env, sent, post } = setup();
  for (let i = 0; i < 6; i++) {
    await env.DB.prepare("UPDATE sign_in_codes SET created_at = created_at - 61000").bind().run();
    await post("/auth/email", { email: "owner@example.com" });
  }
  assert.equal(sent.length, 6);
  const soon = await (await post("/auth/email", { email: "owner@example.com" })).text();
  assert.match(soon, /less than a minute ago\. It still works/);
  await env.DB.prepare("UPDATE sign_in_codes SET created_at = created_at - 61000").bind().run();
  const many = await (await post("/auth/email", { email: "owner@example.com" })).text();
  assert.match(many, /has asked for a lot of codes this hour/);
  assert.equal(sent.length, 6);
  // The newest code still works.
  assert.equal((await post("/auth/email/verify", { email: "owner@example.com", code: codeIn(sent[5].text) })).status, 303);
});

test("a double-click sends one code, and the browser keeps the cookie that matches it", async () => {
  const { sent, post } = setup();
  await Promise.all([post("/auth/email", { email: "owner@example.com" }, ""), post("/auth/email", { email: "owner@example.com" }, "")]);
  assert.equal(sent.length, 1);
  assert.equal((await post("/auth/email/verify", { email: "owner@example.com", code: codeIn(sent[0].text) })).status, 303);
});

test("something that can't be a code doesn't use a try", async () => {
  const { sent, post } = setup();
  await post("/auth/email", { email: "owner@example.com" });
  const code = codeIn(sent[0].text);
  for (const typo of ["1234567", "12345", "abcdef", "", "123 4567"]) {
    assert.match(await (await post("/auth/email/verify", { email: "owner@example.com", code: typo })).text(), /A code is 6 digits/);
  }
  assert.equal((await post("/auth/email/verify", { email: "owner@example.com", code })).status, 303);
});

test("codes are stored keyed, not as a plain hash anyone could recompute, and old ones are deleted", async () => {
  const { env, sent, post } = setup();
  await post("/auth/email", { email: "owner@example.com" });
  const code = codeIn(sent[0].text);
  const row = await env.DB.prepare("SELECT code_hash FROM sign_in_codes").bind().first<{ code_hash: string }>();
  const plain = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`owner@example.com:${code}`)))].map((b) => b.toString(16).padStart(2, "0")).join("");
  assert.notEqual(row!.code_hash, plain);
  assert.doesNotMatch(row!.code_hash, new RegExp(code));
  await env.DB.prepare("UPDATE sign_in_codes SET created_at = created_at - 25 * 3600000").bind().run();
  await post("/auth/email", { email: "someone@example.com" });
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM sign_in_codes").bind().first<{ n: number }>())!.n, 1);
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

test("at most one code a minute goes to an address, and the page says the last one still works", async () => {
  const { sent, post } = setup();
  await post("/auth/email", { email: "owner@example.com" });
  const second = await (await post("/auth/email", { email: "owner@example.com" })).text();
  assert.equal(sent.length, 1);
  assert.match(second, /less than a minute ago\. It still works/);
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
