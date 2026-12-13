-- Park world (2026-11-12): the park checks for news every 10 seconds, so texts are read by time; Mr. Levine's park
-- visits are counted by day (counts only) so /reflect can tell whether it motivates him; and each school's yearly
-- contract and renewal month, set by hand when it signs, for the Town Hall's vault and calendar.
CREATE INDEX messagesByCreatedAt ON messages (createdAt);
CREATE TABLE parkVisits (
  date TEXT PRIMARY KEY,       -- Eastern "YYYY-MM-DD"
  visits INTEGER NOT NULL DEFAULT 0
);
ALTER TABLE schools ADD COLUMN contract INTEGER;     -- dollars a year
ALTER TABLE schools ADD COLUMN renewsMonth INTEGER;  -- 1 to 12
