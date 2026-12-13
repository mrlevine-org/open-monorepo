-- Step 6, slice 2 (decided 2026-10-25): the outbox folds into messages, so each text is one row from first try to
-- last. sendLog keeps only its job as the lock that stops a second digest. Plus indexes the every-minute jobs need
-- once our partner school moves.

-- A text out: "sent", "queued" (refused for now, retried every minute for up to 3 hours), "gaveUp" (still refused
-- after that), or "failed" (refused for good, skipped, or no way to send). Texts in have none.
ALTER TABLE messages ADD COLUMN status TEXT;
ALTER TABLE messages ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;  -- retries so far; also claims each retry so it runs once
ALTER TABLE messages ADD COLUMN sentAt TEXT;                         -- when it went out; later than createdAt if it was retried

UPDATE messages SET status = CASE WHEN messageId IS NOT NULL THEN 'sent' ELSE 'failed' END, sentAt = CASE WHEN messageId IS NOT NULL THEN createdAt END
  WHERE direction = 'out';
-- Replies from before message IDs were saved kept a failed send on their text's row ("send: ..."). Those failed;
-- the rest were sent.
UPDATE messages SET status = 'failed', error = (SELECT text.error FROM messages AS text WHERE text.id = messages.replyTo)
  WHERE direction = 'out' AND kind = 'reply' AND messageId IS NULL
    AND EXISTS (SELECT 1 FROM messages AS text WHERE text.id = messages.replyTo AND text.error LIKE '%send:%');
UPDATE messages SET status = 'sent', sentAt = createdAt
  WHERE direction = 'out' AND kind = 'reply' AND messageId IS NULL AND status = 'failed' AND error IS NULL;

-- The outbox's 3 rows: apologies queued by hand on 2026-10-23 for replies lost to the Bandwidth 429, all sent.
-- They answer no single text, so they come in as replies with no replyTo.
INSERT INTO messages (id, userId, direction, kind, channel, body, messageId, error, status, attempts, sentAt, createdAt)
  SELECT id, userId, 'out', 'reply', output, body, messageId, error,
    CASE WHEN sentAt IS NOT NULL THEN 'sent' WHEN gaveUpAt IS NOT NULL THEN 'gaveUp' ELSE 'queued' END,
    attempts, sentAt, createdAt
  FROM outbox;
DROP TABLE outbox;

-- The every-minute retry looks up "what's still queued", oldest first.
CREATE INDEX messagesQueued ON messages (createdAt) WHERE status = 'queued';
-- The hourly cleanup looks up "wording older than 30 days". Cleared rows leave this index, so it stays small.
CREATE INDEX messagesWithWording ON messages (createdAt) WHERE body IS NOT NULL;

-- sendLog is only the lock now: the digest itself, and any error, are in messages.
ALTER TABLE sendLog DROP COLUMN messageId;
ALTER TABLE sendLog DROP COLUMN error;

-- Every send looks up the user's phone number.
CREATE INDEX contactsByUser ON contacts (userId);
-- Every minute, past one-time events are deleted.
CREATE INDEX eventsPast ON events (dateTime) WHERE repeat IS NULL;
