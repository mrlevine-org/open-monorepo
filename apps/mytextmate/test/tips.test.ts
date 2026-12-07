import { test } from "node:test";
import assert from "node:assert/strict";
import { dailyList, listItems } from "../src/list.ts";
import { database } from "./support/db.ts";

// Made-up rows only: never a real person's data.
const NOW = new Date("2026-12-07T13:00:00Z"); // 8:00 AM Monday in New York

const person = (columns = "", values = "") =>
  `INSERT INTO people (id, name, sendTime${columns ? ", " + columns : ""}) VALUES ('p1', 'Sam', '08:00'${values ? ", " + values : ""});`;
const item = (id: string, title: string, columns: string, values: string, createdAt = "2026-12-01T00:00:00Z") =>
  `INSERT INTO items (id, personId, title, createdAt, ${columns}) VALUES ('${id}', 'p1', '${title}', '${createdAt}', ${values});`;
const text = (id: string, kind: string, body: string, createdAt: string, status = "sent") =>
  `INSERT INTO texts (id, personId, direction, kind, channel, body, status, createdAt) VALUES ('${id}', 'p1', 'out', '${kind}', 'Bandwidth', '${body}', '${status}', '${createdAt}');`;
const list = (sql: string) => dailyList(database(sql), "p1", NOW);

const DENTIST_TODAY = item("d", "Dentist", "dateTime, appointment", "'2026-12-07T19:00:00.000Z', 1"); // 2:00 PM today
const OLD_TODO = item("t", "Send the invite to Sam", "dateTime", "NULL", "2026-12-03T00:00:00Z"); // 4 days old

test("a tip ends the list when its moment comes", async () => {
  const remind = await list(person() + DENTIST_TODAY);
  assert.equal(remind.tip, "remind");
  assert.ok(remind.body.endsWith(`\n\nTip: want a separate text an hour before Dentist? Reply "remind me about dentist".`));
  const done = await list(person() + OLD_TODO);
  assert.equal(done.tip, "done");
  assert.ok(done.body.endsWith(`\n\nTip: done with Send the invite...? Reply "done send the invite" to clear it.`));
});

test("no tip within a week of the last one, or for a feature they already use", async () => {
  assert.equal((await list(person("lastTipAt", "'2026-12-04T13:00:00.000Z'") + DENTIST_TODAY)).tip, undefined);
  assert.equal((await list(person("featuresUsed", `'["remind"]'`) + DENTIST_TODAY)).tip, undefined);
  assert.equal((await list(person("tipsShown", `'["remind"]'`) + DENTIST_TODAY)).tip, undefined);
});

test("a quiet list and a failed pull carry no tip", async () => {
  assert.equal((await list(person())).body.includes("Tip:"), false);
  assert.equal((await dailyList(database(person() + DENTIST_TODAY), "p1", NOW, { failed: ["Canvas"] })).tip, undefined);
});

const EIGHT = Array.from({ length: 8 }, (_, n) => item(`i${n}`, `Thing ${n}`, "dateTime", `'2026-12-08T1${n}:00:00.000Z'`)).join("");

test("the settings tip comes when today's list and 2 others in 4 weeks stopped at the cap", async () => {
  const capped = (id: string, day: string) => text(id, "list", "+2 more. Reply MORE to see them.", `${day}T13:00:00Z`);
  const result = await list(person() + EIGHT + capped("m1", "2026-12-01") + capped("m2", "2026-12-02"));
  assert.equal(result.tip, "settings");
  assert.ok(result.body.endsWith(`\n\nTip: your list stops at 6 items. Text "settings" to change that.`));
  assert.equal((await list(person() + EIGHT + capped("m1", "2026-12-01"))).tip, undefined);
});

test("the invite tip comes after a week of lists", async () => {
  const sent = Array.from({ length: 6 }, (_, n) => text(`s${n}`, "list", "A list", `2026-12-0${n + 1}T13:00:00Z`)).join("");
  const other = await list(person() + item("x", "Dentist", "dateTime", "'2026-12-08T15:00:00.000Z'") + sent);
  assert.equal(other.tip, "invite");
  assert.ok(other.body.endsWith(`Tip: know someone who'd like a daily list of what's coming up? Text "invite" for a link to send them.`));
  const canvas = await list(person() + item("x", "Dentist", "dateTime", "'2026-12-08T15:00:00.000Z'") + sent + "INSERT INTO sources (personId, kind, domain, accessToken) VALUES ('p1', 'canvas', 'school.example', 'sealed');");
  assert.ok(canvas.body.endsWith(`Tip: know someone who'd like their deadlines texted too? Text "invite" for a link to send them.`));
});

test("a moved student gets the name tip once, then only the settings or invite tip at their moment", async () => {
  const held = person("tipsHeld", "1") + item("x", "Dentist", "dateTime, appointment", "'2026-12-07T19:00:00.000Z', 1");
  const first = await list(held);
  assert.equal(first.tip, "name");
  assert.ok(first.body.endsWith(`Tip: want your list to call you something else? Text "call me" and a name.`));
  const later = person("tipsHeld, tipsShown", `1, '["name"]'`) + item("x", "Dentist", "dateTime, appointment", "'2026-12-07T19:00:00.000Z', 1");
  assert.equal((await list(later)).tip, undefined);
  const sent = Array.from({ length: 6 }, (_, n) => text(`s${n}`, "list", "A list", `2026-12-0${n + 1}T13:00:00Z`)).join("");
  assert.equal((await list(later + sent)).tip, "invite");
});

test("only the first time of a repeating item keeps its reminder", async () => {
  const sql = person() + item("g", "Gym", "dateTime, repeat, remindAt", "'2026-12-07T23:00:00.000Z', 'weekly:1,3', '2026-12-07T22:00:00.000Z'");
  const { upcoming } = await listItems(database(sql), "p1", NOW);
  assert.deepEqual(upcoming.map((i) => i.remindAt), ["2026-12-07T22:00:00.000Z", null]);
});
