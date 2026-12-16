# 0020. Other teachers get the site's source as a public mirror

Date: 2026-12-15. Decided by Mr. Levine, in a grill (#659).

What a remix keeps is in [0021](0021-what-a-remix-keeps.md).

Replaces 0015's line that there is no library site for other teachers ([0015](0015-port-mrlevine-as-one-site.md)). The rest of 0015 still stands: library.mrlevine.com stays gone.

## Decision

- **Other teachers get the source to fork, with no support.** They copy it and make it theirs; Mr. Levine owes them nothing.
- **A public mirror at `mrlevine-org/mrlevine.com`.** After each merge that touches `sites/mrlevine` or `packages/theme`, a GitHub Action copies both there, without the monorepo's history (#662).
- **It builds on its own:** lessons, glossary, layouts, the theme, `CLAUDE.md` (the lesson-writing rules) and the tests, so `hugo server` works in a fresh clone.
- **School details stay as they are.** The school's name, calendar and start dates are already public on the site; a teacher swaps in their own.
- **Licenses:** lessons stay CC BY-NC-SA 4.0, and all code, the theme included, is AGPL-3.0-or-later (#661), as [0018](0018-one-mr-levine-brand.md) says of everything. PaperMod's MIT notice stays for its parts.

## Why

- A teacher at another district asked to adapt the lessons and for the source: the first sign that other teachers want them, which 0015 said was missing.
- A mirror shares one folder now, without sweeping every app first, as making the monorepo public would need ([0002](0002-private-now-public-once-clean.md)).
- Copying on each merge keeps it current with no work after setup.
- No support and no school-neutral copy keep the cost near zero.

The trade-offs: a second public repo, and a deploy key, to keep working. Every merge to the site is public within minutes, so the site's folders must stay free of anything private, as they already should. Teachers who want a school-neutral library still don't get one.
