import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { type Db, dailyList } from "../src/list.ts";

// Made-up rows only: never a real person's data.
const NOW = new Date("2026-12-07T13:00:00Z"); // 8:00 AM Monday in New York

function database(sql: string): Db {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync(new URL("../migrations/0001_init.sql", import.meta.url), "utf8"));
  sqlite.exec(sql);
  return { all: async <T>(query: string, ...params: (string | number)[]) => sqlite.prepare(query).all(...params) as T[] };
}

const person = (columns = "") => `INSERT INTO people (id, name, sendTime${columns ? ", " + columns.split(" => ")[0] : ""}) VALUES ('p1', 'Sam', '08:00'${columns ? ", " + columns.split(" => ")[1] : ""});`;
const item = (id: string, title: string, columns: string, values: string, createdAt = "2026-12-06T00:00:00Z") =>
  `INSERT INTO items (id, personId, title, createdAt, ${columns}) VALUES ('${id}', 'p1', '${title}', '${createdAt}', ${values});`;
const body = async (sql: string) => (await dailyList(database(sql), "p1", NOW)).body;

const SAMPLE =
  item("a", "Pack for Orlando", "dateTime, allDay", "'2026-12-08T04:59:00.000Z', 1") +
  item("b", "Dentist", "dateTime", "'2026-12-08T20:00:00.000Z'") +
  item("c", "Essay 2", "dateTime, course, externalId", "'2026-12-12T04:59:00.000Z', 'ENC 1101', 'assignment:1'") +
  item("d", "Chapter 5", "dateTime, course, externalId", "'2026-12-10T15:00:00.000Z', 'MAC 1105', 'quiz:2'") +
  item("e", "BSC 1010 - CRN 12346 - Exam 2", "dateTime, course, externalId", "'2026-12-09T15:00:00.000Z', 'BSC 1010', 'quiz:3'") +
  item("f", "Send the invite", "dateTime", "NULL") +
  item("g", "Do chores", "dateTime", "NULL");

test("the list opens with the greeting, then the exam heads-up, then each item under its date", async () => {
  assert.equal(
    await body(person() + SAMPLE),
    `Good morning Sam, here's your next 7 days:
Exam in 2 days: BSC 1010.

[Today] Mon, Dec 7
Pack for Orlando

[Tomorrow] Tue, Dec 8, 3:00 PM
Dentist

Wed, Dec 9, 10:00 AM
Exam 2 (BSC 1010)

Thu, Dec 10, 10:00 AM
Quiz: Chapter 5 (MAC 1105)

Fri, Dec 11, 11:59 PM
Essay 2 (ENC 1101)

To do:
- Send the invite

+1 more. Reply MORE to see them.`,
  );
});

test("a cap of 0 shows everything", async () => {
  const text = await body(person("maxItems => 0") + SAMPLE);
  assert.match(text!, /- Do chores$/);
  assert.doesNotMatch(text!, /more\. Reply MORE/);
});

test("with class names off, a title keeps its code and no class shows", async () => {
  const text = await body(person("showClass => 0") + SAMPLE);
  assert.match(text!, /\nBSC 1010 - CRN 12346 - Exam 2\n/);
  assert.match(text!, /Quiz: Chapter 5\n/);
  assert.doesNotMatch(text!, /MAC 1105/);
});

test("a LockDown quiz title is shortened", async () => {
  const text = await body(person() + item("q", "Exam 3 - Requires Respondus LockDown Browser + Webcam", "dateTime, externalId", "'2026-12-08T15:00:00.000Z', 'quiz:9'"));
  assert.match(text!, /Exam 3 \(LockDown \+ webcam\)/);
});

test("with no greeting picked the opener follows the send time; a blocked name is left out", async () => {
  const evening = await body("INSERT INTO people (id, name, sendTime) VALUES ('p1', 'Sam', '18:00');" + item("x", "Dentist", "dateTime", "'2026-12-08T15:00:00.000Z'"));
  assert.match(evening!, /^Good evening Sam, here's your next 7 days:/);
  const rude = await body("INSERT INTO people (id, name, greeting) VALUES ('p1', 'Fuckface', 'Yo');" + item("x", "Dentist", "dateTime", "'2026-12-08T15:00:00.000Z'"));
  assert.match(rude!, /^Yo, here's your next 7 days:/);
});

test("an exam past the look-ahead still opens a 1-day list", async () => {
  const text = await body(person("lookAheadDays => 1") + item("t", "Dentist", "dateTime", "'2026-12-07T20:00:00.000Z'") + item("x", "Final Exam", "dateTime, course", "'2026-12-10T15:00:00.000Z', 'CHM 1045'"));
  assert.equal(text, `Good morning Sam, here's your day:\nExam in 3 days: CHM 1045.\n\n[Today] Mon, Dec 7, 3:00 PM\nDentist`);
});

const FINAL = item("fin", "Final exam", "dateTime", "'2026-12-20T20:00:00.000Z'"); // Sun, Dec 20, 3:00 PM: past the look-ahead
const list = (sql: string, failed?: string[]) => dailyList(database(sql), "p1", NOW, { failed });

test("a quiet list says all clear, and its key is clear", async () => {
  assert.deepEqual(await list(person()), {
    ids: [],
    quiet: "clear",
    body: "Good morning Sam, all clear: nothing in the next 7 days. I'll text you when something comes up.",
  });
});

test("a quiet list names the next thing past the look-ahead, and its key says which", async () => {
  assert.deepEqual(await list(person() + FINAL), {
    ids: [],
    quiet: "next:fin:2026-12-20T20:00:00.000Z",
    body: "Good morning Sam, nothing in the next 7 days. Next up: Sun, Dec 20, 3:00 PM: Final exam. I'll text you when it gets closer or something new comes up.",
  });
});

test("a habit or a done item is never named as next", async () => {
  const sql = person() + item("h", "Vitamins", "dateTime, repeat", "'2026-12-20T13:00:00.000Z', 'daily'") + item("d", "Old", "dateTime, done", "'2026-12-21T13:00:00.000Z', 1");
  assert.equal((await list(sql)).quiet, "clear");
});

test("only to-dos: the list still names what's next", async () => {
  const sql = person() + FINAL + item("t", "Send the invite", "dateTime", "NULL");
  const { body, ids, quiet } = await list(sql);
  assert.equal(body, "Good morning Sam, here's your next 7 days:\nNothing in the next 7 days. Next up: Sun, Dec 20, 3:00 PM: Final exam.\n\nTo do:\n- Send the invite");
  assert.deepEqual({ ids, quiet }, { ids: ["t"], quiet: undefined });
});

test("a failed pull ends the list with a note, and never says all clear", async () => {
  const sql = person() + item("x", "Dentist", "dateTime", "'2026-12-08T20:00:00.000Z'");
  assert.equal(
    (await list(sql, ["Canvas"])).body,
    "Good morning Sam, here's your next 7 days:\n\n[Tomorrow] Tue, Dec 8, 3:00 PM\nDentist\n\nCanvas didn't answer just now, so check it for anything new.",
  );
  assert.equal((await list(person(), ["Canvas"])).body, "Canvas didn't answer just now, so I can't tell what's coming up. Check it today.");
  assert.equal((await list(person(), ["Canvas", "Calendar"])).body, "Canvas and Calendar didn't answer just now, so I can't tell what's coming up. Check them today.");
});
