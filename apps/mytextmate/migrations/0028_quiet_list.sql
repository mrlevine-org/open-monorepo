-- The quiet empty list (roadmap step 9, decided 2026-10-29, like legacy's plannerEmpty): a daily list with nothing to do
-- goes out once, then not again until it would say something different. This is what the last one said: "clear" for an
-- all-clear, or "next:<event id>:<dateTime>" for one that only named the next thing past the look-ahead. Null once a
-- real list goes out.
ALTER TABLE users ADD COLUMN quietKey TEXT;
