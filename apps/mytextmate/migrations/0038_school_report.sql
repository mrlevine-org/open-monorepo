-- What a paying school's weekly usage report needs (school reports slice 2, 2026-11-09), kept apart from `name`, which
-- is the name the student picked and the only one ever texted. Filled only for students at a school that pays.
ALTER TABLE users ADD COLUMN legalName TEXT;     -- from the Canvas profile: never texted
ALTER TABLE users ADD COLUMN schoolEmail TEXT;   -- the Canvas profile's primary email: never texted
-- The report's start and end dates. The move gave every moved student a createdAt of move day, so their real start is
-- legacy's, and a student already inactive in legacy keeps the day legacy last changed them. Empty means createdAt,
-- and active.
ALTER TABLE users ADD COLUMN signedUpAt TEXT;
ALTER TABLE users ADD COLUMN inactiveSince TEXT;
