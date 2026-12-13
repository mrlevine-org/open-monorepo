-- Admin park slice 3, the Campus Quarter (2026-11-12): each school MyTextMate sells to, and where it stands, from what
-- the school did: 'lead' (a lot), 'talking' (it replied: a construction site), 'paying' (it signed: a building, sized by
-- its students getting texts). Rows are added and moved by hand when a school acts, never for what Mr. Levine sends.
-- Kept in the database, not the code, so the open-source repo never shows a school's deal.
CREATE TABLE schools (
  id TEXT PRIMARY KEY,         -- a short name, e.g. "ucf"
  name TEXT NOT NULL,          -- shown under the park
  domain TEXT,                 -- the school's Canvas address, to count its students; may be unknown for a lead
  stage TEXT NOT NULL DEFAULT 'lead' CHECK (stage IN ('lead', 'talking', 'paying')),
  stageAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
