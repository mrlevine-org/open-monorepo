-- Sign-in codes (#226, ADR 0017; hardened in #280): the email carries a 6-digit code the owner types into heyyy, in
-- the browser that asked for it. Only an HMAC of the email and code (keyed by the SIGN_IN_KEY secret) and a hash of
-- the browser's sign-in cookie are kept. A code takes 3 tries; an email gets one code a minute, 6 an hour. Rows older
-- than a day are deleted as new codes go out. sign_in_links stays until the deploy after this one (#279), so the old
-- code still runs while this rolls out.
CREATE TABLE sign_in_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  browser_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  tries INTEGER NOT NULL DEFAULT 0,
  used_at INTEGER
);
CREATE INDEX sign_in_codes_by_email ON sign_in_codes (email, created_at);
