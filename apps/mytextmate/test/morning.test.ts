import { test } from "node:test";
import assert from "node:assert/strict";
import { BATCH, batches, PULL_RETRIES, summary, workOut } from "../src/morning.ts";
import { encrypt } from "../src/crypto.ts";
import type { BatchDb } from "../src/list.ts";
import { database } from "./support/db.ts";

// Made-up rows only: never a real person's data.
const NOW = new Date("2026-12-07T11:00:00Z"); // 6:00 AM Monday in New York
const SEND_TIME = new Date("2026-12-07T13:00:00Z"); // 8:00 AM, the default send time

const person = (id: string, optedOut = 0) => `INSERT INTO people (id, optedOut) VALUES ('${id}', ${optedOut});`;
const item = (id: string, personId: string, dateTime: string) =>
  `INSERT INTO items (id, personId, title, dateTime, createdAt) VALUES ('${id}', '${personId}', 'Quiz ${id}', '${dateTime}', '2026-12-01T00:00:00Z');`;

test("everyone due is queued, in batches of 50, and no one who opted out", async () => {
  const people = Array.from({ length: BATCH + 2 }, (_, i) => person(`p${String(i).padStart(3, "0")}`)).join("");
  const queued = await batches(database(people + person("gone", 1)), SEND_TIME);
  assert.deepEqual(queued.map((batch) => batch.personIds.length), [BATCH, 2]);
  assert.ok(queued.every((batch) => batch.now === SEND_TIME.toISOString()));
  assert.ok(!queued.flatMap((batch) => batch.personIds).includes("gone"));
});

test("no one due: nothing queued", async () => {
  assert.deepEqual(await batches(database(person("gone", 1) + person("p")), NOW), []); // 6 AM, an hour before the 8 AM default
});

test("a batch counts lists with items, quiet lists, tips and the lists that would go out", async () => {
  const db = database(person("busy") + item("i1", "busy", "2026-12-08T15:00:00Z") + person("idle"));
  assert.deepEqual(await workOut(db, ["busy", "idle"], NOW), { lists: 2, quiet: 1, tips: 0, wouldSend: 1, errors: 0, pulled: 0, held: 0, pullFailed: 0, reconnect: 0, sent: 0 });
});

test("one person's error is counted and the rest of the batch still runs", async () => {
  const good = database(person("ok"));
  const db: BatchDb = { ...good, all: (sql, ...params) => (params[0] === "broken" ? Promise.reject(new Error("D1 down")) : good.all(sql, ...params)) };
  const errors: string[] = [];
  const counts = await workOut(db, ["broken", "ok"], NOW, { logError: (message) => errors.push(message) });
  assert.deepEqual(counts, { lists: 1, quiet: 1, tips: 0, wouldSend: 0, errors: 1, pulled: 0, held: 0, pullFailed: 0, reconnect: 0, sent: 0 });
  assert.deepEqual(errors, ["broken: D1 down"]);
});

// Canvas, with a made-up key and a fake Canvas: nothing here calls the real one.
const KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));
const CANVAS = { clientSecret: "made-up-secret", connectionsKey: KEY };
async function withCanvas(expiresAt = "2026-12-07T10:00:00Z", brokenAt = "NULL") {
  const token = await encrypt(KEY, "access-1");
  const refresh = await encrypt(KEY, "refresh-1");
  return database(
    person("s") +
      `INSERT INTO sources (personId, kind, domain, accessToken, refreshToken, expiresAt, brokenAt) VALUES ('s', 'canvas', 'school.example', '${token}', '${refresh}', '${expiresAt}', ${brokenAt});`,
  );
}
// A fake Canvas: `answer` decides each reply; every URL asked is kept.
function fakeCanvas(answer: (url: string) => Response) {
  const asked: string[] = [];
  const fetcher = (async (url: string) => (asked.push(url), answer(url))) as unknown as typeof fetch;
  return { asked, fetcher };
}
const working = (url: string) =>
  url.endsWith("/login/oauth2/token")
    ? Response.json({ access_token: "access-2", expires_in: 3600 })
    : url.includes("/planner/")
      ? Response.json([{ plannable_id: 1, plannable_type: "assignment", plannable_date: "2026-12-08T15:00:00Z", plannable: { title: "Essay" }, submissions: false }])
      : Response.json([]);

test("without Canvas's secrets, nothing calls Canvas: the list is worked out from what's saved", async (t) => {
  // Any network call at all fails the test.
  t.mock.method(globalThis, "fetch", () => assert.fail("fetch called"));
  const counts = await workOut(await withCanvas(), ["s"], NOW, { hold: () => assert.fail("held") });
  assert.equal(counts.lists, 1);
  assert.equal(counts.pulled, 0);
});

test("with them, the pull comes first and its items are on the list", async () => {
  const db = await withCanvas();
  const { fetcher } = fakeCanvas(working);
  const counts = await workOut(db, ["s"], NOW, { canvas: { secrets: CANVAS, fetcher } });
  assert.deepEqual([counts.pulled, counts.lists, counts.quiet], [1, 1, 0]);
  assert.equal((await db.all<{ title: string }>("SELECT title FROM items WHERE personId = 's'"))[0].title, "Essay");
});

test("Canvas down: the person is held and tried again; on the last try the list goes with the note", async () => {
  const down = fakeCanvas((url) => (url.endsWith("/login/oauth2/token") ? new Response("down", { status: 503 }) : Response.json([])));
  const held: string[] = [];
  const first = await workOut(await withCanvas(), ["s"], NOW, { canvas: { secrets: CANVAS, fetcher: down.fetcher }, attempt: 0, hold: (id) => held.push(id) });
  assert.deepEqual([first.held, first.lists, held], [1, 0, ["s"]]);
  const last = await workOut(await withCanvas(), ["s"], NOW, { canvas: { secrets: CANVAS, fetcher: down.fetcher }, attempt: PULL_RETRIES, hold: () => assert.fail("held") });
  assert.deepEqual([last.held, last.pullFailed, last.lists], [0, 1, 1]);
});

test("a refused login marks Canvas broken once and the list still goes; after that Canvas isn't asked", async () => {
  const db = await withCanvas();
  const refused = fakeCanvas(() => new Response('{"error":"invalid_grant"}', { status: 400 }));
  const counts = await workOut(db, ["s"], NOW, { canvas: { secrets: CANVAS, fetcher: refused.fetcher }, logError: () => {} });
  assert.deepEqual([counts.reconnect, counts.lists, counts.pullFailed], [1, 1, 0]);
  assert.ok((await db.all<{ brokenAt: string | null }>("SELECT brokenAt FROM sources"))[0].brokenAt);
  const again = await workOut(db, ["s"], NOW, { canvas: { secrets: CANVAS, fetcher: refused.fetcher } });
  assert.deepEqual([again.reconnect, again.lists], [0, 1]);
  assert.equal(refused.asked.length, 1);
});

test("the log line adds Canvas's counts only once there are any", () => {
  const counts = { lists: 2, quiet: 1, tips: 0, wouldSend: 1, errors: 0, pulled: 0, held: 0, pullFailed: 0, reconnect: 0, sent: 0 as const };
  assert.equal(summary(counts), "List run: 2 lists worked out (1 quiet, 0 with a tip), 1 would go out, 0 errors, 0 sent");
  assert.equal(summary({ ...counts, pulled: 2, held: 1 }), "List run: 2 lists worked out (1 quiet, 0 with a tip), 1 would go out, 0 errors, 0 sent. Canvas: 2 pulled, 1 held, 0 failed, 0 reconnect");
});
