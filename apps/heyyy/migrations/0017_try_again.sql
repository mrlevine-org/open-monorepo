-- Try again (#377, ADR 0022): a waiting change goes back to the agent with the owner's note. It counts toward the
-- day's cap when it's asked, not when the request began, so each try is a row here. `started_at` is when the current
-- try began, for telling a try that died from one still running.
ALTER TABLE requests ADD COLUMN started_at INTEGER;
CREATE TABLE retries (
  request_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX retries_owner ON retries (owner_id, created_at);
