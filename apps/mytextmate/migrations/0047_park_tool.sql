-- Park as a tool (2026-11-12): when a carrier's failure report came (the park's grey bird flies home then), which rooms
-- Mr. Levine opens each day (counts only, for /reflect), and the question of the week the park pins on its notice board,
-- kept so /reflect can read it.
ALTER TABLE messages ADD COLUMN failedAt TEXT;
CREATE INDEX messagesByFailedAt ON messages (failedAt) WHERE failedAt IS NOT NULL;
CREATE INDEX messagesBySentAt ON messages (sentAt) WHERE sentAt IS NOT NULL;
CREATE TABLE parkRooms (
  date TEXT NOT NULL,          -- Eastern "YYYY-MM-DD"
  room TEXT NOT NULL,
  visits INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (date, room)
);
CREATE TABLE parkQuestions (
  week TEXT PRIMARY KEY,       -- the Monday it starts, Eastern "YYYY-MM-DD"
  question TEXT NOT NULL,
  but TEXT,
  createdAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
