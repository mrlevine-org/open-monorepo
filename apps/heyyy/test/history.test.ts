import assert from "node:assert/strict";
import { test } from "node:test";
import { ago, recentChanges, recordChange } from "../src/history.ts";
import { testDatabase } from "./fakes.ts";

const MINUTE = 60_000;

async function siteDb() {
  const db = testDatabase();
  await db.prepare("INSERT INTO owners (id, email, created_at) VALUES (?, ?, ?)").bind("o1", "owner@example.com", 0).run();
  await db.prepare("INSERT INTO sites (name, owner_id, title, created_at) VALUES (?, ?, ?, ?)").bind("potato", "o1", "Potato", 0).run();
  await db.prepare("INSERT INTO sites (name, owner_id, title, created_at) VALUES (?, ?, ?, ?)").bind("bakery", "o1", "Bakery", 0).run();
  return db;
}

test("a site's recent changes are its newest five, newest first, and only its own", async () => {
  const db = await siteDb();
  for (let i = 1; i <= 7; i++) await recordChange(db, "potato", `request ${i}`, `Change ${i}`, `sha${i}`, i * MINUTE);
  await recordChange(db, "bakery", "x", "Bakery change", "shaB", 100 * MINUTE);
  const recent = await recentChanges(db, "potato");
  assert.deepEqual(recent.map((c) => c.summary), ["Change 7", "Change 6", "Change 5", "Change 4", "Change 3"]);
});

test("times read like a person would say them", () => {
  const now = Date.UTC(2026, 11, 3, 17, 0);
  assert.equal(ago(now - 20_000, now), "just now");
  assert.equal(ago(now - MINUTE, now), "1 minute ago");
  assert.equal(ago(now - 5 * MINUTE, now), "5 minutes ago");
  assert.equal(ago(now - 60 * MINUTE, now), "1 hour ago");
  assert.equal(ago(now - 3 * 60 * MINUTE, now), "3 hours ago");
  assert.equal(ago(now - 26 * 60 * MINUTE, now), "yesterday");
  assert.equal(ago(now - 4 * 24 * 60 * MINUTE, now), "4 days ago");
  assert.equal(ago(Date.UTC(2026, 10, 20, 17, 0), now), "Nov 20, 2026");
});
