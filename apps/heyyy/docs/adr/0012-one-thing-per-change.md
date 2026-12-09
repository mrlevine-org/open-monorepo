# 0012. heyyy splits a request into one-thing changes, at most 3, and keeps the rest as Up next

Replaced by [0020](0020-requests-become-github-issues.md) on 2026-12-09.

Confirm before deleting replaced in part by [0013](0013-undo-over-confirms-rules-over-settled.md) on 2026-12-03.

Date: 2026-12-03. Decided by Mr. Levine.

## Decision

- **One thing per change,** as in the monorepo: the AI splits a big request into at most 3 parts. Each part is its own change, with its own WCAG check, commit and line in recent changes, and goes live as it finishes. The waiting checklist shows "Part 1 of 3".
- **Extra parts go to Up next,** a section of the site's `AGENTS.md` (ADR 0011). The site page shows them first among the chips.
- **The cap counts the request once,** however many parts it has.
- **Ask before anything hard to reverse:** before a change deletes a page or removes a whole section, the owner confirms with one click.
- **Owners never see an issue tracker.** Recent changes, Ideas, Up next and saved misses do its job. On export (#166), Up next and Ideas can become GitHub issues in the owner's repo.

## Why

- A small model is more reliable on one small task than on three at once (ADR 0009).
- Undo reverts one change (#133). One thing per change means undoing the colors keeps the new About page.
- Each part going live as it finishes is a visible win partway through, not one long wait.
- Up next is the monorepo's rule that what doesn't fit the slice goes on the roadmap, not dropped.
- An issue list is plumbing for owners (ADR 0010); the pieces it gives us already exist in their words.

The trade-offs: a big request takes longer and spends a little more of the AI budget. Splitting is the AI's judgment, so it may split too much or too little. Built after the brief and before undo, so caps (#132) slip about a day.
