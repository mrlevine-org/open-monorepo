import assert from "node:assert/strict";
import { test } from "node:test";
import { dayOf, MOST_A_DAY, toSend, whenToSend } from "../src/index.ts";

test("at most 5 texts a day", () => {
  assert.equal(MOST_A_DAY, 5);
});

test("7 AM sharp may send and 9 PM sharp waits", () => {
  const seven = new Date("2027-06-15T11:00:00Z"); // 7:00 AM EDT
  assert.equal(whenToSend(seven).getTime(), seven.getTime());
  const nine = new Date("2027-06-16T01:00:00Z"); // 9:00 PM EDT
  assert.equal(whenToSend(nine).toISOString(), "2027-06-16T11:00:00.000Z"); // next day 7:00 AM EDT
});

test("outside quiet hours sends now", () => {
  const noon = new Date("2027-06-15T16:00:00Z"); // noon EDT
  assert.equal(whenToSend(noon).getTime(), noon.getTime());
});

test("inside quiet hours waits until 7 AM Eastern", () => {
  const late = new Date("2027-06-16T02:30:00Z"); // 10:30 PM EDT
  assert.equal(whenToSend(late).toISOString(), "2027-06-16T11:00:00.000Z");
  const early = new Date("2027-06-15T09:30:00Z"); // 5:30 AM EDT
  assert.equal(whenToSend(early).toISOString(), "2027-06-15T11:00:00.000Z");
});

test("spring forward in 2027 (March 14)", () => {
  // 10 PM EST on March 13; clocks jump to EDT that night.
  const late = new Date("2027-03-14T03:00:00Z");
  assert.equal(whenToSend(late).toISOString(), "2027-03-14T11:00:00.000Z");
  const seven = new Date("2027-03-14T11:00:00Z");
  assert.equal(whenToSend(seven).getTime(), seven.getTime());
});

test("fall back in 2027 (November 7)", () => {
  // 10 PM EDT on November 6; clocks fall back to EST that night.
  const late = new Date("2027-11-07T02:00:00Z");
  assert.equal(whenToSend(late).toISOString(), "2027-11-07T12:00:00.000Z");
  const seven = new Date("2027-11-07T12:00:00Z");
  assert.equal(whenToSend(seven).getTime(), seven.getTime());
});

test("dayOf is the Eastern day, YYYY-MM-DD", () => {
  assert.equal(dayOf(new Date("2027-06-15T03:30:00Z")), "2027-06-14");
  assert.equal(dayOf(new Date("2027-06-15T04:30:00Z")), "2027-06-15");
  assert.equal(dayOf(new Date("2027-01-01T04:59:00Z")), "2026-12-31");
});

test("everything waiting that fits goes as its own text", () => {
  assert.deepEqual(toSend(["a", "b"], 2), { texts: ["a", "b"], left: [] });
});

test("6 waiting with 0 sent folds the rest into the last text", () => {
  assert.deepEqual(toSend(["a", "b", "c", "d", "e", "f"], 0), {
    texts: ["a", "b", "c", "d", "e\n+1 more, see the board"],
    left: [],
  });
});

test("2 waiting with 4 sent folds the second into the one allowed text", () => {
  assert.deepEqual(toSend(["a", "b"], 4), { texts: ["a\n+1 more, see the board"], left: [] });
});

test("1 waiting with 5 sent leaves it for tomorrow", () => {
  assert.deepEqual(toSend(["a"], 5), { texts: [], left: ["a"] });
});
