-- The park as one structure per astrological house (Mr. Levine, 2026-11-18).
--
-- The weekly count our partner school's report leads with, and the park's 7th house shows, is now the students who got a text that
-- week (at least one text sent to someone who connected the school's Canvas, in the 7 days before Friday 6 AM Eastern),
-- so the park and the report always match. Past Fridays are counted again from messages, which keep their rows after
-- their wording is cleared; legacy's Nov 6 row stays empty, since legacy sent that week's first lists.
ALTER TABLE reportLog ADD COLUMN texted INTEGER;
UPDATE reportLog SET texted = (
    SELECT count(DISTINCT m.userId) FROM messages AS m
      JOIN connections AS c ON c.userId = m.userId AND c.input = 'canvas' AND c.domain = reportLog.school
    WHERE m.direction = 'out' AND m.status = 'sent'
      AND m.createdAt >= strftime('%Y-%m-%dT%H:%M:%fZ', reportLog.date || ' 11:00:00', '-7 days')
      AND m.createdAt < strftime('%Y-%m-%dT%H:%M:%fZ', reportLog.date || ' 11:00:00'))
  WHERE length(date) = 10 AND date > '2026-11-06' AND receiving IS NOT NULL;

-- The 7th house's pipeline board (and School pipeline slice 4): each school's budget owner, last touch, next step and
-- its date, in the database so deal details reach the park from any computer and never the public repo.
ALTER TABLE schools ADD COLUMN budgetOwner TEXT;
ALTER TABLE schools ADD COLUMN lastTouchAt TEXT;
ALTER TABLE schools ADD COLUMN nextStep TEXT;
ALTER TABLE schools ADD COLUMN nextStepAt TEXT;
