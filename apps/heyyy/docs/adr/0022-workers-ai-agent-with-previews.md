# 0022. heyyy's own Workers AI agent answers requests, and owners approve a preview

Date: 2026-12-11. Decided by Mr. Levine, in a grill ([#451](https://github.com/mrlevine-org/open-monorepo/issues/451)).

Replaces the Claude Code parts of [0020](0020-requests-become-github-issues.md): the Claude Code Action, its pull requests merging by themselves, the statuses and the text when a request finishes. 0020 still stands for the rest: Mr. Levine adds every owner, requests are filed word for word as public GitHub issues, the cap of 5 a day, and what is removed.

Changed 2026-12-28 by Mr. Levine ([#1166](https://github.com/mrlevine-org/open-monorepo/issues/1166)): an owner's words and notes stay private in heyyy. The public issue says only which site asked, so a Get help starts from the note in heyyy.

## Decision

- **heyyy's own agent, on Workers AI, answers each request.** A GitHub Action runs it on each request issue: the same small loop heyyy had (read, edit, write, delete and rename a site's files, then done or can't do), on DeepSeek V4.1 Flash. It changes only `sites/<name>/`, opens the pull request and builds a preview. The key that can push code lives only in GitHub; heyyy's Worker keeps its Issues-only key.
- **The owner approves a preview.** `<name>.heyyy.website` shows the change waiting for them, or the live site when nothing waits. Live sites are served only on their own domains.
- **Three buttons under the preview:** Make it live (the pull request merges), Try again with a note (the agent redoes it, and it counts toward the cap), and Get help.
- **Get help texts Mr. Levine** with the owner's note. He fixes it with Claude on the same pull request, and the owner approves the new preview as usual. This is the only text heyyy sends him about requests.
- **While the agent works, the owner sees friendly steps,** made from its tool calls ("Reading your Favorite Websites page…"), on a request page that updates itself. If they've left, heyyy emails them a link when the preview is ready.
- **Nothing of the agent's work is saved:** its reasoning and transcript are shown as steps, then gone. The issue and the pull request are the record.
- **Workers AI code stays in heyyy** until a second app (MyTextMate) needs it; then it moves to `packages/`, by the root rule.

## Why

- One AI vendor that every app can share, instead of paying for Claude per request on top of Workers AI.
- Owners decide what goes live, so the model doesn't have to be right every time: the preview catches a miss, and Get help brings in Mr. Levine and Claude for the hard ones.
- A bake-off of 96 runs on mrslevine (8 real requests, 3 runs each, 4 models; the data is in #451) put DeepSeek V4.1 Flash at 22 of 24, its 2 misses being refusals to describe photos it can't see. It was the only model that added no made-up details to an owner's essay, the fastest (6 seconds typical) and the cheapest (about 1¢ a request). GLM-5.3 scored 24 of 24 at 4¢ but embellished; Inkling 2 Small and gpt-oss-120b couldn't finish a new post.

The trade-offs: an open model makes more misses than Claude Code would, and owners see them at the preview. Requests wait for the owner's approval before going live. Since no transcript is kept, a Get help starts from the owner's note, the issue and the pull request. A preview address shows one change at a time, which heyyy's one-request-at-a-time rule already ensures.
