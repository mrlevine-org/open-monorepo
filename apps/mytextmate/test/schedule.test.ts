import { test } from "node:test";
import assert from "node:assert/strict";
import { duePeople } from "../src/schedule.ts";
import { database } from "./support/db.ts";

// Made-up rows only: never a real person's data.
const person = (id: string, extra = "", cols = "") => `INSERT INTO people (id${cols ? ", " + cols : ""}) VALUES ('${id}'${extra ? ", " + extra : ""});`;
const MONDAY_8_NY = new Date("2026-12-07T13:00:00Z"); // 8:00 AM in New York (winter)

test("a person is due in the minute of their send time, in their own time zone", async () => {
  const db = database(
    person("default", "", "") + // no choice: 8:00 AM New York
      person("seven", "'07:00', 'America/Chicago'", "sendTime, timeZone") + // 1 PM UTC too
      person("later", "'09:00', 'America/New_York'", "sendTime, timeZone"),
  );
  assert.deepEqual(await duePeople(db, MONDAY_8_NY), ["default", "seven"]);
  assert.deepEqual(await duePeople(db, new Date("2026-12-07T13:01:00Z")), []);
  assert.deepEqual(await duePeople(db, new Date("2026-12-07T14:00:00Z")), ["later"]);
});

test("a second into the minute still counts as that minute", async () => {
  assert.deepEqual(await duePeople(database(person("p")), new Date("2026-12-07T13:00:30Z")), ["p"]);
});

test("a skip day has no list (0 is Sunday)", async () => {
  const db = database(person("mondays-off", "'[1]'", "skipDays") + person("sundays-off", "'[0]'", "skipDays"));
  assert.deepEqual(await duePeople(db, MONDAY_8_NY), ["sundays-off"]);
});

test("someone who opted out, or a quiet legacy import never texted, has no list", async () => {
  const db = database(
    person("out", "1", "optedOut") +
      person("legacy", "'2026-11-01T00:00:00Z'", "importedAt") +
      person("legacy-texted", "'2026-11-01T00:00:00Z'", "importedAt") +
      `INSERT INTO texts (id, personId, direction, kind, channel, createdAt) VALUES ('t', 'legacy-texted', 'out', 'reply', 'Bandwidth', '2026-11-02T00:00:00Z');` +
      person("scheduled", "'2026-11-01T00:00:00Z', '2026-12-07T13:00:00.000Z'", "importedAt, nextSendAt"),
  );
  assert.deepEqual(await duePeople(db, MONDAY_8_NY), ["legacy-texted", "scheduled"]);
});

test("daylight saving: 8:00 AM New York is 12:00 UTC in summer", async () => {
  assert.deepEqual(await duePeople(database(person("p")), new Date("2026-07-06T12:00:00Z")), ["p"]);
});
