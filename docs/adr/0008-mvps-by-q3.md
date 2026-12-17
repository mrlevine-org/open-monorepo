# 0008. Both MVPs ship by Q3, with mrlevine.com split between heyyy and a grading app

mrlevine.com's lessons replaced by [0010](0010-heyyy-mvp-two-sites.md) on 2026-12-03. The grading app replaced by [0011](0011-arcade-and-ungraded.md) on 2026-12-06. Its grading half (one game, the plagiarism check, Canvas sync) replaced by [0022](0022-shrink-the-jan-4-mvps.md) on 2026-12-16.

Date: 2026-12-02. Decided by Mr. Levine.

## Decision

Both MVPs are due Mon 2027-01-04, when Q3 starts. Mr. Levine works on them through winter break.

- **heyyy MVP:** 3sweetcrumbs, mrslevine and mrlevine.com's lessons run on heyyy at their own domains, their owners change them with plain-English requests, and Mr. Levine's AI in the World students build their own sites on it ([heyyy ADR 0007](../../apps/heyyy/docs/adr/0007-students-on-heyyy.md)).
- **Monorepo MVP:** all four apps live from this repo, deployed when pull requests merge. Going public (#28) comes after.
- **mrlevine.com splits in two.** Its lessons stay at www.mrlevine.com as a heyyy site, keeping today's content (fresh git history only, per [0003](0003-fresh-start-per-app.md)). `apps/mrlevine` becomes the grading app at app.mrlevine.com, where students sign in to see their grades and play games ([mrlevine ADR 0001](../../apps/mrlevine/docs/adr/0001-completion-grading.md)). Its MVP is one game, the plagiarism check on test projects, and Canvas sync.
- **Games for other CS teachers come later**, built on the games students play in the app.

This replaces the plan in #20 for mrlevine.com: one app redesigned around games.

## Why

- Q3 is when Mr. Levine's ungraded class starts and when his students start using heyyy, so both have to work by then.
- mrlevine.com was two things already: lessons, which are a website, and grading, which handles student data. heyyy hosts websites; the grading app keeps student data in its own place.
- Keeping www.mrlevine.com for lessons keeps every existing link and Canvas link working.

The trade-off: about 45 slices in about 33 days, with heyyy's plain-English changes, forms for 3sweetcrumbs and the grading app all new.
