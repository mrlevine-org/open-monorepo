# 0019. Content in the site, records in apps/classroom

Date: 2026-12-15. Decided by Mr. Levine (#645).

Replaces [0011](0011-arcade-and-ungraded.md).

## Decision

- **apps/ follows Mr. Levine's three hats:** `classroom` (teacher), `mytextmate` (MyTextMate) and `heyyy` (website manager). `admin` stays his one portal across all three ([0017](0017-a-daily-watcher-in-admin.md)).
- **Public content lives in `sites/mrlevine`,** served by heyyy at www.mrlevine.com: the lessons, the glossary, and the games, as pages at `/games/<game>/`. A game runs in the browser.
- **Student records live in `apps/classroom`,** a Worker with no pages: Google sign-in, saved scores, grading to Canvas, and 209's lab logins (still PowerShell on Mr. Levine's PC, in `apps/classroom/209/`). Later teaching chores, such as attendance (#651), belong here too.
- **`apps/arcade`, `apps/ungraded` and `apps/209` fold into `apps/classroom`.**
- **The game pages reach classroom at www.mrlevine.com/api/...,** the address they're served from, through a service binding from heyyy or a Workers route. Which one is chosen when sign-in is built (#296).

## Why

- [0018](0018-one-mr-levine-brand.md) made arcade a classroom tool, not a product for other teachers, so 0011's reason to keep Canvas out of it is gone.
- A game is a page; only saving a score needs a backend. As a page, a game ships like a lesson.
- heyyy only ever serves public files. Grades, rosters, scores and lab accounts never reach it (0018).
- Scores and grading in one Worker share one database, with no API between them.
- The switch of www.mrlevine.com for Jan 4 (#447) stays as planned.

The trade-offs: two systems sit behind www.mrlevine.com, with one link between them to keep working. 209's PowerShell sits inside a TypeScript app's folder.
