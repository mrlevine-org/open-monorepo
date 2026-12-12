# 0020. Requests become public GitHub issues that Claude Code handles, and Mr. Levine gets a text

The Claude Code parts replaced by [0022](0022-workers-ai-agent-with-previews.md) on 2026-12-11.

Date: 2026-12-09. Decided by Mr. Levine.

Replaces [0002](0002-sites-in-cloudflare-artifacts.md) (sign-in by code stays, per [0017](0017-sign-in-with-a-code.md)), the Sandbox build in [0005](0005-hosting-one-worker-and-r2.md), [0007](0007-students-on-heyyy.md), the model and caps in [0008](0008-ai-model-caps-and-budget.md), [0009](0009-deepseek-v4-1-flash.md), [0010](0010-owner-experience.md), the quiz in [0011](0011-site-brief.md), [0012](0012-one-thing-per-change.md), [0014](0014-click-quiz-everywhere.md) and [0016](0016-quiz-before-name.md). The monorepo side is root [ADR 0013](../../../../docs/adr/0013-heyyy-sites-in-the-monorepo.md).

## Decision

- **heyyy is Mr. Levine building people's sites.** He adds each owner; there's no sign-up. Students don't use heyyy.
- **An owner sends requests from a request box,** up to 5 a day. Each is filed word for word as a public GitHub issue in the monorepo. The box says requests and answers are public, and so do the terms.
- **The Claude Code GitHub Action handles each new request issue,** with no mention needed, under Mr. Levine's own GitHub App, so nothing on GitHub shows Claude. `check-commit.mjs` refuses any AI attribution line.
- **Its pull request merges by itself** when its checks pass and every file is inside that owner's `sites/<name>/`. Anything else waits for Mr. Levine.
- **The owner sees each request's status,** taken from its issue: Sent, Working on it, Question for you, Live, Not doing (with Mr. Levine's reason). An owner's answer posts on the issue and the agent tries again. Undo on a Live request opens a revert pull request, which merges the same way.
- **Mr. Levine gets one text when a request finishes,** sent through a shared Bandwidth package: Live, with a report and a revert link, or Needs you, with the reason. If the agent can't do it, the owner still sees Working on it.
- **The Sandbox, the Workers AI agent, the start quiz, ideas, parts, up next and misses are removed** once the first real request goes live this way. Sign-in, forms, caps, the serving Worker, the theme and each site's brief (its `AGENTS.md`) stay. Only mrslevine and 3sweetcrumbs move in; the Artifacts sites are deleted once nothing serves them.

## Why

- Claude Code with Mr. Levine's setup does far more than heyyy's own agent did, and every change passes the same checks as the rest of the repo.
- Owners keep what made heyyy good: a change goes live minutes after they ask.
- Public issues need no private copy of each request, and verbatim text gives the agent the owner's own words.
- A text only when something finishes means every text is something he can act on.

The trade-offs: each request costs more on Claude than on Workers AI; the 5-a-day cap limits it, and 0008's monthly budget still stands (whether it covers Claude's spend is #271). An owner's words drive an agent in a public repo, which is why it only merges inside the owner's site folder. Owners who want privacy can't use heyyy.
