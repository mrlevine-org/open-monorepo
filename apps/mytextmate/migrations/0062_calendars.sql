-- Calendar links a person added in the app (#1336). Their events are pulled before each list, like Canvas items. The
-- link is as private as a password, so it's encrypted (see src/core/crypto.ts); `site` is what the app shows of it.
CREATE TABLE calendars (
  id TEXT PRIMARY KEY,
  userId TEXT NOT NULL REFERENCES users (id),
  name TEXT NOT NULL,
  url TEXT NOT NULL,   -- encrypted
  site TEXT NOT NULL,  -- e.g. "calendar.google.com"
  brokenAt TEXT,       -- when the link stopped working, UTC ISO
  createdAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX calendarsByUser ON calendars (userId);
