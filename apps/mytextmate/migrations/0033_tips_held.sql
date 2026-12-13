-- Tips held back for a user until a /reflect turns them on (decided 2026-11-01): moved partner-school students get lists just
-- like legacy's on move day, with no tips. 1 holds them.
ALTER TABLE users ADD COLUMN tipsHeld INTEGER NOT NULL DEFAULT 0;
