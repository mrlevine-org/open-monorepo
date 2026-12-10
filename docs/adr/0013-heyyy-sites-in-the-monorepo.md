# 0013. heyyy's sites live in the monorepo, and library and courses are heyyy sites

The library and courses parts replaced by [0015](0015-port-mrlevine-as-one-site.md) on 2026-12-10.

Date: 2026-12-09. Decided by Mr. Levine.

Replaces [0004](0004-customer-sites-in-own-repos.md), the hosting in [0012](0012-library-and-courses.md), and the custom-site split and students in [0010](0010-heyyy-mvp-two-sites.md). heyyy's side is in [heyyy ADR 0020](../../apps/heyyy/docs/adr/0020-requests-become-github-issues.md).

## Decision

- **Every heyyy site lives here, in `sites/<name>`.** GitHub Actions builds a changed site with Hugo when a pull request merges, and heyyy's one Worker serves it from R2.
- **The library and courses are heyyy sites** (`sites/library`, `sites/courses`), on Mr. Levine's own domains. They share heyyy's theme and pipeline. What 0012 says about their content still stands.
- **heyyy is Mr. Levine building people's sites,** not an AI site builder. Owners are people he adds. Students don't use heyyy; Code.org's tools are theirs.
- **Order to Mon 2027-01-04:** the build pipeline, then library and courses on their domains, then texting Mr. Levine, then the request flow, then the two ports (mrslevine, 3sweetcrumbs).

## Why

- Mr. Levine's own setup (Claude Code, issues, pull requests, checks) already works. Rebuilding it inside heyyy, in Cloudflare Artifacts, was the hardest part of heyyy.
- Sites that share one theme in one repo improve from each other's needs, and so do his own.
- Running his own sites on heyyy keeps pushing heyyy to get better.

The trade-offs: the repo goes public, so every site's source and every request are public (owners are told at the request box). Owners can't be handed a repo of their own. heyyy must serve his own domains before 1/4.
