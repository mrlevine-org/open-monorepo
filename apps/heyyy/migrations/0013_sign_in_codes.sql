-- Sign-in codes (#226, ADR 0017): the email carries a 6-digit code the owner types into heyyy. Only a SHA-256 hash
-- of the email and code is kept. Only the newest code for an email counts. `tries` counts guesses at it: a code takes
-- 5, and an email 10 an hour across its codes, so a short code can't be guessed. sign_in_links stays until the
-- deploy after this one, so the old code still runs while this rolls out.
CREATE TABLE sign_in_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  tries INTEGER NOT NULL DEFAULT 0,
  used_at INTEGER
);
CREATE INDEX sign_in_codes_by_email ON sign_in_codes (email, created_at);
