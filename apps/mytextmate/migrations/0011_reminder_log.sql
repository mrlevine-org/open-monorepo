-- One row per reminder or habit text: sent, skipped or failed. Events are deleted once they pass, and a habit
-- moves to tomorrow, so the event row can't keep this for /reflect (reflect 2026-10-25).
CREATE TABLE reminderLog (
  id TEXT PRIMARY KEY,
  userId TEXT NOT NULL REFERENCES users (id),
  eventId TEXT NOT NULL,                           -- no foreign key: the event is usually deleted by the time /reflect looks
  remindAt TEXT NOT NULL,                          -- when it was due, UTC
  messageId TEXT,                                  -- from the output, once sent
  error TEXT,                                      -- why it failed or was skipped
  createdAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Replaced by the log. No event in production has one (checked 2026-10-25).
ALTER TABLE events DROP COLUMN reminderError;
