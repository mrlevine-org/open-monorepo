-- A number whose texts are refused 3 times in a row gets no more (decided 2026-11-02, after 2 partner-school numbers refused
-- every text for a month). Bandwidth's delivery reports count the refusals; a text from the number starts it over.
ALTER TABLE contacts ADD COLUMN refusedInRow INTEGER NOT NULL DEFAULT 0;
ALTER TABLE contacts ADD COLUMN stoppedAt TEXT;
ALTER TABLE contacts ADD COLUMN stoppedWhy TEXT;
