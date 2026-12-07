import { test } from "node:test";
import assert from "node:assert/strict";
import { accessToken, type CanvasSource, ConnectionBroken, findCanvas } from "../src/canvas.ts";
import { decrypt, encrypt } from "../src/crypto.ts";
import { database } from "./support/db.ts";

// Made-up rows, key and Canvas answers only: never a real person's data, and nothing calls Canvas.
const KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));
const SECRETS = { clientSecret: "made-up-secret", connectionsKey: KEY };
const NOW = new Date("2026-12-07T13:00:00Z");

async function canvasPerson(expiresAt: string | null, refresh: string | null = "refresh-1") {
  const sealed = await encrypt(KEY, "access-1");
  const refreshSealed = refresh && (await encrypt(KEY, refresh));
  const db = database(
    `INSERT INTO people (id) VALUES ('p1');
     INSERT INTO sources (personId, kind, domain, accessToken, refreshToken, expiresAt) VALUES
       ('p1', 'canvas', 'school.example', '${sealed}', ${refreshSealed ? `'${refreshSealed}'` : "NULL"}, ${expiresAt ? `'${expiresAt}'` : "NULL"});`,
  );
  return { db, source: (await findCanvas(db, "p1")) as CanvasSource };
}

// A stand-in for Canvas's token endpoint: records each request, answers with `status` and `body`.
function canvas(status: number, body: string) {
  const calls: { url: string; form: URLSearchParams }[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    calls.push({ url, form: new URLSearchParams(String(init.body)) });
    return new Response(body, { status });
  }) as unknown as typeof fetch;
  return { calls, fetcher };
}

test("encrypt and decrypt round-trip; another key can't open it", async () => {
  const sealed = await encrypt(KEY, "a token");
  assert.match(sealed, /^v1:/);
  assert.equal(await decrypt(KEY, sealed), "a token");
  await assert.rejects(decrypt(btoa(String.fromCharCode(...new Uint8Array(32).fill(8))), sealed));
});

test("a token with time left is used as saved: Canvas isn't called", async () => {
  const { db, source } = await canvasPerson("2026-12-07T13:30:00Z");
  const { calls, fetcher } = canvas(500, "");
  assert.equal(await accessToken(db, source, SECRETS, NOW, fetcher), "access-1");
  assert.equal(calls.length, 0);
});

test("a token about to run out is refreshed, and the new one saved, encrypted, with its expiry", async () => {
  const { db, source } = await canvasPerson("2026-12-07T13:00:30Z");
  const { calls, fetcher } = canvas(200, JSON.stringify({ access_token: "access-2", expires_in: 3600 }));
  assert.equal(await accessToken(db, source, SECRETS, NOW, fetcher), "access-2");
  assert.equal(calls[0].url, "https://school.example/login/oauth2/token");
  assert.deepEqual(Object.fromEntries(calls[0].form), {
    grant_type: "refresh_token",
    client_id: "170000000002366",
    client_secret: "made-up-secret",
    redirect_uri: "https://app.mytextmate.com",
    refresh_token: "refresh-1",
  });
  const saved = (await findCanvas(db, "p1")) as CanvasSource;
  assert.equal(await decrypt(KEY, saved.accessToken), "access-2");
  assert.equal(saved.expiresAt, "2026-12-07T14:00:00.000Z");
});

test("a refused login is a broken connection; anything else is a plain error, tried again next pull", async () => {
  const expired = "2026-12-07T12:00:00Z";
  for (const [status, body, broken] of [
    [400, '{"error":"invalid_grant"}', true],
    [401, '{"error":"invalid_client"}', true],
    [400, '{"error":"invalid_request"}', false], // our bug: never text every student to reconnect
    [503, "down", false],
  ] as const) {
    const { db, source } = await canvasPerson(expired);
    const error = await accessToken(db, source, SECRETS, NOW, canvas(status, body).fetcher).catch((e: unknown) => e);
    assert.equal(error instanceof ConnectionBroken, broken, `${status} ${body}`);
    assert.ok(error instanceof Error);
  }
});

test("an expired token with no refresh token is an error", async () => {
  const { db, source } = await canvasPerson("2026-12-07T12:00:00Z", null);
  await assert.rejects(accessToken(db, source, SECRETS, NOW, canvas(200, "{}").fetcher), /no refresh token/);
});
