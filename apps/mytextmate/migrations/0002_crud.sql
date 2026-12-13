-- One row per piece of feedback, so it can be read without digging through every text.
CREATE TABLE feedback (
  id TEXT PRIMARY KEY,
  userId TEXT NOT NULL REFERENCES users (id),
  body TEXT NOT NULL,
  createdAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- A text can now become several actions, stored comma-separated, e.g. "createEvent,updateEvent".
ALTER TABLE incomingMessages RENAME COLUMN action TO actions;
UPDATE incomingMessages SET actions = 'createEvent' WHERE actions = 'addEvent';
