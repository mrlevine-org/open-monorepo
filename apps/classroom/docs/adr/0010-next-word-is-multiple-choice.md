# 0010. Next Word is multiple choice

Its rounds and clock were replaced by [0015](0015-finish-the-sentence-adds-a-clue.md) on 2026-12-30, and its points and goal by [0016](0016-finishing-is-100.md) on 2026-12-31.

Date: 2026-12-21. Decided by Mr. Levine, after play-testing Next Word (#842, #876, #877). Replaces [0009](0009-next-word.md)'s typing, scoring and clock; the rest of 0009 stands.

## Decision

- **The player picks one of 4 words** that could come next, all of the same kind (all things, or all describing words), instead of typing one.
- **The odds are the model's own,** read from its calculation (its log-probabilities for each word's pieces), not counted from samples or asked for in words. Asked ahead of time, as before, twice and averaged.
- **The 4 words have a clear spread:** the AI's favorite, then words each at least half as likely as the one before, preferring likely words over near-zero ones. Mr. Levine reviews them.
- **Points by the AI's rank among the 4:** 100, 75, 50, 25. A word the AI almost never says (under 1% among the 4) scores 25, whatever its rank. No pick in time scores 0.
- **7 sentences, 15 seconds each.** The goal is 600 of 700 points in a play, shown as points only.

## Why

- Typing scored sensible words 0 ("cool", "space", "garbage") because the model puts nearly all its odds on one or two words. Every choice here is sensible and earns something, so students see they predict like the AI, which was the point.
- Same-kind choices keep each question clear: the model's favorite next word is sometimes a describing word ("the **red** ball") that students don't expect.
- Ranks under 1% would hinge on differences students can't see, so they score alike.

The trade-off: students choose instead of producing a word, so the game shows that they recognize the AI's patterns more than that they generate them.
