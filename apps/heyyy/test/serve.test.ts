import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import worker, { builder } from "../src/index.ts";
import { redirectFor, siteName, videoRedirect } from "../src/serve.ts";
import { memoryStore, testEnv } from "./fakes.ts";

const realFiles = builder.files;
afterEach(() => {
  builder.files = realFiles;
});

// potato's live version, as #76 stores it.
async function potato(extra: Record<string, string> = {}) {
  const { store } = memoryStore();
  const put = (path: string, text: string, type: string) => store.put(`potato/v1/${path}`, text, text.length, type);
  await store.put("potato/live.json", JSON.stringify({ version: "v1", commit: "abc", publishedAt: "", files: 3 }), 0, "application/json");
  await put("index.html", "<h1>Potato</h1>", "text/html; charset=utf-8");
  await put("about/index.html", "<h1>About</h1>", "text/html; charset=utf-8");
  await put("css/site.css", "body{}", "text/css; charset=utf-8");
  for (const [path, text] of Object.entries(extra)) await put(path, text, "text/html; charset=utf-8");
  // Ready to swap in an older version, to check old files never leak.
  await store.put("potato/v0/secret.html", "old", 3, "text/html; charset=utf-8");
  builder.files = () => store;
  const env = testEnv();
  return (path: string, init: RequestInit = {}, host = "potato.heyyy.website") => worker.fetch(new Request(`https://${host}${path}`, init), env);
}

test("only one-level names under heyyy.website are sites", () => {
  assert.equal(siteName("potato.heyyy.website"), "potato");
  assert.equal(siteName("heyyy.website"), null);
  assert.equal(siteName("a.b.heyyy.website"), null);
  assert.equal(siteName("potato.heyyy.website.evil.com"), null);
  assert.equal(siteName("Potato_.heyyy.website"), null);
  // Mr. Levine's own domains (#355): exactly these two hosts, nothing that merely ends in them.
  assert.equal(siteName("library.mrlevine.com"), null);
  assert.equal(siteName("www.mrlevine.com"), "mrlevine");
  assert.equal(siteName("mrlevine.com"), null);
  assert.equal(siteName("evil.mrlevine.com"), null);
  assert.equal(siteName("www.mrlevine.com.evil.com"), null);
  assert.equal(siteName("www.mrslevine.com"), "mrslevine");
  assert.equal(siteName("mrslevine.com"), null);
  assert.equal(siteName("evil.mrslevine.com"), null);
  assert.equal(siteName("www.3sweetcrumbs.com"), "3sweetcrumbs");
  assert.equal(siteName("3sweetcrumbs.com"), null);
  assert.equal(siteName("evil.3sweetcrumbs.com"), null);
  assert.equal(siteName("www.3sweetcrumbs.com.evil.com"), null);
  assert.equal(siteName("mrlevine.org"), "mrlevine-org");
  assert.equal(siteName("evil.mrlevine.org"), null);
  assert.equal(siteName("mrlevine.org.evil.com"), null);
});

test("a site's home page comes from its live version", async () => {
  const visit = await potato();
  const response = await visit("/");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "text/html; charset=utf-8");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(await response.text(), "<h1>Potato</h1>");
});

test("pretty URLs: /about/ is about/index.html, and /about moves to /about/", async () => {
  const visit = await potato();
  assert.equal(await (await visit("/about/")).text(), "<h1>About</h1>");
  const moved = await visit("/about?x=1");
  assert.equal(moved.status, 301);
  assert.equal(moved.headers.get("location"), "https://potato.heyyy.website/about/?x=1");
});

test("files keep their type and can be cached a little", async () => {
  const visit = await potato();
  const response = await visit("/css/site.css");
  assert.equal(response.headers.get("content-type"), "text/css; charset=utf-8");
  assert.equal(response.headers.get("cache-control"), "public, max-age=300");
});

test("a page is kept 5 minutes on a site's own domain, but checks back on its heyyy address and when it's missing (#1001)", async () => {
  const { store } = memoryStore();
  builder.files = () => store;
  await store.put("mrlevine/live.json", JSON.stringify({ version: "v1", commit: "a", publishedAt: "", files: 3 }), 0, "application/json");
  const styles = `assets/css/stylesheet.${"a1".repeat(32)}.css`;
  for (const [path, type] of [["index.html", "text/html; charset=utf-8"], ["404.html", "text/html; charset=utf-8"], [styles, "text/css"]]) await store.put(`mrlevine/v1/${path}`, "x", 1, type);
  const env = testEnv();
  const cache = async (host: string, path: string) => (await worker.fetch(new Request(`https://${host}/${path}`), env)).headers.get("cache-control");
  assert.equal(await cache("www.mrlevine.com", ""), "public, max-age=300");
  assert.equal(await cache("www.mrlevine.com", "nope"), "public, max-age=0, must-revalidate");
  assert.equal(await cache("www.mrlevine.com", styles), "public, max-age=31536000, immutable");
  assert.equal(await cache("mrlevine.heyyy.website", ""), "public, max-age=0, must-revalidate");
});

test("a missing page uses the site's own 404.html when it has one", async () => {
  const plain = await potato();
  assert.equal((await plain("/nope")).status, 404);
  const themed = await potato({ "404.html": "<h1>Lost?</h1>" });
  const response = await themed("/nope");
  assert.equal(response.status, 404);
  assert.equal(await response.text(), "<h1>Lost?</h1>");
});

