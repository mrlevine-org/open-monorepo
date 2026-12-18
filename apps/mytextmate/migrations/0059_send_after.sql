-- A queued text waits until this time (UTC ISO) before the every-minute sender takes it (Mr. Levine, 2026-12-17, #765): a
-- correction text goes out in daytime hours. Null means send now. Lateness counts from this time, not from when it was queued.
ALTER TABLE messages ADD COLUMN sendAfter TEXT;
