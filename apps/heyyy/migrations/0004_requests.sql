-- Each request an owner made (#151): it runs in the background as a Workflow, and its page follows `step`.
-- Caps (#132) count these, and misses (#89) are the ones whose outcome is 'miss'.
CREATE TABLE requests (
  id TEXT PRIMARY KEY,
  site_name TEXT NOT NULL REFERENCES sites(name) ON DELETE CASCADE,
  owner_id TEXT NOT NULL REFERENCES owners(id),
  request TEXT NOT NULL,
  -- reading, changing, checking, publishing, finished
  step TEXT NOT NULL,
  -- done, miss, error or notlive once finished; NULL while it runs
  outcome TEXT,
  -- what changed, or why not
  message TEXT,
  created_at INTEGER NOT NULL,
  finished_at INTEGER
);

CREATE INDEX requests_by_owner ON requests (owner_id, created_at);
CREATE INDEX requests_by_site ON requests (site_name, created_at);
