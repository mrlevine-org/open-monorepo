# classroom

Mr. Levine the teacher's records and chores ([root ADR 0019](../../docs/adr/0019-content-in-the-site-records-in-classroom.md)). The monorepo's root `CLAUDE.md` rules apply; this file adds classroom's. Its nouns are in [GLOSSARY.md](GLOSSARY.md).

## How it works

- **A Worker with no pages** ([ADR 0002](docs/adr/0002-no-pages.md)): Google sign-in and saved scores for the games, and grading to Canvas on a timer. It answers www.mrlevine.com/api/* by a Workers route ([ADR 0004](docs/adr/0004-api-route-students-first.md)); `/api/auth/` for sign-in, `/api/plays` for a player's plays ([ADR 0007](docs/adr/0007-plays-trusted-within-limits.md)), and `/api/health`.
- **The private list** ([ADR 0014](docs/adr/0014-private-words-in-cloudflare.md)): `/api/private-check` tells Mr. Levine's computers whether text is safe to publish. Its words are only in the database, table `private_words`; never write one in this repo.
- **The games are pages in `sites/mrlevine`,** at www.mrlevine.com/games/. They save scores here at www.mrlevine.com/api/... (root ADR 0019).
- **`209/` is the lab logins:** a PowerShell module on Mr. Levine's PC, not part of the Worker. Its own rules are in [209/CLAUDE.md](209/CLAUDE.md).
- **`npm test --workspace apps/classroom`** runs every test here, 209's included. The Worker's run on a throwaway local D1 with every migration.
- **A new migration goes to production by hand** before its pull request merges (`wrangler d1 migrations apply classroom --remote`), with Mr. Levine's OK, until the deploy does it (#829).
- Commits use the scope `classroom`, 209's included.

## Rules

- **Every student record lives here, and only here:** scores, grades, rosters, lab accounts. Never in `sites/`, a public issue or a log. Tests use made-up students.
