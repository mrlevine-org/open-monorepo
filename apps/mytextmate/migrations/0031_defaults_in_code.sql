-- Defaults live in code, not in users' rows (Mr. Levine, 2026-10-30): a row holds only what the user chose, and an empty
-- setting follows the default in src/core/defaults.ts, so a default can change for everyone who never chose.
-- sendTime, skipDays, timeZone and lookAheadDays were stored with defaults ('08:00', '[]', 'America/New_York', 7);
-- SQLite can't drop NOT NULL or a default in place, so the table is rebuilt with the same rows, and a value equal to the
-- old default becomes "never chose". hideDone is dropped: done items never show (decided 2026-10-29).
-- Other tables point to users, so their foreign key checks wait until the end (D1's way to rebuild a table). The rows go
-- back into a table already named users: putting a parent row back is what clears its children's pending checks, so a
-- table renamed into place afterward would fail them (found on a practice run with production's rows, 2026-10-30).
PRAGMA defer_foreign_keys = true;
CREATE TABLE usersCopy AS SELECT * FROM users;
DROP TABLE users;
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  sendTime TEXT,                                   -- local time of the daily digest, "HH:mm"
  skipDays TEXT,                                   -- JSON list of weekdays to skip, 0 = Sunday
  timeZone TEXT,
  lookAheadDays INTEGER,
  nextSendAt TEXT,                                 -- set by the scheduler
  createdAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  optedOut INTEGER NOT NULL DEFAULT 0,
  queuedFor TEXT,
  featuresUsed TEXT NOT NULL DEFAULT '[]',
  tipsShown TEXT NOT NULL DEFAULT '[]',
  muted TEXT NOT NULL DEFAULT '{}',
  quietKey TEXT,
  greeting TEXT,
  name TEXT,
  maxItems INTEGER,
  showClass INTEGER
);
INSERT INTO users (id, sendTime, skipDays, timeZone, lookAheadDays, nextSendAt, createdAt, optedOut, queuedFor, featuresUsed,
    tipsShown, muted, quietKey, greeting, name, maxItems, showClass)
  SELECT id, NULLIF(sendTime, '08:00'), NULLIF(skipDays, '[]'), NULLIF(timeZone, 'America/New_York'), NULLIF(lookAheadDays, 7),
    nextSendAt, createdAt, optedOut, queuedFor, featuresUsed, tipsShown, muted, quietKey, greeting, name, maxItems, showClass
  FROM usersCopy;
DROP TABLE usersCopy;
CREATE INDEX usersByNextSendAt ON users (nextSendAt);
