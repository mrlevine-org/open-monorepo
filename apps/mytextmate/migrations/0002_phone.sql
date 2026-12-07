-- A person's phone number, on their row (ADR 0002): every person has one, all through Bandwidth. Unique, so a text in
-- finds its person. A number our texts can't reach is stopped: 3 refused in a row, or the carrier says it's gone.
ALTER TABLE people ADD COLUMN phone TEXT;
ALTER TABLE people ADD COLUMN refusedInRow INTEGER NOT NULL DEFAULT 0;
ALTER TABLE people ADD COLUMN stoppedAt TEXT;
ALTER TABLE people ADD COLUMN stoppedWhy TEXT;
CREATE UNIQUE INDEX people_phone ON people (phone);
