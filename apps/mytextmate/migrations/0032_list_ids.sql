-- Numbered lists (decided 2026-11-01): the event IDs of the last list each user got, item 1 first, as a JSON array.
-- "done 3" or "remind me 2" means that item (see src/core/numbers.ts). A list with no items empties it.
ALTER TABLE users ADD COLUMN listIds TEXT NOT NULL DEFAULT '[]';
