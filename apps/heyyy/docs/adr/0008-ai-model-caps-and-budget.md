# 0008. GLM-5.3-flash on Workers AI answers requests, within daily caps and a monthly budget

The caps and the edit loop replaced by [0020](0020-requests-become-github-issues.md) on 2026-12-09.

Model replaced by [0009](0009-deepseek-v4-1-flash.md) on 2026-12-03; the rest stands.

Date: 2026-12-03. Decided by Mr. Levine.

## Decision

- **GLM-5.3-flash on Workers AI answers every request.** The model is named in one place, so switching is a one-line change.
- **The edit loop runs in heyyy's Worker,** and its reads, edits, builds and WCAG check run in heyyy's Sandbox, the one that already builds sites.
- **Mr. Levine pays for every owner's requests during the MVP.** Paid plans come after it (#128).
- **Every owner has a daily cap:** 10 requests for a student, 50 for anyone else. Every request counts, including misses and closest-passing versions, except one that failed because heyyy itself broke.
- **heyyy keeps a monthly AI budget of $100.** When it is used up, heyyy pauses AI until the 1st and tells owners so. A paused request doesn't count against a cap. Texting Mr. Levine as spend nears the budget comes later, through MyTextMate (#127).

## Why

- Estimated at about 1.1¢ a request (4 rounds, about 58,000 tokens in and 4,000 out, at $0.15 and $0.50 per million tokens, from Cloudflare's pricing page read 2026-12-03). At 10 a day, 72 students cost at most about $160 a month, likely about $80.
- Claude was considered first: Opus 5.5 at about 15¢ a request would cost students about $1,000 a month, more than Mr. Levine can pay. Haiku 5.5 costs about the same as GLM-5.3-flash but needs a second account and bill.
- GLM's line is built for agentic coding and tool calls, which is what an edit loop is. Kimi K2.7-code likely misses less, at about 7¢ a request.
- Workers AI needs no new account, and MyTextMate already uses it, so the monorepo's apps share one way of doing AI.
- Requests are easier for a student to plan around than dollars. Counting misses keeps a student from spending without limit on requests heyyy can't answer.
- Cloudflare has no hard spend stop for Workers AI, so heyyy enforces its own budget.

No benchmark was run. Saved misses (#89) show whether the model is good enough; if they run high, switch models.

The trade-offs: a small, cheap model will miss more than a frontier model, and owners will notice. Caps can stop someone mid-project. The cost per request is an estimate until January's real numbers.
