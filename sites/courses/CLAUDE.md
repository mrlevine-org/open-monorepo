# courses

Mr. Levine's classes at his school (www.mrlevine.com/courses/... at cutover, #355): each course's units, with the library entries and gradables in each ([root ADR 0012](../../docs/adr/0012-library-and-courses.md)). The monorepo's root `CLAUDE.md` rules apply; this file only adds courses'. Its nouns are in [GLOSSARY.md](GLOSSARY.md).

## How it works

- **A heyyy site** ([root ADR 0013](../../docs/adr/0013-heyyy-sites-in-the-monorepo.md)) on heyyy's shared theme ([packages/theme](../../packages/theme/CLAUDE.md)). When a pull request that changes `sites/courses/` merges, `deploy.yml` tests and builds it, and heyyy serves it at courses.heyyy.website. Commits use the scope `courses`.
- **A course is a folder** in `content/courses/<course>/`; its `_index.md` has one line, `current_unit`, naming the unit it's on. Mr. Levine moves it forward by hand.
- **A unit is a page in its course's folder.** Its front matter has `quarter` (1 to 4), `order` (1 to 3), `entries` (library entry names), and `gradables`: one `quiz`, one `test` and a list of `classwork`. `weight` is `quarter` and `order` as two digits (quarter 3, order 1 is 31), so units list in order.
- **The build fails** when a unit has no quarter, order, quiz or test, no classwork, or when `current_unit` names no unit (`layouts/`). A bad unit never goes live.
- **Pages live under `/courses/`,** as they will on www.mrlevine.com. Entries link to the library at `params.libraryURL` in `hugo.toml`, which moves to library.mrlevine.com at cutover.
- **`npm test`** builds the site and checks the pages (`test/`). It needs Hugo installed.

## Rules

- **WCAG 2.1 AA.** The theme gives the skip link and focus; keep one `h1` a page and don't use color alone.
- **No dates.** A unit has an order and a quarter. Every gradable is due at the end of its quarter.
- **No student data** in this repo. Grades are ungraded's, in Canvas.
- **The AP CSP unit is a sample** until Mr. Levine writes the real ones.
