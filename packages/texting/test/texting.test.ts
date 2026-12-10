import assert from "node:assert/strict";
import { test } from "node:test";
import { createTexter, MAX_TEXT_LENGTH, TextError, type TokenStore } from "../src/index.ts";

// A fake Bandwidth: counts token requests, records texts, and answers like the real one.
function fakeBandwidth(options: { tokenStatus?: number; sendStatus?: number; sendBody?: string } = {}) {
  const calls = { tokens: 0, sent: [] as any[], auth: [] as string[] };
  const fake = (async (url: string, init: RequestInit) => {
    if (url.includes("oauth2/token")) {
      calls.tokens++;
      if (options.tokenStatus) return new Response("denied", { status: options.tokenStatus });
      return Response.json({ access_token: `token-${calls.tokens}`, expires_in: 3600 });
    }
    calls.auth.push(String((init.headers as Record<string, string>).Authorization));
    calls.sent.push({ url, body: JSON.parse(String(init.body)) });
    if (options.sendStatus) return new Response(options.sendBody ?? "no", { status: options.sendStatus });
    return Response.json({ id: `msg-${calls.sent.length}` });
  }) as unknown as typeof fetch;
  return { fetch: fake, calls };
}

const base = { accountId: "acct", clientId: "id", clientSecret: "secret", applicationId: "app", fromNumber: "+15550001111" };

test("sends one text from the configured number and returns Bandwidth's id", async () => {
  const { fetch, calls } = fakeBandwidth();
  const texter = createTexter({ ...base, fetch });
  assert.deepEqual(await texter.send("+15552223333", "Live: your change is up"), { id: "msg-1" });
  assert.equal(calls.sent[0].url, "https://messaging.bandwidth.com/api/v2/users/acct/messages");
  assert.deepEqual(calls.sent[0].body, { applicationId: "app", from: "+15550001111", to: ["+15552223333"], text: "Live: your change is up" });
  assert.equal(calls.auth[0], "Bearer token-1");
});

test("one token serves many texts, and a new one is minted a minute before it expires", async () => {
  const { fetch, calls } = fakeBandwidth();
  let time = 1_000_000;
  const texter = createTexter({ ...base, fetch, now: () => time });
  await Promise.all([texter.send("+15552223333", "a"), texter.send("+15552223333", "b"), texter.send("+15552223333", "c")]);
  assert.equal(calls.tokens, 1, "texts that start together share one request");
  time += 3_000_000; // 50 minutes
  await texter.send("+15552223333", "d");
  assert.equal(calls.tokens, 1);
  time += 600_000; // 60 minutes: inside the last minute
  await texter.send("+15552223333", "e");
  assert.equal(calls.tokens, 2);
  assert.equal(calls.auth.at(-1), "Bearer token-2");
});

test("a shared token store saves the token and is used by another copy", async () => {
  let saved: { value: string; expiresAt: number } | null = null;
  const store: TokenStore = { get: async () => saved, put: async (t) => void (saved = t) };
  const first = fakeBandwidth();
  await createTexter({ ...base, fetch: first.fetch, tokenStore: store }).send("+15552223333", "a");
  assert.equal(first.calls.tokens, 1);
  assert.equal(saved!.value, "token-1");
  const second = fakeBandwidth();
  await createTexter({ ...base, fetch: second.fetch, tokenStore: store }).send("+15552223333", "b");
  assert.equal(second.calls.tokens, 0, "the second copy used the stored token");
  assert.equal(second.calls.auth[0], "Bearer token-1");
});

test("a broken token store never stops a text", async () => {
  const store: TokenStore = { get: async () => Promise.reject(new Error("db down")), put: async () => Promise.reject(new Error("db down")) };
  const { fetch } = fakeBandwidth();
  assert.deepEqual(await createTexter({ ...base, fetch, tokenStore: store }).send("+15552223333", "a"), { id: "msg-1" });
});

test("a number that isn't E.164, an empty text and a text over the limit are refused before Bandwidth is called", async () => {
  const { fetch, calls } = fakeBandwidth();
  const texter = createTexter({ ...base, fetch });
  for (const [to, text] of [["5552223333", "hi"], ["+15552223333", "   "], ["+15552223333", "x".repeat(MAX_TEXT_LENGTH + 1)]]) {
    await assert.rejects(texter.send(to, text), (e: TextError) => e instanceof TextError && !e.retryable);
  }
  assert.equal(calls.tokens + calls.sent.length, 0);
  await texter.send("+15552223333", "x".repeat(MAX_TEXT_LENGTH));
});

test("429, 5xx and network errors are retryable; other refusals are not", async () => {
  for (const [status, retryable] of [[429, true], [503, true], [400, false], [403, false]] as const) {
    const { fetch } = fakeBandwidth({ sendStatus: status });
    await assert.rejects(createTexter({ ...base, fetch }).send("+15552223333", "hi"), (e: TextError) => e.retryable === retryable, String(status));
  }
  const down = (async () => Promise.reject(new TypeError("fetch failed"))) as unknown as typeof fetch;
  await assert.rejects(createTexter({ ...base, fetch: down }).send("+15552223333", "hi"), (e: TextError) => e.retryable);
});

test("an error says why Bandwidth refused, and never contains the number or the text", async () => {
  const { fetch } = fakeBandwidth({ sendStatus: 400, sendBody: '{"description":"invalid from number"}' });
  await assert.rejects(createTexter({ ...base, fetch }).send("+15552223333", "a secret report"), (e: TextError) => {
    assert.match(e.message, /400.*invalid from number/);
    assert.doesNotMatch(e.message, /15552223333|secret report/);
    return true;
  });
});

test("a failed token request is retried by the next text, not remembered", async () => {
  let fail = true;
  const real = fakeBandwidth();
  const fetch = (async (url: string, init: RequestInit) => (fail && url.includes("oauth2") ? new Response("busy", { status: 429 }) : real.fetch(url, init))) as unknown as typeof globalThis.fetch;
  const texter = createTexter({ ...base, fetch });
  await assert.rejects(texter.send("+15552223333", "a"), (e: TextError) => e.retryable);
  fail = false;
  assert.deepEqual(await texter.send("+15552223333", "a"), { id: "msg-1" });
});
