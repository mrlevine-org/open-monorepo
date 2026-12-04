# 0015. A site's history works like the monorepo's: the brief in its own docs commit, and changes shown as commit lines

Date: 2026-12-03. Decided by Mr. Levine.

Replaces part of [0011](0011-site-brief.md) (the AI updates `AGENTS.md` in the same commit).

## Decision

- **Brief changes are their own commit.** When a request's change also updates `AGENTS.md` (About, Rules, or the Ideas heyyy writes), the brief goes in a separate `docs:` commit after the change's commit. A request that only changes the brief is one `docs:` commit.
- **Recent changes shows commit lines without their type:** "Add an About page", not "feat: add an About page" and not a long summary, as a dotted timeline like a git graph. The Done banner keeps its one-sentence summary.
- **Commit lines never say "I".** They're written as instructions, like the monorepo's, so there's no question of who did it.

## Why

- heyyy gives owners the monorepo's way of working (ADR 0011), so its history should look the same: one change per commit, with `CLAUDE.md` and ADR changes kept apart from code (raised by Mr. Levine).
- A change's commit then holds only that change, so undo (#133) reverts exactly what the owner asked for.
- One set of words for a change, in git and on the site page, is easier to follow than a commit and a summary that say it differently. Dropping the type keeps it plain for owners who aren't technical (ADR 0010: no plumbing).

The trade-offs: most requests now make two commits. Changes made before this show their old summary in Recent changes.
