-- A site being started (#199, ADR 0016): the start quiz's answers, kept until the owner picks a name and the site
-- is made. One per owner; the row is deleted once the site exists.
CREATE TABLE new_sites (
  owner_id TEXT PRIMARY KEY REFERENCES owners(id) ON DELETE CASCADE,
  -- JSON array of the answers so far, in question order
  answers TEXT NOT NULL DEFAULT '[]',
  -- JSON options for the next question, kept so a reload doesn't ask the AI again; NULL until written
  options TEXT,
  updated_at INTEGER NOT NULL
);
