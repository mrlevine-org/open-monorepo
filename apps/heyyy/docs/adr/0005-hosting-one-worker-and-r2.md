# 0005. One Worker serves every site's built files from R2, at name.heyyy.website

The Sandbox build replaced by [0020](0020-requests-become-github-issues.md) on 2026-12-09.

Date: 2026-12-02. Decided by Mr. Levine.

Replaces [0003](0003-hosting-workers-for-platforms.md).

## Decision

- After a site's repo changes, heyyy builds it with a pinned Hugo version in a Cloudflare Sandbox, as before.
- The built pages are stored in an R2 bucket, under a folder named after the site.
- One Worker on `*.heyyy.website` reads the visitor's subdomain and serves that site's files from R2. A site's first address is `<name>.heyyy.website`.
- Workers for Platforms stays a later option, if sites ever need code of their own or heyyy outgrows this.

## Why

- Workers for Platforms costs $25 a month ($0.30 per extra million requests), and heyyy's first goal is 3 sites. Workers Paid, which heyyy already needs for Artifacts, costs $5 a month.
- A built Hugo site is plain files with no server code, so a Worker per site adds little. Each site's own subdomain still keeps its cookies and scripts apart from every other site's.
- R2 has no limit on the number of sites, no download charges, and a free tier (10 GB, 1 million writes, 10 million reads a month). Past that: $0.015 per GB a month and $0.36 per million reads.
- One Worker is fewer moving parts than a Sandbox build, a per-site upload and a dispatch Worker.

Prices are from Cloudflare's docs, read 2026-12-02. They replace 0003's note that the price wasn't published.

The trade-offs: all sites share one Worker, so one bug there affects every site. Every request runs the Worker and reads R2, where Workers static assets would be free (the Worker bills past 10 million requests a month). Custom domains (#2) are not yet priced for this design.
