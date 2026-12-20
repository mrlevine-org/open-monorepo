// Checks the Worker's routes with plain Requests. No Cloudflare, no network.
//   npm test --workspace apps/classroom
import assert from "node:assert/strict";
import worker from "../src/index.ts";

const call = (path: string, method = "GET") => worker.fetch(new Request(`https://www.mrlevine.com${path}`, { method }));

let res = await call("/api/health");
assert.equal(res.status, 200);
assert.equal(await res.text(), "ok");
assert.equal(res.headers.get("cache-control"), "no-store");

res = await call("/api/health", "HEAD");
assert.equal(res.status, 200);
assert.equal(await res.text(), "");

res = await call("/api/health", "POST");
assert.equal(res.status, 404);

res = await call("/api/nothing-here");
assert.equal(res.status, 404);
assert.equal(res.headers.get("cache-control"), "no-store");

console.log("classroom worker: 4 checks passed");
