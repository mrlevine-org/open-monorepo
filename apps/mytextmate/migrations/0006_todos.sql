-- A to-do is an event with no dateTime, so dateTime becomes optional.
-- SQLite can't drop NOT NULL in place, so the table is rebuilt with the same rows.
CREATE TABLE eventsNew (
  id TEXT PRIMARY KEY,
  userId TEXT NOT NULL REFERENCES users (id),
  title TEXT NOT NULL,
  dateTime TEXT,                                   -- empty for a to-do
  input TEXT NOT NULL,
  done INTEGER NOT NULL DEFAULT 0,
  createdAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
INSERT INTO eventsNew (id, userId, title, dateTime, input, done, createdAt)
  SELECT id, userId, title, dateTime, input, done, createdAt FROM events;
DROP TABLE events;
ALTER TABLE eventsNew RENAME TO events;
CREATE INDEX eventsByUserAndTime ON events (userId, dateTime);
