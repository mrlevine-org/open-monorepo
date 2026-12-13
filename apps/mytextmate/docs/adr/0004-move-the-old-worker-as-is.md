# 0004. Move the old Worker in as it is

Date: 2026-12-12. Decided by Mr. Levine (#19). Replaces [0001](0001-five-nouns-winter-break-cutover.md), [0002](0002-phone-number-on-people.md) and [0003](0003-canvas-pull-off-until-cutover.md).

## Decision

- **MyTextMate comes into the monorepo as the old Worker, as it is:** the same Worker (`mytextmate`), database and phone numbers, copied in as new commits ([root ADR 0003](../../../../docs/adr/0003-fresh-start-per-app.md)). No new database, no data copy, no cutover.
- **All the code, scripts and tests come along, as they are** (Mr. Levine, 2026-12-12, after a first copy left out the park, the report, the scoop, win-back, referrals and the sales tools): nothing that runs today stops. Only a personal email address and real-looking student addresses in tests are changed. The docs come in slice 6, without contract notes or people's details, which need a private home.
- **Once it deploys from the monorepo, the old repo is archived,** and fixes like #524 ship from here.
- **The new Worker (`mytextmate-next`) and its database are retired.** Its code stays in git history. Renaming the tables after the nouns in [GLOSSARY.md](../../GLOSSARY.md), and the vision's simpler design, come later in small slices, if they're still worth it.

## Why

- On Dec 12 the new Worker had about 2,000 of the old one's 11,000 lines. Sending, AI replies, Canvas connect and settings were still to build: about 20 slices before spring, then a risky cutover.
- The old Worker was healthy: in the reflect of 2026-12-12, it had 0 errors, 0 refused sends, and 99% of texts delivered.
- Moving it as is takes about 4 to 6 slices, with no cutover. Fixes reach people in days, not after January.

The trade-off: the code stays messier than the vision's, and the tables keep their old names (`users`, `events`, `messages`) for now.
