-- Words that must never be published (#1259, ADR 0014). Mr. Levine's list is added by hand, never by a migration: this file is public.
CREATE TABLE private_words (
  word text PRIMARY KEY COLLATE NOCASE NOT NULL,
  created_at integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
