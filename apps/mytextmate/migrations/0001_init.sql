-- Columns use camelCase to match the code (see CLAUDE.md Naming).
-- Times ending in "At" or named dateTime are UTC ISO strings.

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  sendTime TEXT NOT NULL DEFAULT '08:00',          -- local time of the daily digest
  skipDays TEXT NOT NULL DEFAULT '[]',             -- JSON list of weekdays to skip, 0 = Sunday
  timeZone TEXT NOT NULL DEFAULT 'America/New_York',
  lookAheadDays INTEGER NOT NULL DEFAULT 7,
  hideDone INTEGER NOT NULL DEFAULT 1,             -- 1 = true
  nextSendAt TEXT,                                 -- set by the scheduler
  createdAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- How to reach a user: one row per output, e.g. ("Bandwidth", "+15551234567").
CREATE TABLE contacts (
  userId TEXT NOT NULL REFERENCES users (id),
  output TEXT NOT NULL,
  address TEXT NOT NULL,
  PRIMARY KEY (output, address)
);

CREATE TABLE events (
  id TEXT PRIMARY KEY,
  userId TEXT NOT NULL REFERENCES users (id),
  title TEXT NOT NULL,
  dateTime TEXT NOT NULL,
  input TEXT NOT NULL,                             -- which input it came from, e.g. "Bandwidth"
  done INTEGER NOT NULL DEFAULT 0,
  createdAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX eventsByUserAndTime ON events (userId, dateTime);

-- Every incoming message and what the core did with it. Feeds /pulse.
CREATE TABLE incomingMessages (
  id TEXT PRIMARY KEY,
  userId TEXT NOT NULL REFERENCES users (id),
  input TEXT NOT NULL,
  body TEXT NOT NULL,
  action TEXT NOT NULL,                            -- an Action type, or "unsorted"
  createdAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
