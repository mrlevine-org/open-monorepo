import assert from "node:assert/strict";
import { test } from "node:test";
import worker from "../src/index.ts";

const get = (path: string) => worker.fetch(new Request(`https://heyyy.website${path}`));

test("the home page is HTML with the basics a screen reader needs", async () => {
  const response = await get("/");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html/);
  const html = await response.text();
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<title>[^<]+<\/title>/);
  assert.match(html, /<main>/);
  assert.equal(html.match(/<h1>/g)?.length, 1);
});

test("any other path is not found", async () => {
  assert.equal((await get("/nope")).status, 404);
});
