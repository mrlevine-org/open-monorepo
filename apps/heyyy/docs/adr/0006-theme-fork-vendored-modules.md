# 0006. Sites import heyyy's fork of PaperMod as a vendored Hugo Module, and heyyy's AI approves other modules and embeds

The theme fork, AI merges and vendoring the theme replaced by [0021](0021-one-theme-in-the-monorepo.md) on 2026-12-09.

Date: 2026-12-02. Decided by Mr. Levine.

Replaces [0004](0004-default-site-format.md).

## Decision

- **Hugo Modules, always vendored.** A site imports its theme and any other modules the way Hugo intends (`go.mod`, `module.imports` in `hugo.yaml`), and every module is vendored into `_vendor/` and committed. Builds never fetch anything.
- **The theme is heyyy's fork of PaperMod**, published at a heyyy.website address that points to the fork's repo. heyyy merges PaperMod's updates into the fork with AI, and each merge must build and pass the check before it becomes a new theme version. The fork keeps PaperMod's MIT license notice.
- **heyyy never edits `_vendor/`, `go.mod` or `go.sum` by hand.** They change only when a module is added or upgraded, as one change the owner accepts. heyyy may change everything else: content, `hugo.yaml`, and the site's own layout and style overrides.
- **Modules and embeds are approved by heyyy's AI, behind fixed checks it can't override:** the module is vendored, the built site passes the check, and the only outside scripts on built pages are approved embeds. An approval covers every site until a new version needs review. Each approval is saved with its reasons, to be reviewed in the park later.
- **Raw HTML in markdown is allowed** (`unsafe: true`).
- **Config is `hugo.yaml`**, so config and front matter are both YAML.
- **Ported sites switch to the fork.** 3sweetcrumbs and mrslevine import heyyy's theme instead of PaperMod and keep their own overrides. Each port is its own slice.
- **Kept from 0004:** heyyy builds each change in its Sandbox and checks every built page against WCAG 2.1 AA, and commits only if the check passes. If a request would fail the check, heyyy makes the closest passing version and says what it changed. If heyyy can't answer at all, the owner is told plainly and it's saved as a miss.

## Why

- Mr. Levine wants heyyy to embrace Hugo and its ecosystem. The three sites to port already use PaperMod as a module, and mrlevine.com uses a second one.
- Vendoring keeps 0004's reason for copying the theme: every site builds offline and exports as a plain Hugo repo. Tested 2026-12-02: a vendored site built with no Go, no git, an empty cache and the network blocked.
- A fork over a layer of overrides: when PaperMod changes a file heyyy changed, a fork gets a visible conflict, while an override silently hides the update. AI-run merges remove most of a fork's cost. PaperMod has had about 140 commits in 2.5 years, in bursts, with no release since v8.0 (2024-11), and it is fixing accessibility itself.
- A heyyy.website address lets the theme's code move without touching every site's `go.mod`.
- heyyy's code is AI-written already, so its AI judges modules and embeds. The fixed checks are there because a module's own text could try to talk a reviewer into approving it.

The trade-offs: every repo carries copies of its modules. One bad approval reaches every site that asks for that module. Approvals aren't reviewed by a person until the park can show them. Upstream merges can still bring changes that break a ported site's overrides, which only the build and check catch.
