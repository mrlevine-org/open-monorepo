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

test("every page links the privacy policy and terms", async () => {
  const html = await (await get("/")).text();
  assert.match(html, /<footer class="foot"><a href="https:\/\/mrlevine\.org\/privacy\/">Privacy<\/a> · <a href="https:\/\/mrlevine\.org\/terms\/">Terms<\/a><\/footer>/);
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

test("every page has heyyy's header, a wordmark link home, and its colors", async () => {
  const html = await (await get("/")).text();
  assert.match(html, /<header class="top"><a class="wordmark" href="\/">heyyy<\/a><\/header>\n<main>/);
  assert.match(html, /--coral: #C2410C;/);
  assert.match(html, /--cream: #FFF8F0;/);
  assert.match(html, /font-family: ui-rounded/);
  assert.match(html, /<h1>Hey! Let's make your website\.<\/h1>/);
});

// WCAG 2.1 contrast ratio between two hex colors.
function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}

test("heyyy's color pairs meet WCAG 2.1 AA for normal text", async () => {
  const html = await (await get("/")).text();
  const color = (name: string) => html.match(new RegExp(`--${name}: (#[0-9A-F]{6});`))![1];
  const [coral, cream, ink, muted, card] = ["coral", "cream", "ink", "muted", "card"].map(color);
  for (const [fg, bg] of [[coral, cream], ["#FFFFFF", coral], [ink, cream], [muted, cream], [coral, card], [ink, card]]) {
    assert.ok(contrast(fg, bg) >= 4.5, `${fg} on ${bg} is ${contrast(fg, bg).toFixed(2)}:1`);
  }
});

test("heyyy.website/theme tells Go where the theme's code is, and sends people to it", async () => {
  const env = testEnv();
  for (const path of ["/theme?go-get=1", "/theme/layouts?go-get=1"]) {
    const response = await worker.fetch(new Request(`https://heyyy.website${path}`), env);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /<meta name="go-import" content="heyyy\.website\/theme git https:\/\/github\.com\/mrlevine-org\/heyyy-theme">/);
  }
  const person = await worker.fetch(new Request("https://heyyy.website/theme"), env);
  assert.equal(person.status, 302);
  assert.equal(person.headers.get("location"), "https://github.com/mrlevine-org/heyyy-theme");
});
