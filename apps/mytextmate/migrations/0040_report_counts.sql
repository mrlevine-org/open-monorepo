-- Each report's counts (decided 2026-11-09: the report leads with the change since the last one, and /reflect reads the
-- trend). Students who connected the school's Canvas, by status, then what MyTextMate did for them that week.
ALTER TABLE reportLog ADD COLUMN students INTEGER;
ALTER TABLE reportLog ADD COLUMN receiving INTEGER;     -- get their daily list
ALTER TABLE reportLog ADD COLUMN reconnect INTEGER;     -- Canvas login stopped working
ALTER TABLE reportLog ADD COLUMN nothingDue INTEGER;    -- working login, nothing on their list
ALTER TABLE reportLog ADD COLUMN optedOut INTEGER;
ALTER TABLE reportLog ADD COLUMN unreachable INTEGER;   -- their number refuses texts
ALTER TABLE reportLog ADD COLUMN connected INTEGER;     -- connected or reconnected Canvas that week
ALTER TABLE reportLog ADD COLUMN lists INTEGER;         -- daily lists texted that week
ALTER TABLE reportLog ADD COLUMN examHeadsUps INTEGER;  -- lists that opened with an exam heads-up
ALTER TABLE reportLog ADD COLUMN deadlinesAhead INTEGER; -- Canvas deadlines in the next 7 days on receiving students' lists

-- When this ran, it also saved legacy's last report (Fri Nov 6, 2026), so the first new one showed the change since.
-- Those counts are a school's own, so they're only in the database (2026-12-27).
