import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { type Db, listItems } from "../src/list.ts";

// Made-up rows only: never a real person's data.
const NOW = new Date("2026-12-07T13:00:00Z"); // 8:00 AM Monday in New York

function database(sql: string): Db {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync(new URL("../migrations/0001_init.sql", import.meta.url), "utf8"));
  sqlite.exec(sql);
  return { all: async <T>(query: string, ...params: (string | number)[]) => sqlite.prepare(query).all(...params) as T[] };
}

const PERSON = "INSERT INTO people (id, timeZone, lookAheadDays, maxItems) VALUES ('p1', 'America/New_York', 7, NULL);";
const item = (id: string, extra: string, createdAt = "2026-12-01T00:00:00Z") =>
  `INSERT INTO items (id, personId, title, createdAt, ${extra.split(" => ")[0]}) VALUES ('${id}', 'p1', '${id}', '${createdAt}', ${extra.split(" => ")[1]});`;

const ids = async (sql: string) => (await listItems(database(PERSON + sql), "p1", NOW)).ids;

test("dated items come first, soonest first, then to-dos oldest first", async () => {
  assert.deepEqual(
    await ids(
      item("later", "dateTime => '2026-12-09T15:00:00Z'") +
        item("sooner", "dateTime => '2026-12-08T15:00:00Z'") +
        item("todo-new", "dateTime => NULL", "2026-12-05T00:00:00Z") +
        item("todo-old", "dateTime => NULL", "2026-12-02T00:00:00Z"),
    ),
    ["sooner", "later", "todo-old", "todo-new"],
  );
});

test("an all-day item comes before a timed one the same day", async () => {
  assert.deepEqual(
    await ids(item("early", "dateTime => '2026-12-08T14:00:00.000Z'") + item("allday", "dateTime, allDay => '2026-12-10T04:59:00.000Z', 1") + item("timed", "dateTime => '2026-12-09T14:00:00.000Z'")),
    ["early", "allday", "timed"],
  );
});

test("items past the look-ahead, done, hidden or already past stay off", async () => {
  assert.deepEqual(
    await ids(
      item("in", "dateTime => '2026-12-08T15:00:00Z'") +
        item("far", "dateTime => '2026-12-20T15:00:00Z'") +
        item("past", "dateTime => '2026-12-06T15:00:00Z'") +
        item("done", "dateTime, done => '2026-12-08T16:00:00Z', 1") +
        item("hidden", "dateTime, hidden => '2026-12-08T17:00:00Z', 1") +
        item("todo-done", "dateTime, done => NULL, 1"),
    ),
    ["in"],
  );
});

test("a weekly item shows each time it falls in the look-ahead; a habit stays off", async () => {
  const list = await listItems(
    database(PERSON + item("gym", "dateTime, repeat => '2026-12-07T23:00:00.000Z', 'weekly:1,3'") + item("meds", "dateTime, repeat => '2026-12-07T14:00:00Z', 'daily'")),
    "p1",
    NOW,
  );
  assert.deepEqual(list.upcoming.map((i) => i.dateTime), ["2026-12-07T23:00:00.000Z", "2026-12-09T23:00:00.000Z"]);
  assert.deepEqual(list.ids, ["gym", "gym"]);
});

test("a skipped day is passed over", async () => {
  const list = await listItems(database(PERSON + item("gym", "dateTime, repeat => '2026-12-07T23:00:00.000Z', 'weekly:1,3|skip:2026-12-09'")), "p1", NOW);
  assert.deepEqual(list.upcoming.map((i) => i.dateTime), ["2026-12-07T23:00:00.000Z"]);
});

test("the list stops at the person's cap, 6 when they never chose, none for 0", async () => {
  const many = Array.from({ length: 8 }, (_, n) => item(`i${n}`, `dateTime => '2026-12-08T1${n}:00:00Z'`)).join("");
  assert.equal((await ids(many)).length, 6);
  assert.equal((await listItems(database("INSERT INTO people (id, maxItems) VALUES ('p1', 0);" + many), "p1", NOW)).ids.length, 8);
  assert.equal((await listItems(database("INSERT INTO people (id, maxItems) VALUES ('p1', 3);" + many), "p1", NOW)).ids.length, 3);
});

test("to-dos fill what the cap leaves after the dated items", async () => {
  const list = await listItems(
    database("INSERT INTO people (id, maxItems) VALUES ('p1', 2);" + item("dated", "dateTime => '2026-12-08T15:00:00Z'") + item("todo1", "dateTime => NULL") + item("todo2", "dateTime => NULL")),
    "p1",
    NOW,
  );
  assert.deepEqual(list.ids, ["dated", "todo1"]);
  assert.equal(list.todos.length, 2);
});

test("a person with no row is an error, not an empty list", async () => {
  await assert.rejects(listItems(database(""), "nobody", NOW), /no person/);
});
