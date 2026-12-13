-- Texts in that aren't handled yet (2026-11-14, after 8 texts were lost Nov 4 to 13): one row from the moment a text
-- arrives until it's handled, so the every-minute job can try again when the AI is slow or down, tell the person once
-- that it has their text, and never act on one twice. Almost always empty.
CREATE TABLE pendingTexts (
  id TEXT PRIMARY KEY,                -- the text's row in messages
  address TEXT NOT NULL,              -- who sent it, e.g. a phone number (its input is the message's channel)
  isNew INTEGER NOT NULL DEFAULT 0,   -- 1 for a new number's first text, so a later try still welcomes them
  tryAt TEXT NOT NULL,                -- when the latest try started; a try is given 5 minutes before another starts
  applying INTEGER NOT NULL DEFAULT 0, -- 1 once the AI answered and changes began: never run again, since they'd apply twice
  notedAt TEXT                        -- when the person was told it's running slow (once)
);
