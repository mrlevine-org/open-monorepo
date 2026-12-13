-- A date with no time ("pack for Orlando tomorrow") is all day: listed under its day with no time, and kept until the
-- day ends, so its dateTime is 23:59 that day (decided 2026-10-27: saved at 9 AM, it vanished at 9 AM).
ALTER TABLE events ADD COLUMN allDay INTEGER NOT NULL DEFAULT 0;
