-- Legacy accounts imported quietly from every school not yet moved (re-engagement slice 1, 2026-11-14): when each was
-- imported. The park doesn't count them as new people, and an imported person's first text gets the welcome, since
-- MyTextMate has never texted them.
ALTER TABLE users ADD COLUMN importedAt TEXT;
