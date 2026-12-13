-- A user's connection to an input that needs their login, like Canvas (roadmap step 8, slice 3). One per user and input.
-- Tokens are encrypted (see src/core/crypto.ts), so the table alone can't reach anyone's account.
CREATE TABLE connections (
  userId TEXT NOT NULL REFERENCES users (id),
  input TEXT NOT NULL,         -- e.g. "canvas"
  domain TEXT NOT NULL,        -- e.g. the school's Canvas address
  accountId TEXT,              -- the user's ID there, e.g. their Canvas user ID
  accessToken TEXT NOT NULL,   -- encrypted
  refreshToken TEXT,           -- encrypted
  expiresAt TEXT,              -- when the access token runs out, UTC ISO
  connectedAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (userId, input)
);
