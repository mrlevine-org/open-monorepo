import { test } from "node:test";
import assert from "node:assert/strict";
import { sendOrSkip } from "../src/send.ts";
import { database } from "./support/db.ts";

// Made-up rows only: never a real person's data.
const DUE = new Date("2026-12-07T13:00:00Z"); // 8:00 AM Monday in New York
const ITEMS = { body: "Your list", ids: ["i1"] };
const CLEAR = { body: "All clear", ids: [], quiet: "clear" };
const NEXT = { body: "Next up: Quiz", ids: [], quiet: "next:i9:2026-12-20T15:00:00Z" };

const person = (quietKey = "NULL", stoppedAt = "NULL") =>
  `INSERT INTO people (id, timeZone, quietKey, phone, stoppedAt) VALUES ('p1', 'America/New_York', ${quietKey}, '+15555550100', ${stoppedAt});`;
let n = 0;
const text = (createdAt: string, kind: string, actions: string, direction = "out", status = "sent") =>
  `INSERT INTO texts (id, personId, direction, kind, channel, actions, status, createdAt) VALUES ('t${n++}', 'p1', '${direction}', '${kind}', 'Bandwidth', '${actions}', '${status}', '${createdAt}');`;
const ACTIVE = text("2026-12-03T13:00:00Z", "list", "items"); // a list with something on it reached them

const decide = async (sql: string, list: { body: string; ids: string[]; quiet?: string }) => sendOrSkip(database(person() + sql), "p1", list, DUE);

test("a list with items is sent", async () => {
  assert.deepEqual(await decide("", ITEMS), { send: true });
});

test("one list per person per local day: one sent earlier today stops a second, one sent last night doesn't", async () => {
  assert.deepEqual(await decide(text("2026-12-07T05:30:00Z", "list", "items"), ITEMS), { send: false, why: "sent today" }); // 12:30 AM today
  assert.deepEqual(await decide(text("2026-12-07T04:30:00Z", "list", "items"), ITEMS), { send: true }); // 11:30 PM yesterday
});

test("a Next up list goes once, then not again until it would say something different", async () => {
  const db = (key: string) => database(person(`'${key}'`));
  assert.deepEqual(await sendOrSkip(db(NEXT.quiet), "p1", NEXT, DUE), { send: false, why: "quiet repeat" });
  assert.deepEqual(await sendOrSkip(db("next:i8:2026-12-19T15:00:00Z"), "p1", NEXT, DUE), { send: true });
});

test("All clear goes only to someone active", async () => {
  assert.deepEqual(await decide("", CLEAR), { send: false, why: "not active" });
  assert.deepEqual(await decide(ACTIVE, CLEAR), { send: true });
  assert.deepEqual(await decide(text("2026-12-04T15:00:00Z", "text", '["createEvent"]', "in", "received"), CLEAR), { send: true });
  assert.deepEqual(await decide(text("2026-12-04T15:00:00Z", "notice", "connected"), CLEAR), { send: true });
});

test("only real use counts: a list that bounced, or a setting changed, isn't", async () => {
  const bounced = `INSERT INTO texts (id, personId, direction, kind, channel, actions, status, deliveryError, createdAt) VALUES ('b', 'p1', 'out', 'list', 'Bandwidth', 'items', 'sent', '4720', '2026-12-03T13:00:00Z');`;
  assert.deepEqual(await decide(bounced, CLEAR), { send: false, why: "not active" });
  assert.deepEqual(await decide(text("2026-12-04T15:00:00Z", "text", '["setSendTime"]', "in", "received"), CLEAR), { send: false, why: "not active" });
});

test("a stopped number isn't active: no All clear", async () => {
  const db = database(person("NULL", "'2026-12-05T00:00:00Z'") + ACTIVE);
  assert.deepEqual(await sendOrSkip(db, "p1", CLEAR, DUE), { send: false, why: "not active" });
});

test("an empty list that went out, or a STOP, ends an active stretch", async () => {
  assert.deepEqual(await decide(ACTIVE + text("2026-12-05T13:00:00Z", "list", "empty"), CLEAR), { send: false, why: "not active" });
  assert.deepEqual(await decide(ACTIVE + text("2026-12-05T13:00:00Z", "text", "stop", "in", "received"), CLEAR), { send: false, why: "not active" });
  // A sign of use after the empty list starts a new stretch.
  assert.deepEqual(await decide(text("2026-12-02T13:00:00Z", "list", "empty") + ACTIVE, CLEAR), { send: true });
});

test("a day with a habit or reminder text isn't empty: no All clear", async () => {
  const habit = `INSERT INTO items (id, personId, title, dateTime, repeat, createdAt) VALUES ('h', 'p1', 'Meds', '2026-12-01T14:00:00Z', 'daily', '2026-12-01T00:00:00Z');`;
  const reminder = (remindAt: string) => `INSERT INTO items (id, personId, title, remindAt, createdAt) VALUES ('r', 'p1', 'Call', '${remindAt}', '2026-12-01T00:00:00Z');`;
  assert.deepEqual(await decide(ACTIVE + habit, CLEAR), { send: false, why: "texts today" });
  assert.deepEqual(await decide(ACTIVE + reminder("2026-12-07T22:00:00Z"), CLEAR), { send: false, why: "texts today" }); // 5 PM today
  assert.deepEqual(await decide(ACTIVE + reminder("2026-12-08T15:00:00Z"), CLEAR), { send: true }); // tomorrow
});
