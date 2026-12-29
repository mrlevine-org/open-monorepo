import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import worker, { builder } from "../src/index.ts";
import { memoryStore, testEnv } from "./fakes.ts";

const realFiles = builder.files;

function fakeCache() {
  const entries = new Map<string, { body: Uint8Array; contentType: string; cacheControl: string; etag: string | null }>();
  let reads = 0;
  let writes = 0;
  const cache = {
    async match(input: RequestInfo | URL) {
      reads++;
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const entry = entries.get(url);
      if (!entry) return undefined;
      const headers = new Headers({ "content-type": entry.contentType, "cache-control": entry.cacheControl });
      if (entry.etag !== null) headers.set("x-heyyy-etag", entry.etag);
      return new Response(entry.body.slice(), { headers });
    },
    async put(input: RequestInfo | URL, response: Response) {
      writes++;
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      entries.set(url, {
        body: new Uint8Array(await response.arrayBuffer()),
        contentType: response.headers.get("content-type") ?? "",
        cacheControl: response.headers.get("cache-control") ?? "",
        etag: response.headers.get("x-heyyy-etag"),
      });
    },
  };
  return { cache: cache as unknown as Cache, entries, reads: () => reads, writes: () => writes };
}

function useCache(cache: Cache) {
  const key = "caches";
  const had = Object.prototype.hasOwnProperty.call(globalThis, key);
  const old = (globalThis as Record<string, unknown>)[key];
  (globalThis as Record<string, unknown>)[key] = { default: cache };
  return () => {
    if (had) (globalThis as Record<string, unknown>)[key] = old;
    else delete (globalThis as Record<string, unknown>)[key];
  };
}

function context() {
  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil: (promise: Promise<unknown>) => pending.push(promise) } as unknown as ExecutionContext;
  return { ctx, done: () => Promise.all(pending) };
}

async function mrlevine(extra: Record<string, string> = {}) {
  const { store } = memoryStore();
  const put = (path: string, text: string, type: string) => store.put(`mrlevine/v1/${path}`, text, text.length, type);
  await store.put("mrlevine/live.json", JSON.stringify({ version: "v1", commit: "a", publishedAt: "", files: 4 }), 0, "application/json");
  await put("index.html", "<h1>Mr. Levine</h1>", "text/html; charset=utf-8");
  await put("css/site.css", "body{}", "text/css; charset=utf-8");
  await put("photo.jpg", "jpg", "image/jpeg");
  for (const [path, text] of Object.entries(extra)) await put(path, text, "text/html; charset=utf-8");

  const read: string[] = [];
  builder.files = () => ({
    async getText(key) {
      read.push(`text:${key}`);
      return store.getText(key);
    },
    async getFile(key) {
      read.push(`file:${key}`);
      return store.getFile(key);
    },
  });
  const env = testEnv();
  return {
    store,
    read,
    get: (path: string, init: RequestInit = {}, host = "www.mrlevine.com", ctx?: ExecutionContext) =>
      worker.fetch(new Request(`https://${host}${path}`, init), env, ctx),
  };
}

test("the second visit reads only live.json and gives the same page", async () => {
  const site = await mrlevine();
  const fake = fakeCache();
  const restore = useCache(fake.cache);
  try {
    const firstContext = context();
    const first = await site.get("/", {}, "www.mrlevine.com", firstContext.ctx);
    const firstBody = await first.text();
    await firstContext.done();

    const saved = fake.entries.get("https://files.heyyy.website/mrlevine/v1/index.html");
    assert.ok(saved);
    assert.equal(saved.cacheControl, "public, max-age=31536000, immutable");

    site.read.length = 0;
    const secondContext = context();
    const second = await site.get("/", {}, "www.mrlevine.com", secondContext.ctx);
    await secondContext.done();
    assert.deepEqual(site.read, ["text:mrlevine/live.json"]);
    assert.equal(second.status, first.status);
    assert.equal(second.headers.get("content-type"), first.headers.get("content-type"));
    assert.equal(second.headers.get("etag"), first.headers.get("etag"));
    assert.equal(second.headers.get("cache-control"), first.headers.get("cache-control"));
    assert.equal(second.headers.get("x-content-type-options"), first.headers.get("x-content-type-options"));
    assert.equal(await second.text(), firstBody);
  } finally {
    restore();
  }
});

