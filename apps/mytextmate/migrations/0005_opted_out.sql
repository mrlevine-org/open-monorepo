-- Set by STOP and cleared by START (see src/core/keywords.ts). Opted-out users get no digests.
ALTER TABLE users ADD COLUMN optedOut INTEGER NOT NULL DEFAULT 0;
