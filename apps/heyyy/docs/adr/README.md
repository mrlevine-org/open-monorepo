# heyyy decisions

One short page each: what was decided, why, and the date. The whole repo's decisions are in the root `docs/adr/`.

| # | Decision | Date |
|---|---|---|
| [0001](0001-github-app.md) | heyyy is a GitHub App, not an OAuth App (replaced by 0002) | 2026-11-30 |
| [0002](0002-sites-in-cloudflare-artifacts.md) | heyyy keeps sites in Cloudflare Artifacts, with email sign-in (replaces 0001; link replaced by 0017; replaced by 0020) | 2026-12-01 |
| [0003](0003-hosting-workers-for-platforms.md) | Each site is its own Worker in Workers for Platforms, at name.heyyy.website (replaced by 0005) | 2026-12-01 |
| [0004](0004-default-site-format.md) | Every site carries heyyy's one theme, and changes ship only if they pass the check (replaced by 0006) | 2026-12-01 |
| [0005](0005-hosting-one-worker-and-r2.md) | One Worker serves every site's built files from R2, at name.heyyy.website (replaces 0003; partly replaced by 0020) | 2026-12-02 |
| [0006](0006-theme-fork-vendored-modules.md) | Sites import heyyy's fork of PaperMod as a vendored Hugo Module, and heyyy's AI approves other modules and embeds (replaces 0004; theme parts replaced by 0021) | 2026-12-02 |
| [0007](0007-students-on-heyyy.md) | Mr. Levine's students build unlisted sites on heyyy, with a daily AI cap (replaced by 0020) | 2026-12-02 |
| [0008](0008-ai-model-caps-and-budget.md) | GLM-5.3-flash on Workers AI answers requests, within daily caps and a monthly budget (model replaced by 0009; partly replaced by 0020) | 2026-12-03 |
| [0009](0009-deepseek-v4-1-flash.md) | DeepSeek V4.1 Flash answers requests, after GLM-5.3-flash was removed (replaces 0008's model; replaced by 0020) | 2026-12-03 |
| [0010](0010-owner-experience.md) | Owners work from a friendly, phone-first site page that shows their site, never the plumbing (request box with chips replaced by 0014; naming first by 0016; replaced by 0020) | 2026-12-03 |
| [0011](0011-site-brief.md) | Each site keeps its brief in AGENTS.md, written by a 3-question quiz and kept current with every change (same-commit updates replaced by 0015; options from the name by 0016; partly replaced by 0020) | 2026-12-03 |
| [0012](0012-one-thing-per-change.md) | heyyy splits a request into one-thing changes, at most 3, and keeps the rest as Up next (confirm before deleting replaced by 0013; replaced by 0020) | 2026-12-03 |
| [0013](0013-undo-over-confirms-rules-over-settled.md) | Undo replaces confirming deletes, and the brief keeps Rules instead of Settled (replaces parts of 0011 and 0012) | 2026-12-03 |
| [0014](0014-click-quiz-everywhere.md) | Owners ask through a click quiz: pick an option or type in Other, then press Send (replaces part of 0010; replaced by 0020) | 2026-12-03 |
| [0015](0015-history-like-the-monorepo.md) | A site's history works like the monorepo's: the brief in its own docs commit, and changes shown as commit lines (replaces part of 0011) | 2026-12-03 |
| [0016](0016-quiz-before-name.md) | A new site starts with the quiz, and its name comes last, suggested from the answers (replaces parts of 0010 and 0011; replaced by 0020) | 2026-12-03 |
| [0017](0017-sign-in-with-a-code.md) | Owners sign in with a code from their email, not a link (replaces part of 0002) | 2026-12-03 |
| [0018](0018-fork-holds-only-upstreamable-changes.md) | The theme fork holds only changes PaperMod could take; heyyy's parts and look are a separate module (adds to 0006; replaced by 0021) | 2026-12-04 |
| [0019](0019-forms-email-the-owner.md) | Site forms post to heyyy, which emails every field to the owner; no copies kept, no student forms for the MVP | 2026-12-04 |
| [0020](0020-requests-become-github-issues.md) | Requests become public GitHub issues that Claude Code handles, and Mr. Levine gets a text (replaces 0002, 0007, 0009, 0010, 0012, 0014, 0016 and parts of 0005, 0008, 0011; Claude Code parts replaced by 0022) | 2026-12-09 |
| [0021](0021-one-theme-in-the-monorepo.md) | heyyy's theme is one folder in the monorepo, with everything in it; PaperMod updates adopted by hand (replaces 0018 and the theme parts of 0006) | 2026-12-09 |
| [0022](0022-workers-ai-agent-with-previews.md) | heyyy's own Workers AI agent answers requests, and owners approve a preview (replaces the Claude Code parts of 0020) | 2026-12-11 |
| [0023](0023-photos-in-requests.md) | Owners send photos with a request, and every photo has alt text | 2026-12-12 |
| [0024](0024-edit-on-the-page.md) | Edit on the page: tap a page's words to change them | 2026-12-26 |
