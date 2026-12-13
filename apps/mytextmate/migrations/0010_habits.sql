-- "daily" for a habit (meds, vitamins): its reminder text goes out every day, and it stays out of the digest.
ALTER TABLE events ADD COLUMN repeat TEXT;
