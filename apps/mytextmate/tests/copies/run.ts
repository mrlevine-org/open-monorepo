// Checks that two copies of one event don't pile up or cost a repeat, and that an update keeps its title (see
// src/core/copies.ts). No AI, no database.
//   npm run test:copies

import { keepTitles, mergeCopies } from "../../src/core/copies.ts";
import type { Action } from "../../src/core/actions.ts";
import type { KnownEvent } from "../../src/core/interpreter.ts";

const series: KnownEvent = { id: "series", title: "House cleaned", localDateTime: "2026-11-03T23:59", done: false, repeat: "biweekly:2", allDay: true };
const timedSeries: KnownEvent = { ...series, localDateTime: "2026-11-03T08:20", allDay: undefined };
const copy: KnownEvent = { id: "copy", title: "House cleansed", localDateTime: "2026-11-03T08:20", done: false };
const call: KnownEvent = { id: "call", title: "Call mom", localDateTime: "2026-11-03T15:00", done: false };

const checks: [string, Action[], KnownEvent[], Action[]][] = [
  [
    "a saved all-day series texted again with a time gets that time",
    [{ type: "createEvent", title: "House cleansed", localDateTime: "2026-11-03T08:20" }],
    [series],
    [{ type: "updateEvent", eventId: "series", localDateTime: "2026-11-03T08:20", allDay: false }],
  ],
  [
    "a saved one-time event texted again with a new time moves",
    [{ type: "createEvent", title: "call mom", localDateTime: "2026-11-03T17:00", remind: true }],
    [call],
    [{ type: "updateEvent", eventId: "call", localDateTime: "2026-11-03T17:00", remind: true }],
  ],
  ["a different short word is a different event", [{ type: "createEvent", title: "Call tom", localDateTime: "2026-11-03T17:00" }], [call], [{ type: "createEvent", title: "Call tom", localDateTime: "2026-11-03T17:00" }]],
  ["another day is a new event", [{ type: "createEvent", title: "Call mom", localDateTime: "2026-11-04T15:00" }], [call], [{ type: "createEvent", title: "Call mom", localDateTime: "2026-11-04T15:00" }]],
  ["deleting the series of two copies deletes the one-time copy", [{ type: "deleteEvent", eventId: "series" }], [timedSeries, copy], [{ type: "deleteEvent", eventId: "copy" }]],
  ["deleting the one-time copy stays", [{ type: "deleteEvent", eventId: "copy" }], [timedSeries, copy], [{ type: "deleteEvent", eventId: "copy" }]],
  ["deleting a series with no copy stays", [{ type: "deleteEvent", eventId: "series" }], [timedSeries], [{ type: "deleteEvent", eventId: "series" }]],
  [
    "deleting both copies deletes both",
    [{ type: "deleteEvent", eventId: "series" }, { type: "deleteEvent", eventId: "copy" }],
    [timedSeries, copy],
    [{ type: "deleteEvent", eventId: "series" }, { type: "deleteEvent", eventId: "copy" }],
  ],
];

const errand: KnownEvent = { id: "errand", title: "Pick up 6 boxes of tiles from the store", localDateTime: "2026-11-26T23:59", done: false, allDay: true };
const move = (title: string): Action => ({ type: "updateEvent", eventId: "errand", title, localDateTime: "2026-11-26T09:00" });
const time: Action = { type: "updateEvent", eventId: "errand", localDateTime: "2026-11-26T09:00" };

const titleChecks: [string, Action[], string, Action[]][] = [
  ["a new time with a few of the title's words keeps the title", [move("Pick up tiles")], "Change November 26 to pick up tiles 9:00am", [time]],
  ["a new word in the title is a rename", [move("Pick up 6 boxes of tiles from Home Depot")], "the tiles are from home depot", [move("Pick up 6 boxes of tiles from Home Depot")]],
  ["words in a new order are a rename", [move("Tiles pick up")], "call it tiles pick up", [move("Tiles pick up")]],
  ["the same words stay", [move("pick up 6 boxes of tiles from the store")], "9am", [move("pick up 6 boxes of tiles from the store")]],
  ["saying rename lets it shorten", [move("Pick up tiles")], "rename it to pick up tiles", [move("Pick up tiles")]],
  ["a done with a shorter title is still done", [{ type: "updateEvent", eventId: "errand", title: "Tiles", done: true }], "got the tiles", [{ type: "updateEvent", eventId: "errand", done: true }]],
];

let failed = 0;
for (const [name, actions, text, expected] of titleChecks) {
  const actual = keepTitles(actions, [errand], text);
  if (JSON.stringify(actual) === JSON.stringify(expected)) continue;
  failed++;
  console.log(`FAIL ${name}\n  expected ${JSON.stringify(expected)}\n  got      ${JSON.stringify(actual)}`);
}
for (const [name, actions, events, expected] of checks) {
  const actual = mergeCopies(actions, events);
  if (JSON.stringify(actual) === JSON.stringify(expected)) continue;
  failed++;
  console.log(`FAIL ${name}\n  expected ${JSON.stringify(expected)}\n  got      ${JSON.stringify(actual)}`);
}
console.log(`${checks.length + titleChecks.length - failed}/${checks.length + titleChecks.length} passed`);
if (failed) process.exit(1);
