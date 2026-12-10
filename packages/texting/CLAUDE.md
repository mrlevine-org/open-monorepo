# texting

Sends one text through Bandwidth, for heyyy now and MyTextMate later ([heyyy ADR 0020](../../apps/heyyy/docs/adr/0020-requests-become-github-issues.md), #371). The monorepo's root `CLAUDE.md` rules apply; this file only adds the package's.

## How it works

- **`createTexter(config)` returns `{ send(to, text) }`.** Bandwidth's OAuth token is cached in memory and refreshed a minute before it expires, and texts that start together share one token request. A `tokenStore` (`get`/`put`) lets every copy of a Worker share one token; MyTextMate needs it, because a token minted per text caused 429s.
- **Errors are `TextError`s with `retryable`:** true for a network error, a 429 or a 5xx; false for anything else, and for a number, text or length refused before Bandwidth is called.
- **It only sends.** Delivery results arrive by webhook, which belongs to the app, not here.
- **`npm test`** type-checks and runs the tests against a fake Bandwidth. No test sends a real text.

## Rules

- **Never put a number or a text in an error or a log.** An error says why Bandwidth refused, nothing from the request.
- **No credentials in the repo.** The app passes them in from its Worker secrets (`BANDWIDTH_CLIENT_ID`, `BANDWIDTH_CLIENT_SECRET`, `BANDWIDTH_ACCOUNT_ID`, `BANDWIDTH_APPLICATION_ID`, `BANDWIDTH_FROM_NUMBER`).
- **Texts are at most `MAX_TEXT_LENGTH` (1,500) characters,** the longest MyTextMate has seen delivered.
