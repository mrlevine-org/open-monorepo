-- How many form submissions each site has had today (#105, ADR 0019): a site gets at most 50 a day. Only the count
-- is kept, never what visitors sent. `day` is the start of the day in ms (caps.ts); old days are deleted as new
-- ones count.
CREATE TABLE form_counts (
  site_name TEXT NOT NULL REFERENCES sites(name) ON DELETE CASCADE,
  day INTEGER NOT NULL,
  submissions INTEGER NOT NULL,
  PRIMARY KEY (site_name, day)
);
