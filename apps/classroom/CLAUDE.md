# classroom

Mr. Levine the teacher's records and chores ([root ADR 0019](../../docs/adr/0019-content-in-the-site-records-in-classroom.md)). The monorepo's root `CLAUDE.md` rules apply; this file adds classroom's. Its nouns are in [GLOSSARY.md](GLOSSARY.md).

## How it works

- **A Worker with no pages** ([ADR 0002](docs/adr/0002-no-pages.md)): Google sign-in and saved scores for the games, and grading to Canvas on a timer. Not built yet.
- **The games are pages in `sites/mrlevine`,** at www.mrlevine.com/games/. They save scores here at www.mrlevine.com/api/... (root ADR 0019).
- **`209/` is the lab logins:** a PowerShell module on Mr. Levine's PC, not part of the Worker. Its own rules are in [209/CLAUDE.md](209/CLAUDE.md).
- **`npm test --workspace apps/classroom`** runs every test here, 209's included.
- Commits use the scope `classroom`, 209's included.

## Rules

- **Every student record lives here, and only here:** scores, grades, rosters, lab accounts. Never in `sites/`, a public issue or a log. Tests use made-up students.
