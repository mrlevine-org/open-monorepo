-- Which owner each site belongs to. `name` is the site's repo name in Artifacts (namespace `sites`).
-- A row is written before the repo is made, so two owners can never get the same name.

CREATE TABLE sites (
  name TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES owners (id),
  title TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX sites_by_owner ON sites (owner_id, created_at);
