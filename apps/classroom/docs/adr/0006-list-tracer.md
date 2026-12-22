# 0006. The first game is List Tracer

Its rule and "each its own classwork" were replaced by [0011](0011-every-play-gets-a-grade.md) on 2026-12-21.

Date: 2026-12-21. Decided by Mr. Levine (#113).

Replaces the binary sprint in [0001](0001-completion-grading.md), as root [ADR 0022](../../../../docs/adr/0022-shrink-the-jan-4-mvps.md) asked: the first game follows the unit the class is on. 0001's grading rule stands: 100 when the rule is met, otherwise the progress toward it.

## Decision

- **List Tracer, for AP CSP's Lists, Loops, and Traversals unit.** The player sees a list and a line or two of App Lab code, and taps the list it ends as, out of 4.
- **App Lab's JavaScript** (index from 0), what students write in class. An AP-pseudocode level can come before the May exam.
- **A level per lesson:** lists, loops and traversals, each its own classwork, so Q3 has its 3.
- **Embedded in the lesson** as a card in the assignment, one of its todos. Tapping Play fills the screen for the 2 minutes, then returns to the card with the result.
- **And at /games/, like the glossary:** /games/ lists every game, and each game's page has all its levels and the lessons that feature it, so students can replay their favorites (root [ADR 0019](../../../../docs/adr/0019-content-in-the-site-records-in-classroom.md)'s /games/<game>/).
- **The rule:** 2 minutes a play; 100 at 10 right, or after 10 tries the best play's progress. The target is tuned after Mr. Levine plays it, before Jan 5.
- **Mistakes cost only time:** a wrong answer shows the right list with the change marked; no point is taken away.
- **Guessing doesn't pay:** the answers are shuffled each question, and a play counts only when at least half its answers are right.
- **Anyone can play, and sign in before or after.** Signed out, the card offers Google sign-in to save scores, and so does a play's result. Signed in, it shows the player's name, best play and progress to 100. Sign-in shows only inside a game.

## Why

- Tracing what code does to a list is the skill the unit's lessons and its Jan 22 test ask for, and it grows from list commands to loops and traversals.
- Tapping one of 4 answers works on an iPad and a phone, and with a keyboard alone.
- Fast random taps get about a quarter right, which could reach 10 in 2 minutes; the half-right rule stops that without punishing honest mistakes.

The trade-off: multiple choice can be guessed, so a play's accuracy matters as well as its score.
