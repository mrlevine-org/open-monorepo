import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FILL_SQL } from "../src/fill.ts";
import { MIGRATIONS } from "../scripts/migrations.ts";

const here = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8");

// Made-up rows only: never a real person's data.
function oldDatabase(rows: string): string {
  const path = join(mkdtempSync(join(tmpdir(), "mytextmate-")), "old.sqlite");
  // The old database may hold rows whose person is gone, so it opens without foreign-key checks.
  const old = new DatabaseSync(path, { enableForeignKeyConstraints: false });
  old.exec(here("old-schema.sql"));
  old.exec(rows);
  old.close();
  return path;
}

function fill(rows: string): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(MIGRATIONS);
  db.exec(`ATTACH DATABASE '${oldDatabase(rows)}' AS old`);
  db.exec(FILL_SQL);
  return db;
}

const SAMPLE = `
INSERT INTO users (id, sendTime, listIds, source) VALUES ('p1', '08:00', '["e2","e1"]', 'app');
INSERT INTO events (id, userId, title, input) VALUES ('e1', 'p1', 'dentist', 'Bandwidth');
INSERT INTO events (id, userId, title, input, course) VALUES ('e2', 'p1', 'Essay 2', 'canvas', 'ENC1101');
INSERT INTO messages (id, userId, direction, kind, channel, eventId) VALUES ('m1', 'p1', 'out', 'digest', 'Bandwidth', NULL);
INSERT INTO messages (id, userId, direction, kind, channel, eventId) VALUES ('m2', 'p1', 'out', 'reminder', 'Bandwidth', 'e1');
INSERT INTO connections (userId, input, domain, accessToken) VALUES ('p1', 'canvas', 'school.example', 'sealed');
INSERT INTO links (tokenHash, userId, purpose, expiresAt) VALUES ('h1', 'p1', 'canvas', '2026-12-07T00:00:00Z');
INSERT INTO contacts (userId, output, address, refusedInRow, stoppedAt, stoppedWhy) VALUES ('p1', 'Bandwidth', '+15555550100', 3, '2026-12-01T00:00:00Z', 'refused');
`;

test("a person keeps their list and how they started", () => {
  const person = fill(SAMPLE).prepare("SELECT * FROM people").get();
  assert.equal(person?.sendTime, "08:00");
  assert.equal(person?.list, '["e2","e1"]');
  assert.equal(person?.cameFrom, "app");
});

test("a texted item has no source; a Canvas item keeps it", () => {
  const items = fill(SAMPLE).prepare("SELECT id, personId, source, course FROM items ORDER BY id").all();
  assert.deepEqual(items.map((i) => ({ ...i })), [
    { id: "e1", personId: "p1", source: null, course: null },
    { id: "e2", personId: "p1", source: "canvas", course: "ENC1101" },
  ]);
});

test("a digest becomes a list, and a reminder points at its item", () => {
  const texts = fill(SAMPLE).prepare("SELECT id, kind, itemId FROM texts ORDER BY id").all();
  assert.deepEqual(texts.map((t) => ({ ...t })), [
    { id: "m1", kind: "list", itemId: null },
    { id: "m2", kind: "reminder", itemId: "e1" },
  ]);
});

test("a connection becomes a source, and links come along", () => {
  const db = fill(SAMPLE);
  assert.deepEqual({ ...db.prepare("SELECT personId, kind, domain FROM sources").get() }, {
    personId: "p1", kind: "canvas", domain: "school.example",
  });
  assert.equal(db.prepare("SELECT personId FROM links").get()?.personId, "p1");
});

test("a person's number comes from their contact, stopped or not (ADR 0002)", () => {
  const person = fill(SAMPLE).prepare("SELECT phone, refusedInRow, stoppedAt, stoppedWhy FROM people").get();
  assert.deepEqual({ ...person }, { phone: "+15555550100", refusedInRow: 3, stoppedAt: "2026-12-01T00:00:00Z", stoppedWhy: "refused" });
});

test("rows whose person is gone are left behind", () => {
  const db = fill(`${SAMPLE}
    INSERT INTO events (id, userId, title, input) VALUES ('e9', 'gone', 'orphan', 'Bandwidth');
    INSERT INTO messages (id, userId, direction, kind, channel) VALUES ('m9', 'gone', 'in', 'text', 'Bandwidth');`);
  assert.equal(db.prepare("SELECT count(*) AS n FROM items").get()?.n, 2);
  assert.equal(db.prepare("SELECT count(*) AS n FROM texts").get()?.n, 2);
});

test("every old column has a place in the new tables", () => {
  const db = fill("");
  const renamed: Record<string, string> = {
    "users.listIds": "list", "users.source": "cameFrom",
    "events.userId": "personId", "events.input": "source",
    "messages.userId": "personId", "messages.eventId": "itemId",
    "connections.userId": "personId", "connections.input": "kind",
    "links.userId": "personId",
    "contacts.userId": "id", "contacts.address": "phone",
  };
  // Not kept on purpose: every number is a Bandwidth number (ADR 0002).
  const dropped = ["contacts.output"];
  const pairs = { users: "people", events: "items", messages: "texts", connections: "sources", links: "links", contacts: "people" };
  for (const [oldTable, newTable] of Object.entries(pairs)) {
    const columns = (schema: string, table: string) =>
      db.prepare("SELECT name FROM pragma_table_info(?, ?)").all(table, schema).map((c) => String(c.name));
    const newColumns = columns("main", newTable);
    for (const column of columns("old", oldTable)) {
      if (dropped.includes(`${oldTable}.${column}`)) continue;
      const target = renamed[`${oldTable}.${column}`] ?? column;
      assert.ok(newColumns.includes(target), `${oldTable}.${column} has no place in ${newTable}`);
    }
  }
});
