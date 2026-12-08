# library

Computer science for everyone, at library.mrlevine.com: one entry per concept, built from the CSTA and AP standards. Nothing in it is about one school, and it never links to the courses site ([root ADR 0012](../../docs/adr/0012-library-and-courses.md)). The monorepo's root `CLAUDE.md` rules apply; this file only adds the library's. Its nouns are in [GLOSSARY.md](GLOSSARY.md).

## How it works

- **A Hugo site.** `content/entries/<entry>.md` is one entry, served at `/<entry>` (`hugo.toml`). `layouts/` holds the page shapes; there's no theme.
- **`npm run build`** writes `public/` (not committed). **`wrangler.jsonc`** serves it as static assets with no code. `deploy.yml` builds and deploys it when a pull request that changes the library merges ([ADR 0009](../../docs/adr/0009-deploy-from-github.md)).
- **`npm test`** builds the site and checks the pages (`test/`). It needs Hugo installed.

## Rules

- **Licensed CC BY-NC-SA 4.0.** Every page's footer says so, with a link.
- **WCAG 2.1 AA.** One `h1` per page, a skip link, visible focus, contrast of 4.5:1, and nothing that depends on color alone.
- **Standards:** an entry's `standards` front matter lists IDs. CSTA's text may be quoted; AP's wording never is, only its IDs.
- **No school details** in an entry: no class names, teachers or dates.
