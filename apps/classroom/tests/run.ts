// Checks the Worker's routes and plays, on a throwaway local D1. No Cloudflare account, no Google, no network.
//   npm test --workspace apps/classroom
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getPlatformProxy } from "wrangler";
import worker from "../src/index.ts";
import { checkPlay, GAP_MS, readLevels, savePlay } from "../src/plays.ts";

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

// Plays (ADR 0007), on a local D1 with every migration.
const dir = mkdtempSync(join(tmpdir(), "classroom-"));
const proxy = await getPlatformProxy<Env>({ persist: { path: dir } });
const db = proxy.env.DB;
for (const file of readdirSync("migrations").sort()) {
  const sql = readFileSync(join("migrations", file), "utf8").replace(/^--.*$/gm, "");
  for (const statement of sql.split(";").map((s) => s.trim()).filter(Boolean)) await db.prepare(statement).run();
}
await db.prepare("INSERT INTO users (id, name, email) VALUES ('p1', 'Test Player', 'player@example.com')").run();

assert.equal(typeof checkPlay(null), "string");
assert.equal(typeof checkPlay({ game: "list-tracer", level: "lists", score: 11, answers: 10 }), "string", "more right than answered");
assert.equal(typeof checkPlay({ game: "list-tracer", level: "lists", score: 10, answers: 61 }), "string", "too many answers for 2 minutes");
assert.equal(typeof checkPlay({ game: "list-tracer", level: "lists", score: 1.5, answers: 3 }), "string");
assert.equal(typeof checkPlay({ game: "List Tracer!", level: "lists", score: 1, answers: 3 }), "string");
const play = { game: "list-tracer", level: "lists", score: 7, answers: 9 };
assert.deepEqual(checkPlay({ ...play, extra: "ignored" }), play);

const t = 1_800_000_000_000;
assert.equal(await savePlay(db, "p1", play, t), true);
assert.equal(await savePlay(db, "p1", { ...play, score: 9 }, t + GAP_MS - 1), false, "one play a level every 2 minutes");
assert.equal(await savePlay(db, "p1", { ...play, level: "loops", score: 2, answers: 9 }, t + 1), true, "another level can be played now");
assert.equal(await savePlay(db, "p1", { ...play, score: 3, answers: 8 }, t + GAP_MS + 1), true);
assert.deepEqual(await readLevels(db, "p1", "list-tracer"), {
  lists: { plays: 2, best: 7 },
  loops: { plays: 1, best: null }, // 2 of 9 isn't half right, so it doesn't count
});
assert.deepEqual(await readLevels(db, "p2", "list-tracer"), {});

// The route: signed out reads nothing, can't save, and only the site may post.
// Only the database from the proxy: it also reads .dev.vars, which a run on Mr. Levine's Pi has and CI doesn't.
const env = { DB: db, BETTER_AUTH_SECRET: "a-test-secret-that-is-at-least-32-characters", GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" } as Env;
const send = (method: string, headers: Record<string, string> = {}, body?: unknown) =>
  worker.fetch(new Request("https://www.mrlevine.com/api/plays?game=list-tracer", { method, headers, body: body && JSON.stringify(body) }), env);
res = await send("GET");
assert.equal(res.status, 200);
assert.deepEqual(await res.json(), { player: null, levels: {} });
assert.equal(res.headers.get("cache-control"), "no-store");
assert.equal((await send("POST", { origin: "https://www.mrlevine.com" }, play)).status, 401);
assert.equal((await send("POST", { origin: "https://evil.example" }, play)).status, 403);
assert.equal((await send("POST", {}, play)).status, 403);
assert.equal((await send("PUT")).status, 404);

await proxy.dispose();
rmSync(dir, { recursive: true, force: true });
console.log("classroom worker: all checks passed");
