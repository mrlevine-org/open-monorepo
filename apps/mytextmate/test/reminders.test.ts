import { test } from "node:test";
import assert from "node:assert/strict";
import { remindersDue } from "../src/reminders.ts";
import { database } from "./support/db.ts";

// Made-up rows only: never a real person's data.
const NOW = new Date("2026-12-07T21:00:00Z"); // 4:00 PM Monday in New York
const person = (id = "p1", extra = "") => `INSERT INTO people (id, timeZone${extra ? ", " + extra.split("=")[0] : ""}) VALUES ('${id}', 'America/New_York'${extra ? ", " + extra.split("=")[1] : ""});`;
const item = (id: string, title: string, cols: string, vals: string, personId = "p1") =>
  `INSERT INTO items (id, personId, title, createdAt, ${cols}) VALUES ('${id}', '${personId}', '${title}', '2026-12-01T00:00:00Z', ${vals});`;
const reminder = (id: string, title: string, remindAt: string, dateTime: string, extra = "", personId = "p1") =>
  item(id, title, `remindAt, dateTime${extra ? ", " + extra.split("=")[0] : ""}`, `'${remindAt}', '${dateTime}'${extra ? ", " + extra.split("=")[1] : ""}`, personId);

test("a reminder due this minute is worded, once, and a different minute has none", async () => {
  const db = database(person() + reminder("i1", "Call the dentist", "2026-12-07T21:00:00Z", "2026-12-07T22:00:00Z"));
  assert.deepEqual(await remindersDue(db, NOW), [{ personId: "p1", kind: "reminder", body: "Reminder: Call the dentist at 5:00 PM", itemIds: ["i1"] }]);
  assert.deepEqual(await remindersDue(db, new Date("2026-12-07T21:01:00Z")), []);
  assert.deepEqual(await remindersDue(db, new Date("2026-12-07T20:59:00Z")), []);
});

test("reminders for one person at the same minute share one text, grouped by time", async () => {
  const db = database(
    person() +
      reminder("i1", "Send forms", "2026-12-07T21:00:00Z", "2026-12-07T21:00:00Z") +
      reminder("i2", "Email Sam", "2026-12-07T21:00:00Z", "2026-12-07T21:00:00Z") +
      reminder("i3", "Leave for class", "2026-12-07T21:00:00Z", "2026-12-07T22:30:00Z"),
  );
  const [text] = await remindersDue(db, NOW);
  assert.equal(text.body, "Reminder: Send forms and Email Sam at 4:00 PM; Leave for class at 5:30 PM");
  assert.deepEqual(text.itemIds, ["i1", "i2", "i3"]);
});

test("each person gets their own text", async () => {
  const db = database(person("a") + person("b") + reminder("i1", "One", "2026-12-07T21:00:00Z", "2026-12-07T21:00:00Z", "", "a") + reminder("i2", "Two", "2026-12-07T21:00:00Z", "2026-12-07T21:00:00Z", "", "b"));
  assert.deepEqual((await remindersDue(db, NOW)).map((text) => text.personId), ["a", "b"]);
});

test("done, hidden, already reminded, and opted-out people's reminders aren't due", async () => {
  const at = "'2026-12-07T21:00:00Z', '2026-12-07T21:00:00Z'";
  const db = database(
    person() +
      person("out", "optedOut=1") +
      item("done", "Done", "remindAt, dateTime, done", `${at}, 1`) +
      item("hidden", "Hidden", "remindAt, dateTime, hidden", `${at}, 1`) +
      item("sent", "Sent", "remindAt, dateTime, remindedAt", `${at}, '2026-12-07T21:00:05Z'`) +
      item("gone", "Gone", "remindAt, dateTime", at, "out"),
  );
  assert.deepEqual(await remindersDue(db, NOW), []);
});

test("a habit (daily) is a habit text, on its next day, at the same local time across a clock change", async () => {
  // Saved in the copy on a past day: 8 AM New York, reminded at its time.
  const habit = item("h", "Take meds", "remindAt, dateTime, repeat", "'2026-11-01T13:00:00Z', '2026-11-01T13:00:00Z', 'daily'");
  const db = database(person() + habit);
  const [text] = await remindersDue(db, new Date("2026-12-07T13:00:00Z"));
  assert.deepEqual(text, { personId: "p1", kind: "habit", body: "Reminder: Take meds at 8:00 AM", itemIds: ["h"] });
  assert.deepEqual(await remindersDue(db, new Date("2026-12-07T14:00:00Z")), []);
  assert.equal((await remindersDue(db, new Date("2026-07-06T12:00:00Z"))).length, 0); // before it began
  assert.equal((await remindersDue(db, new Date("2027-04-05T12:00:00Z"))).length, 1); // 8 AM in summer time
});

test("a habit with other reminders in the minute makes a reminder text; a weekly one comes only on its day", async () => {
  const habit = item("h", "Take meds", "remindAt, dateTime, repeat", "'2026-11-02T21:00:00Z', '2026-11-02T21:00:00Z', 'daily'"); // Mondays
  const weekly = item("w", "Trash out", "remindAt, dateTime, repeat", "'2026-11-02T21:00:00Z', '2026-11-02T21:00:00Z', 'weekly:1'");
  const db = database(person() + habit + weekly + reminder("r", "Call Sam", "2026-12-07T21:00:00Z", "2026-12-07T21:00:00Z"));
  const [text] = await remindersDue(db, NOW);
  assert.equal(text.kind, "reminder");
  assert.deepEqual(text.itemIds.sort(), ["h", "r", "w"]);
  const tuesday = await remindersDue(database(person() + habit + weekly), new Date("2026-12-08T21:00:00Z"));
  assert.deepEqual(tuesday.map((t) => t.itemIds), [["h"]]);
});
