import { test } from "node:test";
import assert from "node:assert/strict";
import { compareTexts, type Sent, workOutWindow } from "../src/compare.ts";
import { database } from "./support/db.ts";

// Made-up rows only: never a real person's data.
const sent = (personId: string, kind: Sent["kind"], at: string, body: string): Sent => ({ personId, kind, at, body });

test("texts pair up by person, kind and time, then compare their wording", () => {
  const result = compareTexts(
    [sent("a", "list", "2026-12-08T13:00:00.000Z", "Hi A"), sent("b", "list", "2026-12-08T13:00:00.000Z", "Hi B"), sent("c", "habit", "2026-12-08T14:00:00.000Z", "Meds")],
    [sent("a", "list", "2026-12-08T13:00:04.120Z", "Hi A"), sent("b", "list", "2026-12-08T13:00:03.000Z", "Hello B"), sent("d", "reminder", "2026-12-08T15:00:00.000Z", "Call")],
  );
  assert.equal(result.same, 1);
  assert.deepEqual(result.different.map((pair) => [pair.old.body, pair.new.body]), [["Hello B", "Hi B"]]);
  assert.deepEqual(result.onlyOld.map((text) => text.personId), ["d"]);
  assert.deepEqual(result.onlyNew.map((text) => text.personId), ["c"]);
});

test("a text more than 30 minutes from the other side's doesn't pair", () => {
  const result = compareTexts([sent("a", "list", "2026-12-08T13:00:00.000Z", "Hi")], [sent("a", "list", "2026-12-08T13:45:00.000Z", "Hi")]);
  assert.equal(result.same, 0);
  assert.equal(result.onlyOld.length, 1);
  assert.equal(result.onlyNew.length, 1);
});

test("a window works out each list at its due minute, and reminders, leaving out who's skipped", async () => {
  const db = database(
    `INSERT INTO people (id, timeZone) VALUES ('a', 'America/New_York'), ('canvas', 'America/New_York');` +
      `INSERT INTO items (id, personId, title, dateTime, createdAt) VALUES ('i1', 'a', 'Dentist', '2026-12-08T20:00:00Z', '2026-12-01T00:00:00Z');` +
      `INSERT INTO items (id, personId, title, dateTime, createdAt) VALUES ('i2', 'canvas', 'Quiz', '2026-12-08T20:00:00Z', '2026-12-01T00:00:00Z');` +
      `INSERT INTO items (id, personId, title, dateTime, remindAt, createdAt) VALUES ('r', 'a', 'Call', '2026-12-08T22:00:00Z', '2026-12-08T21:00:00Z', '2026-12-01T00:00:00Z');`,
  );
  const texts = await workOutWindow(db, new Date("2026-12-07T18:00:00Z"), new Date("2026-12-09T05:00:00Z"), new Set(["canvas"]));
  assert.deepEqual(
    texts.map((text) => [text.personId, text.kind, text.at]),
    [
      ["a", "list", "2026-12-08T13:00:00.000Z"],
      ["a", "reminder", "2026-12-08T21:00:00.000Z"],
    ],
  );
});
