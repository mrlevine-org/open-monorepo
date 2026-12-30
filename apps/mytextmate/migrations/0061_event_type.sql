-- What kind of thing an event is, picked in the app ("Quiz", "Exam"): shown before its title on lists, "Quiz: Chapter 5"
-- (#1335). Null for none, for texted events and for Canvas items, whose kind starts their externalId.
ALTER TABLE events ADD COLUMN type TEXT;
