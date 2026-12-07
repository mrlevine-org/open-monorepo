import { test } from "node:test";
import assert from "node:assert/strict";
import { type CanvasSource, findCanvas } from "../src/canvas.ts";
import { encrypt } from "../src/crypto.ts";
import { pullItems } from "../src/pull.ts";
import { database } from "./support/db.ts";

// Made-up rows, key and Canvas answers only: never a real person's data, and nothing calls Canvas.
const KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));
const SECRETS = { clientSecret: "made-up-secret", connectionsKey: KEY };
const NOW = new Date("2026-12-07T13:00:00Z");

async function setup(extraPerson = "", extraSql = "") {
  const token = await encrypt(KEY, "access-1");
  const db = database(
    `INSERT INTO people (id, timeZone${extraPerson ? ", " + extraPerson.split("=")[0] : ""}) VALUES ('p1', 'America/New_York'${extraPerson ? ", " + extraPerson.split("=")[1] : ""});
     INSERT INTO sources (personId, kind, domain, accessToken, expiresAt) VALUES ('p1', 'canvas', 'school.instructure.com', '${token}', '2026-12-07T14:00:00Z');` + extraSql,
  );
  return { db, source: (await findCanvas(db, "p1")) as CanvasSource };
}

const planner = (type: string, id: number, title: string, date: string, extra: object = {}) => ({
  plannable_id: id, plannable_type: type, plannable_date: date, course_id: 10, plannable: { title }, submissions: false, ...extra,
});
const COURSES = [{ id: 10, name: "College Algebra", course_code: "MAC 1105 - CRN 12348 - MWF - 202608" }];

// A fake Canvas that answers the three lists a pull asks for.
function canvas(items: object[], { courses = COURSES as object[], groups = [] as object[], plannerStatus = 200 } = {}) {
  return (async (url: string) => {
    const path = new URL(url).pathname;
    if (path.endsWith("/courses")) return Response.json(courses);
    if (path.endsWith("/groups")) return Response.json(groups);
    return plannerStatus === 200 ? Response.json(items) : new Response("down", { status: plannerStatus });
  }) as unknown as typeof fetch;
}

const saved = (db: Awaited<ReturnType<typeof setup>>["db"]) =>
  db.all<{ title: string; externalId: string; course: string | null; done: number; hidden: number; allDay: number; dateTime: string }>(
    "SELECT title, externalId, course, done, hidden, allDay, dateTime FROM items WHERE source = 'canvas' ORDER BY externalId",
  );

test("planner items become items, with the school's short class label and the pull's stats on the source", async () => {
  const { db, source } = await setup();
  await pullItems(db, source, SECRETS, NOW, canvas([planner("assignment", 1, "Essay 1", "2026-12-09T04:59:00Z"), planner("quiz", 2, "Quiz 3", "2026-12-10T15:00:00Z")]));
  assert.deepEqual((await saved(db)).map((i) => [i.externalId, i.title, i.course]), [
    ["assignment:1", "Essay 1", "MAC 1105"],
    ["quiz:2", "Quiz 3", "MAC 1105"],
  ]);
  const [stats] = await db.all<{ lastPullAt: string; lastPullItems: number; lastPullStopped: number; courses: string }>("SELECT lastPullAt, lastPullItems, lastPullStopped, courses FROM sources");
  assert.deepEqual([stats.lastPullAt, stats.lastPullItems, stats.lastPullStopped], [NOW.toISOString(), 2, 0]);
  assert.equal(JSON.parse(stats.courses)[0].label, "MAC 1105");
});

test("announcements are left out; submitted, excused and graded items are done; a redo request reopens one", async () => {
  const { db, source } = await setup();
  const at = "2026-12-09T15:00:00Z";
  await pullItems(db, source, SECRETS, NOW, canvas([
    planner("announcement", 1, "Welcome", at),
    planner("assignment", 2, "Submitted", at, { submissions: { submitted: true } }),
    planner("assignment", 3, "Graded", at, { submissions: { graded: true } }),
    planner("assignment", 4, "Redo", at, { submissions: { submitted: true, redo_request: true } }),
    planner("assignment", 5, "Open", at),
  ]));
  assert.deepEqual((await saved(db)).map((i) => [i.title, i.done]), [["Submitted", 1], ["Graded", 1], ["Redo", 0], ["Open", 0]]); // in ID order
});

test("an item a person marked done stays done, and one no longer in Canvas goes", async () => {
  const { db, source } = await setup();
  const at = "2026-12-09T15:00:00Z";
  await pullItems(db, source, SECRETS, NOW, canvas([planner("assignment", 1, "Essay", at), planner("assignment", 2, "Gone soon", at)]));
  await db.all("UPDATE items SET done = 1 WHERE externalId = 'assignment:1'");
  await pullItems(db, source, SECRETS, NOW, canvas([planner("assignment", 1, "Essay renamed", at)]));
  assert.deepEqual((await saved(db)).map((i) => [i.externalId, i.title, i.done]), [["assignment:1", "Essay renamed", 1]]);
});

test("hidden classes, types and single items: a hidden class is skipped, a hidden item is saved flagged", async () => {
  const { db, source } = await setup(`muted='{"classes":[99],"types":["planner_note"],"events":["assignment:3"]}'`);
  const at = "2026-12-09T15:00:00Z";
  await pullItems(db, source, SECRETS, NOW, canvas([
    planner("assignment", 1, "Hidden class", at, { course_id: 99 }),
    planner("planner_note", 2, "Hidden type", at),
    planner("assignment", 3, "Hidden item", at),
    planner("assignment", 4, "Shown", at),
  ]));
  assert.deepEqual((await saved(db)).map((i) => [i.title, i.hidden]), [["Hidden item", 1], ["Shown", 0]]);
});

test("an all-day item ends at 23:59 local that day; cross-listed copies become one, done if any copy is", async () => {
  const { db, source } = await setup();
  await pullItems(db, source, SECRETS, NOW, canvas([
    planner("calendar_event", 1, "Club fair", "2026-12-10T05:00:00Z", { plannable: { title: "Club fair", all_day: true } }),
    planner("assignment", 7, "Same", "2026-12-11T15:00:00Z"),
    planner("assignment", 8, "Same", "2026-12-11T15:00:00Z", { submissions: { submitted: true } }),
  ]));
  const rows = await saved(db);
  // Canvas's midnight Dec 10 in New York is 05:00 UTC; the item ends 11:59 PM that day, 04:59 UTC on the 11th.
  assert.equal(rows.find((i) => i.externalId === "calendar_event:1")?.dateTime, "2026-12-11T04:59:00.000Z");
  assert.deepEqual(rows.filter((i) => i.externalId.startsWith("assignment")).map((i) => [i.externalId, i.done]), [["assignment:7", 1]]);
});

test("a failed pull saves nothing and removes nothing", async () => {
  const { db, source } = await setup();
  await pullItems(db, source, SECRETS, NOW, canvas([planner("assignment", 1, "Essay", "2026-12-09T15:00:00Z")]));
  await assert.rejects(pullItems(db, source, SECRETS, NOW, canvas([], { plannerStatus: 503 })), /503/);
  assert.equal((await saved(db)).length, 1);
});
