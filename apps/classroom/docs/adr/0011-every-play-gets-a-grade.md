# 0011. Every play gets a grade; classwork is one grade per unit

How a unit's grade is worked out, open here, is settled by [0012](0012-a-units-grade-by-minutes.md) on 2026-12-22. Next Word's grade was replaced by [0016](0016-finishing-is-100.md) on 2026-12-31.

Date: 2026-12-21. Decided by Mr. Levine (#887, #888).

Replaces the rule in [0006](0006-list-tracer.md) and [0009](0009-next-word.md) (100 at the target, or after 10 tries the best play's progress), and 0006's "each its own classwork".

## Decision

- **Every play ends with a grade, 0 to 100,** signed in or out. The game works it out: List Tracer, 100 at 10 right, but never more than its percent right when under half are right; Next Word, 100 at 600 points.
- **A level's grade is its best play, plus 10 for each other good play, up to 100.** A good play is finished and at least half right. In Next Word, right means the AI's favorite, so 4 of 7.
- **Signed in, the game saves the play and its grade to classroom.** Signed out, it stays on the device.
- **Games never send grades to Canvas.** classroom pulls from every source on a timer ([0002](0002-no-pages.md)).
- **Classwork is 3 grades a quarter, one per unit,** each building up over its unit. A game's grade is one number in it. How a unit's grade is worked out is still open, and decided per unit.

## Why

- 10 tries took over 20 minutes, and a lesson gives a game about 5.
- Every good play raises the grade, so effort alone reaches 100.
- Random tapping averages 71 in Next Word's little context and 54 in lots of context (simulated), so without the good-play check a few careless plays would reach 100.
- Each game grading its own plays means classroom needs one rule for all of them, and a saved grade is always the one the student saw.

The trade-off: the grade comes from the player's device, trusted within limits like the score ([0007](0007-plays-trusted-within-limits.md)).
