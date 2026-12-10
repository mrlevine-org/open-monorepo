-- A request filed as a public GitHub issue (#372, ADR 0020) keeps the issue's number, so its status can come from it (#376).
ALTER TABLE requests ADD COLUMN issue_number INTEGER;
