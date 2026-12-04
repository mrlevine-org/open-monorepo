-- Undo (#133, ADR 0013): which request made each change, so its Done banner can offer Undo for every change it made,
-- and when a change was undone, so Recent changes stops listing it and it can't be undone twice. NULL for changes
-- made before this: they have no banner left to undo from.
ALTER TABLE changes ADD COLUMN request_id TEXT;
ALTER TABLE changes ADD COLUMN undone_at INTEGER;
CREATE INDEX changes_by_request ON changes (request_id);
