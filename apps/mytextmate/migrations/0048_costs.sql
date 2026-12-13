-- Costs in the admin park (2026-11-12): each text's segment count, saved from Bandwidth's delivery report, for a live
-- estimate of this month's cost; and Bandwidth's invoices, which the Worker fetches itself each month (Bandwidth bills
-- on the 7th for the month before), for the real cost. Counts and dollars only.
ALTER TABLE messages ADD COLUMN segments INTEGER;
CREATE TABLE invoices (
  file TEXT PRIMARY KEY,         -- Bandwidth's invoice file, e.g. "BWUS10760736_2026_11_07.csv"
  invoiceDate TEXT NOT NULL,     -- "2026-11-07"
  periodStart TEXT,              -- the texting it covers, from its usage rows' service dates
  periodEnd TEXT,
  total REAL NOT NULL,           -- dollars, taxes included
  own REAL NOT NULL,             -- Bandwidth's own charges, without its minimum top-up
  minimum REAL NOT NULL,         -- the "Minimum Billing Charge" top-up to Bandwidth's monthly minimum
  carrier REAL NOT NULL,         -- carriers' network access fees
  taxes REAL NOT NULL,
  segments INTEGER NOT NULL,     -- outbound toll-free SMS segments billed
  outbound REAL NOT NULL,        -- what those segments cost of Bandwidth's own charges
  carrierSms REAL NOT NULL,      -- carrier fees for SMS
  carrierSegments INTEGER NOT NULL,
  savedAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE TABLE billingRequests (
  id TEXT PRIMARY KEY,           -- Bandwidth's billing report ID
  requestedAt TEXT NOT NULL,
  doneAt TEXT,
  error TEXT
);
