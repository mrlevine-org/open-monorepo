# 0016. Finishing Finish the Sentence is 100%

Date: 2026-12-31. Decided by Mr. Levine, after playing it ([#1466](https://github.com/mrlevine-org/open-monorepo/issues/1466)). Replaces [0010](0010-next-word-is-multiple-choice.md)'s points and goal, [0011](0011-every-play-gets-a-grade.md)'s grade for this game, and [0015](0015-finish-the-sentence-adds-a-clue.md)'s line on why the best word won. List Tracer's grading stands, since tracing code has right answers.

## Decision

- **Finishing all 7 rounds is 100%,** with no points. Ending early gives the share of rounds finished. A good play is a finished one.
- **The score is how many picks were the AI's favorite,** shown as "You and AI agreed 5 of 7 times".
- **Every answer shows the same few lines:** what the percentage means (how likely the AI is to say a word, not how right it is), and that it's a fast AI model with its thinking turned off. The model isn't named.
- **The AI's favorite has over half the odds,** so no word left out can be likelier.

## Why

- Points by the AI's rank told students that good thinking was wrong: "bat" scored the least in a baseball round where the AI said "ball", and "snack" beat "pencil" before a test.
- The odds show what the AI says, never why, so 58 explanations were 58 guesses, and too much to review.
- A grade is a quiet floor (root [ADR 0026](../../../../docs/adr/0026-motivation-from-the-inside.md)).

The trade-off: a student can click through, or let every clock run out, and still get 100%.
