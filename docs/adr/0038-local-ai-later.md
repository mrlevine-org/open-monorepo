# 0038. Leave local AI for later, and let DeepSeek on Cloudflare be the agent

Date: 2026-12-28. Decided by Mr. Levine.

Its limit of 5 a day is gone since [0040](0040-no-daily-limit-for-the-agent.md) on 2026-12-28.

Replaces [0037](0037-buy-the-home-computer-if-its-work-is-good.md), and the home computer's part of [0033](0033-an-agent-runs-the-monorepo.md) and [0036](0036-test-the-models-a-home-computer-can-run.md).

## Decision

- **DeepSeek V4.1 Flash on Cloudflare is the agent's model.** It works only when an issue is handed to it, up to 5 a day, and stops at $0.25 an issue. It opens pull requests and never merges.
- **No home computer for now,** and no more tests for one.
- **What would reopen it:** enough steady work to keep a home computer busy, or an agent that has to read students' records, which must stay at home.

## Why

- It gets the job done. It fixed 5 of 5 finished issues in the trial (#1122), in 1 to 3 minutes and for 1 to 7 cents each, and its first real one (#720).
- At this amount of work, a few minutes of a shared data center probably does less harm than building a new computer that mostly sits idle.
- Nothing to buy, set up or keep running, so the time goes to the board.

The trade-offs: it pays into data centers, which use water, land and power, and Mr. Levine has less control than with his own machine. The full DeepSeek needs a computer that costs over $22,000, and a bigger model that fits a $4,000 one (Qwen3.8-Flash-Next) was never tested here.
