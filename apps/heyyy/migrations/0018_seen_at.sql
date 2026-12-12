-- The email when a preview is ready (#455, ADR 0022) goes only to an owner who has left the request's page: the page
-- checks in every few seconds, and this is when it last did.
ALTER TABLE requests ADD COLUMN seen_at INTEGER;
