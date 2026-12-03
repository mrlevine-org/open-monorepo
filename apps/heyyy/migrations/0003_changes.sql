-- Each change heyyy committed to a site (#155): shown as the site's recent changes, and what undo reverts (#133).
CREATE TABLE changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_name TEXT NOT NULL REFERENCES sites(name) ON DELETE CASCADE,
  request TEXT NOT NULL,
  summary TEXT NOT NULL,
  commit_sha TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX changes_by_site ON changes (site_name, created_at DESC);
