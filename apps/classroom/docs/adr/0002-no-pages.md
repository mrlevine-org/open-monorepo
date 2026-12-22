# 0002. ungraded has no pages: a scheduled Worker, with holds in the park

Students seeing grades only in Canvas replaced by [0012](0012-a-units-grade-by-minutes.md) on 2026-12-22: they also see their classwork grade so far on the unit's page.

Moved to `apps/classroom` on 2026-12-15 ([root ADR 0019](../../../../docs/adr/0019-content-in-the-site-records-in-classroom.md)). Students see their game progress on www.mrlevine.com, not in arcade, and classroom now also saves scores, still with no pages.

Date: 2026-12-06. Decided by Mr. Levine.

Replaces part of [0001](0001-completion-grading.md) (students sign in with an email link to see their grades, at app.mrlevine.com).

## Decision

- **ungraded is a scheduled Worker with no pages.** On a timer, it reads arcade's scores and Canvas's quizzes and test submissions, checks tests for plagiarism, and sends grades to Canvas.
- **Students see their grades in Canvas,** and their game progress in arcade. Nothing to sign in to here.
- **Mr. Levine decides holds in the park,** his admin portal for every app ([root ADR 0005](../../../../docs/adr/0005-park-is-the-admin-portal.md)).
- **A player becomes a student by email:** a player's Google email matches the Canvas student with that email.

## Why

- Canvas already shows grades, "visible right away" (0001). A second place to look adds nothing for students.
- No pages means no sign-in to build or keep safe, and less student data on show.
- A timer runs with Mr. Levine's PC off, unlike 209.

The trade-off: holds wait on the park, which isn't in the monorepo yet (#21).
