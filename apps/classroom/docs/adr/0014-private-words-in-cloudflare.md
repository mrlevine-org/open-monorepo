# 0014. The private list lives here, and only Mr. Levine's GitHub sign-in can ask it

Date: 2026-12-28. Decided by Mr. Levine ([#1259](https://github.com/mrlevine-org/open-monorepo/issues/1259)).

## Decision

- **The words that must never be published are in classroom's database,** not in a file on a computer. `POST www.mrlevine.com/api/private-check` takes the text about to be published and says which pieces to stop, never which word it found.
- **A computer proves it's Mr. Levine with the GitHub sign-in it already has.** classroom asks GitHub whose it is, then forgets it. The text isn't saved or logged either.
- **Students' names join the list by themselves** once classroom syncs rosters from Canvas. MyTextMate's users don't: thousands of names, many of them common, would stop too much that's fine.
- **When it can't answer, a push waits.** So does anything Claude posts. A commit goes through, because it's still only on that computer.

## Why

- Mr. Levine works from several computers, and private things live only in Cloudflare. A list on one computer leaves the others unchecked.
- Anyone who pushes is already signed in to GitHub, so there's nothing to set up.
- Rosters will be here anyway (root ADR 0019), so students' names never have to leave to be checked.

The trade-offs: his GitHub sign-in passes through his own Worker for a moment, so classroom's code has to stay careful with it. And pushing needs www.mrlevine.com to be up.
