---
name: reflect
description: 'Run the Reflect step of the Define → Plan → Try → Reflect cycle: grade the last bets, pull everything that happened in production since the last reflect, open with a pulse, show each person and every miss, and propose changes to Define as click-quizzes, each with a new bet. Invoke with /reflect at the start of a chat.'
---

# reflect

Run from `apps/mytextmate` in the monorepo. Reflect turns what real users did (Try) into proposed changes to Define (`CLAUDE.md`, `docs/vision.md`, `GLOSSARY.md`, `docs/adr/`, `docs/operations.md`), and checks whether the last changes worked. Fail fast: every change is a bet, and the next reflect grades it. Follow the steps in order.

## 1. Find the starting point

The last reflect is the newest commit named `docs(mytextmate): reflect YYYY-MM-DD`:

```sh
git log -1 --grep='^docs(mytextmate): reflect 20' --format='%cI%n%B'
```

Its time is the start (`S` below, as UTC `'YYYY-MM-DDTHH:MM:SSZ'`), and its message holds the last pulse, for the trend. With no such commit yet, the last reflect is the old repo's, `reflect 2026-12-12` at 2026-12-12T22:48:53Z, whose pulse was:

```
Bets: 9 worked, 4 didn't, 17 too early
Health: 0 errors, 34 failed lists (all on 2 stopped numbers), 9,924 of 10,000 delivered, 0 refused sends, 26 STOPs
People: 284 active of 1,143 (214 new, 199 went quiet), 107 events added, 9,240 lists sent
AI: 88% right (220 of 249, -6 points), reply wait 5.9 s median (forward 2.9 s, AI 6.0 s, rest 1.4 s), 104 s slowest
Feedback: 2 feedback, 21 unsorted
```

Then read "Watching" in `docs/operations.md`: the open bets and parked questions this reflect answers.

## 2. Pull the data

Run each query against production. Load nvm first in the same command:

```sh
export NVM_DIR="$HOME/.nvm"; . "$NVM_DIR/nvm.sh" >/dev/null
npx wrangler d1 execute mytextmate --remote --json --command "<SQL>"
```

Replace `S` with the start date as `'YYYY-MM-DD'`. Combine queries in one command where you can.

