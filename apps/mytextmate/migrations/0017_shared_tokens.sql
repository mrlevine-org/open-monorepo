-- Access tokens shared by every Worker copy, so each copy doesn't mint its own. Bandwidth (from its support,
-- 2026-10-27): minting a token per request caused the 429s; reuse one until about 60 s before it expires.
CREATE TABLE tokens (
  name TEXT PRIMARY KEY,      -- e.g. "bandwidth:<client ID>"
  value TEXT NOT NULL,
  expiresAt INTEGER NOT NULL  -- ms since 1970, UTC
);
