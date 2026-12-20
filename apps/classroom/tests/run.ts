// Checks the Worker's routes. No Cloudflare, no Google, no network.
//   npm test --workspace apps/classroom
import assert from "node:assert/strict";
import worker from "../src/index.ts";

const call = (path: string, method = "GET", env = {} as Env) =>
  worker.fetch(new Request(`https://www.mrlevine.com${path}`, { method }), env);

let res = await call("/api/health");
assert.equal(res.status, 200);
assert.equal(await res.text(), "ok");
assert.equal(res.headers.get("cache-control"), "no-store");

res = await call("/api/health", "HEAD");
assert.equal(res.status, 200);

assert.equal((await call("/api/health", "POST")).status, 404);
assert.equal((await call("/api/nothing-here")).status, 404);

// Without its secrets, sign-in answers 503 instead of failing somewhere inside.
assert.equal((await call("/api/auth/sign-in/social", "POST")).status, 503);
assert.equal((await call("/api/auth/sign-in/social", "POST", { BETTER_AUTH_SECRET: "x" } as Env)).status, 503);


console.log("classroom worker: all checks passed");
