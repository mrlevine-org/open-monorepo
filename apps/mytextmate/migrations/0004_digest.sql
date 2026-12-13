-- One row per user per local date a digest was due. The primary key makes a second send that day impossible.
CREATE TABLE sendLog (
  userId TEXT NOT NULL REFERENCES users (id),
  date TEXT NOT NULL,                              -- the user's local date, "YYYY-MM-DD"
  messageId TEXT,                                  -- from the output, once sent
  error TEXT,                                      -- why it failed, for /reflect
  createdAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (userId, date)
);

-- The scheduler looks up "whose nextSendAt has passed" every minute.
CREATE INDEX usersByNextSendAt ON users (nextSendAt);
