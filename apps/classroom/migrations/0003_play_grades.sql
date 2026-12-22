-- Each play's grade, 0 to 100, and whether it was a good play (ADR 0011). Plays from before have neither.
ALTER TABLE plays ADD COLUMN grade integer;
ALTER TABLE plays ADD COLUMN good integer;
