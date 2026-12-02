import assert from "node:assert/strict";
import { test } from "node:test";
import type { BuildBox, BuiltFile } from "../src/build.ts";
import { contentType, liveKey, publishSite } from "../src/publish.ts";
import { memoryStore, streamOf } from "./fakes.ts";

const FILES: BuiltFile[] = [
  { path: "index.html", size: 5 },
  { path: "css/site.css", size: 4 },
  { path: "sitemap.xml", size: 3 },
];

// A build container whose built files hold "<path> body".
function builtBox(): BuildBox {
  return {
    clone: async () => {},
    run: async () => ({ exitCode: 0, stdout: "", stderr: "" }),
    list: async () => FILES,
    read: async (path) => streamOf(`${path.replace("/workspace/public/", "")} body`),
  };
}

const at = (iso: string) => new Date(iso);

test("publishing stores every built file under a new version, then points live.json at it", async () => {
  const { store, objects } = memoryStore();

  const published = await publishSite(store, builtBox(), "potato", "abc1234def", FILES, at("2026-12-02T20:00:00Z"));

  const version = "1796241600000-abc1234";
  assert.deepEqual(published, { version, files: 3 });
  assert.equal(objects.get(`potato/${version}/index.html`)?.text, "index.html body");
  assert.equal(objects.get(`potato/${version}/index.html`)?.contentType, "text/html; charset=utf-8");
  assert.equal(objects.get(`potato/${version}/css/site.css`)?.contentType, "text/css; charset=utf-8");
  assert.deepEqual(JSON.parse(objects.get(liveKey("potato"))!.text), {
    version,
    commit: "abc1234def",
    publishedAt: "2026-12-02T20:00:00.000Z",
    files: 3,
  });
});

test("publishing again switches live.json, then deletes only the old version's files", async () => {
  const { store, objects } = memoryStore();
  await publishSite(store, builtBox(), "potato", "aaaaaaa", FILES, at("2026-12-02T20:00:00Z"));
  await publishSite(store, builtBox(), "other", "ccccccc", FILES, at("2026-12-02T20:00:00Z"));

  await publishSite(store, builtBox(), "potato", "bbbbbbb", FILES, at("2026-12-02T21:00:00Z"));

  const potato = [...objects.keys()].filter((key) => key.startsWith("potato/")).sort();
  assert.deepEqual(potato, [
    "potato/1796245200000-bbbbbbb/css/site.css",
    "potato/1796245200000-bbbbbbb/index.html",
    "potato/1796245200000-bbbbbbb/sitemap.xml",
    "potato/live.json",
  ]);
  assert.equal([...objects.keys()].filter((key) => key.startsWith("other/")).length, 4);
});

test("if an upload fails, live.json still points at the old version", async () => {
  const good = memoryStore();
  await publishSite(good.store, builtBox(), "potato", "aaaaaaa", FILES, at("2026-12-02T20:00:00Z"));
  const before = good.objects.get(liveKey("potato"))!.text;

  // Same objects, but uploads to the new version fail.
  const failing = memoryStore(/1796245200000/);
  for (const [key, value] of good.objects) await failing.store.put(key, value.text, value.text.length, value.contentType);

  await assert.rejects(publishSite(failing.store, builtBox(), "potato", "bbbbbbb", FILES, at("2026-12-02T21:00:00Z")));
  assert.equal(failing.objects.get(liveKey("potato"))!.text, before);
});

test("files get the right content type, and unknown ones download safely", () => {
  assert.equal(contentType("index.html"), "text/html; charset=utf-8");
  assert.equal(contentType("img/Photo.JPG"), "image/jpeg");
  assert.equal(contentType("fonts/a.woff2"), "font/woff2");
  assert.equal(contentType("weird.bin"), "application/octet-stream");
});