test("a new live version shows its new page right away", async () => {
  const site = await mrlevine();
  const fake = fakeCache();
  const restore = useCache(fake.cache);
  try {
    const firstContext = context();
    assert.equal(await (await site.get("/", {}, "www.mrlevine.com", firstContext.ctx)).text(), "<h1>Mr. Levine</h1>");
    await firstContext.done();

    await site.store.put("mrlevine/v2/index.html", "<h1>New</h1>", 12, "text/html; charset=utf-8");
    await site.store.put("mrlevine/live.json", JSON.stringify({ version: "v2", commit: "b", publishedAt: "", files: 4 }), 0, "application/json");

    const secondContext = context();
    assert.equal(await (await site.get("/", {}, "www.mrlevine.com", secondContext.ctx)).text(), "<h1>New</h1>");
    await secondContext.done();
  } finally {
    restore();
  }
});

test("a heyyy address never touches the cache", async () => {
  const site = await mrlevine();
  const fake = fakeCache();
  const restore = useCache(fake.cache);
  try {
    const ctx = context();
    const response = await site.get("/", {}, "mrlevine.heyyy.website", ctx.ctx);
    assert.equal(await response.text(), "<h1>Mr. Levine</h1>");
    await ctx.done();
    assert.equal(fake.reads(), 0);
    assert.equal(fake.writes(), 0);
  } finally {
    restore();
  }
});

test("a photo and a missing page are never kept", async () => {
  const site = await mrlevine();
  const fake = fakeCache();
  const restore = useCache(fake.cache);
  try {
    const ctx = context();
    assert.equal((await site.get("/photo.jpg", {}, "www.mrlevine.com", ctx.ctx)).status, 200);
    assert.equal((await site.get("/missing.html", {}, "www.mrlevine.com", ctx.ctx)).status, 404);
    await ctx.done();
    assert.equal(fake.writes(), 0);
    assert.equal(fake.entries.size, 0);
  } finally {
    restore();
  }
});

test("If-None-Match gives 304 and HEAD gives no body from a kept copy", async () => {
  const site = await mrlevine();
  const fake = fakeCache();
  const restore = useCache(fake.cache);
  try {
    const firstContext = context();
    const first = await site.get("/", {}, "www.mrlevine.com", firstContext.ctx);
    const etag = first.headers.get("etag")!;
    await first.text();
    await firstContext.done();

    site.read.length = 0;
    const secondContext = context();
    const notModified = await site.get("/", { headers: { "if-none-match": etag } }, "www.mrlevine.com", secondContext.ctx);
    assert.equal(notModified.status, 304);
    assert.equal(notModified.headers.get("etag"), etag);
    await notModified.text();
    await secondContext.done();

    site.read.length = 0;
    const thirdContext = context();
    const head = await site.get("/", { method: "HEAD" }, "www.mrlevine.com", thirdContext.ctx);
    assert.equal(head.status, 200);
    assert.equal(await head.text(), "");
    await thirdContext.done();
    assert.deepEqual(site.read, ["text:mrlevine/live.json"]);
  } finally {
    restore();
  }
});

test("a cache that throws still gives the page", async () => {
  const site = await mrlevine();
  const broken = {
    match() {
      throw new Error("cache read failed");
    },
    put() {
      throw new Error("cache write failed");
    },
  } as unknown as Cache;
  const restore = useCache(broken);
  try {
    const ctx = context();
    const response = await site.get("/", {}, "www.mrlevine.com", ctx.ctx);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), "<h1>Mr. Levine</h1>");
    await ctx.done();
  } finally {
    restore();
  }
});

afterEach(() => {
  builder.files = realFiles;
});
