-- Max items and show class (roadmap step 9, slice 3, decided 2026-10-29 and 2026-10-30), like legacy's maxAssignments and
-- includeClass: a daily list stops at maxItems and ends "+3 more. Reply "what's coming up" to see them."
-- Null is "never chose": it follows the default in code (6 today, legacy's), which can change as data shows what works
-- (Mr. Levine, 2026-10-30). 0 is no limit, which the testers who joined before this keep until they set one. showClass
-- null follows the default (on); 0 leaves the class off pulled items ("Essay 2" instead of "Essay 2 (ENC1101)").
ALTER TABLE users ADD COLUMN maxItems INTEGER;
ALTER TABLE users ADD COLUMN showClass INTEGER;
UPDATE users SET maxItems = 0;
