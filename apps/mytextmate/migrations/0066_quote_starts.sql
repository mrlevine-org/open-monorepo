-- Who started a quote, so one internet address can start only a few a day (#1461): a code made from the address, the day and
-- a secret, never the address itself. Cleared after a day.
ALTER TABLE quotes ADD COLUMN startedFrom TEXT;
