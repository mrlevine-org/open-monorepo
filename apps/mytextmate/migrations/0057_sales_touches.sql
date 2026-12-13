-- The War Room's sales force (Mr. Levine, 2026-11-21): one row per touch to a school, an email, call or meeting with its
-- one key contact, up to 3 per school (day 0, 4 and 11), then on to the next school. Logged by Claude once Mr. Levine has
-- sent it (`npm run touch`); the park counts them by day.
CREATE TABLE salesTouches (
  id INTEGER PRIMARY KEY,
  schoolId TEXT NOT NULL REFERENCES schools (id),
  touch INTEGER NOT NULL CHECK (touch BETWEEN 1 AND 3),
  kind TEXT NOT NULL DEFAULT 'email' CHECK (kind IN ('email', 'call', 'meeting')),
  contact TEXT,               -- the key contact's name and role
  at TEXT NOT NULL,           -- when it went out (UTC)
  UNIQUE (schoolId, touch)
);
CREATE INDEX salesTouchesAt ON salesTouches (at);
