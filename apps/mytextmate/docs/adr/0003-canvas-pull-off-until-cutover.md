# 0003. The new Worker pulls Canvas only after cutover

Replaced by [0004](0004-move-the-old-worker-as-is.md) on 2026-12-12.

Date: 2026-12-07. Decided by Mr. Levine (#330).

## Decision

- **The new Worker's Canvas pull is built now and stays off until cutover.** It's tested on made-up Canvas answers.
  Its two secrets (the Canvas client secret and the key the tokens are encrypted with) are set only at cutover, after
  the old Worker stops, so before then it can't call Canvas.
- **The first real pull is checked on one account at cutover,** before the morning's lists.
- Until then, Canvas students' lists are compared from a fresh fill, which holds what the old Worker pulled.

## Why

- A token refresh cancels the old token at once: Canvas's `regenerate_access_token` overwrites the stored token
  (`app/models/access_token.rb`, read 2026-12-07). If both Workers pulled, each refresh by the new one would break the
  old one's token, and the old Worker texts that student to reconnect Canvas. Only one Worker can hold a student's
  Canvas login at a time, as only one sends.
- MyTextMate is a confidential client, so its refresh tokens never change on refresh: the copied ones still work
  after cutover.

The trade-off: the pull's first contact with real Canvas is at cutover, so a problem shows up then, in a break, rather
than during the comparison.
