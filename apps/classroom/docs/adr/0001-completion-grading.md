# 0001. Completion grading, synced to Canvas, from Q3

"Answer keys live only in Canvas, never in this repo" replaced by [root ADR 0030](../../../../docs/adr/0030-open-item-banks.md) on 2026-12-24.

Classwork grades visible in Canvas right away replaced by [0012](0012-a-units-grade-by-minutes.md) on 2026-12-22: they reach Canvas after the due date.

Moved to `apps/classroom` on 2026-12-15 ([root ADR 0019](../../../../docs/adr/0019-content-in-the-site-records-in-classroom.md)).

Student sign-in and app.mrlevine.com replaced by [0002](0002-no-pages.md) on 2026-12-06. Moved from `apps/mrlevine` the same day, when grading became ungraded and games became arcade ([root ADR 0011](../../../../docs/adr/0011-arcade-and-ungraded.md)).

The binary sprint replaced by List Tracer in [0006](0006-list-tracer.md) on 2026-12-21. The end of unit journals and Code.org replaced by [0008](0008-code-org-and-journals-stay.md) the same day.

Date: 2026-12-02. Decided by Mr. Levine.

## Decision

From Q3 (Mon 2027-01-04), Mr. Levine's classes are ungraded in spirit: 100 is easy to reach, and a lower grade comes only from not doing the work. The grading app at `app.mrlevine.com` runs it.

- **Classwork is games.** At least 3 a quarter, more is fine; ideally one per lesson, linked from the lesson on www.mrlevine.com. A game counts 100 when its rule is met, and otherwise the student's progress toward it. The first game is a 2-minute binary sprint (decimal to binary and back, number range set per course), finished at a target score or after 10 tries.
- **Quizzes are Canvas quizzes.** Exactly 3 a quarter, open-note vocab, unlimited retries, scored by Canvas. Answer keys live only in Canvas, never in this repo.
- **Tests are original projects.** Exactly 3 a quarter, turned in on Canvas with the AI chats used to make them. AI is welcome. Each project and chat is checked for plagiarism against every classmate's from this year and past years, plus the lesson's examples. A suspected copy is a hold: its grade waits for Mr. Levine to talk with the student and decide. Every other grade flows straight through.
- **Grades only, no written feedback.** The app sends numbers to Canvas, visible right away, and creates the Canvas assignments itself, so the website stays the source and Canvas follows. Mr. Levine gives feedback in person.
- **Students sign in** with an email link (like heyyy), matched to the Canvas roster, and see their grades.
- **Unit journals end, and Code.org progress no longer counts.** Code.org stays a tool for projects.
- **Student data in the cloud is approved** by the school (Mr. Levine, 2026-12-02), so the app runs on Cloudflare.

## Why

- Mr. Levine is reading *Ungrading* (Susan D. Blum) and wants a class that is free, inspiring, and where everyone actually learns. The school requires 3 classwork, 3 quiz and 3 test grades a quarter; what fills them is his choice.
- Games make practice something students want to repeat, and their rules make a 100 reachable by effort alone.
- AI in the World and AP CSP both embrace AI, so students learn to use it well. What's protected is originality.
- Holding only suspected copies keeps grades automatic for nearly everyone while a person decides the hard cases.

The trade-offs: keeping all years' projects and chats is student data held long term, which needs a retention rule. Games have to be built before they can be classwork. Grades reach students with no human look first, except holds.
