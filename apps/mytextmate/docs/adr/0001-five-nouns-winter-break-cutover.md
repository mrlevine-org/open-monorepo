# 0001. Five nouns named in the tables, cutover over winter break

Replaced by [0004](0004-move-the-old-worker-as-is.md) on 2026-12-12.

Date: 2026-12-06. Decided by Mr. Levine.

## Decision

- **Five nouns: Person, Item, List, Text, Source** ([GLOSSARY](../../GLOSSARY.md)). List, not Link, is the fifth.
- **The new database's tables are named after the nouns:** `people`, `items`, `texts`, `sources`, with the list a column on `people`. The script that fills the new database from the old one (#19) does the renaming once.
- **Cutover happens over students' winter break,** after finals and before spring classes. Building the new Worker and comparing its texts with the old one's, without sending, can start before then.

## Why

- People say "send my list at 7am" and "done 3", so the list is a word they use. A one-time link is plumbing students never name.
- The old tables (`users`, `events`, `messages`, `connections`) used different words from chat. The new database starts empty ([root ADR 0003](../../../../docs/adr/0003-fresh-start-per-app.md)), so matching the nouns costs only the fill script's mapping.
- Almost nothing is due over winter break, so a mistake costs least then, and the spring term's first list comes from the new Worker.

The trade-off: winter break is a fixed window, so if the comparison isn't clean by its end, cutover waits for the next quiet week instead of happening during the first weeks of spring classes.
