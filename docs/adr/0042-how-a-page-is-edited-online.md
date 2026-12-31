# 0042. How a page is edited online

Date: 2026-12-30. Decided by Mr. Levine, in a grill ([#1314](https://github.com/mrlevine-org/open-monorepo/issues/1314)). Settles how publishing and undo work in [0041](0041-shared-parts-own-looks-one-editor.md).

## Decision

- **It starts with one person and one site:** Mr. Levine, on www.mrlevine.com. He signs in with Google, and only his own personal account gets the pencil. Nothing of heyyy's is removed yet.
- **He can edit any page that exists:** its words, tables and pictures, and adding or removing questions and steps. New lessons, games, design and dates still come through Claude.
- **An unfinished edit is a draft.** It saves as he goes, opens on any device, and only he and Claude can see it. Drafts are kept in Cloudflare, never in this public repo.
- **A note to Claude has its own button.** It sits beside the words and can't be published.
- **Publish checks the words on the page, then puts them live.** At first it waits for the full checks, about 5 minutes. Next, a word edit goes live first, in about 2 minutes, and the full checks run after.
- **Every page keeps its published versions,** and he can bring any of them back.
- **When he and Claude change the same page, both changes are kept.** Where they changed the same words, he picks.

## Why

- He edits at the last minute, sometimes right before class. The full checks mostly protect code: on the site's recent changes they found nothing wrong with his words.
- His notes used to sit in the lesson's own words, where publishing could have shown them to students.
- One person on one site is the smallest version he can use, and what he finds shapes it before other owners get it.

The trade-off: with the fast way, a mistake the page can't spot could be live for a few minutes before the full checks find it.

## Still to decide

- How one sign-in works across sites on different domains, before a second owner gets the pencil.
- When the request box goes.
