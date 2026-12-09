import assert from "node:assert/strict";
import { test } from "node:test";
import { publishFolder, sourceKey } from "../src/folder-publish.ts";
import { liveKey, parseLive, versionKey } from "../src/publish.ts";
import { memoryStore, streamOf } from "./fakes.ts";

const folder = {
  files: [{ path: "index.html", size: 0 }, { path: "binary/index.html", size: 0 }],
  read: async (path: string) => streamOf(`${path} body`),
};
const at = new Date("2026-12-09T20:00:00Z");

test("a site folder goes live under a new version, marked as the monorepo's", async () => {
  const { store, objects } = memoryStore();
  const published = await publishFolder(store, folder, "library", "abc1234def", at);
  assert.equal(published.files, 2);
  assert.equal(objects.get(versionKey("library", published.version, "binary/index.html"))?.text, "binary/index.html body");
  assert.equal(parseLive(objects.get(liveKey("library"))!.text)?.version, published.version);
  assert.match(objects.get(sourceKey("library"))!.text, /"source":"monorepo"/);
});

test("publishing again replaces the old version", async () => {
  const { store, objects } = memoryStore();
  const first = await publishFolder(store, folder, "library", "aaaaaaa1", at);
  await publishFolder(store, folder, "library", "bbbbbbb2", new Date("2026-12-10T20:00:00Z"));
  assert.ok(![...objects.keys()].some((key) => key.startsWith(`library/${first.version}/`)));
});

test("never replaces a site made in heyyy itself", async () => {
  const { store, objects } = memoryStore();
  await store.put(liveKey("potato"), '{"version":"1-abc"}', 18, "application/json");
  await assert.rejects(publishFolder(store, folder, "potato", "abc1234", at), /already a site made in heyyy/);
  assert.equal(objects.has(sourceKey("potato")), false);
});

test("refuses a name that can't be a subdomain", async () => {
  const { store } = memoryStore();
  for (const name of ["www", "Library", "a", "-x", "has_underscore"]) {
    await assert.rejects(publishFolder(store, folder, name, "abc1234", at), /can't be a site's name/, name);
  }
});
