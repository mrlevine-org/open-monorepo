-- Signing in to the app with a code by text (#1334). A code is kept only scrambled, for a day, so texts and guesses can be
-- limited. It's never saved in messages: an imported account's first message starts its daily lists, and anyone can ask
-- for a code to anyone's number.
CREATE TABLE codes (
  id TEXT PRIMARY KEY,
  address TEXT NOT NULL,             -- the number it was texted to
  codeHash TEXT NOT NULL,            -- SHA-256 of the number and the code, hex
  tries INTEGER NOT NULL DEFAULT 0,
  usedAt TEXT,                       -- set by the first right try, so it works only once
  createdAt TEXT NOT NULL
);
CREATE INDEX codesByAddress ON codes (address, createdAt);
CREATE INDEX codesByCreatedAt ON codes (createdAt);

-- A phone or browser signed in to the app, by its token's hash.
CREATE TABLE sessions (
  tokenHash TEXT PRIMARY KEY,
  userId TEXT NOT NULL REFERENCES users (id),
  createdAt TEXT NOT NULL,
  usedAt TEXT NOT NULL               -- the last day it was used; 90 days unused ends it
);
CREATE INDEX sessionsByUser ON sessions (userId);
