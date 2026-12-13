-- Greeting and name (roadmap step 9, slice 2, decided 2026-10-29 and 2026-10-30): daily lists open like legacy's, with
-- "{greeting} {name}, here's your next 7 days:". Null greeting goes by the send time ("Good morning"); null name leaves it
-- out ("Good morning, here's ...").
-- Legacy's greeting and name copy straight across on move day.
ALTER TABLE users ADD COLUMN greeting TEXT;
ALTER TABLE users ADD COLUMN name TEXT;
