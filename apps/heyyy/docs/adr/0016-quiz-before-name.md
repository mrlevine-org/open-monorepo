# 0016. A new site starts with the quiz, and its name comes last, suggested from the answers

Replaced by [0020](0020-requests-become-github-issues.md) on 2026-12-09.

Date: 2026-12-03. Decided by Mr. Levine.

Replaces part of [0010](0010-owner-experience.md) (a new owner names their site, then lands on its page) and of [0011](0011-site-brief.md) (options written from the site's name).

## Decision

- **Making a site opens the start quiz,** for a new owner's first site and for another one: what it's for, who visits, what they should do there.
- **Then "What's it called?"** as the fourth click quiz, with 2 to 4 names the AI suggests from the answers, one Recommended, and Other to type one.
- **The site is made once it has a name,** with its brief already in its first commit, and the first draft (#170) starts straight away.
- **Nobody has to type to start a site.**

## Why

- A blank name box is the one screen left where an owner has to type, and someone who doesn't want to type leaves there (raised by Mr. Levine).
- The AI can't suggest good names before it knows anything; after three answers it can ("The Corner Bakery" for a bakery that serves its neighbours).
- A site's web address comes from its name and is hard to change later, so the name is picked by the owner, never by the AI alone.

The trade-offs: the AI writes the first three questions' options without a name to go on, so they lean more on the owner's other sites and general guesses. Answers are kept for a site that doesn't exist yet, until it's named.
