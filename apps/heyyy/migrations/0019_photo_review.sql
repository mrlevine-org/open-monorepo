-- Mr. Levine's OK on a change's photos before it goes live (#637, ADR 0023): the hash of the one-time link texted to
-- him. The link itself is never stored.
ALTER TABLE requests ADD COLUMN review_hash TEXT;
