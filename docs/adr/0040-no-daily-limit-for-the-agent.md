# 0040. The agent has no daily limit

Date: 2026-12-28. Decided by Mr. Levine ([#1269](https://github.com/mrlevine-org/open-monorepo/issues/1269)).

Replaces the "5 a day" in [0033](0033-an-agent-runs-the-monorepo.md) and [0038](0038-local-ai-later.md). The rest of both stands.

## Decision

- **The agent takes every issue it's handed, one after another,** however many that is in a day.
- **What still holds:** $0.25 and 30 minutes an issue, only issues Mr. Levine's account wrote and labeled, and no merging. Claude checks every pull request first.

## Why

- It has fixed 4 of its first 4 real issues, for about 9 cents in all, so the limit held back work without saving much.
- `main` is protected by the review, not by the count.

The trade-off: nothing in the code stops the total from growing. Claude keeps count, and tells Mr. Levine as it nears the $5 he set.
