-- Digests go through a queue so every student due at the same minute gets one (step 6, slice 2b, 2026-10-25).
-- queuedFor is the nextSendAt a digest was queued for, so the every-minute job queues each digest once.
ALTER TABLE users ADD COLUMN queuedFor TEXT;
