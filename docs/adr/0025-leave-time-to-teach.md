# 0025. A class period is 10 minutes of teaching and 35 of student work

Date: 2026-12-22. Decided by Mr. Levine.

Replaces part of [0024](0024-a-paths-time-budget.md): step times that add up to about 45 minutes a class day, never more than 50.

## Decision

- **A 50-minute period is planned as 45:** about 10 minutes for the lesson overview, which Mr. Levine teaches, and about 35 for the assignment's steps. The last 5 are for settling in and packing up.
- **A build day can have up to 40 minutes of steps,** such as a Make lesson, because its overview is short. A test holds each lesson to 40 a class day once it's been trimmed.
- **A lesson that's too full loses work, not honesty:** steps are cut or shortened, and a time is never lowered on its own.
- **Lessons change before they're next taught.** AP CSP's from Jan 4 and AI in the World's first week go first, then the rest in teaching order.

## Why

- 0024 filled the whole period with student work, so there was no time to teach.
- Code.org plans a class the same way: about 5 minutes to warm up, 35 of activity and 5 to wrap up.
- Step times become part of a unit's grade ([classroom ADR 0012](../../apps/classroom/docs/adr/0012-a-units-grade-by-minutes.md)), so they have to be true, and settled before grades use them.

The trade-off: less gets done in a day, so some of Code.org's levels become optional.
