-- The last pull from an input like Canvas, for /reflect and planner analysis (decided 2026-10-28): when it ran, how many
-- items the input had for the user, and whether it stopped at the runaway guard before reading them all.
ALTER TABLE connections ADD COLUMN lastPullAt TEXT;
ALTER TABLE connections ADD COLUMN lastPullItems INTEGER;
ALTER TABLE connections ADD COLUMN lastPullStopped INTEGER NOT NULL DEFAULT 0;
