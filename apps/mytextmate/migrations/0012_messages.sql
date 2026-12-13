-- Every text in and out, one row each, so each user has one thread (decided 2026-10-25).
-- Replaces incomingMessages (texts in, with the reply on the same row) and reminderLog (reminder and habit texts).
CREATE TABLE messages (
  id TEXT PRIMARY KEY,
  userId TEXT NOT NULL REFERENCES users (id),
  direction TEXT NOT NULL,                         -- "in" or "out"
  kind TEXT NOT NULL,                              -- in: "text"; out: "reply", "digest", "reminder" or "habit"
  channel TEXT NOT NULL,                           -- the input or output it went through, e.g. "Bandwidth"
  body TEXT,                                       -- the wording, cleared after 30 days
  actions TEXT,                                    -- in: Action types, a keyword, "chitChat" or "unsorted"
  aiResponse TEXT,                                 -- in: the AI's raw answer when any of it couldn't be used, cleared after 30 days
  replyTo TEXT,                                    -- out: the text this replies to
  eventId TEXT,                                    -- out: the reminder's or habit's event (no foreign key: it's often deleted)
  messageId TEXT,                                  -- out: from the output, once sent
  error TEXT,                                      -- what went wrong, for /reflect
  createdAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- A user's thread, newest first, and a text's reply.
CREATE INDEX messagesByUser ON messages (userId, createdAt);
CREATE INDEX messagesByReplyTo ON messages (replyTo) WHERE replyTo IS NOT NULL;

-- Texts in. Their old error column mixed AI and send errors, so it stays on the text.
INSERT INTO messages (id, userId, direction, kind, channel, body, actions, aiResponse, error, createdAt)
  SELECT id, userId, 'in', 'text', input, body, actions, aiResponse, error, createdAt FROM incomingMessages;

-- Their replies, a moment later so a thread sorts text first. Reply message IDs were never saved.
INSERT INTO messages (id, userId, direction, kind, channel, body, replyTo, createdAt)
  SELECT id || '-reply', userId, 'out', 'reply', input, reply, id,
    strftime('%Y-%m-%dT%H:%M:%fZ', createdAt, '+0.001 seconds')
  FROM incomingMessages WHERE reply IS NOT NULL;

-- Reminder and habit texts. Their wording was never saved.
INSERT INTO messages (id, userId, direction, kind, channel, eventId, messageId, error, createdAt)
  SELECT id, userId, 'out',
    CASE WHEN eventId IN (SELECT id FROM events WHERE repeat = 'daily') THEN 'habit' ELSE 'reminder' END,
    'Bandwidth', eventId, messageId, error, createdAt
  FROM reminderLog;

DROP TABLE incomingMessages;
DROP TABLE reminderLog;
