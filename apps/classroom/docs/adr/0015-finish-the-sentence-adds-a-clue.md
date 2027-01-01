# 0015. Finish the Sentence adds a clue

Its line on why the best word won, and the points and goal it kept, were replaced by [0016](0016-finishing-is-100.md) on 2026-12-31.

Date: 2026-12-30. Decided by Mr. Levine, after playing it ([#1390](https://github.com/mrlevine-org/open-monorepo/issues/1390)). Replaces [0010](0010-next-word-is-multiple-choice.md)'s rounds and clock; its 4 choices, points and goal stand. The game was called Next Word then.

## Decision

- **Each round shows the same sentence twice.** First, what the AI says with no clue ("She opened her": "eyes"). Then a clue is added ("At the dentist,"), and the player picks which of 4 words the AI says now.
- **The answer shows each word's odds before and after the clue,** and one line on why the best word beat the next.
- **The clue always changes the AI's word.** The 4 choices include its word without the clue.
- **7 rounds, 25 seconds each,** with a how-to screen on the first play.
- **The name and the two levels stay:** a short clue is Little context, and a clue of a whole sentence or more is Lots of context.

## Why

- The lesson is "AI makes better predictions with more context". In 0010 a player saw one sentence and its odds, so nothing on the screen showed context doing anything. Now the numbers change in front of them.
- Only the odds told players why they were wrong. Mr. Levine wanted every answer explained.
- A new game was tried first, where players picked the clue that would make the AI say a word. Mr. Levine liked the old game and its name better, so its best parts were folded in here.

The trade-off: each round takes longer to read, so it gets 25 seconds instead of 15.
