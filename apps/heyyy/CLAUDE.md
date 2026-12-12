# heyyy

heyyy.website: Mr. Levine builds people's sites. Owners he adds sign in with a code from their email and send plain-English requests. Each becomes a public issue that heyyy's own Workers AI agent answers in a GitHub Action, and the owner approves a preview before it goes live ([ADR 0022](docs/adr/0022-workers-ai-agent-with-previews.md)). The code below still describes the old Sandbox flow until that lands. The monorepo's root `CLAUDE.md` rules apply; this file only adds heyyy's.

## How it works

- A TypeScript Cloudflare Worker in `src/`. Tests in `test/` run with `npm test` (type check, then Node's test runner).
- **Sites live in Cloudflare Artifacts** ([ADR 0002](docs/adr/0002-sites-in-cloudflare-artifacts.md)), **and sign-in is a 6-digit code from an email** ([ADR 0017](docs/adr/0017-sign-in-with-a-code.md)). No GitHub account needed. Secrets live in Cloudflare, never in the repo.
- **Every site can leave as a plain git repo, any time.** A "Move my site to GitHub" export comes later.
- Sites start from shared Hugo boilerplate, versioned: each site pins one version, and upgrades arrive as changes the owner accepts.
- **Sites import heyyy's fork of PaperMod as a vendored Hugo Module; heyyy never hand-edits `_vendor/`, `go.mod` or `go.sum`, approves other modules and embeds behind fixed checks, and commits a change only if it passes the WCAG 2.1 AA check** ([ADR 0006](docs/adr/0006-theme-fork-vendored-modules.md)).
- **The theme is [mrlevine-org/heyyy-theme](https://github.com/mrlevine-org/heyyy-theme), imported as `heyyy.website/theme`.** New sites get it vendored from `src/theme-files.ts`; to move to a new tag, run `node scripts/vendor-theme.mjs vX.Y.Z` (needs Go and Hugo) and bump `BOILERPLATE_VERSION`.
- **Sites in the monorepo's `sites/<name>/` go live through `scripts/publish-folder.ts`** (root ADR 0013): GitHub Actions builds the folder with Hugo, and the script publishes it to R2 over the S3 API, with the same version-then-pointer steps. A `<name>/source.json` marker keeps it from replacing a site made in heyyy itself.
- **Requests are filed as public GitHub issues once the GitHub App is set up** (#372, [ADR 0020](docs/adr/0020-requests-become-github-issues.md)): with the Worker secrets `GITHUB_APP_ID`, `GITHUB_INSTALLATION_ID` and `GITHUB_APP_KEY` (the App's private key, PEM) all set, `changeSite` files the owner's words as an issue in the monorepo (`src/github.ts`), labeled `request` and `site:<name>`, and the owner sees a Sent banner. Until they are, the old flow runs. A filed request is one `requests` row with outcome `sent` and its `issue_number`, so it counts toward the cap of 5 a day. GitHub's refusal saves nothing and logs only GitHub's reason, never the owner's words.
- Use the words in [GLOSSARY.md](GLOSSARY.md), the same way in code, the database and chat.

## Rules

- Every page meets WCAG 2.1 AA, and so does every site heyyy makes.
- Changing heyyy.website's DNS or Cloudflare settings: ask first.

## Still open

Paid plans for owners (#128). Hosting is decided: [ADR 0005](docs/adr/0005-hosting-one-worker-and-r2.md). Caps and budget: [ADR 0008](docs/adr/0008-ai-model-caps-and-budget.md). The AI model: [ADR 0009](docs/adr/0009-deepseek-v4-1-flash.md).
