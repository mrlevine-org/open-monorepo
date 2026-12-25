# 0013. Progress shows as a bar, not a check mark

Date: 2026-12-25. Decided by Mr. Levine (#910).

Replaces part of [0012](0012-a-units-grade-by-minutes.md), and of root [ADR 0027](../../../../docs/adr/0027-motivation-on-mrlevine-com.md): finished steps getting checked off on the unit's page.

## Decision

- **Each game on a unit's page has a bar that fills to its level's grade,** with the percent beside it. No check marks.
- **Only games are listed** until Code.org and Unit Journals can show progress too.
- **It shows signed out too,** from the grade kept on the device, like the game's square.

## Why

- Checked or not checked doesn't show progress. At 60%, a bar shows how far a student has come and how far is left, and every good play moves it.
- A step that can't show progress yet would look unfinished to a student who did it.

The trade-off: until all three count, students don't see a lesson's whole list of steps on the unit's page.
