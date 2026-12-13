-- Events pulled from an input like Canvas (roadmap step 8, slice 4). `externalId` is the item's ID there, so each pull
-- updates the same event instead of adding a copy. `course` is its class, shown after the title ("Essay 2 (ENC1101)").
ALTER TABLE events ADD COLUMN externalId TEXT;
ALTER TABLE events ADD COLUMN course TEXT;
CREATE UNIQUE INDEX eventsByExternalId ON events (userId, input, externalId) WHERE externalId IS NOT NULL;
