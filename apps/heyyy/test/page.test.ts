import assert from "node:assert/strict";
import { test } from "node:test";
import worker from "../src/index.ts";
import { testEnv } from "./fakes.ts";

const env = testEnv();
const get = (path: string, headers: Record<string, string> = {}) =>
  worker.fetch(new Request(`https://heyyy.website${path}`, { headers }), env);

function accessible(html: string) {
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<title>[^<]+<\/title>/);
  assert.match(html, /<main>/);
  assert.equal(html.match(/<h1>/g)?.length, 1);
}

test("the home page has what a screen reader needs", async () => {
  const response = await get("/");
  assert.equal(response.status, 200);
  const html = await response.text();
  accessible(html);
});

test("the old GitHub sign-in routes are gone", async () => {
  assert.equal((await get("/auth/login")).status, 404);
  assert.equal((await get("/auth/callback?code=abc&state=s1")).status, 404);
});

test("an http visit moves to https", async () => {
  const response = await worker.fetch(new Request("http://heyyy.website/?x=1"), env);
  assert.equal(response.status, 301);
  assert.equal(response.headers.get("location"), "https://heyyy.website/?x=1");
});

test("any other path is not found", async () => {
  assert.equal((await get("/nope")).status, 404);
});
