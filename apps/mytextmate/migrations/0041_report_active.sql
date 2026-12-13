-- The report counts only students actively using MyTextMate (Mr. Levine, 2026-11-09: a fresh start), and opt-outs only
-- that week, from students who were getting their list (not replies to a win-back invite).
ALTER TABLE reportLog ADD COLUMN users INTEGER;            -- receiving texts, or Canvas connected with nothing due
ALTER TABLE reportLog ADD COLUMN stoppedThisWeek INTEGER;  -- texted STOP that week after getting a list in the 30 days before
ALTER TABLE reportLog ADD COLUMN emailed INTEGER NOT NULL DEFAULT 1; -- 0: counts saved, no email (before reports start)
UPDATE reportLog SET users = receiving + nothingDue WHERE users IS NULL AND receiving IS NOT NULL AND date != '2026-11-06';
