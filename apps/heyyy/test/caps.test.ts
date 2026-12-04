import assert from "node:assert/strict";
import { test } from "node:test";
import { capReached, leftLine, OWNER_CAP, requestsToday, startOfDay } from "../src/caps.ts";
import { FIRST_DRAFT } from "../src/quiz.ts";
import { testDatabase } from "./fakes.ts";

test("a day starts at midnight in New York", () => {
  // 2026-12-04 15:30:45.250 in New York (UTC-5) is 20:30:45.250 UTC; the day began at 05:00 UTC.
  assert.equal(startOfDay(Date.UTC(2026, 11, 4, 20, 30, 45, 250)), Date.UTC(2026, 11, 4, 5, 0, 0));
  assert.equal(startOfDay(Date.UTC(2026, 11, 5, 4, 59, 59)), Date.UTC(2026, 11, 4, 5, 0, 0));
  assert.equal(startOfDay(Date.UTC(2026, 11, 5, 5, 0, 0)), Date.UTC(2026, 11, 5, 5, 0, 0));
});

test("today's requests count every outcome except heyyy's own errors, the first draft, other owners and other days", async () => {
  const db = testDatabase();
  const now = Date.UTC(2026, 11, 4, 20, 0);
  const today = startOfDay(now) + 1000;
  await db.prepare("INSERT INTO owners (id, email, created_at) VALUES ('o1', 'a@example.com', 0), ('o2', 'b@example.com', 0)").bind().run();
  await db.prepare("INSERT INTO sites (name, owner_id, title, created_at) VALUES ('potato', 'o1', 'Potato', 0), ('beet', 'o2', 'Beet', 0)").bind().run();
  const add = (owner: string, site: string, request: string, outcome: string | null, at: number) =>
    db.prepare("INSERT INTO requests (id, site_name, owner_id, request, step, outcome, created_at) VALUES (?, ?, ?, ?, 'finished', ?, ?)").bind(crypto.randomUUID(), site, owner, request, outcome, at).run();
  await add("o1", "potato", "a", "done", today);
  await add("o1", "potato", "b", "miss", today);
  await add("o1", "potato", "c", "notlive", today);
  await add("o1", "potato", "d", null, today);
  await add("o1", "potato", "e", "error", today);
  await add("o1", "potato", FIRST_DRAFT, "done", today);
  await add("o1", "potato", "f", "done", startOfDay(now) - 1000);
  await add("o2", "beet", "g", "done", today);
  assert.equal(await requestsToday(db, "o1", now), 4);
  assert.equal(await requestsToday(db, "o2", now), 1);
});

test("the owner's words for the cap", () => {
  assert.equal(OWNER_CAP, 50);
  assert.equal(leftLine(9), "9 requests left today.");
  assert.equal(leftLine(1), "1 request left today.");
  assert.equal(capReached(50), "You've used all 50 of today's requests. They come back at midnight.");
});
