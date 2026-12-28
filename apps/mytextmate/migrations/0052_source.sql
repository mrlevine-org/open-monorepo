-- How someone started, where their first text alone can't say it once its wording is cleared at 30 days (park charts
-- slice 1, 2026-11-17): the school's short name for a first text that was its keyword, 'app' for an old-app sign-up the scoop
-- brought in. The park works out the rest from other columns (invitedBy, importedAt, tipsHeld, an invite sent).
ALTER TABLE users ADD COLUMN source TEXT;
-- When this ran, it also saved the keyword's starters so far, by their first text. New ones are saved as they start
-- (src/core/handleIncoming.ts), and the school's name is kept out of the code (2026-12-27).
UPDATE users SET source = 'app'
  WHERE importedAt IS NULL AND EXISTS (SELECT 1 FROM messages AS m WHERE m.userId = users.id AND m.kind = 'welcome');
