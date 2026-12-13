-- The weekly count counts only the service's own texts (lists, replies, reminders, habits): the week of Nov 13 also had
-- about 2,000 win-back invites to partner-school students with dead logins, which made it 1,591 against 412 getting lists, and an
-- invite is outreach, not someone using MyTextMate (2026-11-18).
UPDATE reportLog SET texted = (
    SELECT count(DISTINCT m.userId) FROM messages AS m
      JOIN connections AS c ON c.userId = m.userId AND c.input = 'canvas' AND c.domain = reportLog.school
    WHERE m.direction = 'out' AND m.status = 'sent' AND m.kind IN ('digest', 'reply', 'reminder', 'habit')
      AND m.createdAt >= strftime('%Y-%m-%dT%H:%M:%fZ', reportLog.date || ' 11:00:00', '-7 days')
      AND m.createdAt < strftime('%Y-%m-%dT%H:%M:%fZ', reportLog.date || ' 11:00:00'))
  WHERE length(date) = 10 AND date > '2026-11-06' AND receiving IS NOT NULL;
