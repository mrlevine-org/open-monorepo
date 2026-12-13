-- Why a carrier refused a text we sent, from Bandwidth's delivery report (e.g. "4770 destination-spam-detected"), so
-- the win-back invites can stop on signs carriers are filtering the shared number (decided 2026-11-04: carrier blocks,
-- not STOPs, are the harm to our partner school's lists). The index finds a text by the output's message ID as each report arrives.
ALTER TABLE messages ADD COLUMN deliveryError TEXT;
CREATE INDEX messagesByMessageId ON messages (messageId) WHERE messageId IS NOT NULL;
