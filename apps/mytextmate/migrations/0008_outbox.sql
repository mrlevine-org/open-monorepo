-- Sends an output refused for now (a rate limit or outage). The every-minute job retries each one for up to 3 hours.
CREATE TABLE outbox (
  id TEXT PRIMARY KEY,
  userId TEXT NOT NULL REFERENCES users (id),
  output TEXT NOT NULL,                            -- e.g. "Bandwidth"
  address TEXT NOT NULL,
  body TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,             -- retries so far; also claims each retry so it runs once
  error TEXT,                                      -- the latest refusal, for /reflect
  messageId TEXT,                                  -- from the output, once sent
  sentAt TEXT,
  gaveUpAt TEXT,                                   -- too old, or refused for good
  createdAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- The every-minute job looks up "what's still waiting", oldest first.
CREATE INDEX outboxWaiting ON outbox (createdAt) WHERE sentAt IS NULL AND gaveUpAt IS NULL;
