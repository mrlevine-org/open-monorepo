-- How long a user waits for a reply, in 3 parts, for /reflect (decided 2026-10-27):
--   forward hop: createdAt - receivedAt (now createdAt is when the Worker got the text)
--   AI:          aiMs
--   the rest:    the reply's sentAt - createdAt - aiMs (database work and the send)
ALTER TABLE messages ADD COLUMN receivedAt TEXT;  -- in: when the input first got the text (Bandwidth's own time), UTC
ALTER TABLE messages ADD COLUMN aiMs INTEGER;     -- in: how long the AI took to read the text
