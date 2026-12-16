-- PAUSE stops someone's daily list until RESUME (Mr. Levine, 2026-12-12, #527): when they paused, null while lists come.
-- Reminders they asked for still come (2026-12-16).
ALTER TABLE users ADD COLUMN pausedAt TEXT;