| For | SQL |
|---|---|
| Texts received | `SELECT COUNT(*) AS n FROM messages WHERE direction = 'in' AND createdAt >= S` |
| Errors | `SELECT COUNT(*) AS n FROM messages WHERE createdAt >= S AND error IS NOT NULL AND kind IN ('text', 'reply')` |
| New users | `SELECT COUNT(*) AS n FROM users WHERE createdAt >= S AND importedAt IS NULL` (legacy accounts imported quietly, re-engagement slice 1, aren't new: count them apart, with how many have texted in or got a list) |
| Active users | `SELECT COUNT(DISTINCT userId) AS n FROM messages WHERE direction = 'in' AND createdAt >= S` |
| Events added | `SELECT SUM((LENGTH(actions) - LENGTH(REPLACE(actions, 'createEvent', ''))) / LENGTH('createEvent')) AS n FROM messages WHERE direction = 'in' AND createdAt >= S` (counted from texts, since past and done events are deleted) |
| Feedback | `SELECT COUNT(*) AS n FROM feedback WHERE createdAt >= S` |
| Unsorted texts | `SELECT COUNT(*) AS n FROM messages WHERE direction = 'in' AND createdAt >= S AND actions = 'unsorted'` |
| Digests sent | `SELECT COUNT(*) AS n FROM messages WHERE kind = 'digest' AND createdAt >= S AND messageId IS NOT NULL` |
| Digest failures | `SELECT createdAt, status, error FROM messages WHERE kind = 'digest' AND createdAt >= S AND status IN ('failed', 'gaveUp') ORDER BY createdAt` |
| Error details | `SELECT createdAt, kind, body, error FROM messages WHERE createdAt >= S AND error IS NOT NULL AND kind IN ('text', 'reply') ORDER BY createdAt` (a text's error is the AI or an action; a reply's is the send) |
| AI misses | `SELECT createdAt, body, actions, aiResponse FROM messages WHERE direction = 'in' AND createdAt >= S AND aiResponse IS NOT NULL ORDER BY createdAt` |
| Feedback details | `SELECT createdAt, body FROM feedback WHERE createdAt >= S ORDER BY createdAt` |
| Every text | `SELECT text.createdAt, text.body, text.actions, reply.body AS reply FROM messages AS text LEFT JOIN messages AS reply ON reply.replyTo = text.id WHERE text.direction = 'in' AND text.createdAt >= S ORDER BY text.createdAt LIMIT 200` (with 200 back, page on with `OFFSET 200`, 400, ... until fewer come back: every text gets graded) |
| Stops | `SELECT COUNT(*) AS stops, COUNT(DISTINCT userId) AS people, SUM(actions = 'start') AS starts FROM messages WHERE direction = 'in' AND createdAt >= S AND actions IN ('stop', 'start')` (every STOP goes under Broke with what that person was texted just before it, since STOPs put the shared number at risk) |
| Schools | `SELECT COALESCE(conn.domain, 'texted in') AS school, COUNT(*) AS users, SUM(u.optedOut) AS optedOut, SUM(conn.brokenAt IS NULL AND conn.userId IS NOT NULL) AS workingCanvas, SUM(u.quietKey IS NOT NULL) AS quiet, (SELECT COUNT(*) FROM messages AS m JOIN connections AS c2 ON c2.userId = m.userId WHERE m.kind = 'digest' AND m.createdAt >= S AND m.messageId IS NOT NULL AND COALESCE(c2.domain, 'texted in') = COALESCE(conn.domain, 'texted in')) AS listsSent FROM users AS u LEFT JOIN connections AS conn ON conn.userId = u.id AND conn.input = 'canvas' GROUP BY 1 ORDER BY users DESC` (moved schools by their Canvas address; everyone else joined by texting. listsSent counts only Canvas students; texted-in lists are "Digests sent" minus the rest) |
| Refused sends | `SELECT COUNT(*) AS n, SUM(status = 'sent') AS sentLater, SUM(status = 'gaveUp') AS gaveUp FROM messages WHERE direction = 'out' AND createdAt >= S AND (status IN ('queued', 'gaveUp') OR (status = 'sent' AND error IS NOT NULL))` |
| Refusal details | `SELECT createdAt, kind, attempts, status, error, sentAt FROM messages WHERE direction = 'out' AND createdAt >= S AND (status IN ('queued', 'gaveUp') OR (status = 'sent' AND error IS NOT NULL)) ORDER BY createdAt` |
| Unfinished texts | `SELECT createdAt, actions, error, body FROM messages WHERE direction = 'in' AND kind = 'text' AND createdAt >= S AND (actions IN ('broke', 'gaveUp') OR (actions IS NULL AND createdAt < datetime('now', '-5 minutes')))` and `SELECT COUNT(*) FROM messages WHERE kind = 'reply' AND createdAt >= S AND body LIKE 'MyTextMate is running slow%'` (since 2026-11-14 a text not handled stays pending and is tried again each minute, with one "running slow" note after 2 minutes: `broke` stopped after its changes began and was never rerun, `gaveUp` wasn't handled in 24 hours, and no actions means still pending; each goes under Broke, with the count of slow notes) |
| Stuck "sending" | `SELECT createdAt, kind, attempts, error FROM messages WHERE status = 'sending' AND createdAt >= S` (a retried text that went out but couldn't be saved as sent, or the Worker stopped mid-send; never resent, so list each under Broke) |
| Reminder failures | `SELECT createdAt, kind, status, error FROM messages WHERE kind IN ('reminder', 'habit') AND createdAt >= S AND status IN ('failed', 'gaveUp') ORDER BY createdAt` (the event itself may be deleted) |
| Tips (all time) | `SELECT shown.value AS feature, COUNT(*) AS shown, SUM(EXISTS (SELECT 1 FROM json_each(users.featuresUsed) WHERE value = shown.value)) AS usedAfter FROM users, json_each(users.tipsShown) AS shown GROUP BY shown.value` (a tip only shows for an unused feature, so used + shown means used after the tip) |
| Reply wait | `SELECT ROUND((julianday(reply.sentAt) - julianday(text.receivedAt)) * 86400, 1) AS waitSec, ROUND((julianday(text.createdAt) - julianday(text.receivedAt)) * 86400, 1) AS forwardSec, ROUND(text.aiMs / 1000.0, 1) AS aiSec FROM messages AS text JOIN messages AS reply ON reply.replyTo = text.id WHERE text.direction = 'in' AND text.createdAt >= S AND text.receivedAt IS NOT NULL AND reply.status = 'sent' ORDER BY waitSec` (from when Bandwidth got the text to when the reply went out; the rest of the wait, database work and the send, is waitSec - forwardSec - aiSec). Report the median and slowest wait, and the median of each part. Texts from before 2026-10-27 have no receivedAt: pair Bandwidth's INBOUND and OUTBOUND message records instead. |
| MyTextMate numbers | `SELECT address FROM contacts` |
| Canvas links | `SELECT COUNT(DISTINCT userId) AS people, COUNT(DISTINCT CASE WHEN domain IS NOT NULL THEN userId END) AS pickedSchool, COUNT(DISTINCT CASE WHEN usedAt IS NOT NULL THEN userId END) AS connected, COUNT(*) AS links FROM links WHERE purpose = 'canvas' AND createdAt >= S` (count by person: someone who texts "yes" then "canvas" gets 2 links, decided 2026-11-06; links are deleted a day after they expire) |
| Canvas pulls | `SELECT COUNT(*) AS connected, SUM(lastPullAt >= S) AS pulledSince, ROUND(AVG(lastPullItems)) AS avgItems, MAX(lastPullItems) AS mostItems, SUM(lastPullStopped) AS stopped, SUM(brokenAt IS NOT NULL) AS broken, SUM(brokenAt >= S) AS brokeSince FROM connections WHERE input = 'canvas'` (any `stopped` goes under Broke: that pull hit the 5,000-item guard and removed nothing; `broken` connections were refused by Canvas and texted once to reconnect, so report how many reconnected). Counts only: titles never leave the database (decided 2026-10-28) |
| Pull failure notes | `SELECT COUNT(*) AS n, COUNT(DISTINCT userId) AS people FROM messages WHERE kind = 'digest' AND createdAt >= S AND body LIKE '%didn''t answer just now%'` (lists that went out after 3 retries with a note to check Canvas: each one goes under Broke, since they should be rare and are actively avoided) |
| Class label clashes | `SELECT conn.domain, COUNT(*) AS courses, SUM(json_extract(value, '$.label') IS NULL) AS fullCode, COUNT(DISTINCT CASE WHEN json_extract(value, '$.label') IS NULL THEN conn.userId END) AS students FROM connections AS conn, json_each(conn.courses) WHERE conn.domain = '<our partner school's Canvas address>' GROUP BY 1` (short labels are our partner school's only, decided 2026-11-03; a course with no label is one of two of a student's courses that would have looked alike, so it kept its full code. Report any under Patterns: a new code shape may need a better rule) |
| Canvas leads (all time) | `SELECT domain, name, COUNT(*) AS students FROM leads GROUP BY domain ORDER BY students DESC` (schools without the key that students picked: who to sell to) |
| Setup screens | `SELECT step, SUM(people) AS people FROM setupCounts WHERE date >= SUBSTR(S, 1, 10) GROUP BY step ORDER BY step` (steps 1 to 7 are the screens at /start, and 8 is a first payment. Nothing says who, and someone who comes back another day counts again; a school that pays gets its students a 7 with no 8. Report the biggest drop between two screens under Patterns, #1369) |
| People | `SELECT u.id, SUBSTR(c.address, -4) AS phone, u.createdAt, u.optedOut, u.featuresUsed, MAX(m.createdAt) AS lastText, SUM(m.createdAt >= S) AS textsSince, COUNT(m.id) AS textsEver FROM users AS u JOIN contacts AS c ON c.userId = u.id JOIN messages AS m ON m.userId = u.id AND m.direction = 'in' GROUP BY u.id ORDER BY lastText DESC` (only people who ever texted: thousands of moved students who only get lists are counted under Schools instead) |

A text out has a `status`: sent, queued (refused for now, retried every minute for 3 hours), gaveUp or failed. A text sent on a retry keeps its last refusal in `error`, which is how refused-then-sent texts are counted.

Then pull delivery results from Bandwidth's records, passing the start date and the MyTextMate numbers. There are thousands since move day, too many for a command line, so write them one per line to a file in the scratchpad (never the repo: they're phone numbers) and pass it with `@`:

```sh
npx wrangler d1 execute mytextmate --remote --json --command "SELECT address FROM contacts" | grep -o '"address": "[^"]*' | cut -d'"' -f4 > <scratchpad>/numbers.txt
node scripts/deliveries.mjs YYYY-MM-DD @<scratchpad>/numbers.txt
```

Then what texts cost, with the same file (about 40 seconds, most of it Bandwidth building the invoice report):

```sh
node scripts/costs.mjs YYYY-MM-DD @<scratchpad>/numbers.txt
```

It gives segments per kind of text (average and longest), the latest Bandwidth invoice split into Bandwidth's own
charges, carrier fees and taxes, and what a month costs
at the window's pace, in total and per student texted. Report it under Patterns, with the trend since the last reflect.

Then, once any win-back invite has gone out, how each batch went (reads only):

```sh
node scripts/invites.mjs
```

For each batch (a day's invites): invited, sent, delivered, refused, then replied, reconnected Canvas, texted an event
and STOP, with the STOP rate. Report one line per batch under People, and every STOP under Broke. `pause: true` (STOPs
over 5% of delivered) means no next batch until this reflect changes the wording (Mr. Levine, 2026-11-03). Read every
reply to an invite in "Every text" for confusion, and propose the next batch (or not) as a click-quiz.

Then each paying school's weekly usage report (reads only), one row per Friday report, oldest first:

```sh
npx wrangler d1 execute mytextmate --remote --command "SELECT school, date, emailed, messageId IS NOT NULL AS sent, error, users, receiving, stoppedThisWeek, students, reconnect, nothingDue, optedOut, connected, lists, examHeadsUps, deadlinesAhead FROM reportLog WHERE length(date) = 10 ORDER BY school, date"
```

Report the trend under People (receiving texts week to week is the number to watch: Mr. Levine,
2026-11-09), a failed or missing Friday report under Broke, and any reply from the school that Mr. Levine pastes in
under Asked for.

The admin park (since 2026-11-12) is where Mr. Levine looks and wonders; `/reflect` is where he decides, with Claude.
Read what he looked at and the question the park pinned this week:

```sh
npx wrangler d1 execute mytextmate --remote --command "SELECT 'visit' AS kind, date, NULL AS room, visits FROM parkVisits WHERE date >= substr('S', 1, 10) UNION ALL SELECT 'room', date, room, visits FROM parkRooms WHERE date >= substr('S', 1, 10) ORDER BY date"
npx wrangler d1 execute mytextmate --remote --command "SELECT week, question, but FROM parkQuestions ORDER BY week DESC LIMIT 2"
```

Grade the park's bet (he opens it on 4+ days a week) from the visits, and say which rooms he opened most: those are
the questions he cares about, so their numbers lead the details. Answer the park's question of the week from the data
under Watching, or say what data would answer it (step 1 of the next cycle).

The delivery script counts texts sent to MyTextMate users by status, groups every text a carrier refused (FAILED or UNDELIVERED) by error code and carrier, and lists up to 20 by the last 4 digits. Legacy's texts to other people from the same number are left out. Texts from the last 10 minutes or so may not be listed yet. Every refused text goes under Broke: an UNDELIVERED digest is a list someone never got, even though `messages` says sent.

## 3. Grade every text

Read every text from the "Every text" query with its actions and reply. A text is right when the actions match what the user meant (right action, event, date, time and title) and the reply says so plainly. Chit-chat with no reply is right. Count right of total: that's the AI rate. Every wrong one is a miss for step 5, flagged (`aiResponse`) or not.

## 4. Open with the pulse

Exactly this shape, about 7 lines:

```
Since <start> (<n> days, <n> texts from <n> people)
Bets: <n> worked, <n> didn't, <n> too early
Health: <n> errors, <n> failed digests, <n> of <n> texts delivered, <n> refused sends (<n> sent later), <n> STOPs
People: <n> active of <n> (<n> new, <n> went quiet), <n> events added, <n> digests sent (<n> to moved schools)
AI: <n>% right (<n> of <n>, <+/-n> points since last), reply wait <n> s median (forward <n> s, AI <n> s, rest <n> s), <n> s slowest
Feedback: <n> feedback, <n> texts the AI couldn't sort
Biggest signal: <the one thing most worth acting on>
```

"Went quiet": texted before the start, and not since.

## 5. Show the details

Most important first, at most 5 items per group:

1. **Bets**: each open bet from "Watching", graded worked, didn't or too early, with the numbers that show it. A bet that didn't work is the strongest signal of the reflect: say what it teaches.
2. **People**: one line each for people who texted since the start or went quiet, by the last 4 digits of their number: what they use MyTextMate for, still texting or not, and where it let them down. People who went quiet come first, with what happened just before. Steady users with nothing new fold into one line. Students who only get lists (most of a moved school) get one line per school from the Schools query instead: users, lists sent and delivered, STOPs, Canvas logins working, and how many texted back.
3. **Broke**: errors, failed digests, failed deliveries (with Bandwidth's error code), refused sends and reminder failures, with the text and error message.
4. **Missed**: every wrong text from step 3. Use `aiResponse` to say why (wrong date, wrong event, malformed output). Group misses of the same kind: a kind that keeps coming back needs a fix in code, not one more prompt line.
5. **Asked for and patterns**: feedback in the user's words, what people text that the vision doesn't cover yet, features nobody uses, and which tips led to use.
6. **Watching**: the answer to each parked question, or "not yet".

Users' texts may appear in the chat, never in a file.

## 6. Propose changes to Define

Compare the findings with Define. Propose changes as click-quizzes, following the root `CLAUDE.md`'s decision rules: 2–4 options, the recommendation marked, a one-line trade-off each. A change can be to the vision, a rule, a prompt or a test case. If nothing is worth changing, say so.

Every change comes with a bet: what users will do differently, as a number the next reflect can check ("at least 2 of the next 5 users who see the to-do tip add a to-do").

For every real AI miss, add a case to `tests/ai/cases.ts` with a made-up text that has the same shape (never the user's own words, since the repo is open source). Run `npm run test:ai` to confirm it fails before any fix and passes after.

End with one open question about the problem itself: who MyTextMate is for, or what job it does for them ("do the people who stay use the digest, or only reminders?"). Answer it from the data when you can. When you can't, propose one short question to text a tester; nothing is texted without Mr. Levine's OK.

## 7. Record the reflect

1. Update "Watching" in `docs/operations.md`: remove bets that are graded and questions that are answered, and add the new bets and questions. Numbers only, no users' texts.
2. Apply the approved changes to Define, in the same pull request. A decision with a real trade-off gets an ADR.
3. One issue, one branch, one pull request, named `docs(mytextmate): reflect YYYY-MM-DD`, with the pulse (bets to Feedback lines, numbers only) and each decision in its description, which is the squashed commit's message. Git history is the record; there is no log file. Fixes the reflect turns up are filed as issues, not built in it.
