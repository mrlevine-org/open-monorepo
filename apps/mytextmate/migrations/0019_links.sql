-- One-time links texted to a user, like the one "canvas" gets for connecting Canvas (2026-10-28). Only a hash of each
-- link's token is kept, so the table alone can't open anyone's link.
CREATE TABLE links (
  tokenHash TEXT PRIMARY KEY,  -- SHA-256 of the token, hex
  userId TEXT NOT NULL REFERENCES users (id),
  purpose TEXT NOT NULL,       -- which input it connects, e.g. "canvas"
  domain TEXT,                 -- the address picked on the way, e.g. a school's Canvas site
  expiresAt TEXT NOT NULL,     -- UTC ISO
  usedAt TEXT,                 -- set once the link has done its job, so it works only once
  createdAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
