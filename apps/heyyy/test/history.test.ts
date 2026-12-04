import assert from "node:assert/strict";
import { test } from "node:test";
import { ago, changeLine, changesOfRequest, claimUndo, recentChanges, recordChange, releaseUndo } from "../src/history.ts";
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
  for (let i = 1; i <= 7; i++) await recordChange(db, "potato", `request ${i}`, `Change ${i}`, `sha${i}`, `feat: change ${i}`, i * MINUTE);
  await recordChange(db, "bakery", "x", "Bakery change", "shaB", "feat: bakery change", 100 * MINUTE);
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

test("a change reads as its commit line without the type, or its summary from before commit lines were kept", () => {
  assert.equal(changeLine({ summary: "Added an About page.", subject: "feat: add an About page", created_at: 0 }), "Add an About page");
  assert.equal(changeLine({ summary: "x", subject: "docs: call the site the shop", created_at: 0 }), "Call the site the shop");
  assert.equal(changeLine({ summary: "Wrote a home page about your garden.", subject: null, created_at: 0 }), "Wrote a home page about your garden.");
});

test("an undone change leaves Recent changes, can be claimed once, and is given back if the undo fails", async () => {
  const db = await siteDb();
  await recordChange(db, "potato", "one", "Change 1", "sha1", "feat: change 1", MINUTE, "r1");
  await recordChange(db, "potato", "two", "Change 2", "sha2", "feat: change 2", 2 * MINUTE, "r1");
  const made = await changesOfRequest(db, "potato", "r1");
  assert.deepEqual(made.map((c) => c.summary), ["Change 1", "Change 2"]);
  assert.equal(await claimUndo(db, "bakery", made[0].id), null);
  assert.equal((await claimUndo(db, "potato", made[0].id))?.commit_sha, "sha1");
  assert.equal(await claimUndo(db, "potato", made[0].id), null);
  assert.deepEqual((await recentChanges(db, "potato")).map((c) => c.summary), ["Change 2"]);
  assert.deepEqual((await changesOfRequest(db, "potato", "r1")).map((c) => c.summary), ["Change 2"]);
  await releaseUndo(db, made[0].id);
  assert.equal((await recentChanges(db, "potato")).length, 2);
});
