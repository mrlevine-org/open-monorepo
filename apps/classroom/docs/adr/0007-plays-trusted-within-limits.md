# 0007. A game's plays are trusted, within limits

Date: 2026-12-21. Decided by Mr. Levine (#836).

## Decision

The game runs in the player's browser and reports each play to classroom: its game, level, score (how many right) and answers. classroom saves it when:

- the player is signed in, and the play comes from the site's own origin;
- the score is at most the answers, and the answers at most 60 (2 seconds each for 2 minutes);
- the player saved no play of that level in the last 2 minutes.

These are List Tracer's limits. Each game sets its own, in `src/plays.ts` (Next Word's: [0009](0009-next-word.md)).

Every saved play is kept; only those at least half right count toward the rule (ADR 0006).

## Why

- A faked play earns only the 100 that 2 honest minutes earn (ADR 0001), so it isn't worth much to fake.
- Checking a seeded play on the server stops an edited number but not a script that taps the right answers, which any AI can write; dealing every question from the server stops scripts but not an AI in another tab, and makes every tap wait on school wifi. Neither stops the easiest cheat.
- It keeps the game instant and lets a player sign in after a play.

The trade-off: a student who knows DevTools can save a play they didn't play. If that shows up in the records, server-dealt questions can come later.
