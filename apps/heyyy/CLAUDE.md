# heyyy

heyyy.website: an AI site builder. People sign in with GitHub, heyyy makes a repo for their site, and they change the site with plain-English requests. Every change is a commit, so undo is a revert. The monorepo's root `CLAUDE.md` rules apply; this file only adds heyyy's.

## How it works

- A TypeScript Cloudflare Worker in `src/`. Tests in `test/` run with `npm test` (type check, then Node's test runner).
- **A GitHub App, not an OAuth App** ([ADR 0001](docs/adr/0001-github-app.md)). The private key and secrets live in Cloudflare, never in the repo.
- **Every site is its owner's own repo.** heyyy never holds a site's only copy.
- Sites start from shared Hugo boilerplate, versioned: each site pins one version, and upgrades arrive as pull requests the owner accepts.
- Use the words in [GLOSSARY.md](GLOSSARY.md), the same way in code, the database and chat.

## Rules

- Every page meets WCAG 2.1 AA, and so does every site heyyy makes.
- Changing heyyy.website's DNS or Cloudflare settings: ask first.

## Still open

Who hosts the sites (the owner's Cloudflare account or heyyy's), which AI model, and pricing. Each becomes an ADR when decided.
