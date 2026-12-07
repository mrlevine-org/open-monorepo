import { test } from "node:test";
import assert from "node:assert/strict";
import { BATCH, batches, workOut } from "../src/morning.ts";
import type { Db } from "../src/list.ts";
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
  assert.deepEqual(await workOut(db, ["busy", "idle"], NOW), { lists: 2, quiet: 1, tips: 0, wouldSend: 1, errors: 0, sent: 0 });
});

test("one person's error is counted and the rest of the batch still runs", async () => {
  const good = database(person("ok"));
  const db: Db = { all: (sql, ...params) => (params[0] === "broken" ? Promise.reject(new Error("D1 down")) : good.all(sql, ...params)) };
  const errors: string[] = [];
  const counts = await workOut(db, ["broken", "ok"], NOW, (message) => errors.push(message));
  assert.deepEqual(counts, { lists: 1, quiet: 1, tips: 0, wouldSend: 0, errors: 1, sent: 0 });
  assert.deepEqual(errors, ["broken: D1 down"]);
});
