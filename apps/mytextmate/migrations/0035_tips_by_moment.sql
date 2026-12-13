-- Tips by moment (Mr. Levine, 2026-11-02): a tip shows only when its moment comes, at most one a week.
ALTER TABLE events ADD COLUMN appointment INTEGER NOT NULL DEFAULT 0; -- 1: something they go to (dentist, class, meeting)
ALTER TABLE users ADD COLUMN lastTipAt TEXT;                          -- when their last tip went out, for the weekly cap

-- Everyone who got the reminder tip so far saw the old, unclear wording ("want a reminder text too?", changed
-- 2026-11-01), so they get the clear one once, on a day with an appointment.
UPDATE users SET tipsShown = (SELECT json_group_array(value) FROM json_each(users.tipsShown) WHERE value != 'remind')
WHERE EXISTS (SELECT 1 FROM json_each(users.tipsShown) WHERE value = 'remind');
