-- A pulled item is saved once: its source's ID for it (Canvas's "assignment:123") is unique for a person and source, so
-- each pull updates it in place. The old database's eventsByExternalId.
CREATE UNIQUE INDEX items_by_external_id ON items (personId, source, externalId) WHERE externalId IS NOT NULL;
