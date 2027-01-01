-- A college signing itself up (ADR 0007): its quote, and how far along its checklist is. Its price is saved as shown, so a
-- later change to the formula never changes a quote. The link's token is kept only as a hash.
CREATE TABLE quotes (
  number INTEGER PRIMARY KEY AUTOINCREMENT, -- shown as MTM-1001 for 1
  tokenHash TEXT NOT NULL UNIQUE,
  college TEXT NOT NULL,
  domain TEXT,                 -- its Canvas address, once known
  students INTEGER NOT NULL,   -- headcount
  term TEXT NOT NULL CHECK (term IN ('semester', 'year')),
  price INTEGER NOT NULL,      -- whole dollars, for the term
  start TEXT,                  -- when students start, e.g. "Fall 2027"
  reviewedAt TEXT,             -- its IT office finished its review
  keyOnAt TEXT,                -- its Canvas key is on
  keySeen INTEGER,             -- 1 when we checked the key ourselves, 0 when they told us
  po TEXT,                     -- its purchase order's number
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
CREATE INDEX quotesByCreatedAt ON quotes (createdAt);

-- Every signature on an agreement, with what it agreed to. Never changed after: a new price or start ends it (endedAt) and
-- asks for a new one.
CREATE TABLE signatures (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  quote INTEGER NOT NULL REFERENCES quotes (number),
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  agreement TEXT NOT NULL,     -- the agreement's date, e.g. "2026-12-31"
  college TEXT NOT NULL,
  students INTEGER NOT NULL,
  term TEXT NOT NULL,
  price INTEGER NOT NULL,
  start TEXT NOT NULL,
  signedAt TEXT NOT NULL,
  endedAt TEXT,
  countersignedAt TEXT         -- when Mr. Levine signed; nothing about the quote changes after that
);
CREATE INDEX signaturesByQuote ON signatures (quote);
