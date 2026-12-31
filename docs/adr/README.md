# Decisions

Decisions for the whole repo, one short page each: what was decided, why, and the date. An app's own decisions live in its folder's `docs/adr/`.

| # | Decision | Date |
|---|---|---|
| [0001](0001-one-monorepo.md) | One monorepo for every product | 2026-11-30 |
| [0002](0002-private-now-public-once-clean.md) | Private now, public once clean | 2026-11-30 |
| [0003](0003-fresh-start-per-app.md) | Each app moves in fresh, without its old history | 2026-11-30 |
| [0004](0004-customer-sites-in-own-repos.md) | Customer sites stay in their own repos | 2026-11-30 |
| [0005](0005-park-is-the-admin-portal.md) | The park becomes the admin portal for every app | 2026-11-30 |
| [0006](0006-merge-live-apps-when-checks-pass.md) | Claude merges live-app pull requests when the checks pass | 2026-12-01 |
| [0007](0007-products-live-in-mrlevine-org.md) | The products live in the mrlevine-org organization | 2026-12-01 |
| [0008](0008-mvps-by-q3.md) | Both MVPs ship by Q3, with mrlevine.com split between heyyy and a grading app (lessons on heyyy replaced by 0010, the grading app by 0011) | 2026-12-02 |
| [0009](0009-deploy-from-github.md) | Apps deploy from GitHub Actions when a pull request merges | 2026-12-02 |
| [0010](0010-heyyy-mvp-two-sites.md) | The heyyy MVP ports two sites: 3sweetcrumbs and mrslevine (replaces part of 0008) | 2026-12-03 |
| [0011](0011-arcade-and-ungraded.md) | apps/mrlevine splits into arcade and ungraded (replaces part of 0008; replaced by 0019) | 2026-12-06 |
| [0012](0012-library-and-courses.md) | www.mrlevine.com becomes a library and a courses site (decides what 0010 left open) | 2026-12-08 |
| [0013](0013-heyyy-sites-in-the-monorepo.md) | heyyy's sites live in the monorepo, and library and courses are heyyy sites (replaces 0004 and parts of 0010 and 0012) | 2026-12-09 |
| [0014](0014-big-media-in-one-r2-bucket.md) | Big media lives in one R2 bucket at media.mrlevine.com | 2026-12-09 |
| [0015](0015-port-mrlevine-as-one-site.md) | www.mrlevine.com is ported as one site, close to what it was (replaces 0012 and parts of 0013) | 2026-12-10 |
| [0016](0016-private-admin-data-in-the-park-database.md) | Private admin data lives in the park's own database | 2026-12-12 |
| [0017](0017-a-daily-watcher-in-admin.md) | A daily watcher in apps/admin finds misses, files issues and texts Mr. Levine (where it runs replaced by 0033) | 2026-12-13 |
| [0018](0018-one-mr-levine-brand.md) | One Mr. Levine brand, run by Lazy Texts, LLC | 2026-12-13 |
| [0019](0019-content-in-the-site-records-in-classroom.md) | Content in the site, records in apps/classroom (replaces 0011) | 2026-12-15 |
| [0020](0020-share-the-site-as-a-public-mirror.md) | Other teachers get the site's source as a public mirror (replaces part of 0015) | 2026-12-15 |
| [0021](0021-what-a-remix-keeps.md) | What a remix keeps: the license, the credit and the source link (adds to 0020) | 2026-12-15 |
| [0022](0022-shrink-the-jan-4-mvps.md) | The Jan 4 MVPs shrink to six issues (replaces 0008's grading half) | 2026-12-16 |
| [0023](0023-a-lessons-assignment-is-a-path.md) | A lesson's assignment is one numbered path of steps (its step limit replaced by 0024, its how-to pages by 0031, its two-place steps by 0032) | 2026-12-21 |
| [0024](0024-a-paths-time-budget.md) | A lesson's path fits its class periods, not a number of steps | 2026-12-21 |
| [0025](0025-leave-time-to-teach.md) | A class period is 10 minutes of teaching and 35 of student work | 2026-12-22 |
| [0026](0026-motivation-from-the-inside.md) | Motivation comes from the inside; rewards are a quiet floor (its Black Hat point replaced by 0027) | 2026-12-22 |
| [0027](0027-motivation-on-mrlevine-com.md) | What motivates students on mrlevine.com, drive by drive | 2026-12-22 |
| [0028](0028-one-goal-and-its-standards.md) | A lesson shows one goal and its standards (replaces part of 0015; 0029 adds to it) | 2026-12-22 |
| [0029](0029-ideas-as-questions.md) | A lesson's ideas are questions, and its goal is its summary (adds to 0028; where a term goes is in 0035) | 2026-12-24 |
| [0030](0030-open-item-banks.md) | Item banks are open, one per unit, for its prep game and Canvas (replaces part of classroom 0001) | 2026-12-24 |
| [0031](0031-how-to-use-a-place-is-a-popup.md) | How to use a place is a popup, not a page (replaces part of 0023) | 2026-12-25 |
| [0032](0032-one-short-shape-for-each-step.md) | Each kind of step has one short shape (replaces part of 0023) | 2026-12-25 |
| [0033](0033-an-agent-runs-the-monorepo.md) | An agent runs the monorepo, and Mr. Levine decides in the park (replaces part of 0017) | 2026-12-25 |
| [0034](0034-a-term-goes-above-the-answer.md) | A term goes above the answer (replaced by 0035) | 2026-12-26 |
| [0035](0035-a-term-opens-its-answer.md) | A term opens its answer (replaces 0034) | 2026-12-26 |
| [0036](0036-test-the-models-a-home-computer-can-run.md) | Test the models a home computer can run, then decide on buying it | 2026-12-28 |
| [0037](0037-buy-the-home-computer-if-its-work-is-good.md) | Buy the home computer if its work is good (replaced by 0038) | 2026-12-28 |
| [0038](0038-local-ai-later.md) | Leave local AI for later, with DeepSeek on Cloudflare as the agent | 2026-12-28 |
| [0039](0039-open-once-in-a-new-repo.md) | Open once, in a new repo, and never rewrite it again (finishes 0002) | 2026-12-28 |
| [0040](0040-no-daily-limit-for-the-agent.md) | The agent has no daily limit (changes 0033, 0038) | 2026-12-28 |
| [0041](0041-shared-parts-own-looks-one-editor.md) | Websites share parts, keep their own looks, and are edited where they live (will replace heyyy as a product in 0013) | 2026-12-29 |
| [0042](0042-how-a-page-is-edited-online.md) | How a page is edited online: drafts, notes, publishing and undo (settles part of 0041) | 2026-12-30 |

Recorded in closed issues instead, all 2026-11-30:

- One change per commit, checked by the hook and GitHub: [#3](https://github.com/mrlevine-org/open-monorepo/issues/3)
- The roadmap is GitHub Issues: [#7](https://github.com/mrlevine-org/open-monorepo/issues/7)
- The whole repo is AGPL-3.0-or-later: [#10](https://github.com/mrlevine-org/open-monorepo/issues/10)
- No AI attribution lines: [#12](https://github.com/mrlevine-org/open-monorepo/issues/12)
