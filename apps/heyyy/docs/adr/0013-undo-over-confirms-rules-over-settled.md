# 0013. Undo replaces confirming deletes, and the brief keeps Rules instead of Settled

Date: 2026-12-03. Decided by Mr. Levine.

Replaces part of [0011](0011-site-brief.md) (Settled) and part of [0012](0012-one-thing-per-change.md) (confirm before deleting).

## Decision

- **Undo, not confirms:** every Done banner has an Undo button that reverts that change (#133). Nothing in a site's files asks for a confirm first, deleting a page included.
- **Confirms are only for what git can't undo:** deleting a whole site, changing a domain, and pushing a site to GitHub.
- **Rules, not Settled:** the brief's Rules section holds only what the owner says always, never or from now on ("never show prices", "call it the shop"). An ordinary request never becomes a rule. The AI reads Rules on every request and keeps them.

## Why

- Every change is a commit, so deleting a page is one revert away. A confirm on something reversible is a tap owners learn to click through, which protects nobody; an undo right where the result shows does (raised by Mr. Levine).
- The decision finalizer exists so a person doesn't go back over settled choices; an AI doesn't do that, so the borrowed name didn't fit (raised by Mr. Levine). What heyyy's AI lacks is memory: it sees the files, not what the owner said, so a stated wish can be quietly undone by a later request.
- Only "always / never / from now on" becomes a rule, the same test Claude uses for Mr. Levine's standing preferences, so Rules stays short enough for a small model to read every time.

The trade-offs: until #133 ships, a deleted page comes back only by asking for it again. The AI may miss a rule an owner states without those words.
