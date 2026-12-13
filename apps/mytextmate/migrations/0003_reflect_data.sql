-- Saved for /reflect: what the user saw, what broke, and what the AI said when its answer wasn't fully usable.
ALTER TABLE incomingMessages ADD COLUMN reply TEXT;
ALTER TABLE incomingMessages ADD COLUMN error TEXT;
ALTER TABLE incomingMessages ADD COLUMN aiResponse TEXT;
