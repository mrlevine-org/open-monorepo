-- Each change's commit line (#191, ADR 0015), like "feat: add an About page". Recent changes shows it without its
-- type. NULL for changes made before this: they show their summary.
ALTER TABLE changes ADD COLUMN subject TEXT;
