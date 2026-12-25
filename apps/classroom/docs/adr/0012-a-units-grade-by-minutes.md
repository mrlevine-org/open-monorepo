# 0012. A unit's classwork grade is its minutes finished, shown as students go

Its check marks are replaced by the bars in [0013](0013-progress-is-a-bar.md) on 2026-12-25.

Date: 2026-12-22. Decided by Mr. Levine, in a grill (#904).

Settles what [0011](0011-every-play-gets-a-grade.md) left open (how a unit's classwork grade is worked out). Replaces part of [0001](0001-completion-grading.md) (grades visible in Canvas right away) for classwork, part of [0002](0002-no-pages.md) (students see grades only in Canvas), and the 2026-12-20 rule on #113 that sign-in shows only inside a game.

## Decision

- **One rule for the unit:** minutes finished ÷ all the minutes in its lessons' steps, across games, Code.org and the Unit Journal. A game's step earns its minutes times the level's grade.
- **Students watch it on the unit's page.** Signed in, they see each lesson's steps, the finished ones checked off, and their grade so far, with a short note that it goes to Canvas after the due date.
- **Canvas gets the same grade once the due date passes.** classroom works it out once, so the two match; it watches for a mismatch and tells Mr. Levine.
- **Late work counts in full.** Finishing a step after the due date updates Canvas too. What's checked is that the work is the student's own.
- **Unit Journals are turned in on Canvas,** as often as a student likes. AI checks which steps are finished. When it isn't sure, the step counts and is flagged to Mr. Levine.
- **Built in order:** games' checkmarks, then Code.org, then journals. The grade shows only once all three count.

## Why

- Every step already has a time (root [ADR 0024](../../../../docs/adr/0024-a-paths-time-budget.md)), so bigger steps count more with nothing new to set, and 3 units make the quarter's 3 classwork grades.
- A student who sees the grade move knows what to do next, and isn't surprised by Canvas.
- Full credit for late work keeps 0001's aim: a lower grade comes only from not doing the work.
- Journals in Canvas stay in the school's system, and students already know how to turn them in.

The trade-offs: a step's time is now part of a grade, so changing one after a unit starts moves students' grades. Counting unsure steps lets a few unfinished ones through.
