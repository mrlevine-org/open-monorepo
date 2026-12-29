import assert from "node:assert/strict";
import { createPublicKey, createVerify, generateKeyPairSync } from "node:crypto";
import { test } from "node:test";
import { createIssueFiler, GitHubError } from "../src/github.ts";

// A real key pair, so the JWT can be checked the way GitHub checks it.
const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pkcs1 = pair.privateKey.export({ type: "pkcs1", format: "pem" }) as string;
const pkcs8 = pair.privateKey.export({ type: "pkcs8", format: "pem" }) as string;
const publicKey = createPublicKey(pair.privateKey);

function fakeGitHub(options: { issueStatus?: number; issueBody?: string; tokenStatus?: number } = {}) {
  const calls = { tokens: [] as { auth: string }[], issues: [] as { auth: string; body: any; url: string }[] };
  const fake = (async (url: string, init: RequestInit) => {
    const auth = String((init.headers as Record<string, string>).Authorization);
    if (url.includes("/access_tokens")) {
      calls.tokens.push({ auth });
      if (options.tokenStatus) return new Response("bad credentials", { status: options.tokenStatus });
      return Response.json({ token: `ghs_${calls.tokens.length}`, expires_at: new Date(Date.UTC(2026, 11, 10, 15, 0, 0) + 3600_000).toISOString() }, { status: 201 });
    }
    calls.issues.push({ auth, body: JSON.parse(String(init.body)), url });
    if (options.issueStatus) return new Response(options.issueBody ?? "no", { status: options.issueStatus });
    return Response.json({ number: 500 + calls.issues.length, html_url: `https://github.com/mrlevine-org/open-monorepo/issues/${500 + calls.issues.length}` }, { status: 201 });
  }) as unknown as typeof fetch;
  return { fetch: fake, calls };
}

const NOW = Date.UTC(2026, 11, 10, 15, 0, 0);
const base = { appId: "12345", installationId: "678", privateKey: pkcs1, repo: "mrlevine-org/open-monorepo", now: () => NOW };

test("files an issue in the repo with the owner's words exactly as given", async () => {
  const { fetch, calls } = fakeGitHub();
  const words = "Make the title bigger\n\n  and <b>blue</b> — please!  ";
  const filed = await createIssueFiler({ ...base, fetch }).file({ title: "Request for potato", body: words, labels: ["request", "site:potato"] });
  assert.deepEqual(filed, { number: 501, url: "https://github.com/mrlevine-org/open-monorepo/issues/501" });
  assert.equal(calls.issues[0].url, "https://api.github.com/repos/mrlevine-org/open-monorepo/issues");
  assert.deepEqual(calls.issues[0].body, { title: "Request for potato", body: words, labels: ["request", "site:potato"] });
  assert.equal(calls.issues[0].auth, "Bearer ghs_1");
});

for (const [name, privateKey] of [["PKCS#1 (what GitHub gives)", pkcs1], ["PKCS#8", pkcs8]] as const) {
  test(`signs in with a JWT GitHub can verify: ${name}`, async () => {
    const { fetch, calls } = fakeGitHub();
    await createIssueFiler({ ...base, privateKey, fetch }).file({ title: "t", body: "b" });
    const [head, claims, signature] = calls.tokens[0].auth.replace("Bearer ", "").split(".");
    const verify = createVerify("RSA-SHA256").update(`${head}.${claims}`);
    assert.ok(verify.verify(publicKey, Buffer.from(signature, "base64url")), "signature checks out");
    assert.deepEqual(JSON.parse(Buffer.from(head, "base64url").toString()), { alg: "RS256", typ: "JWT" });
    const { iat, exp, iss } = JSON.parse(Buffer.from(claims, "base64url").toString());
    assert.equal(iss, "12345");
    assert.equal(iat, NOW / 1000 - 60, "starts a minute early for clock drift");
    assert.ok(exp - NOW / 1000 <= 600, "GitHub allows 10 minutes at most");
  });
}

