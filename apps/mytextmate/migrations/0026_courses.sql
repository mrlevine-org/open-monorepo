-- Each connection's classes, saved by every pull (Canvas slice 8a, 2026-10-29), so "hide ENC1101" and "show ENC1101" can
-- find a class's ID, even one whose items are all hidden: [{"id": 123, "code": "ENC1101", "name": "Composition I"}].
ALTER TABLE connections ADD COLUMN courses TEXT NOT NULL DEFAULT '[]';
