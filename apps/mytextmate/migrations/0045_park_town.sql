-- Admin park slices 4 to 7 (2026-11-12): the lighthouse, the Post Office and groundskeepers, the Harbor and the
-- Friends' Plaza, monuments and Renewal Day.
-- Running totals the park can't count from rows that get deleted: 'deadlinesMet' (the Help floor: a dated list item
-- done before its time, counted from 2026-11-12) and 'trustYears' (the Trust floor: years in a row every paying school
-- renewed with no carrier block, set by hand when a school renews; carrier blocks after its updatedAt break it).
CREATE TABLE tallies (
  name TEXT PRIMARY KEY,
  value INTEGER NOT NULL DEFAULT 0,
  updatedAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
-- When a paying school last renewed, set by hand when it does: Renewal Day's fireworks run for 7 days after.
ALTER TABLE schools ADD COLUMN renewedAt TEXT;
