-- Segments per person in the admin park (Mr. Levine, 2026-11-12): sent and received texts are billed at different rates,
-- so each received text keeps its segment count and Bandwidth's ID (from the incoming callback), and each invoice keeps
-- what received texts cost: Bandwidth's own charge and the carriers' fees (Verizon charges none for received texts).
ALTER TABLE invoices ADD COLUMN inboundSegments INTEGER; -- received toll-free SMS segments billed
ALTER TABLE invoices ADD COLUMN inbound REAL;            -- what those segments cost of Bandwidth's own charges
ALTER TABLE invoices ADD COLUMN carrierInbound REAL;     -- carrier fees for received SMS
