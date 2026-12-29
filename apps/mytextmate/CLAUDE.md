# MyTextMate

One text a day with what's coming up, for people who would otherwise forget. The monorepo's root `CLAUDE.md` rules apply; this file only adds MyTextMate's.

## How it works

- **The old Worker, moved in as it is** ([ADR 0004](docs/adr/0004-move-the-old-worker-as-is.md), #19): Worker `mytextmate`, D1 database `mytextmate`, Bandwidth for texts, Workers AI for reading them. `src/index.ts` routes the website (www), the Canvas and settings pages and the admin park (app), and Bandwidth's callbacks; a cron runs every minute. Everything from the old repo's code came along: the park, the Friday report counts, the old-app scoop, win-back, referrals, and the sales and school scripts.
- **`src/core/`** is the service: `handleIncoming.ts` handles a text in (keywords first, then the AI in `integrations/workers-ai/interpreter.ts`, then the actions in `actions.ts`), `digest.ts` builds and queues each person's daily list, `reminders.ts` the reminders and habits, `send.ts` sends and retries, and `store.ts` holds every query.
- **`src/integrations/`**: Bandwidth (texts in and out), Canvas (connect, and the pull before each list), Workers AI, and a test output.
- **`docs/vision.md`** is what MyTextMate does and why: every product decision, dated. Read it before changing how MyTextMate behaves.
- **`public/`** is the website, copied from Webflow, plus the legal pages. The privacy policy and terms there are built from `packages/legal` at each deploy (#604), so change them in the source.
- **Tests:** `npm test` (type check, then the digest, connect, interpreter and copies suites, on a fake D1). `npm run test:ai` runs the AI cases in `tests/ai/cases.ts` against a local `wrangler dev`; its cases are made up, never a person's own words.
- **Migrations** in `migrations/` are the live database's full list; a new one takes the next number.
- **Scripts** for the Reflect read production: `deliveries.mjs` and `costs.mjs` (Bandwidth), `threads.mjs`; `text-user.mjs` sends one approved text. `npm run` lists the rest.

## Rules

- **It deploys only from here,** through `deploy.yml` on a merge to `main` (#540): migrations first, then the Worker. The old repo at `../mytextmate` no longer deploys.
- **Reflect is `/reflect` here** (`.claude/skills/reflect/`). At the start of a session, when the last one is more than a day old, Claude suggests one before other work (Mr. Levine, 2026-11-19). It reads production, grades the last bets and proposes changes to Define, which is this file, `docs/vision.md`, `GLOSSARY.md`, `docs/adr/` and `docs/operations.md` (its "Watching" list holds the open bets). The security and privacy papers and VPAT are in `docs/`; the HECVAT answers are private until each is confirmed.
- **People's data never enters this repo.** Exports go in the private Cloudflare bucket, `mrlevine-private`. Contract details stay private. The website's footer contacts are MyTextMate's public business contacts (#19).
- **Texting anyone, by hand or in bulk, needs Mr. Levine's OK for the exact words.**
- **A fix for a real miss isn't done until the past is fixed.** Right after it merges, before saying it's done or starting the next fix, Claude reads production for every user the miss already hit (reads need no approval), then asks Mr. Levine in a click-quiz to correct their data, as if the fix had always been there. The pull request's description has a `Past:` line, and the issue stays open until it says who was hit and what was corrected, or "none hit". A correction gets one short text when our reply showed them the wrong thing or never arrived, and none when they never saw the mistake. The text says what's saved now and the day they asked, in one segment, with no "Sorry" ("Your list now comes every day at 7:00 AM, as you asked on Sat, Nov 21."), since it may arrive days later. Mr. Levine approves its wording each time (2026-11-17 and 2026-11-23). It goes out 10 AM to 8 PM in the user's time zone, never overnight, at least an hour after their daily list and clear of any reminder that day (Claude reads both first, 2026-12-17): queue it with `npm run text -- <digits> "<text>" --at <time with its UTC offset>` (Mr. Levine, 2026-12-17, #765). A miss that can't be fixed anymore (a reminder for an event already past) gets no text and no apology. Each real AI miss becomes a permanent case in `tests/ai/cases.ts`.
