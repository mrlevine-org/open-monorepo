// Checks the Worker's routes and plays, on a throwaway local D1. No Cloudflare account, no Google, no network.
//   npm test --workspace apps/classroom
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getPlatformProxy } from "wrangler";
import worker from "../src/index.ts";
import { checkPlay, GAP_MS, NEXT_WORD_GAP_MS, readLevels, savePlay } from "../src/plays.ts";
import { findWords, MOST, privateCheck } from "../src/private.ts";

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
assert.equal(typeof checkPlay({ game: "made-up", level: "lists", score: 1, answers: 3 }), "string", "not a game");
const word = { game: "next-word", level: "little-context", score: 350, answers: 7, grade: null, good: null };
assert.deepEqual(checkPlay(word), word);
assert.deepEqual(checkPlay({ ...word, score: 700 }), { ...word, score: 700 }, "7 top words");
assert.equal(typeof checkPlay({ ...word, score: 701 }), "string", "over 100 an answer");
assert.equal(typeof checkPlay({ ...word, answers: 8 }), "string", "a play is 7 sentences");
assert.deepEqual(checkPlay({ ...word, score: 100, answers: 1 }), { ...word, score: 100, answers: 1 }, "ended early");
assert.equal(typeof checkPlay({ ...word, score: 101, answers: 1 }), "string");
const play = { game: "list-tracer", level: "lists", score: 7, answers: 9, grade: null, good: null };
assert.deepEqual(checkPlay({ ...play, extra: "ignored" }), play);

// Grades (ADR 0011): a whole number up to 100, with whether the play was good.
assert.deepEqual(checkPlay({ ...play, grade: 70, good: true }), { ...play, grade: 70, good: true });
for (const bad of [{ grade: 101, good: true }, { grade: -1, good: true }, { grade: 70.5, good: true }, { grade: 70 }, { good: true }, { grade: 70, good: 1 }])
  assert.equal(typeof checkPlay({ game: "list-tracer", level: "lists", score: 7, answers: 9, ...bad }), "string", JSON.stringify(bad));

const t = 1_800_000_000_000;
assert.equal(await savePlay(db, "p1", play, t), true);
assert.equal(await savePlay(db, "p1", { ...play, score: 9 }, t + GAP_MS - 1), false, "one play a level every 2 minutes");
assert.equal(await savePlay(db, "p1", { ...play, level: "loops", score: 2, answers: 9 }, t + 1), true, "another level can be played now");
assert.equal(await savePlay(db, "p1", { ...play, score: 3, answers: 8 }, t + GAP_MS + 1), true);
assert.deepEqual(await readLevels(db, "p1", "list-tracer"), {
  lists: { plays: 2, best: 7, top: null, extra: 0, grade: null }, // from before grades
  loops: { plays: 1, best: null, top: null, extra: 0, grade: null },
});
assert.deepEqual(await readLevels(db, "p2", "list-tracer"), {});

// Next Word: a shorter gap.
assert.equal(await savePlay(db, "p1", { ...word, score: 40 }, t), true);
assert.equal(await savePlay(db, "p1", word, t + NEXT_WORD_GAP_MS - 1), false, "one play a level every 30 seconds");
assert.equal(await savePlay(db, "p1", { ...word, score: 90 }, t + NEXT_WORD_GAP_MS + 1), true);
assert.equal(await savePlay(db, "p1", { ...word, level: "lots-of-context", score: 5 }, t + 1), true);
assert.deepEqual(await readLevels(db, "p1", "next-word"), {
  "little-context": { plays: 2, best: 90, top: null, extra: 0, grade: null },
  "lots-of-context": { plays: 1, best: 5, top: null, extra: 0, grade: null },
});

// A level's grade: the best play, +10 for each other good play, up to 100.
await db.prepare("INSERT INTO users (id, name, email) VALUES ('p3', 'Graded Player', 'graded@example.com')").run();
let at = t;
const graded = async (grade: number, good: boolean) => {
  assert.equal(await savePlay(db, "p3", { ...word, grade, good }, (at += NEXT_WORD_GAP_MS + 1)), true);
  const { top, extra, grade: level } = (await readLevels(db, "p3", "next-word"))["little-context"];
  return [top, extra, level];
};
assert.deepEqual(await graded(70, true), [70, 0, 70]);
assert.deepEqual(await graded(65, true), [70, 1, 80]);
assert.deepEqual(await graded(40, false), [70, 1, 80], "a play under half right adds nothing");
assert.deepEqual(await graded(75, false), [75, 2, 95], "the best play needn't be good; the 2 good ones still add");
assert.deepEqual(await graded(75, true), [75, 2, 95], "of two best plays, the good one is the best");
assert.deepEqual(await graded(90, true), [90, 3, 100], "never over 100");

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

// The private check (ADR 0014): only Mr. Levine's GitHub account, and never which word it was. GitHub here is made up.
assert.deepEqual(findWords(["ask pat\n  EXAMPLE about it", "patexample k-420", "docket k-42."], ["Pat Example", "K-42"]), [0, 2]);
const asked: string[] = [];
const github = (async (url: string, init: RequestInit) => {
  asked.push(url);
  const who = new Headers(init.headers).get("authorization");
  if (who === "Bearer down") return new Response("", { status: 502 });
  return who === "Bearer his" ? Response.json({ id: 290538515, login: "renamed" }) : who === "Bearer other" ? Response.json({ id: 1, login: "mrlevine-com" }) : new Response("", { status: 401 });
}) as unknown as typeof fetch;
const ask = (token: string | null, body: string) =>
  privateCheck(new Request("https://www.mrlevine.com/api/private-check", { method: "POST", body, headers: token ? { authorization: `Bearer ${token}` } : {} }), db, github);
const texts = JSON.stringify({ texts: ["fine", "met Pat  Example"] });
assert.equal((await ask("his", texts)).status, 503, "an empty list never says fine");
await db.prepare("INSERT INTO private_words (word) VALUES ('pat example')").run();
assert.deepEqual(await ask("his", texts), { status: 200, body: { stop: [1] } });
assert.equal((await ask("other", texts)).status, 403, "the account's number decides, not its name");
assert.equal((await ask("bad", texts)).status, 403);
assert.equal((await ask("down", texts)).status, 503);
assert.equal((await ask("his", "{}")).status, 400);
assert.equal((await ask("his", "not json")).status, 400);
assert.equal((await ask("his", "x".repeat(MOST + 1))).status, 413);
assert.equal((await ask(null, texts)).status, 403);
assert.ok(asked.every((url) => url === "https://api.github.com/user"));
assert.equal((await call("/api/private-check", "GET")).status, 404);

await proxy.dispose();
rmSync(dir, { recursive: true, force: true });
console.log("classroom worker: all checks passed");
