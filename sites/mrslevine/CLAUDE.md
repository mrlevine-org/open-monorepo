# mrslevine

Mrs. Levine's teaching site, at www.mrslevine.com at cutover (#106): what she does in her kindergarten classroom, her essays, and books and sites she likes. The monorepo's root `CLAUDE.md` rules apply; this file only adds this site's. Its nouns are in [GLOSSARY.md](GLOSSARY.md).

## How it works

- **A heyyy site** ([root ADR 0013](../../docs/adr/0013-heyyy-sites-in-the-monorepo.md)) on heyyy's shared theme ([packages/theme](../../packages/theme/CLAUDE.md)). When a pull request that changes `sites/mrslevine/` merges, `deploy.yml` tests and builds it, and heyyy serves it at mrslevine.heyyy.website. Commits use the scope `mrslevine`.
- **`content/`:** `kindergarten/` (a page per center or part of the day, mostly photos), `my-thoughts/` (her essays, first published on Medium; `canonical_url` and `medium_id` keep that link), `favorite-websites.md` and `books-im-reading-now/`. A page with photos is a folder with an `index.md` and its `images/`.
- **A post's subtitle is its `description`,** which the theme renders as Markdown.
- **Her own look stays here:** the handwriting font and colors (`assets/css/extended/style.css`, `layouts/_partials/extend_head.html`) and the link card (`layouts/shortcodes/link-card.html`), used once. Everything else is the theme's. A part a second site needs moves into the theme.
- **`npm test`** builds the site and checks the pages (`test/`). It needs Hugo installed.

## Rules

- **WCAG 2.1 AA.** One `h1` per page, a skip link, and every photo has alt text that says what it shows: a vision model drafts it when a photo is sent (heyyy [ADR 0023](../../apps/heyyy/docs/adr/0023-photos-in-requests.md)), and the site's tests fail on a photo with none or one that is missing. Alt text never names a child, describes a face, or quotes a child's writing.
- **No student faces, names or work with names on it.** This repo is public. Photos are framed to leave faces out, and each is resized to 1,400 px at most with its metadata (location, device) removed (`ffmpeg -map_metadata -1`). Check any new photo before it is committed: it stays in git history for good.
- **Photos Mrs. Levine sends** wait privately in heyyy and reach git only when she makes the change live, shrunk to 1,400 px with their metadata removed. Three classroom photos held out from the old site show students' faces and are not here until Mrs. Levine decides ([#432](https://github.com/mrlevine-org/monorepo/issues/432)); childhood photos of Mr. Levine and his sister are here with their consent.
- **No hotlinked images.** Everything is in the repo. The Medium copies the old front matter pointed at are gone.
