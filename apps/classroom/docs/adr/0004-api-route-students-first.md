# 0004. classroom owns www.mrlevine.com/api by a Workers route; students sign in first

Replaced in part by [0005](0005-any-google-account.md) on 2026-12-20: any Google account signs in, not only students. The route stands.

Date: 2026-12-20. Decided by Mr. Levine (#296).

## Decision

- **classroom answers `www.mrlevine.com/api/*` through a Workers route,** not a service binding from heyyy. This settles the choice root [ADR 0019](../../../../docs/adr/0019-content-in-the-site-records-in-classroom.md) left to #296.
- **By Jan 4, only students sign in:** Google, limited to the school's Google Workspace domain, ported from `mrlevine-com/auth-mrlevine-com`. Teacher email and password come after, in #815.

## Why

- A route takes precedence over heyyy's custom domain on the same hostname (Cloudflare's Routes docs), so heyyy's code doesn't change and student records never pass through it, as 0019 requires.
- The binary sprint (#113) only needs students signed in to save scores. Leaving teacher login for later gives the game room before Jan 4.

The trade-off: the route is a second thing on www.mrlevine.com, outside heyyy's `wrangler.jsonc`, to remember when that domain changes.
