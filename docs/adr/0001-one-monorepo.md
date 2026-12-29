# 0001. One monorepo for every product

Date: 2026-11-30. Decided by Mr. Levine.

## Decision

All of Mr. Levine's products live in this one repo, `mrlevine-org/open-monorepo`, each in its own `apps/` folder. There's no limit on how many apps it holds. Shared code goes in `packages/` once two apps need it.

## Why

- One place to look, and one shared `CLAUDE.md` for the way of working.
- Shared code means a change to it gets refactored everywhere at once, instead of copies drifting apart.
