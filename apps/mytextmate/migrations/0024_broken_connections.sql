-- When a connection stopped working: the input refused our login, e.g. the student removed MyTextMate in Canvas or the
-- school turned the key off (Canvas slice 6, 2026-10-29). Pulls skip it, and the student was texted once to reconnect.
-- Connecting again clears it.
ALTER TABLE connections ADD COLUMN brokenAt TEXT;
