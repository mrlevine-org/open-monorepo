-- A request split into one-thing parts (#175, ADR 0012). Both stay NULL for a request that wasn't split.
-- JSON array of the parts heyyy is making, in order (at most 3)
ALTER TABLE requests ADD COLUMN parts TEXT;
-- Which part is running now, from 0
ALTER TABLE requests ADD COLUMN part INTEGER;
