-- A request filed as an issue is answered by an Action that reports back (#376, ADR 0022): what it's doing now, shown
-- to the owner and then dropped, and the pull request whose preview is waiting for them.
ALTER TABLE requests ADD COLUMN note TEXT;
ALTER TABLE requests ADD COLUMN preview_pr INTEGER;
