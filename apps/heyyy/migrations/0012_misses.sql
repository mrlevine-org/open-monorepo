-- Misses (#89, heyyy ADR 0004): each thing heyyy couldn't do, kept so they can be grouped into roadmap issues.
-- One row per part, so a part skipped inside a bigger request is saved too. A request that failed because heyyy
-- itself broke is not a miss.
CREATE TABLE misses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_name TEXT NOT NULL REFERENCES sites(name) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  -- the part the owner asked for, in their words (the whole request when it wasn't split)
  part TEXT NOT NULL,
  -- what heyyy told the owner
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX misses_by_time ON misses (created_at);
