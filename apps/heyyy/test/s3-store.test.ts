import assert from "node:assert/strict";
import { test } from "node:test";
import { s3Store } from "../src/s3-store.ts";
import { streamOf } from "./fakes.ts";

const BASE = "https://acct.r2.cloudflarestorage.com/heyyy-sites";

// A tiny S3 bucket: PUT, GET, DELETE by key, and ListObjectsV2 two keys a page.
function fakeBucket() {
  const objects = new Map<string, { text: string; type: string }>();
  const calls: string[] = [];
  const fetch = async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    const parsed = new URL(url);
    calls.push(`${method} ${parsed.pathname}${parsed.search}`);
    const key = decodeURIComponent(parsed.pathname.replace("/heyyy-sites/", ""));
    if (parsed.searchParams.get("list-type") === "2") {
      const prefix = parsed.searchParams.get("prefix") ?? "";
      const all = [...objects.keys()].filter((k) => k.startsWith(prefix)).sort();
      const start = Number(parsed.searchParams.get("continuation-token") ?? 0);
      const page = all.slice(start, start + 2);
      const more = start + 2 < all.length;
      const xml = `<ListBucketResult>${page.map((k) => `<Contents><Key>${k.replace(/&/g, "&amp;")}</Key></Contents>`).join("")}<IsTruncated>${more}</IsTruncated>${more ? `<NextContinuationToken>${start + 2}</NextContinuationToken>` : ""}</ListBucketResult>`;
      return new Response(xml);
    }
    if (method === "PUT") {
      objects.set(key, { text: await new Response(init.body as BodyInit).text(), type: new Headers(init.headers).get("content-type") ?? "" });
      return new Response(null);
    }
    if (method === "DELETE") return objects.delete(key), new Response(null, { status: 204 });
    const object = objects.get(key);
    return object ? new Response(object.text) : new Response("NoSuchKey", { status: 404 });
  };
  return { objects, calls, store: s3Store(fetch, BASE) };
}

test("puts strings and streams with their content type, and reads them back", async () => {
  const { store, objects } = fakeBucket();
  await store.put("library/live.json", "{}", 2, "application/json");
  const { body, size } = streamOf("<h1>Binary</h1>");
  await store.put("library/v1/binary/index.html", body, size, "text/html; charset=utf-8");
  assert.equal(objects.get("library/v1/binary/index.html")?.text, "<h1>Binary</h1>");
  assert.equal(objects.get("library/v1/binary/index.html")?.type, "text/html; charset=utf-8");
  assert.equal(await store.getText("library/live.json"), "{}");
  assert.equal(await store.getText("library/missing.json"), null);
});

test("lists every key under a prefix across pages, then deletes them", async () => {
  const { store, objects } = fakeBucket();
  for (const key of ["a/v1/1", "a/v1/2", "a/v1/3 & more", "a/v2/1", "b/v1/1"]) objects.set(key, { text: "x", type: "" });
  const keys = await store.list("a/v1/");
  assert.deepEqual(keys, ["a/v1/1", "a/v1/2", "a/v1/3 & more"]);
  await store.delete(keys);
  assert.deepEqual([...objects.keys()].sort(), ["a/v2/1", "b/v1/1"]);
});

test("encodes each part of a key, keeping its slashes", async () => {
  const { store, calls } = fakeBucket();
  await store.put("site/v1/a page.html", "x", 1, "text/html");
  assert.equal(calls[0], "PUT /heyyy-sites/site/v1/a%20page.html");
});

test("a failed request says what failed", async () => {
  const store = s3Store(async () => new Response("AccessDenied", { status: 403 }), BASE);
  await assert.rejects(store.put("x/live.json", "{}", 2, "application/json"), /R2 put x\/live.json failed: 403 AccessDenied/);
});
