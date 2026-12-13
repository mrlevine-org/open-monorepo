-- What each user hid from their lists (Canvas slice 7a, 2026-10-29), shaped like legacy's skip lists so move day copies
-- them straight across: {"classes": [course IDs], "groups": [group IDs], "types": ["quiz", ...], "events": [item IDs]}.
-- Hidden items never show, and the Canvas pull skips them. See Muted in src/core/store.ts.
-- users.hideDone is no longer read: done items never show (decided 2026-10-29). It stays until a later migration, since
-- the code running while this one applies still reads it.
ALTER TABLE users ADD COLUMN muted TEXT NOT NULL DEFAULT '{}';
