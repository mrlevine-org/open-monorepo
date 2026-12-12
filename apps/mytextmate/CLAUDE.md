# MyTextMate

One text a day with what's coming up, for people who would otherwise forget. It's moving in from its old private repo as it is (#19, [ADR 0004](docs/adr/0004-move-the-old-worker-as-is.md)); until then, the code here is the retired new Worker. The monorepo's root `CLAUDE.md` rules apply; this file only adds MyTextMate's.

## How it works

- **The tables are named after the nouns** in [GLOSSARY.md](GLOSSARY.md) ([ADR 0001](docs/adr/0001-five-nouns-winter-break-cutover.md)): `people`, `items`, `texts`, `sources`, plus `links`. Schema in `migrations/`.
- **`src/list.ts` works out a person's daily list:** which items, in order, and its text (read-only). `wording.ts`, `tips.ts`, `exams.ts`, `blocked.ts`, `time.ts` and `repeats.ts` are copied from the old app. Sending, and the replies, are not here yet.
- **`src/worker.ts` is the new Worker** (`mytextmate-next`, with no address): every minute it queues the people whose list is due (`src/schedule.ts`), 50 to a batch, and `src/morning.ts` works out their lists, and how many `src/send.ts`'s rules would send, and logs counts. `src/reminders.ts` works out the reminder and habit texts due that minute and the run counts them. Once the Worker has its Canvas secrets (at cutover), each list first pulls the person's Canvas (`src/pull.ts`). It has no texting credentials, so it can't send.
- **`src/fill.ts` copies the old database into the new tables;** `scripts/fill.ts` runs it on an export. Tests in `test/` run with `npm test` and use made-up rows only.

## Rules

- **Until cutover, the live app is the old repo at `../mytextmate`, and Claude works on it from here:** Mr. Levine never opens a session there. Its Reflect is `../mytextmate/.claude/skills/reflect/SKILL.md`, its commands run in that folder, and its fixes are committed there.
- **People's data never enters this repo.** Exports of the old database go in `~/secrets/`. Contract details stay private.
- **Only one Worker ever calls Canvas** ([ADR 0003](docs/adr/0003-canvas-pull-off-until-cutover.md)): a token refresh cancels the other Worker's token. The new Worker gets its Canvas secrets only at cutover, after the old one stops.
- **Only one Worker ever sends texts.** The new one works out each day's texts without sending until cutover, with Mr. Levine's OK, over students' winter break.
