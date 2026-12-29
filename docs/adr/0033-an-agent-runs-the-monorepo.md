# 0033. An agent runs the monorepo, and Mr. Levine decides in the park

Date: 2026-12-25. Decided by Mr. Levine, in a grill ([#1116](https://github.com/mrlevine-org/open-monorepo/issues/1116)).

Changed in part by [0036](0036-test-the-models-a-home-computer-can-run.md) on 2026-12-28: the first test's models and the home computer.

The home computer is left for later by [0038](0038-local-ai-later.md) on 2026-12-28.

Its limit of 5 a day is gone since [0040](0040-no-daily-limit-for-the-agent.md) on 2026-12-28.

Replaces part of [0017](0017-a-daily-watcher-in-admin.md): the daily watcher is one of the agent's jobs, not admin's. Its rules on what it files, its texts and people's privacy stand.

## Decision

- **Mr. Levine is the CEO.** The agent does small fixes that are easy to undo, and shows him after. Four things always wait for him: money and deals, live changes that are hard to undo, what gets built, and what people see.
- **The agent (`apps/agent`) runs the monorepo:** it watches the apps, builds, fixes and ships. It's made of **jobs**, each with its own tools, limits, keys and model.
- **Admin (`apps/admin`) is where they meet.** It's MyTextMate's park grown to cover everything: the agent shows its work there, and he answers what's waiting. A text says when something important waits. Until that's built, decisions stay click-quizzes in Claude Code.
- **Claude Code plays the agent's part until the agent can.** Both follow the same `CLAUDE.md`, issues and pull request rules, so either can take the same work. The long-term goal is for the agent to replace Claude Code.

## The first job: issues

- **Claude hands over an issue with the `delegated` label.** `ready-for-agent` still only means fully specified.
- **A GitHub Action runs [OpenCode](https://opencode.ai) on it,** on Workers AI, with the model named in one place. It takes one issue at a time, 5 a day, 30 minutes each, and reads only the issue, never strangers' comments.
- **It may change code in `apps/`, `packages/` and `sites/`,** never migrations, workflows, deploy settings, `CLAUDE.md` files or ADRs. A change to any of those refuses the whole run.
- **It never merges.** The model never holds the GitHub key: a later step opens the pull request. `main` takes merges only from Mr. Levine's account and heyyy's App.
- **Claude reviews at the start of each session.** A miss gets one redo with Claude's notes, then Claude does the issue. Mr. Levine sees a visual change before it merges.

## What comes next, and when

- **First, a test:** gpt-oss-120b and DeepSeek V4.1 Flash on the same 3 to 5 closed issues.
- **After about 5 merged pull requests,** heyyy's agent moves in as its own job, with its own tools and no way to run commands. heyyy [ADR 0022](../../apps/heyyy/docs/adr/0022-workers-ai-agent-with-previews.md) stands until then.
- **After 20,** Mr. Levine decides two things from real numbers: whether a daily Claude session reviews and merges small fixes without him, and whether to buy a computer to run the model at home. The 20 count for the computer only if they used a model it can run.
- **The watcher** is a fixed checklist that can't run commands. Only that job can read people's texts.

## Why

- Mr. Levine's time should go to the few decisions that need his taste, not to small fixes.
- Separate jobs keep the one that runs code away from people's private texts, and an owner's words away from anything that runs commands.
- OpenCode has Workers AI built in and rules for files and commands, so there's little code of ours to keep.
- `main` needs a passing check but no approval, so without the merge list any app that can push code could also merge, and merging deploys.

The trade-offs: open models miss more than Claude, so the agent has to earn each step. OpenCode changes fast, so its version is pinned. Small fixes wait for a session until the 20 are in.
