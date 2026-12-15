# 0011. apps/mrlevine splits into arcade and ungraded

Replaced by [0019](0019-content-in-the-site-records-in-classroom.md) on 2026-12-15.

Date: 2026-12-06. Decided by Mr. Levine.

Replaces part of [0008](0008-mvps-by-q3.md) (`apps/mrlevine` becomes the grading app at app.mrlevine.com, where students sign in).

## Decision

- **No app is named mrlevine.** Its two jobs become two apps, each named for what it does.
- **arcade** (`apps/arcade`): short, replayable CS games that any teacher's students can play. It keeps players and scores, never grades, and never talks to Canvas. At arcade.mrlevine.com for now ([arcade ADR 0001](../../apps/arcade/docs/adr/0001-scores-only-google-sign-in.md)).
- **ungraded** (`apps/ungraded`): grades Mr. Levine's classes. It pulls arcade's scores and does all the Canvas work, with no pages of its own; holds are decided in the park ([ungraded ADR 0002](../../apps/ungraded/docs/adr/0002-no-pages.md)).

## Why

- Every app here is Mr. Levine's, so his name doesn't tell one apart. 209 and heyyy are named for their job.
- The games can serve other CS teachers; grading serves one class. Keeping Canvas out of arcade is what lets it travel.

The trade-off: two apps to start instead of one, and #111 (student sign-in) closes because ungraded has nothing to sign in to.
