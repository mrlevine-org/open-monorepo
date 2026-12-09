# 0010. The heyyy MVP ports two sites: 3sweetcrumbs and mrslevine

Students on heyyy and the custom-site split replaced by [0013](0013-heyyy-sites-in-the-monorepo.md) on 2026-12-09.

Date: 2026-12-03. Decided by Mr. Levine.

What happens to mrlevine.com's lessons decided by [0012](0012-library-and-courses.md) on 2026-12-08: they're remade in this repo, not moved to heyyy.

Replaces part of [0008](0008-mvps-by-q3.md) (mrlevine.com's lessons run on heyyy for the MVP).

## Decision

- **The heyyy MVP is two owners maintaining their own sites:** 3sweetcrumbs and mrslevine run on heyyy at their own domains, and their owners make the kinds of changes their histories show, with plain-English requests. Students building their own sites stays in the MVP.
- **mrlevine.com leaves the heyyy MVP.** Mr. Levine keeps working on it with Claude Code, and may repurpose it; whether its lessons ever move to heyyy is open (#108).
- **The split for a custom site:** Mr. Levine builds the base with Claude Code; heyyy maintains it.

## Why

- The history check (#196) found that every owner-style change on 3sweetcrumbs after launch, and about half of mrslevine's, fits heyyy today, and the rest is mostly pictures, forms and deleting files. mrlevine.com's lessons need far more (Code.org source text, custom shortcodes, calendar logic), and Mr. Levine works on them with Claude Code anyway.
- Two sites with clear needs make a sharper MVP: their owners are the test.

The trade-off: www.mrlevine.com stays where it is, outside the monorepo's deploys, until its future is decided.
