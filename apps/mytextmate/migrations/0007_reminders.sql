-- "Remind me at 5:30" texts the user at that time, on top of the digest.
ALTER TABLE events ADD COLUMN remindAt TEXT;        -- when to text the reminder, UTC
ALTER TABLE events ADD COLUMN remindedAt TEXT;      -- when it was sent (or skipped), so it goes out once
ALTER TABLE events ADD COLUMN reminderError TEXT;   -- why it failed or was skipped, for /reflect

-- The scheduler looks up "whose reminder is due" every minute.
CREATE INDEX eventsByRemindAt ON events (remindAt) WHERE remindedAt IS NULL;
