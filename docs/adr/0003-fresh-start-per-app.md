# 0003. Each app moves in fresh, without its old history

Date: 2026-11-30. Decided by Mr. Levine.

## Decision

Each product comes into the monorepo as new commits, not with its old git history. Its old repo is archived privately, never deleted.

## Why

- Old history can hold secrets, student data or private deals, and history is hard to sweep. New commits are easy to check before the repo goes public ([0002](0002-private-now-public-once-clean.md)).
- Archiving keeps the old history if it's ever needed.
