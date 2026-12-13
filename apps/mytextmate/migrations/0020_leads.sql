-- Students whose school hasn't turned on the inherited Canvas key: people to sell to (decided 2026-10-26).
-- One row per student and school, from the Canvas link's school picker.
CREATE TABLE leads (
  userId TEXT NOT NULL REFERENCES users (id),
  domain TEXT NOT NULL,        -- the school's Canvas address, e.g. "hbs.instructure.com"
  name TEXT,                   -- the school's name as Canvas's search shows it
  createdAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (userId, domain)
);

-- The school's name, picked with its address, so the page Canvas sends the student back to can name it.
ALTER TABLE links ADD COLUMN domainName TEXT;
