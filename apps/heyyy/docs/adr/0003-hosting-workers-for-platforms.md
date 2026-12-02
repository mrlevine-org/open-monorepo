# 0003. Each site is its own Worker in Workers for Platforms, at name.heyyy.website

Date: 2026-12-01. Decided by Mr. Levine.

Replaced by [0005](0005-hosting-one-worker-and-r2.md) on 2026-12-02.

## Decision

- After a site's repo changes, heyyy builds it with a pinned Hugo version in a Cloudflare Sandbox.
- The built pages are published as that site's own Worker, in a Workers for Platforms dispatch namespace named `sites`.
- A dispatch Worker on `*.heyyy.website` sends each visitor to the right site, so a site's first address is `<name>.heyyy.website`. Custom domains (#2) come later, through the same platform.

## Why

- Workers for Platforms is Cloudflare's platform for running many customers' sites, with no limit on how many. A plain Workers Paid account stops at 500 Workers.
- Each site being its own Worker keeps sites apart: one site's code can't touch another's.
- Each site on its own subdomain keeps sites' cookies and scripts apart, and custom domains slot in the same way later.

Cloudflare's own builds can build straight from an Artifacts repo, with Hugo preinstalled. They were ruled out for now because each connection has to be set up by hand in the dashboard (no API in the docs as of 2026-12-01), so heyyy couldn't do it for each new site.

The trade-off: Workers for Platforms is a paid add-on whose price wasn't in the docs, and there are more moving parts (a Sandbox build, an upload, a dispatch Worker) than one Worker serving everything.
