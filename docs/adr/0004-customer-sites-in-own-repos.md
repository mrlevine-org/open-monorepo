# 0004. Customer sites stay in their own repos

Replaced by [0013](0013-heyyy-sites-in-the-monorepo.md) on 2026-12-09.

Date: 2026-11-30. Decided by Mr. Levine.

## Decision

3sweetcrumbs and mrslevine.com stay in their own repos and don't move into the monorepo. They're heyyy's first two customers.

## Why

Every heyyy site is its owner's own repo, so these two work the way every future customer's site will.

Note, 2026-12-01: heyyy now keeps every site's repo in Cloudflare Artifacts ([heyyy ADR 0002](../../apps/heyyy/docs/adr/0002-sites-in-cloudflare-artifacts.md)), so these two will move there, not into the monorepo. The decision stands: each site is its own repo, outside the monorepo.
