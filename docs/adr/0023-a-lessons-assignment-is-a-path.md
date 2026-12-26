# 0023. A lesson's assignment is one numbered path of steps

The limit of 5 steps replaced by a time budget in [0024](0024-a-paths-time-budget.md) the same day.

The how-to pages replaced by popups in [0031](0031-how-to-use-a-place-is-a-popup.md) on 2026-12-25.

The steps with two places replaced by one place each in [0032](0032-one-short-shape-for-each-step.md) on 2026-12-25.

Date: 2026-12-21. Decided by Mr. Levine, in a grill (#841, #848), after comparing 3 mock-ups on 3 real lesson days.

## Decision

- **An assignment is a numbered path of at most 5 steps,** in the order students do them. It replaces "at most 3 todos of at most 3 steps", and the 4 todos [classroom ADR 0008](../../apps/classroom/docs/adr/0008-code-org-and-journals-stay.md) allowed.
- **Each step is tagged with its place:** Game, Unit Journal or Code.org. A step can use two, such as "play Code.org level 2, then record in your journal". A day without Code.org has no Code.org step; there are no special cases.
- **Each place has one how-to page,** linked from its tag: how to open the journal's note in Notability, how to launch Code.org from Canvas. The steps stop repeating them.
- **Everything written in Notability is a Unit Journal step:** the terms, the Question of the Day and the day's main activity.
- **Every step shows its time,** like `~3 mins`, so a student sees the whole class period.
- **No ticks.** Students don't mark steps done.
- **Every lesson changes at once,** in all 3 courses. A lesson already taught keeps its words; only their layout changes.

## Why

- About 60 of 220 lessons alternate journal and Code.org work ("Go to Code.org level 1, then record..."). Cards by place made students jump between cards; a path shows the real order.
- One rule for every day is easier to write and to follow than an order that changes per lesson.
- One how-to page per place shortens every lesson without losing the steps for a student who needs them.

The trade-off: every lesson's assignment is rewritten as steps (mostly by script, then checked).
