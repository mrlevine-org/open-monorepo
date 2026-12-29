# 0036. Test the models a home computer can run, then decide on buying it

The home computer's part is replaced by [0038](0038-local-ai-later.md) on 2026-12-28.

Date: 2026-12-28. Decided by Mr. Levine.

Changed in part by [0037](0037-buy-the-home-computer-if-its-work-is-good.md) on 2026-12-28: the rule for buying the computer.

Changes two parts of [0033](0033-an-agent-runs-the-monorepo.md): which models the first test compares, and how the home computer is decided.

## Decision

- **The trial compares four models on the same 5 finished issues.** Three fit a 128 GB home computer: gpt-oss-120b, Qwen3.8 27B and Gemma 4 26B. DeepSeek V4.1 Flash doesn't really fit, and is there to compare. A whole trial spends $10 at most.
- **They run on Cloudflare, in the setup the home computer would have:** the same harness and the same locked box, with Cloudflare in place of the local model.
- **The best model that fits then answers real issues.** It opens pull requests and never merges.
- **Buy the computer if it does real work:** at least 14 of those first 20 pull requests merge without being redone, and there's enough work to keep it busy.

## Why

- Only models that would run on the computer can say whether it's worth buying.
- The rule is set before the results, so the results decide.

The trade-offs: a trial can't show the computer's speed or whether it holds up running day and night. Speed is worked out from the trial's token counts.
