# 0002. A person's phone number is a column on `people`

Replaced by [0004](0004-move-the-old-worker-as-is.md) on 2026-12-12.

Date: 2026-12-07. Decided by Mr. Levine (#324).

## Decision

- **A person's number lives on their row in `people`:** `phone` (unique, so a text in finds its person), with
  `refusedInRow`, `stoppedAt` and `stoppedWhy` for a number our texts can't reach. No `contacts` table.
- **The channel isn't stored:** every number is a Bandwidth number. Each text already records its channel in `texts`.
- The fill copies the old `contacts` table into these columns.

## Why

- In the old database every person has exactly one number (16,536 people, 16,536 numbers, read 2026-12-07), all
  through Bandwidth. A table for one row per person is a join on every text in and out for nothing.
- It keeps the five nouns: a number belongs to a Person, as their settings do.

The trade-off: one number per person. A second channel (email, WhatsApp) or a second number means a migration then.