test("one installation token serves many issues, and a new one is made a minute before it expires", async () => {
  const { fetch, calls } = fakeGitHub();
  let time = NOW;
  const filer = createIssueFiler({ ...base, fetch, now: () => time });
  await filer.file({ title: "a", body: "a" });
  await filer.file({ title: "b", body: "b" });
  assert.equal(calls.tokens.length, 1);
  time += 3_600_000 - 90_000; // 90 seconds before it expires
  await filer.file({ title: "c", body: "c" });
  assert.equal(calls.tokens.length, 1);
  time += 40_000; // inside the last minute
  await filer.file({ title: "d", body: "d" });
  assert.equal(calls.tokens.length, 2);
  assert.equal(calls.issues.at(-1)!.auth, "Bearer ghs_2");
});

test("rate limits, 5xx and network errors are retryable; other refusals are not", async () => {
  for (const [status, body, retryable] of [[429, "slow down", true], [403, "API rate limit exceeded", true], [502, "bad gateway", true], [403, "Resource not accessible", false], [422, "Validation Failed", false]] as const) {
    const { fetch } = fakeGitHub({ issueStatus: status, issueBody: body });
    await assert.rejects(createIssueFiler({ ...base, fetch }).file({ title: "t", body: "b" }), (e: GitHubError) => e instanceof GitHubError && e.retryable === retryable, `${status} ${body}`);
  }
  const down = (async () => Promise.reject(new TypeError("fetch failed"))) as unknown as typeof fetch;
  await assert.rejects(createIssueFiler({ ...base, fetch: down }).file({ title: "t", body: "b" }), (e: GitHubError) => e.retryable);
});

test("an error says why GitHub refused and never contains what the owner asked for", async () => {
  const { fetch } = fakeGitHub({ issueStatus: 422, issueBody: '{"message":"Validation Failed"}' });
  await assert.rejects(createIssueFiler({ ...base, fetch }).file({ title: "t", body: "my secret request" }), (e: GitHubError) => {
    assert.match(e.message, /422.*Validation Failed/);
    assert.doesNotMatch(e.message, /secret request/);
    return true;
  });
});

test("a failed token request is a GitHubError, and the next issue tries again", async () => {
  const bad = fakeGitHub({ tokenStatus: 401 });
  const filer = createIssueFiler({ ...base, fetch: bad.fetch });
  await assert.rejects(filer.file({ title: "t", body: "b" }), (e: GitHubError) => e instanceof GitHubError && !e.retryable && /401/.test(e.message));
  await assert.rejects(filer.file({ title: "t", body: "b" }), GitHubError);
  assert.equal(bad.calls.tokens.length, 2);
});

test("the App labels an issue with its installation token", async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    if (url.endsWith("/access_tokens")) return Response.json({ token: "ghs_x", expires_at: new Date(Date.now() + 3600_000).toISOString() });
    return Response.json([{ name: "approved" }]);
  }) as typeof globalThis.fetch;
  await createIssueFiler({ ...base, fetch }).label(500, "approved");
  const labelCall = calls.at(-1)!;
  assert.equal(labelCall.url, "https://api.github.com/repos/mrlevine-org/open-monorepo/issues/500/labels");
  assert.equal(labelCall.init.body, JSON.stringify({ labels: ["approved"] }));
  assert.equal((labelCall.init.headers as Record<string, string>).Authorization, "Bearer ghs_x");
});

test("the App comments on an issue with its installation token", async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    if (url.endsWith("/access_tokens")) return Response.json({ token: "ghs_x", expires_at: new Date(Date.now() + 3600_000).toISOString() });
    return Response.json({ id: 1 });
  }) as typeof globalThis.fetch;
  await createIssueFiler({ ...base, fetch }).comment(500, "Make the heading bigger");
  const call = calls.at(-1)!;
  assert.equal(call.url, "https://api.github.com/repos/mrlevine-org/open-monorepo/issues/500/comments");
  assert.equal(call.init.body, JSON.stringify({ body: "Make the heading bigger" }));
  assert.equal((call.init.headers as Record<string, string>).Authorization, "Bearer ghs_x");
});
