-- Each site's start quiz (#169, ADR 0011): three questions whose answers become the brief's About section.
-- No row means the quiz hasn't started. The request box stays hidden until `finished_at` is set.
CREATE TABLE quizzes (
  site_name TEXT PRIMARY KEY REFERENCES sites(name) ON DELETE CASCADE,
  -- JSON array of the owner's answers so far, in question order
  answers TEXT NOT NULL DEFAULT '[]',
  -- JSON options for the next question, kept so a reload doesn't ask the AI again; NULL until written
  options TEXT,
  finished_at INTEGER
);
