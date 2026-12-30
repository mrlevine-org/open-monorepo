-- How many people reached each setup screen, and paid, a day (#1369). Counts only: nothing says who.
CREATE TABLE setupCounts (
  date TEXT NOT NULL,          -- UTC "YYYY-MM-DD"
  step INTEGER NOT NULL,       -- the screen, 1 to 7, or 8 for a first payment
  people INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (date, step)
);
