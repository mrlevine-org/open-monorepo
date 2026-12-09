# 0002. heyyy keeps sites in Cloudflare Artifacts, with email sign-in

Cloudflare Artifacts replaced by [0020](0020-requests-become-github-issues.md) on 2026-12-09.

Sign-in link replaced by [0017](0017-sign-in-with-a-code.md) on 2026-12-03.

Date: 2026-12-01. Decided by Mr. Levine.

Replaces [0001](0001-github-app.md).

## Decision

- heyyy keeps each site's git repo itself, in Cloudflare Artifacts. Every change is still a commit, so undo is still a revert.
- People sign in with a one-time link sent to their email. No password, and no GitHub account needed.
- GitHub comes back later as an export: a "Move my site to GitHub" button, so leaving heyyy stays easy. Every site can leave as a plain git repo, any time.

## Why

Mr. Levine tried GitHub sign-in on his phone the day it shipped. Registering, authorizing and installing an App took several screens and one failed try, and it was hard even for him. For someone with no GitHub account, it's far too cumbersome.

Artifacts is real git inside the Cloudflare stack heyyy already uses, and it can feed Cloudflare's builds, which may also answer who hosts the sites.

The trade-off: Artifacts is in beta and needs the Workers Paid plan, so a change or outage on Cloudflare's side lands on heyyy. The export path keeps every site's history portable if heyyy ever has to move.
