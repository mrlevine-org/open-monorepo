# 0004. Every site carries heyyy's one theme, and changes ship only if they pass the check

Date: 2026-12-01. Decided by Mr. Levine.

Replaced by [0006](0006-theme-fork-vendored-modules.md) on 2026-12-02.

## Decision

- **One theme, inside every site.** heyyy's theme lives at `themes/heyyy` in each site's repo. Its settings vary the look, and the site's own `layouts/` can override any part of it, through Hugo's normal lookup order. It is part of the boilerplate, so each site pins a version, and upgrades arrive as changes the owner accepts.
- **heyyy may change everything except `themes/heyyy`:** content, settings, and the site's own layout and style overrides. The theme folder changes only through upgrades.
- **Embeds from an allowed list only.** heyyy may add common embeds (such as a video or a map) from a list it keeps. Any other outside script is a miss for now.
- **Checked before commit.** heyyy builds each change in its Sandbox and checks every built page against WCAG 2.1 AA, and commits only if the check passes. heyyy's own code and theme are checked in the monorepo's CI on every pull request (#34).
- **Caveat, else miss.** If a request would fail the check (light gray text on white), heyyy makes the closest version that passes and tells the owner what it changed. If heyyy can't answer a request at all, it tells the owner plainly that it can't do that yet and saves it as a miss. Misses are grouped into roadmap issues.
- **New sites only.** The two existing customers' Hugo sites move in later, as their own slice.

## Why

- A copy inside each repo keeps every site portable: an exported site builds offline, with no dependency on heyyy. Keeping the theme in its own folder separates the owner's overrides from heyyy's base, so an upgrade replaces one folder instead of becoming a merge.
- One theme is one thing to keep accessible. Overrides keep owners' creativity open, and the check keeps the floor.
- Owners almost always get something: answering with a caveat beats refusing. Misses show what to build next.
- This follows the same path as MyTextMate: request, then AI acting within limits, then a check, then a change or a miss. The difference is where the limit sits. MyTextMate limits what its AI can do; heyyy limits what can go live. The shared part (recording misses) moves into `packages/` once both apps need it (#19).

The trade-offs: every repo carries a copy of the theme. Each change waits for a build before it's committed. And automated checks catch only part of WCAG 2.1 AA, so the theme itself also gets a manual review for each version.

If anyone besides heyyy can ever push to a site's repo, the check must also run before publishing.
