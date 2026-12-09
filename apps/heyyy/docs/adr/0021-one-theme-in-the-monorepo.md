# 0021. heyyy's theme is one folder in the monorepo, with everything in it

Date: 2026-12-09. Decided by Mr. Levine.

Replaces [0018](0018-fork-holds-only-upstreamable-changes.md) and the theme parts of [0006](0006-theme-fork-vendored-modules.md) (the fork repo, AI merges, and vendoring the theme into each site). 0006's rules on other modules, embeds and `hugo.yaml` still stand.

## Decision

- **The theme lives once, in the monorepo,** and every site in `sites/` imports it. It starts as a copy of heyyy-theme (PaperMod plus heyyy's fixes) at v0.1.0, and keeps PaperMod's MIT license notice.
- **Everything goes in it:** PaperMod's code, heyyy's fixes, heyyy's look and its ready-made parts. A site's one-off changes stay in that site's own `layouts/` and `assets/`.
- **A theme change builds and checks every site,** since it reaches all of them at once.
- **PaperMod updates are adopted by hand, now and then.** The theme records the PaperMod commit it's based on; checking means listing what PaperMod changed since then, picking what to adopt with Claude, and moving that record forward. Sending a fix back to PaperMod is optional and done by hand.
- **The heyyy-theme repo is archived** once no site imports it.

## Why

- Sites in one repo improve from each other's needs only if they share one copy. Vendoring a pinned copy into each site made sense for separate repos, not here.
- One place to change, with nothing to sync, is simpler than a fork repo plus a separate module.
- PaperMod changes rarely (about 140 commits in 2.5 years, no release since v8.0), so a by-hand check now and then is enough.

The trade-offs: one theme change can break every site, which only the build and check catch. Fixes no longer flow to PaperMod's users by default, and adopting PaperMod's updates means resolving any conflicts by hand.
