# heyyy

heyyy.website: Mr. Levine builds people's sites. Owners he adds sign in with a code from their email and send plain-English requests. Each becomes a public issue that heyyy's own Workers AI agent answers in a GitHub Action, and the owner approves a preview before it goes live ([ADR 0022](docs/adr/0022-workers-ai-agent-with-previews.md)). The monorepo's root `CLAUDE.md` rules apply; this file only adds heyyy's.

## How it works

- A TypeScript Cloudflare Worker in `src/`. Tests in `test/` run with `npm test` (type check, then Node's test runner).
- **Sites live in Cloudflare Artifacts** ([ADR 0002](docs/adr/0002-sites-in-cloudflare-artifacts.md)), **and sign-in is a 6-digit code from an email** ([ADR 0017](docs/adr/0017-sign-in-with-a-code.md)). No GitHub account needed. Secrets live in Cloudflare, never in the repo.
- **Every site can leave as a plain git repo, any time.** A "Move my site to GitHub" export comes later.
- Sites start from shared Hugo boilerplate, versioned: each site pins one version, and upgrades arrive as changes the owner accepts.
- **Sites import heyyy's fork of PaperMod as a vendored Hugo Module; heyyy never hand-edits `_vendor/`, `go.mod` or `go.sum`, approves other modules and embeds behind fixed checks, and commits a change only if it passes the WCAG 2.1 AA check** ([ADR 0006](docs/adr/0006-theme-fork-vendored-modules.md)).
- **The theme is [mrlevine-org/heyyy-theme](https://github.com/mrlevine-org/heyyy-theme), imported as `heyyy.website/theme`.** New sites get it vendored from `src/theme-files.ts`; to move to a new tag, run `node scripts/vendor-theme.mjs vX.Y.Z` (needs Go and Hugo) and bump `BOILERPLATE_VERSION`.
- **Sites in the monorepo's `sites/<name>/` go live through `scripts/publish-folder.ts`** (root ADR 0013): GitHub Actions builds the folder with Hugo, and the script publishes it to R2 over the S3 API, with the same version-then-pointer steps. A `<name>/source.json` marker keeps it from replacing a site made in heyyy itself.
- **A request's life** ([ADR 0022](docs/adr/0022-workers-ai-agent-with-previews.md), [0023](docs/adr/0023-photos-in-requests.md)): with the GitHub App's secrets set (`GITHUB_APP_ID`, `GITHUB_INSTALLATION_ID`, `GITHUB_APP_KEY`), `changeSite` files a public issue that says only which site asked (`request`, `site:<name>`), keeps the owner's words in D1, where the agent gets them (`GET /api/requests/<issue>`, #1166), and keeps its photos privately in R2 under `_photos/`, each checked for a face or a name first (`src/photo-guard.ts`, #633): a photo that isn't clearly fine is held and never leaves heyyy. The workflows in `.github/workflows/` take over: `requests.yml` runs the agent (`scripts/answer-request.ts`) and opens a pull request, `preview.yml` builds it at `<name>.heyyy.website`, `live.yml` merges it when the owner taps Make it live, and `again.yml` redoes it on Try again. They tell heyyy how it went at `POST /api/progress` with the `PROGRESS_TOKEN` secret; the waiting page follows. Get help texts Mr. Levine through `packages/texting` (six Bandwidth secrets); without them the button is hidden. One `requests` row per request, with its `issue_number`, `note` and `preview_pr`; the cap of 5 a day counts every request and every Try again. **A change with photos waits for Mr. Levine's check** (#637, `src/photo-review.ts`): Make it live texts him a one-time link (`/review/<secret>`; only its hash is kept); OK adds the `approved` label, Not OK deletes the photos and labels the issue `declined`, which `declined.yml` answers by closing the pull request. If he can't be texted, the change stays unapproved.
- Use the words in [GLOSSARY.md](GLOSSARY.md), the same way in code, the database and chat.

## Rules

- Every page meets WCAG 2.1 AA, and so does every site heyyy makes.
- Changing heyyy.website's DNS or Cloudflare settings: ask first.

## Still open

Paid plans for owners (#128). Hosting is decided: [ADR 0005](docs/adr/0005-hosting-one-worker-and-r2.md). Caps and budget: [ADR 0008](docs/adr/0008-ai-model-caps-and-budget.md). The AI model: [ADR 0009](docs/adr/0009-deepseek-v4-1-flash.md).
