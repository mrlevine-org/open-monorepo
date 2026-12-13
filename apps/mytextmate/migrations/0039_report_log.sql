-- One row per school report sent (school reports slice 3, 2026-11-09), so a report goes out once a week even if the
-- scheduled job runs twice, and /reflect can see that it went.
CREATE TABLE reportLog (
  school TEXT NOT NULL,       -- the school's Canvas address, e.g. "school.instructure.com"
  date TEXT NOT NULL,         -- the report's local date, "YYYY-MM-DD"
  messageId TEXT,             -- from Cloudflare Email, once sent
  error TEXT,                 -- why it failed
  createdAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (school, date)
);
