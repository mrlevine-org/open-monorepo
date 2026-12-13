-- How someone started, where their first text alone can't say it once its wording is cleared at 30 days (park charts
-- slice 1, 2026-11-17): the school's name for a first text that was the partner-school keyword, 'app' for an old-app sign-up the scoop
-- brought in. The park works out the rest from other columns (invitedBy, importedAt, tipsHeld, an invite sent).
ALTER TABLE users ADD COLUMN source TEXT;
UPDATE users SET source = 'school'
  WHERE upper(trim((SELECT m.body FROM messages AS m WHERE m.userId = users.id AND m.direction = 'in' ORDER BY m.createdAt LIMIT 1), ' .!')) = 'SCHOOL';
UPDATE users SET source = 'app'
  WHERE importedAt IS NULL AND EXISTS (SELECT 1 FROM messages AS m WHERE m.userId = users.id AND m.kind = 'welcome');
