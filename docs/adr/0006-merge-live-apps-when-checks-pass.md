# 0006. Claude merges live-app pull requests when the checks pass

Date: 2026-12-01. Decided by Mr. Levine.

## Decision

Claude squash-merges its own pull requests once the checks pass, including ones that change an app with real users. Once deploys run on merge (#33), that merge is the deploy.

D1 migrations and other changes to production data still need Mr. Levine's OK first, with a D1 Time Travel bookmark noted so the data can be restored.

## Why

Mr. Levine's steps stay for deciding and trying things, not clicking merge.

The trade-off: the checks become the main thing between a bug and real users. So each live app's tests run on GitHub before it moves in, and every deploy can be undone with `wrangler rollback`.
