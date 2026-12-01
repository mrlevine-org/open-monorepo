# 0007. The products live in the mrlevine-org organization

Date: 2026-12-01. Decided by Mr. Levine.

## Decision

The monorepo lives in the GitHub organization `mrlevine-org`, not on Mr. Levine's personal account. The GitHub App for heyyy, the Cloudflare token for deploys and the billing belong to the organization.

The live repos (`www-mrlevine-com`, `3sweetcrumbs`) stay on the personal account until they move into the monorepo or are archived ([ADR 0003](0003-fresh-start-per-app.md)).

## Why

- Once the repo is public, the products appear under a company name, not a personal account. People who authorize heyyy see the organization too.
- Nothing hangs on one personal login.
- GitHub Team, which blocks pushes straight to `main` on a private repo, is an organization plan (#18).

The organization isn't called `mrlevine-com` because organizations and personal accounts share one namespace on GitHub. Taking that name meant renaming the personal account, which would have changed the live repos' addresses and might have broken Cloudflare's link to them, on sites students use every day.
