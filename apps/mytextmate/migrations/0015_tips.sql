-- One tip a day in the digest teaches a feature the user hasn't used (decided 2026-10-26, see src/core/tips.ts).
-- A tip shows only for a feature in neither list. Kept apart so /reflect can tell whether a tip led to use.
ALTER TABLE users ADD COLUMN featuresUsed TEXT NOT NULL DEFAULT '[]';  -- JSON list of features the user has used
ALTER TABLE users ADD COLUMN tipsShown TEXT NOT NULL DEFAULT '[]';     -- JSON list of features whose tip was sent

-- Existing users: what they already used, from their thread and events. All of it is under 30 days old, so reply
-- wording is still there. GLOB, unlike LIKE, matches case.
UPDATE users SET featuresUsed = (
  SELECT json_group_array(feature) FROM (
    SELECT 'done' AS feature WHERE EXISTS (
      SELECT 1 FROM messages WHERE userId = users.id AND kind = 'reply' AND (body GLOB '*Nice, * done*' OR body GLOB '*Done: *'))
    UNION ALL SELECT 'remind' WHERE EXISTS (SELECT 1 FROM messages WHERE userId = users.id AND kind = 'reminder')
      OR EXISTS (SELECT 1 FROM events WHERE userId = users.id AND repeat IS NULL AND remindAt IS NOT NULL)
    UNION ALL SELECT 'todo' WHERE EXISTS (SELECT 1 FROM events WHERE userId = users.id AND dateTime IS NULL)
      OR EXISTS (SELECT 1 FROM messages WHERE userId = users.id AND kind = 'reply' AND body GLOB '*Added: To do:*')
    UNION ALL SELECT 'habit' WHERE EXISTS (SELECT 1 FROM events WHERE userId = users.id AND repeat IS NOT NULL)
      OR EXISTS (SELECT 1 FROM messages WHERE userId = users.id AND kind = 'habit')
    UNION ALL SELECT 'schedule' WHERE EXISTS (
      SELECT 1 FROM messages WHERE userId = users.id AND kind = 'reply' AND body GLOB '*Settings updated:*text*')
  )
);