test("only the live version is reachable, and paths can't climb out of it", async () => {
  const visit = await potato();
  assert.equal((await visit("/../v0/secret.html")).status, 404);
  assert.equal((await visit("/%2e%2e/v0/secret.html")).status, 404);
  assert.equal((await visit("/%E0%A4%A")).status, 404);
});

test("an address with no site says so", async () => {
  const visit = await potato();
  const response = await visit("/", {}, "nobody.heyyy.website");
  assert.equal(response.status, 404);
  assert.match(await response.text(), /no site at this address yet/);
});

test("sites are read-only, and a repeat visit can reuse what the browser has", async () => {
  const visit = await potato();
  assert.equal((await visit("/", { method: "POST" })).status, 405);
  const first = await visit("/");
  const again = await visit("/", { headers: { "if-none-match": first.headers.get("etag")! } });
  assert.equal(again.status, 304);
});

test("www.heyyy.website goes to heyyy itself", async () => {
  const visit = await potato();
  const response = await visit("/pricing", {}, "www.heyyy.website");
  assert.equal(response.status, 301);
  assert.equal(response.headers.get("location"), "https://heyyy.website/pricing");
});

test("a site's heyyy address shows its waiting change; its own domain keeps showing the live site", async () => {
  const { store } = memoryStore();
  builder.files = () => store;
  await store.put("potato/live.json", JSON.stringify({ version: "v1", commit: "a", publishedAt: "", files: 1 }), 0, "application/json");
  await store.put("potato/v1/index.html", "<h1>Live</h1>", 13, "text/html; charset=utf-8");
  await store.put("potato/preview.json", JSON.stringify({ version: "p1", commit: "b", publishedAt: "", files: 1 }), 0, "application/json");
  await store.put("potato/p1/index.html", "<h1>Waiting</h1>", 16, "text/html; charset=utf-8");
  const env = testEnv();
  const at = (host: string) => worker.fetch(new Request(`https://${host}/`), env);
  const preview = await at("potato.heyyy.website");
  assert.equal(await preview.text(), "<h1>Waiting</h1>");
  assert.equal(preview.headers.get("x-robots-tag"), "noindex, nofollow");
  assert.equal(preview.headers.get("cache-control"), "no-store");
  // With nothing waiting, the same address shows the live site, as before.
  await store.delete(["potato/preview.json"]);
  const plain = await at("potato.heyyy.website");
  assert.equal(await plain.text(), "<h1>Live</h1>");
  assert.equal(plain.headers.get("x-robots-tag"), null);
});

test("the bare mrlevine.com goes to www with its path and query kept (#683)", () => {
  assert.equal(redirectFor(new URL("https://mrlevine.com/courses/computer-science-principles/?a=1")), "https://www.mrlevine.com/courses/computer-science-principles/?a=1");
  for (const host of ["www.mrlevine.com", "evil.mrlevine.com", "mrlevine.com.evil.com"]) assert.equal(redirectFor(new URL(`https://${host}/`)), null, host);
});

test("the bare mrslevine.com goes to www with its path and query kept, and no other host redirects", () => {
  assert.equal(redirectFor(new URL("https://mrslevine.com/kindergarten/recess/?a=1")), "https://www.mrslevine.com/kindergarten/recess/?a=1");
  assert.equal(redirectFor(new URL("https://mrslevine.com/")), "https://www.mrslevine.com/");
  for (const host of ["www.mrslevine.com", "heyyy.website", "potato.heyyy.website", "evil.mrslevine.com", "mrslevine.com.evil.com"]) {
    assert.equal(redirectFor(new URL(`https://${host}/`)), null, host);
  }
});

test("the bare 3sweetcrumbs.com goes to www with its path and query kept", () => {
  assert.equal(redirectFor(new URL("https://3sweetcrumbs.com/sourdough/?a=1")), "https://www.3sweetcrumbs.com/sourdough/?a=1");
  assert.equal(redirectFor(new URL("https://www.3sweetcrumbs.com/")), null);
});

test("old /videos/ links on mrlevine go to the media bucket, and nothing else does (#644)", async () => {
  const to = (path: string, site = "mrlevine") => videoRedirect(site, new URL(`https://www.mrlevine.com${path}`));
  for (const ext of ["mp4", "vtt", "jpg"]) assert.equal(to(`/videos/introduction-to-sprites.${ext}`), `https://media.mrlevine.com/videos/introduction-to-sprites.${ext}`);
  assert.equal(to("/videos/Binary.MP4"), "https://media.mrlevine.com/videos/Binary.mp4");
  for (const path of ["/videos/", "/videos/x.exe", "/videos/../secret.mp4", "/videos/a/b.mp4", "/images/x.mp4", "/videos"]) assert.equal(to(path), null, path);
  assert.equal(to("/videos/binary.mp4", "potato"), null);
  // Through the worker: mrlevine's address redirects (a missing file would otherwise be a 404); potato's doesn't.
  const { store } = memoryStore();
  await store.put("mrlevine/live.json", JSON.stringify({ version: "v1", commit: "abc", publishedAt: "", files: 1 }), 0, "application/json");
  await store.put("mrlevine/v1/index.html", "<h1>Mr. Levine</h1>", 19, "text/html; charset=utf-8");
  builder.files = () => store;
  const get = (host: string, path: string) => worker.fetch(new Request(`https://${host}${path}`, { redirect: "manual" }), testEnv());
  const moved = await get("mrlevine.heyyy.website", "/videos/binary.mp4");
  assert.equal(moved.status, 301);
  assert.equal(moved.headers.get("location"), "https://media.mrlevine.com/videos/binary.mp4");
  assert.equal((await get("potato.heyyy.website", "/videos/binary.mp4")).status, 404);
});
