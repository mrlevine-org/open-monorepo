# 0037. Buy the home computer if its work is good, not to keep it busy

Replaced by [0038](0038-local-ai-later.md) on 2026-12-28.

Date: 2026-12-28. Decided by Mr. Levine.

Changes one part of [0036](0036-test-the-models-a-home-computer-can-run.md): the rule for buying the home computer.

## Decision

- **Running the agent at home is the goal.** The test decides whether a model that fits can do the work, not whether it's cheaper than Cloudflare.
- **Buy it if it does his real work well:** at least 14 of the first 20 pull requests from a model that fits merge without being redone. Having enough work to keep it busy no longer matters.
- **It sleeps when there's no work,** instead of running day and night.
- **Qwen3.8 27B takes the test.** It was the only model that fits and did well in the trial. DeepSeek V4.1 Flash, which doesn't fit at full size, may help clear other issues, but those don't count toward the 20.

## Why

- Mr. Levine wants control of his own AI, students' work kept at home, and not to pay for more data centers.
- A machine kept busy for its own sake wastes power.

The trade-offs: Cloudflare is cheaper and faster for the amount of work there is. A home computer probably uses more power per task, since a data center serves many people at once, and making a new one has a cost too. The environmental case is mixed, so it isn't the reason on record.
