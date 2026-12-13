-- Canvas slice 8b (2026-10-29). A hidden pulled item keeps its row, flagged hidden, so "show club fair" and "what's
-- hidden?" know its name (decided 2026-10-29). Lists, to-dos and reminders skip hidden rows.
ALTER TABLE events ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;
-- Each connection's groups, saved by every pull like its classes, so "hide my bio study group" can find a group's ID:
-- [{"id": 30, "name": "Bio study group"}].
ALTER TABLE connections ADD COLUMN groups TEXT NOT NULL DEFAULT '[]';
