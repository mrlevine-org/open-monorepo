# 0009. DeepSeek V4.1 Flash answers requests, after GLM-5.3-flash was removed

Replaced by [0020](0020-requests-become-github-issues.md) on 2026-12-09.

Date: 2026-12-03. Decided by Mr. Levine.

Replaces the model in [0008](0008-ai-model-caps-and-budget.md). 0008's caps, AI budget and the rest still stand.

## Decision

- **`@cf/deepseek-ai/deepseek-v4.1-flash-1017` on Workers AI answers every request**, with reasoning effort `low`.
- **A model is checked against the live catalog (`wrangler ai models list`) before heyyy uses it**, not against the docs pages.

## Why

- Workers AI removed GLM-5.3-flash, with 15 other language models, on 2026-11-20 ([changelog](https://developers.cloudflare.com/changelog/post/2026-11-05-planned-model-deprecations/)). heyyy's first real request failed with error 5028. The pricing and catalog pages still listed it, which is how 0008 picked it.
- Cloudflare names DeepSeek V4.1 Flash as a replacement "for frontier model needs". It supports tool calls and is built for agentic work, so it should miss less than the smaller replacements.
- Estimated about 2.2¢ a request ($0.30 in, $1.20 out per million tokens, from the live catalog on 2026-12-03), maybe about 1¢ if Workers AI's cached-input price ($0.006) applies to the loop's repeated messages. 0008's $100 monthly budget still caps the bill.

The trade-offs: about twice 0008's estimate per request, so heavy student use could reach the budget late in a month. Gemma 4 26B (about 0.7¢) was the cheaper choice, with more misses expected.
