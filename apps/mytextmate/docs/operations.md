# Operations

How MyTextMate runs today, for any session on any computer. CLAUDE.md is the vision; this file is how things work.
No secrets, phone numbers or users' texts here: this repo will be open source.

## Where things run

- **Cloudflare plan**: Workers Paid since 2026-10-25 (Free allows 50 database queries per run and about 57 AI texts a day).
- **Worker** `mytextmate` on Cloudflare, with the D1 database `mytextmate`. The every-minute job queues due digests on the queue
  `mytextmate-digests` (queue workers send them, 50 per batch, 5 batches at once), sends reminders (up to 100 a minute), and retries
  refused sends (queued rows in `messages`) for up to 3 hours. Once an hour it clears message wording older than 30 days.
  Once a day (8:00 UTC) it deletes accounts with no text in and none sent for 2 years, keeping an opted-out one's
  number in `optOuts` only (logged as "Deleted N accounts unused for 2 years"). A refused Bandwidth call logs its response headers (Cloudflare logs
  and the error column), so the next 429 shows who refused and for how long.
- **Texts in** (since move day, 2026-11-02): the Bandwidth messaging application ("Lazy Texts") sends every text to the
  number straight to the Worker's `https://app.mytextmate.com/bandwidth/inbound` (since 2026-11-12; `beta`'s from
  2026-11-05, which still answers; before, the workers.dev address, now turned off because it accepts TLS 1.0), which refuses any request without the callback login (HTTP
  Basic, the Worker secrets `BANDWIDTH_CALLBACK_USERNAME` and `BANDWIDTH_CALLBACK_PASSWORD`, from
  `~/secrets/bandwidth-callback.env`, which only the computer that ran move day has; copy it to another computer by
  hand). Each text goes on the queue `mytextmate-texts` (since 2026-11-13) and is handled there, with up to 15
  minutes: handled after the response instead, Cloudflare cut work off at 30 seconds, and the AI alone can take 28
  (8 texts lost Nov 4 to 13, logged as "waitUntil() tasks did not complete"). A text not handled (the AI gave no
  answer in 20 seconds a call, or the Worker stopped) stays in `pendingTexts`, and the every-minute job
  (`src/core/pending.ts`) puts it back on the queue until it's handled, as of when it was sent: see CLAUDE.md. To
  check for texts lost before they're saved, compare Bandwidth's inbound records with `messages` (done by hand
  2026-11-13: Bandwidth's `messages?messageDirection=INBOUND` against `direction = 'in'` rows, by number and time). Bandwidth asks without the login first and needs the 401 with `WWW-Authenticate` to send it, so keep that
  header. Legacy's functions (Firebase project `jerry-canvas-bot`) were all removed 2026-11-13; before that, its `receiveTextMessage` (region `us-central1`) no longer got
  texts. Delivery reports (`message-delivered`,
  `message-failed`) come to the same address since 2026-11-03: until then the app's `RequestedCallbackTypes` was
  empty, so Bandwidth sent none. A PUT of the app must resend all three logins and keep that list.
- **Texts out**: the Worker sends through Bandwidth directly, from the same toll-free number legacy uses.
- **Web** (since 2026-11-12): `app.mytextmate.com` is MyTextMate's web home, a Worker route (`routes` in
  `wrangler.jsonc`) on `app`'s old Firebase A record, proxied, so Firebase is never reached: the Canvas pages and
  Canvas's return address, the settings pages, the park and the phone app's screens in a browser (#1337). Any other `app` address (legacy's web app) gets the
  text-only page. `beta.mytextmate.com`, the web home from 2026-10-28 until then, is a custom domain of the Worker
  and answers the same, so links texted before still work; a Canvas login started on `beta` returns to `beta`. The
  zone's catch-all Redirect Rule skips `connect`, `beta`, `next`, `www` and `app`, since Redirect Rules run before
  Workers. To undo `app` (back to the text-only page): add a Redirect Rule `http.host eq "app.mytextmate.com"` to
  `https://beta.mytextmate.com/text-only` (302) first in the list, and point `RETURN` (`src/integrations/canvas/connect.ts`)
  and `BASE` (`src/settings.ts`) back to `beta`.
- **Website** (since 2026-11-09; Webflow before): `www.mytextmate.com` is a Worker route serving `public/`, on
  `www`'s old Webflow CNAME, now proxied, so the Worker answers and Webflow is never reached. The root's two Webflow A
  records are proxied too, and the Redirect Rule "Root to www" sends it to `www` with path and query (301); the
  catch-all rule skips `www`. To go back to Webflow (only while its plan
  lasts): turn the proxy off on those three records.
- **Canvas connections**: texting "canvas" gets a 20-hour link (`links` table, token hashed) to the school picker at
  `app.mytextmate.com/canvas/<token>` (`beta` before 2026-11-12). Canvas sends the student back to the address the
  login started on with a code, which the Worker swaps for
  tokens (Worker secret `CANVAS_CLIENT_SECRET`, from `~/secrets/canvas-legacy.env`) and saves in `connections`,
  encrypted with the Worker secret `CONNECTIONS_KEY`. Its only other copy is `.dev.vars`: losing both means every
  student reconnects. A school without the key saves a row in `leads`.
- **Cloudflare MCP**: logged in (2026-10-28) and can edit DNS records and Redirect Rules, which wrangler's login can't.

## The admin park (Mr. Levine's, 2026-11-10)

`app.mytextmate.com/park` (and `beta.mytextmate.com/park`; both in the Access application since 2026-11-12, once `app`'s
move-day Redirect Rule was gone), behind Cloudflare Access: Zero Trust's Free plan, application "MyTextMate Park" (allows Mr. Levine only, one-time code by email). The Worker checks Access's token itself (`src/park.ts`) with the secrets `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD`, and
answers "not found" without them. Adding an email: edit the application's policy in Zero Trust (Access, Applications).
The application's main domain is `app.mytextmate.com/park`, with `beta` second (since 2026-11-17: with `beta` first, a
fresh sign-in started on `app` ended at "Invalid redirect URL"). Reordering kept the AUD, so `ACCESS_AUD` is unchanged.

The page is one full-screen world (since 2026-11-12): it reads `/park/data` every 10 seconds (behind the same Access
check), and a load of the page itself counts a visit in `parkVisits`. Never check it with `wrangler dev --remote`: a
remote copy runs with `.dev.vars`, and could take queued lists. To check its queries on real data, run `live()` and
`full()` from `src/parkData.ts` read-only through the D1 API, as was done 2026-11-12.

Costs (since 2026-11-12): delivery reports save each text's segment count (`messages.segments`), and received texts
save theirs (and Bandwidth's `messageId`) from the incoming callback, since received texts are billed too, at their own
rates (the invoice's `inbound` and `carrierInbound`). The every-minute
job saves Bandwidth's invoices (`invoices`; requests in `billingRequests`, with any error) once the Worker has the
secrets `BANDWIDTH_BILLING_CLIENT_ID` and `BANDWIDTH_BILLING_CLIENT_SECRET`, a Bandwidth API login with only the Billing
reports role. Without them nothing is fetched; the August to October invoices were saved by hand on 2026-11-12. Bandwidth
bills on the 7th for the month before; the job asks at 13:05 UTC each day from the 8th until that month's invoice is in.

Since 2026-11-18 the park is one structure per astrological house (CLAUDE.md, Park charts slices 4 to 15): the houses'
data is `src/parkHouses.ts`, part of `full()`. Three things to know. The Harbor's map is `src/data/schoolPlaces.ts`, made by
`node scripts/school-places.mjs` (Canvas's school search and Wikidata, about 10 minutes; run it again now and then). The
Lighthouse shows the War Room's number as two cats climbing to the goal (since 2026-11-20); the `peak:` rows in `tallies`
from its brief all-time high that day stay, no longer written. A walker's conversation is read on the server by
the day's mark (`/park/data?thread=`), with the person's own names, phone numbers, emails and addresses blanked.
Since 2026-11-18 each house shows one thing (CLAUDE.md, One focus slices). The gazebo shows only feedback marked as
praise: `src/praise.ts` asks the AI about new feedback every 5 minutes (`feedback.praise`, 1 or 0; reactions marked
without it), with its own short prompt, so the interpreter's suite isn't affected. A reply clicked in the Clinic is read
on the server (`/park/data?reply=`), blanked the same way. The 11th's garden gate opens by itself once 10 friends have
started through an invite (`UNLOCK_FRIENDS` in `src/parkWorld.ts`).

The Campus Quarter reads the `schools` table (since 2026-11-12). When a school acts, Claude moves its row with Mr. Levine's OK:
`npx wrangler d1 execute mytextmate --remote --command "UPDATE schools SET stage = 'talking', stageAt = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = '<school>'"`
(`talking` when it replies, `paying` when it signs; a new lead is an `INSERT` with its Canvas address if known).
When a school renews, with Mr. Levine's OK: set its `renewedAt` to now (a week of fireworks), and once every paying
school has renewed that year, add 1 to the `tallies` row `trustYears` and set its `updatedAt` to now (a carrier block
after `updatedAt` shows the Trust floor as 0 until then). `deadlinesMet` counts itself.

## Deploying the Worker

There is no auto-deploy. In this order:

1. `npx wrangler d1 migrations apply mytextmate --remote` (new code may need the new columns)
2. Confirm `npx wrangler d1 migrations list mytextmate --remote` says there are none left to apply, and only then
   `npm run deploy`. On 2026-10-28 an apply printed nothing and did nothing, and the deploy went out anyway: the
   code ran 40 seconds without its columns (nobody texted or was due in that time).
3. `git push`

Exception: when a migration empties or removes something the running code needs (like 0031, which made settings
optional), deploy the code first, then apply the migration, as long as the new code also works on the old table. Note a
restore point first (`npx wrangler d1 time-travel info mytextmate`).

These three commands are allowed in `.claude/settings.json`, so they run in auto mode (Mr. Levine, 2026-10-27). Claude still asks him in the chat before each deploy.

## Changing the legacy forward (adding a tester's number) (history: legacy's functions were removed 2026-11-13)

The deployed code is the only up-to-date copy: it doesn't match the legacy GitHub repo. Always start from it.

1. Download the deployed source: Cloud Functions v1 API `functions:generateDownloadUrl` on `receiveTextMessage`.
   The zip includes `.runtimeconfig.json`, which holds legacy secrets: never commit or print it.
2. Edit `MYTEXTMATE_NUMBERS` in both `lib/controllers/message/sms/index.js` (what runs) and `src/controllers/message/sms/index.ts`.
   Keep the forward's `Authorization` header: without it the Worker refuses every forwarded text.
3. Upload the same zip with only those two files swapped (`functions:generateUploadUrl`, PUT the zip), then
   `PATCH` the function with `updateMask=sourceUploadUrl`. Poll the operation until done, then confirm `status: ACTIVE`
   and download it again to check the change is live.

Never deploy legacy with `firebase deploy`: it would replace the deployed code with the repo's older code.

Access is a service account key (roles: Cloud Datastore Viewer, Cloud Functions Developer, Service Account User),
kept outside every repo. The Node scripts use `firebase-admin` (Firestore reads) and `google-auth-library` (Cloud Functions API).

## Bandwidth (investigating)

A separate API credential for Claude (roles: Messaging insights, Billing reports, Basic access; no expiry), kept outside
every repo at `~/secrets/bandwidth-claude.env` as `BANDWIDTH_CLIENT_ID`, `BANDWIDTH_CLIENT_SECRET`, `BANDWIDTH_ACCOUNT_ID`.
It lists messages with their delivery status and error codes (`GET https://messaging.bandwidth.com/api/v2/users/{accountId}/messages`).
It is not the Worker's credential, so investigating never uses up the Worker's tokens.
`scripts/deliveries.mjs` uses it for `/reflect`'s delivery counts.

## Scripts Claude runs

Mr. Levine doesn't run these himself: he asks, and Claude runs them and shows the result in the chat.

- **Recent conversations** ("show me recent conversations", "what have people texted"): `npm run threads` (last 7 days),
  `npm run threads -- 3` (last 3 days), add `full` to keep long texts whole. One thread per user, most recently active
  first. Show it in the chat as readable threads, then one line on what stands out. Users' texts stay in the chat,
  never in a file.
- **Delivery results** (`/reflect` runs it): `node scripts/deliveries.mjs YYYY-MM-DD +1555...,+1555...`
- **Costs** (`/reflect` runs it): `node scripts/costs.mjs YYYY-MM-DD @numbers.txt`. Segments per kind, the latest
  Bandwidth invoice (its "INVOICE" billing report, the only billing type this login can request; billed a month behind),
  and a month at the window's pace. September 2026:
  $652.73 for 28,705 segments out.
  Cloudflare (checked 2026-11-03 with the Cloudflare MCP's GraphQL analytics; its login can't read billing): the $5
  Workers plan covers everything so far. A text read by the AI is about 110 neurons ($0.011 per 1,000 past 10,000 free
  a day), so about $0.0012; D1 on move day read 7M rows and wrote 98k (25B and 50M a month included); about 3,000
  requests a day (10M included). A full `npm run test:ai` is 1,000 to 2,000 AI calls, about $1 to $2. Check again
  if users grow 10 times.
- **Our partner school** is the Worker secret `PARTNER_SCHOOL` (`src/partner.ts`), as JSON: its name, keyword, Canvas
  address and our texting minimum. The copy is `mrlevine-private/mytextmate/partner-school.json`, in Cloudflare. To
  change it, get that file, edit it, put it back, then `npx wrangler secret put PARTNER_SCHOOL < <file>`, and text the
  keyword to check. (`npx wrangler r2 object get <path> --remote --file <file>`, and `put` with the same options.)
- **HECVAT** (schools slice 2): `npm run hecvat -- <EDUCAUSE's .xlsx>` grades our answers against EDUCAUSE's
  compliant responses (what a school's copy will flag, by importance, and what's unanswered by tab); add an output path
  to write the filled workbook. EDUCAUSE's HECVAT 4.1.6 is at `~/mytextmate-schools/HECVAT416.xlsx` (outside the repo,
  never committed: download a new version in a browser, since their site blocks scripts). The answers are `mrlevine-private/mytextmate/hecvat.json`, in Cloudflare: change
  them like the partner school's file.
- **Vulnerability scan** (monthly, since 2026-11-05): GitHub Actions runs `.github/workflows/security-scan.yml` on the
  1st of each month (OWASP ZAP's active scan of each Worker page, Nuclei on every web address, `npm audit`). Reports
  go to the private Cloudflare bucket `mrlevine-private`, in `security-scan/<date>/`, never to the run's log or
  downloads, which anyone could read (#1214). Start one by hand: `gh workflow run security-scan.yml`.
- **Tests**: `npm run test:ai` and `npm run test:digest` (see Testing below).
- **Move dry run** (roadmap step 11): `npm run move -- <school's Canvas address> <folder> --dry-run`, with a folder outside the
  repo (it holds phone numbers), like the scratchpad. Reads legacy (read only), tests each Canvas login (refresh only, about
  40 seconds for our partner school), and writes the move to `move.sql`, then
  applies it to a fresh local copy of production (`copy.db`) applying any migration production hasn't had yet, and reads every moved student back. Never writes production.
  Then `npm run practice -- <school's Canvas address> <folder>` compares legacy's list and ours for every student who gets a
  list on move day (counts and kinds of differences only, about 3 minutes).
- **Legacy accounts at every other school** (re-engagement slice 1): `npm run move -- all <folder> --dry-run --key-off <a school's Canvas address>`
  imports every legacy account not yet on MyTextMate quietly (see the script's header): writes `move.sql` and `held.txt`
  (working Canvas logins, user IDs only) to the folder, applies them to a copy of production, and checks nobody would be
  texted or scheduled. Production gets that `move.sql` the way move day's went in, with a restore point first.
- **The scoop** (re-engagement slice 2, `src/scoop.ts`): the every-minute job, every 5 minutes, counts legacy's Firestore
  accounts with the Worker secret `LEGACY_FIREBASE_KEY` (a service account's JSON key with only Cloud Datastore Viewer,
  at `~/secrets/legacy-firebase-reader.json`), and when the count is up (kept in `tallies` as `legacySignUps`) or at
  8:05 UTC, brings in every account made after the import with the app welcome (messages of kind `welcome`). Since
  2026-11-16 it also reads the newest Firebase sign-ins every 5 minutes (the key's second role, Firebase Authentication
  Viewer), since the app makes no Firestore account anymore; the newest brought in is `tallies` row `legacySignIns` (ms). Logged as
  "Scooped N old-app sign-ups" or "Scoop failed". To turn it off: `npx wrangler secret delete LEGACY_FIREBASE_KEY`.
- **Lead list** (School pipeline slice 1): `npm run leads` (top 20) or `npm run leads -- 50`. Every school ranked live from
  production (students getting lists now, students who asked for it, sign-ups since 2024, reachable accounts), with its
  Canvas key checked by one request each and its name from Canvas's school search. Counts only, read only.
- **Win-back invites on their own** (since 2026-11-03, 3:21 PM; faster since 2026-11-04): the every-minute job
  (`src/winback.ts`) queues one a minute, 10 AM to 8 PM Eastern, until every quiet partner-school student with a dead Canvas login
  is invited, and stops itself on 3 carrier blocks of any text (codes in `BLOCK_CODES`, read from `messages.deliveryError`)
  or over 20% of invites refused (logged as "Win-back invites stopped"). STOPs never stop it. To stop it by hand: `INVITES_PER_DAY = 0` in `src/winback.ts`,
  then deploy.
- **Win-back invite by hand** (roadmap step 13): `npm run invite -- 100 --dry-run` shows who's next and how many are left;
  without `--dry-run` it queues the invite for the next 100 quiet partner-school students, and the Worker sends them within about
  a minute. Only with Mr. Levine's OK for that batch, and only after `/reflect` has read the one before.
  `node scripts/invites.mjs` (`/reflect` runs it) shows how each batch went: delivered, replies, Canvas reconnects,
  events and STOPs, and whether the STOP rate (over 5%) pauses the batches.
- **A school's usage report now** (otherwise Fridays from 6 AM Eastern, on its own): `npm run report` (our partner school). It
  leaves a request in `reportLog` that the every-minute job sends to Mr. Levine through Cloudflare Email (binding
  `EMAIL`, which can send only to his two addresses; mytextmate.com set up for sending 2026-11-09, records under
  `cf-bounce`), and waits up to 3 minutes to show how it went. `reportLog` keeps each send's message ID or error.
- **One hand-written text** (only wording Mr. Levine approved word for word): `npm run text -- 1234 "the text"`, by the
  last 4 digits of the user's number. It saves the text as queued (kind `note`), the Worker's every-minute retry sends
  it, and the script waits up to 3 minutes to show how it went. Refuses users who texted STOP and non-plain characters.

## Move day (our partner school), prepared 2026-11-01

Claude runs each step with Mr. Levine's OK. Prepared files live in `~/mytextmate-move` (private, outside every repo;
the zips hold legacy's `.runtimeconfig.json`, so never print or commit them). Each can be remade: the zips by
downloading the deployed source (as for the forward), the XML by reading the Bandwidth app.

- `message-sendMessages.zip`, `message-sendMessagesExperimental.zip`: legacy's two send jobs as deployed (2026-09-06).
  Both filter on our partner school's Canvas address plus one tester's phone; together they are everything legacy texts daily.
- `message-sendMessages-moveday.zip`, `message-sendMessagesExperimental-moveday.zip`: the same zips with only that
  filter changed to `false`, so legacy texts no one (`lib/` and `src/controllers/message/index.*`; the JS parses).
  `message-sendInactiveMessages` (deployed 2024) is separate: it nudges lapsed subscribers at every school, not our partner school's
  daily list. Check whether its schedule still runs before legacy retires.
- `bandwidth-app-before.xml`: the Bandwidth messaging app ("Lazy Texts") before the switch: all four callback URLs
  (`CallbackUrl`, `MsgCallbackUrl`, `InboundCallbackUrl`, `OutboundCallbackUrl`) on legacy's `receiveTextMessage`, no
  callback login.
- The new callback login: `~/secrets/bandwidth-callback.env`. The old one stays in `.dev.vars` for the switch-back.

Load (checked 2026-11-01): the first morning, 5 AM brings 1,668 partner-school digests, 144 of them with a Canvas pull. Measured
on the move's local copy: a quiet digest makes 9 database queries, a Canvas student's first pull 14 (with 0 or 50 items,
since a pull writes its items 500 to a query), so a queue batch of 50 stays under D1's 1,000 queries per run even if all
50 were Canvas students (about 800). Requests per run are far under Workers' 10,000, and the queue hands digests over 100
at a time. Expect every 5 AM list out by about 5:03. Nov 3: 142 lists from 5:00:45 to 5:04:54 (the rest quiet).

Timing: legacy's send jobs run on the hour (5 AM to midnight Eastern, 1,668 of 2,840 at 5 AM), so start at about a
quarter past and finish before the next hour. Each student then gets exactly one list that day: legacy's if their time
already passed, ours if not.

Move day ran these on 2026-11-02, 9:13 to 9:25 AM ET, from the files in `~/mytextmate-move`.
In order:
1. Restore point: `npx wrangler d1 time-travel info mytextmate` (note the bookmark and the time).
2. Fresh dry run and practice run (about 5 minutes): `npm run move -- <school's Canvas address> ~/mytextmate-move --dry-run`,
   then `npm run practice -- <school's Canvas address> ~/mytextmate-move`. Expect about 3,638 moved, 320 lists, 2,519 quiet,
   312 of 320 matching legacy. Stop if anything is far off.
3. Legacy stops texting: upload each `-moveday.zip` to its function (as for the forward: `generateUploadUrl`, PUT the
   zip, PATCH `sourceUploadUrl`), wait for `ACTIVE`, and download it again to check.
4. The move: `npx wrangler d1 execute mytextmate --remote -y --file ~/mytextmate-move/move.sql`. Rehearsed 2026-11-01 on
   a throwaway D1 copy: 10,912 statements in about 4 seconds, during which the database answers nothing. A failed import
   rolls back completely. Then count users, contacts and working connections, and note the time (moved rows have that
   `createdAt`).
5. Worker secrets: `npx wrangler secret put BANDWIDTH_CALLBACK_USERNAME`, then `..._PASSWORD`, from
   `~/secrets/bandwidth-callback.env`. From here until step 6, testers' forwarded texts are refused (about a minute).
6. Bandwidth: PUT the app with all four callback URLs set to `https://mytextmate.mrlevine.workers.dev/bandwidth/inbound`
   (the address the forward uses today) and the new login as `CallbackCreds`, `InboundCallbackCreds` and
   `OutboundCallbackCreds`, then read it back.
7. `app.mytextmate.com`: add a Cloudflare Redirect Rule (Cloudflare MCP) sending every `app` request to
   `https://beta.mytextmate.com/text-only` (302), placed before the catch-all rule, and switch `app`'s A record to
   proxied (Redirect Rules skip DNS-only names), then open `app` to check. The page is live since 2026-11-01.
8. Mr. Levine texts the number and gets a reply; the text shows in `npm run threads -- 1`.

Switching back (no longer possible since legacy's functions were removed 2026-11-13; kept until cleanup), in this order (Worker first, so no one gets two lists):
1. Stop the Worker texting moved students: within a day, `npx wrangler d1 time-travel restore mytextmate --bookmark=...`
   from step 1 (`0000037f-00000000-00005117-7ad00abbd1ed580a276ab700e3295c43`, 2026-11-02 9:13 AM ET; testers'
   changes since are lost, which are few); later, set `optedOut = 1` on the users created at the move's time
   (`createdAt` 2026-11-02T14:18:45Z to 14:18:47Z).
2. Legacy texts our partner school again: upload the original zips (step 3, in reverse).
3. Remove the `app.mytextmate.com` Redirect Rule and set `app`'s A record back to DNS only, so legacy's web app is back.
4. Bandwidth: PUT the app back to `bandwidth-app-before.xml`, and the Worker secrets back to the login in `.dev.vars`,
   so the forward reaches the Worker for testers again. The forward posts to the workers.dev address, so first set
   `workers_dev` to true in `wrangler.jsonc` and deploy (off since 2026-11-05).

## Moving mytextmate.com's DNS to Cloudflare (done 2026-10-25)

Why: the Canvas connect link is served by the Worker, at `beta.mytextmate.com` until legacy retires, then `app.mytextmate.com`. It also fixes `www`, which fails
DNSSEC on Namecheap today (validating resolvers like 8.8.8.8 and 1.1.1.1 can't load the website).

Done by Claude (2026-10-24): the zone was added to Cloudflare (pending, nothing live changes until the nameservers switch),
and 21 records were copied from public lookups, all DNS only: the root and `www` (Webflow), `app` and `beta` (Firebase),
`link` (short.io), `lab`, `mail`, Outlook email (MX, SPF, `autodiscover`, DKIM), SendGrid DKIM, Stripe `bounce`,
DMARC and site verifications.

Mr. Levine's steps, one at a time:
1. Done 2026-10-24: turned off DNSSEC in Namecheap. Wait about a day before step 3. This alone fixes `www` for everyone, and switching nameservers
   while DNSSEC is on would break the whole domain.
2. Done 2026-10-24: Namecheap's full list is copied, 36 records. Two Namecheap conflicts were dropped on purpose:
   a second `www` record (`proxy-ssl.webflow.com`, the cause of the `www` DNSSEC failure; `cdn.webflow.com` stays) and
   `lab`'s parking A record (`lab` keeps its CNAME to `mtm-lab.web.app`). Namecheap's `*` URL redirect became a proxied
   `*` record plus a Redirect Rule sending every proxied host except `connect.mytextmate.com` (and `beta` since 2026-10-28) to `https://www.mytextmate.com`.
3. Done 2026-10-25, 9 PM ET: nameservers changed in Namecheap to `emily.ns.cloudflare.com` and `keanu.ns.cloudflare.com`.
   Public resolvers saw them within minutes; website, app, beta and email all checked fine.
4. Done 2026-10-25, 9:30 PM ET: DNSSEC back on (Cloudflare signs, DS record key tag 2371 in Namecheap). Both Google and
   Cloudflare resolvers return signed answers; `www` resolves unsigned because Webflow's own domain isn't signed, which is fine.

## Canvas (legacy's inherited developer key)

Instructure rotated the inherited key on May 1, 2026, during the Canvas breach (every saved login died that day), and the new
key went in on June 24, 2026; the Mushroom Shed's "lost at the breach" layer counts from May 1 (`KEY_ROTATED` in `src/parkData.ts`).
The rotated key's client ID and secret were copied from legacy's deployed config to `~/secrets/canvas-legacy.env`
(`CANVAS_CLIENT_ID`, `CANVAS_CLIENT_SECRET`), outside every repo. The client ID (170000000002366) is public: it appears
in every Canvas login link. A refresh-only test (POST `{domain}/login/oauth2/token` with `grant_type=refresh_token`)
tells whether a student's stored connection works with this key, without reading any Canvas data.

Redirect addresses the key accepts (tested 2026-10-25 on our partner school's Canvas login page, no login): exactly
`https://app.mytextmate.com` and `https://beta.mytextmate.com`, with no path and no trailing slash. Canvas compares the
whole address, so `connect.mytextmate.com/...`, `beta.mytextmate.com/` and made-up ones are refused ("redirect_uri does
not match client settings"). Test one by opening `{domain}/login/oauth2/auth?client_id=170000000002366&response_type=code&redirect_uri=...`:
a 302 back to the address means allowed. The key also requires scopes ("invalid_scope" without them): request the same
list legacy does (`scopes` in legacy's `controllers/connect/canvas`). Reading a key's settings through the API needs a
school Canvas admin's login (`GET /api/v1/accounts/:id/developer_keys?inherited=true`), which we don't have.

Which schools have the key on: `npm run canvas-scan` checks every address in Canvas's public school search (about 10 minutes;
add addresses to check only those). First full scan, 2026-10-26: 25 on (including our partner school, UCF, FAU, Tulane and Phoenix Union),
6,923 off, 431 can't tell (they show a login page for any key, so only a student's own try tells), 16 unreachable.
The 25 with the key on:

- Colleges: our partner school, `webcourses.ucf.edu` (University of Central Florida),
  `fau.instructure.com` (Florida Atlantic University), `tulane.instructure.com` (Tulane University),
  `coahomacc.instructure.com` (Coahoma CC), `ugb.instructure.com` (Universidad Gerardo Barrios),
  `tci.instructure.com` (Te Kupenga Catholic Theological College), `manhattanschool.instructure.com` (Manhattan School of Computer Technology)
- K-12: `pxu.instructure.com` (Phoenix Union), `palestineisd.instructure.com` (Palestine ISD),
  `lunenburgcountyschools.instructure.com` (Lunenburg County Schools), `pekinhigh.instructure.com` (Pekin CSD 303),
  `lpsmt.instructure.com` (Park High School District), `elkhills.instructure.com` (Elk Hills School District),
  `lamphereschools.instructure.com` (Lamphere Schools), `aa.instructure.com` (Albuquerque Academy),
  `colemancarroll.instructure.com` (Archbishop Coleman Carroll High School), `lasmontanashigh.instructure.com` (Las Montanas Charter High School),
  `wpanc.instructure.com` (Wayne Preparatory Academy), `vfohs.instructure.com` (Valley Forge Military Academy Online High School),
  `excelsum.instructure.com` (Excelsum School)
- Training and other: `axionlearning.instructure.com` (Axion Learning), `foundershield.instructure.com` (Founder Shield),
  `nocotrainingonline.instructure.com` (Northern Colorado Training Institute), `waadeducation.instructure.com` (Waad Academy)

Scanned again 2026-11-10: the same 25 on (6,948 off, 432 can't tell, 11 unreachable). Their names are in
`KNOWN_SCHOOLS` (`src/integrations/canvas/connect.ts`), for the picker's "Continue with ..." button, including a
friend's link picked from their inviter's school. After a scan, add any new school with the key on there.

Legacy's `onboardingCompleted.canvas` is only set on a student's first connection, so it can't tell who reconnected.

Canvas API docs: `https://developerdocs.instructure.com/llms.txt` lists every page as Markdown, and
`https://developerdocs.instructure.com/index.md?ask=<question>&goal=<goal>` answers questions about them. The docs'
examples leave out fields the API really sends (the planner's `plannable_date`, `plannable.title`, `all_day`,
`submissions.submitted`), so when the docs are silent, check Canvas's source (`instructure/canvas-lms`, e.g.
`lib/api/v1/planner_item.rb`), as was done 2026-10-28.

## Testing

- AI: put `ALLOW_TEST_SEND=true` in `.dev.vars`, then `npm run test:ai` (or `npm run test:ai -- 3` for 3 rounds).
  Run it before deploying any change to the AI prompt or model. Works on Windows, macOS and Linux.
- Digests under failure: `npm run test:digest` (no wrangler, no network). It forces database errors at the worst moments
  and checks each digest still goes out exactly once. Run it before deploying any change to sending or the digest lock.
- Copies of one event: `npm run test:copies` (no wrangler, no network). Run it before changing `src/core/copies.ts`.
- The code around the AI: `npm run test:interpreter` (no wrangler, no network). It replays answers the model really gave
  through the interpreter's code rules (dates, reminders, done), so a fix in code is checked on any day without the AI.
  Run it before changing `src/integrations/workers-ai/interpreter.ts`; a code fix to an AI miss adds its replay here.
- Digests and reminders: `npx wrangler dev --test-scheduled --persist-to <scratch folder>` with a throwaway local
  database, seed rows with `wrangler d1 execute --local`, then open `/__scheduled`.

## Restoring the database (practiced 2026-11-05)

Point-in-time restore goes back to any minute in the last 30 days, in place: everything written after that minute is
lost, so note what to replay first (`npm run threads`).
1. `npx wrangler d1 time-travel restore mytextmate --timestamp=2026-11-05T17:00:00Z` (or `--bookmark=...` from
   `npx wrangler d1 time-travel info mytextmate`). It takes no `-y`: run with stdin closed (`< /dev/null`) and it
   confirms on its own. It prints the bookmark to undo the restore with.
2. Count the main tables (users, contacts, events, messages) against what's expected.
The yearly drill: a throwaway database (`wrangler d1 create mytextmate-drill --location enam`), every migration, made-up
data at production's size, a restore point, deliberate damage, a restore by timestamp, counts and checksums compared,
then `wrangler d1 delete mytextmate-drill --skip-confirmation`. First drill: 5 seconds, everything matched.

## Recurring (Security and Privacy Program, adopted 2026-11-04)

- Daily: a glance at errors and failed texts (`/reflect` covers it on reflect days).
- Monthly: the external vulnerability scan and Cloudflare's security insights; build tools updated; and Mr. Levine
  deletes Anthropic's stored copies of Claude Code sessions (claude.ai, Settings, Privacy, "Delete sessions stored by
  Anthropic", about 1 minute), since `/reflect` and `npm run threads` show students' texts to Claude. Claude Code's
  local transcripts are kept 30 days (`cleanupPeriodDays` in `.claude/settings.json`), so students' words last no
  longer there than in `messages` (decided 2026-11-06).
- Quarterly: the access review (every admin account and key) and `npm run hecvat`, recorded in a commit.
- Yearly: a restore drill on a copy of the database, vendors' security reports reviewed, training retaken, the
  program reviewed. First quarterly review: February 2027.

## Open items

- Webflow plan (2026-11-09): `www` moved to the Worker that day. Mr. Levine ends the Webflow plan once a few days pass
  with nothing broken (it's the undo until then). Then remove this item.

- Legacy's Stripe subscriptions: all 13 canceled quietly 2026-11-13, after legacy's webhook was disabled (it texted on
  a cancel). iOS waits for the stores (renewals keep going after the app leaves, so bring it back then). Keep legacy's
  Stripe webhook disabled: turned back on, it would text anyone whose plan changes.
- Toll-free opt-in (2026-11-05): the website's sign-up became "Text START" with CTIA's disclosures (website slice 2). The
  toll-free network sends its own reply to STOP (seen Nov 7 to 8: 17 delivered, each the minute of a STOP, while ours was
  refused with 4475). The number's verification is #736.
- Bandwidth throughput (answered 2026-11-06 by our Customer Success Manager): sending is limited
  per account, not per number: 15 messages per second for SMS, and Bandwidth queues the overflow for up to 240
  minutes. That covers the partner-school announcement: 3,000 segments at 8 AM go out in about 3.5 minutes, and a few thousand
  replies in an hour is far under 54,000. Spreading new students' first lists isn't needed. Bandwidth offered 50 per
  second: Mr. Levine accepted on 2026-11-06 if it's free and changes nothing about our toll-free verification,
  and asked whether the limit counts messages or segments. Paste the reply into a session, and record the new limit here.
- On the home computer (Mr. Levine asked to be reminded there): download HECVAT 4.1.6 in a browser from
  educause.edu/higher-education-community-vendor-assessment-toolkit ("Download HECVAT 4") into `~/mytextmate-schools/`,
  so `npm run hecvat` works there (about 2 minutes). Remove this item once done.
- Files from the move on Mr. Levine's computers are deleted once legacy retires (the switch-back needs them until then).
- Before any school sees the HECVAT: everything `npm run hecvat` lists as "Double-check before sending", one at a time.
  Remove each `verify` from the answers once done, then the file comes back to `docs/`.
- Patents (Lazy Texts, LLC): US 11,729,126 ("User-controlled message reminders", granted 2023-08-15, the broader claim, no
  syllabus or OCR needed) is active. US 11,444,898 (narrower: claim 1 needs syllabus reminders by API or OCR) expired
  2026-09-13. Weigh the patents when choosing the open-source license (Apache 2.0, for one, grants a patent license with
  the code).
- The fictitious name MyTextMate (owned by Lazy Texts, LLC, Florida registration G21000084245) expires 2026-12-31:
  Mr. Levine renews it on sunbiz.org before then.
- Ideas from move day (2026-11-02), for a reflect to weigh: (1) a list a carrier refuses for a fixable reason (too long)
  is resent shorter on its own, from the delivery report, instead of waiting for a reflect to spot it; (2) `npm run
  test:ai` retries a miss once and reports only misses that happen twice, since about 3% of runs miss at random and each
  full run takes 10+ minutes.
- From move morning's first partner-school lists (2026-11-02), for the next reflect: class labels are our partner school's whole course code
  ("MAC 1105 - CRN 12345 - MWF - 202608"), about 30 characters an item. Counted 2026-11-03 (286 pulled students, all
  who get lists; the other 56 working logins are opted out or have no send time): all 858 this-term courses have that
  shape, keeping what's before the first " - " gives 0 clashes within any student's courses (1,290 pairs), and it
  would cut the average partner-school list from 409 to about 308 characters and lists over 3 segments from 112 to 42 of 244.
  Decided 2026-11-03: that rule for our partner school only, with look-alikes keeping their full codes (see CLAUDE.md). Mr. Levine
  also saw duplicates in at least two texts: cross-listed copies merge since 2026-11-02; check whether the other was
  something else.
- Pasted Canvas tokens, for win-backs at other schools (counted 2026-11-03, read only): of 15,838 legacy users on 92
  Canvas addresses, 842 have only a token pasted from their Canvas settings (no refresh token), on 73 addresses. One school has 726 of them. A pasted token doesn't depend on our developer key,
  so it may still work where the key is off, and the Worker's pull uses one as is (no expiry saved, so no refresh). The
  move script only carries logins with a refresh token: a school's move would need to carry pasted ones too, and
  testing one needs a small read (`/api/v1/users/self`), with Mr. Levine's OK. Our partner school's 3 were tested 2026-11-03 with
  his OK: all 401, and legacy's lists for them were already empty, so nobody lost a list on move day. They moved with
  no connection, so the invite skips them.
- Titles that repeat the class code (2026-11-03): partner-school calendar events like "MAA 5228 - CRN 12345 - Modern Analysis I
  Conference" now end "(MAA 5228)" too. 75 items, 7 students: later, small reach. Also 5 of 384 Respondus titles keep
  a note the teacher typed ("Quiz 7 (Respondus) (LockDown + webcam)").
- Bandwidth token 429s (2026-10-23, 12:36 to 2:49 PM ET): we asked Bandwidth which limit was hit
  and whether sends can skip OAuth tokens. Legacy never sees this: it sends with `node-bandwidth` using an API token and
  secret (HTTP Basic), with no token request. It came back 2026-10-26, about 1:48 to 2:41 PM ET: one reply was retried
  54 times and sent 53 minutes late with "Sorry, this is late:". Nothing was lost.
  Bandwidth's answer (2026-10-27): don't mint a token per request; reuse it for its lease and refresh about 60 s
  before expiry. Ours is cached per Worker copy only, and copies come and go, so most sends mint a new one. Fixed
  2026-10-27: one token shared by every copy, in the `tokens` table.
  Replied 2026-10-27 with the fix, and asked whether legacy's API user stops working on Dec 2 and whether a short
  extension is possible. Paste Bandwidth's answer into a session.
- AI, not urgent (2026-10-30): a date that just passed ("dentist appt 10/28 @ 11", texted after Oct 28) is saved in
  the past, where it's deleted within a minute, not moved to next year. Fails with the old prompt too (`npm run test:ai`).
  Likely fix in code: a month and day already past this year means next year.
- Bandwidth retires "API users" on 2026-12-02. Legacy sends with one, so our partner school's texts may stop then. Mr. Levine chose to wait
  for Bandwidth's answer and aim to move our partner school first. Checkpoint 2026-11-15: if our partner school hasn't moved and Bandwidth hasn't
  granted more time, plan the legacy migration.
- Asked Instructure on 2026-10-24 to add `https://connect.mytextmate.com/canvas/callback` to the key. No longer needed:
  the key already accepts `beta` and `app` (2026-10-25). If they reply, thank them; nothing else to do.
- Cloudflare support case (opened 2026-10-24): the "all !" glitch on `@cf/openai/gpt-oss-120b`, with both
  response IDs. Reply 2026-10-27: likely `temperature: 0` with `response_format: json_object` on a reasoning model the
  model wasn't trained for (it skips its reasoning and loops on one token). Suggested `temperature` 0.6 (the model's
  default) and keeping the retry. They asked to hear whether the "!" answers stop: none in 29 texts from Oct 27 to 30 (reflect 2026-10-30), so tell
  them they stopped. Paste further replies into a session.
- Until move day, the legacy function `receiveTextMessage` itself accepts any request, so a fake text "from" a tester's
  number still reaches the Worker through it. Only tester numbers, and replies go to the testers. Move day closes it.
- Before adding a tester, check Firestore `users` by `phone` for an active subscription (someone with one also gets legacy's
  5 AM text).
- Reply wait (2026-10-27): users wait about 8 s for a reply (8.3 s median, 26.6 s slowest, Oct 18 to 27). The first
  timed text took 13.2 s: 4.6 s forward hop, 8.0 s AI, 0.6 s the rest. The forward hop is mostly the legacy function
  starting cold (0 copies kept running, and it loads all of legacy to pass one text on). Levers, for when `/reflect` has
  a few days of numbers: keep 1 copy of `receiveTextMessage` running (a few dollars a month; move day removes the hop
  anyway), and the AI's "low reasoning" setting, checked with `npm run test:ai` for accuracy.
  Oct 28: 6.7 s median, and the forward hop is now about half of it (3.5 s). Mr. Levine chose to wait for move day,
  which removes the hop, and leave legacy unchanged.

## Watching (for /reflect)

Open bets and parked questions. Each `/reflect` grades the bets, answers what it can, removes what's done and adds new ones.
Numbers only, no users' texts.

- Bet (reflect 2026-12-16, Mr. Levine): pasted lists get each item's own date (#737): 0 pasted-list items saved on
  a date the text doesn't give for them (2 of 4 AI misses Dec 12 to 16; both people's data corrected and texted).
- Bet (reflect 2026-12-16, Mr. Levine): an app's follow-up after its invite link gets no reply either (#738): 0 replies
  to app invite pairs (5 phones Dec 12 to 16; 2 new numbers got the welcome).
- Bet (reflect 2026-12-12, shipped 2026-12-16): the next 3 who pause don't STOP (#527, PR #731; the 2 who asked before
  were paused and texted). 0 replies to invite links (#528, PR #730; 2 replies Dec 12 to 16, before the fix). Asking
  about one item by name (#524) worked: 1 of 1 after the fix (reflect 2026-12-16).
- Question (reflect 2026-12-16): are adults doing life admin the core of who texts? Over break, 5 adults sent 25 of the
  36 texts the AI read, and students only texted to connect Canvas (12). Compare once spring classes start.
- Note (reflect 2026-12-12): the all-clear list ("I'll text you when something comes up") stays as is (Mr. Levine:
  good comms), though 7 of 1,244 sent Nov 23 to Dec 12 were followed by a STOP within a day (0.56%), against 12 of
  7,996 lists with items (0.15%). Watch the rate over winter break. Dec 12 to 16: 0 STOPs at all.
- Note (reflect 2026-12-16): the AI's reply time rose to 8.1 s median (6.0 s at the last reflect); total wait 9.0 s.
- Question (reflect 2026-12-12): do partner-school students come back in January on their own? Lists fell from about 800 a day
  (Dec 1 to 3) to about 50 (Dec 9 to 12) as the semester ended; their Canvas stays connected. Count lists and STOPs
  in the first week of spring classes against Dec 1 to 3.
- Answered (reflect 2026-12-12): students who tune their list stay a little more: of those who connected Nov 17 to
  19, 1 of 68 who tuned settings texted STOP (1%) against 7 of 133 who didn't (5%); 65 of 68 against 120 of 133 still
  got a list in December. Keener students may tune more to begin with. The job is mostly a morning plan: about 4 in 5
  list times chosen Nov 23 to Dec 12 were before noon. The park's question of Nov 30 (new people a day fell from 52
  to 10): our partner school's announcement wave ended, then Thanksgiving (3 to 5 a day), then finals (about 4 a day). No repeat of
  Nov 22's late texts: 5 single texts 38 to 104 seconds late.
- Bet (the park as a tool, 2026-11-12): Mr. Levine opens the park on 4+ days a week (`parkVisits`). Worked the weeks
  of Nov 16 and Nov 23 (6, then 7 days); didn't the week of Nov 30 (2 days), and 0 visits Dec 2 to 12 while the work
  moved to the monorepo, where the park's move is #21. Rooms Nov 23 to Dec 1: walkers' conversations 123, Post Office
  42, Office 31. Paused until the park moves to apps/admin (#21), then regraded (Mr. Levine, reflect 2026-12-16: 1
  visit Dec 12 to 16).
- Bet (Reflect Nov 23 slices, 2026-11-23): a time after a "Want a different time?" text sets the list: worked (2 of 2,
  0 saved as events, reflect 2026-12-12). Skipping one time of a repeat: didn't (1 of 1: removing one date deleted
  the whole repeat; monorepo #529). Still open: 0 "midnight" deadlines at 12:00 AM, 0 late-night "tomorrow"
  saved for the day after, 0 date-first lists with an item on the wrong date (no such texts Nov 23 to Dec 12).
- Note (2026-11-23): the AI case "show club fair" (bring back one hidden Canvas item) fails 3 of 3 on the code before and after Reflect Nov 23 (the model reads it as "what is coming up"): fix it in code with the next reflect slices. Also intermittent on both: "Remind me to do the essay Saturday at 7:30" read as 7:30 PM in 1 to 2 of 3 runs.
- Bet (Reflect Nov 17 slices, 2026-11-17): 0 texts listing weekdays in order save a later item before an earlier one
  (1 text, 3 events before); 0 reminders sent at a different time than the one texted (1 before). Past tense worked
  (reflect 2026-11-19). No such texts Nov 20 to 23.
- Bet (Reflect Nov 19 slices, 2026-11-19, built 2026-11-23): Canvas asks get the link (worked: 10 of 10) and phone
  numbers are never times (worked: 3 of 3, reflect 2026-12-12). Still open: 0 past weekday-and-day dates added, every
  "remind me later tonight" texts at 8 PM (no such texts yet). School names stay chit-chat (Mr. Levine, 2026-11-23),
  so a bare school name answered with silence is right.
- Bet (the Canvas login, 2026-11-19): at least 75% of people who pick our partner school finish the login, counted by person.
  Didn't, at the 200 regrade (reflect 2026-12-12): 197 of 299 since Nov 20 (66%); Nov 23 to Dec 12, 142 of 215. Not
  decided what's next. Dec 12 to 16: our partner school 6 of 9 (67%).
- Question (2026-11-23): a request to get deadlines a day before they're due was set as a 1-day look-ahead, which hides
  tomorrow's deadlines; a 2-day look-ahead likely fits. Mr. Levine decides whether it's a miss.
- Bet (STOP typos, reflect 2026-11-12): every one-word text one letter from STOP gets "Did you mean STOP?" (1 got
  silence before), and at least 1 of the first 2 who get it replies STOP within a day.
- Bet (early repeats, reflect 2026-11-12): of the first 3 people shown "That's before your list" for a repeat, at least
  1 replies "remind me".
- Bet (places with a time, reflect 2026-11-15): 0 "remind me" at a place with a time that texts at the time itself (1
  before; the case passed 2 of 2 locally, so it's an intermittent miss).
- Bet (more each day, reflect 2026-11-15): of the first 10 who get the settings line after a capped list, at least 2
  change their item limit or days ahead within a day. Didn't at 11 (1 changed it); kept as is (Mr. Levine), regraded
  at 30 shown: 21 by Dec 12 (3 more since Nov 23, 0 changed). Mr. Levine's idea, not decided: a tip texted on its
  own, so people see it.

- Referral counts (since 2026-11-10, for the bet in CLAUDE.md): invites asked for are `messages` with `actions = 'invite'`;
  link visits are `inviteVisits` (by code and day, a link preview counts too); friends who texted are users with
  `invitedBy` set, and connected ones have a working Canvas connection. Thank-yous: friends with `thankedAt` set, and
  `messages` of kind `thanks` (none for an opted-out inviter). Nov 12: the tip shown to 11, "invite" texted only by
  Mr. Levine (2), 14 page visits, 1 friend joined (an adult, by Mr. Levine's code) and was thanked. Nov 15: the tip shown to 269, "invite" texted by 2 students (Nov 14, 15), 5 page
  visits since Nov 13, still 1 friend.
- Bet (reflect 2026-11-10, a moved repeat's reminder): 0 moved weekly or monthly repeats whose reminder stays at the
  old time (1 before the fix, moved by hand).
- Bet (reflect 2026-11-10, a rename to the same name): 0 renames to the name an event already has get "Sorry" (2 before).
- Bet (reflect 2026-11-10, holiday words in titles): 0 titles that start with a holiday word ("Xmas Put ...") (1 before,
  fixed quietly).
- Note (2026-11-10): the name tip reached 395 moved students by Nov 10 and 2 set a name after it. Moved students rarely
  text at all (6 of 395 texted after the tip), so a tip in the list may not be the way to reach them.

- Question (2026-11-09, replaces the mind-sweep hand test, never sent): what automated text brings silent users back?
  Designed after the MVP (reflect Nov 4 slice 3). Nov 9: 7 of 13 testers silent 7+ days; several get no list at all,
  since theirs is empty, so tips never reach them (the tips-as-the-way-back bet was 0 of 5 by Nov 4).
- Bet (earlier list offered with an automatic reminder, 2026-10-27): at least 1 user who sees the offer moves their list.
- Bet (list sent right away after moving it earlier, 2026-10-28): every user who changes their send time gets a list
  that day, unless it's a skip day.
- Bet (clear reminder tip shown again, 2026-11-02): of the people who saw the old reminder tip, at least 2 of the first
  9 who get the clear one, on a day with an appointment, reply "remind me" within a day. The old tip led to use 1 time
  in 9. Nov 3: 1 of 9 shown.
- Question (2026-11-01): when do moved partner-school students start getting tips? Held at move day (`tipsHeld`) so their lists
  match legacy's. A `/reflect` after move day is stable decides, e.g. once the first invite batch has been read.
- Question (2026-11-01): do people want a morning list, or a text right before each thing? 4 of 14 testers have ever
  used "remind me", and the reminder tip led to use 1 time in 9, but the one complaint so far asked for reminders.
  Nov 2: asked, that tester had seen only the old, unclear tip. The clear
  tip shown again on appointment days (bet above) decides whether automatic appointment reminders come next.
- Question (Mr. Levine, 2026-11-10): would lists read better with each class's title ("Essay 2 (Elementary Calculus
  I)") than its short code ("(MAC 2233)")? The settings page shows the title under the code since then. Of 2,166 partner-school
  classes on working connections, 1,888 have a title beyond the code, about 20 characters against the code's 8 (about
  half a segment more a list). Canvas sends a student's own nickname for a
  course as its name ("BIO", "Math", "CHEM", "DONE"), so a title can be the student's own words. No student has asked;
  look for one who refers to a class by its title, not its code.
- Question (2026-10-28): do Canvas students want announcements? After the first real Canvas student has had a
  few days of lists, draft one question for them; Mr. Levine approves the wording.
- Question (2026-10-28): is 8 AM the right default? 3 of 14 testers needed something before 8 AM, none later. The move
  script reads our partner school's legacy send times anyway: report how they spread. Nov 2: our partner school's 2,840 texted students are 59% at
  5 AM (1,669, most likely legacy's default), then 8 AM default (244), 7 AM (194) and 9 AM (184).
- Question (2026-11-02): do partner-school students who only get lists ever text back, and what do they text first? Move day: 0
  of 13 lists got a reply by 11 AM; 0 of 40 by 1 PM. No read receipts, so a first "done 2" or "what's coming up" is
  the first sign they read them. Nov 3: 2 of 244 list readers texted in, a "what's coming up" after a list ending
  "+3 more", and a STOP from someone sent nothing since Oct 25. Nov 4: 0 of 338 list readers texted in. Nov 5: 28 of 334 list readers texted back (mostly canvas and STOP after invites), 0 STOPs after a list. Nov 6: 0 STOPs after 306 lists; the only texts beyond canvas and STOP were 2 how-to questions. Nov 8: 0 STOPs after 744 lists; 6 asked for their list. Nov 13 to 15: 0 STOPs after 1,120 lists; 9 moved students texted (6 asked for their list, 2 "invite", 1 "settings").
- Bet (late Canvas returns honored, 2026-11-04): 0 Canvas returns with a code get "link expired" (Workers Logs: requests
  to `beta.mytextmate.com/?...state=` answered 404; 3 lost logins Nov 3 to 4), and at least 1 of the 3 students texted
  about it that day reconnects within 2 days.
- Question (2026-11-03): does the 6-item cap hide things partner-school students need? 67 of 244 partner-school lists (27%) ended
  "+N more", and 1 of those 67 asked "what's coming up". Watch how many capped lists get that reply. By each
  student's own cap and days (Nov 3): 71 of 286 lists cut 322 items, the same as legacy; class meetings (calendar
  events) pushed homework off only 11 lists (19 items), and 7 students have calendar titles that repeat the course
  code. Nov 4: 88 of 346 lists ended "+N more", 0 asked to see the rest. Nov 5: 94 of 353 lists capped, 1 asked to see the rest. Nov 6: about 65 of 306 capped, 0 asked; evening, 2 of 59, 0 asked. Nov 7 to 8: 153 of 762 capped, 5 asked (the most yet, with finals near).
- Question (Mr. Levine, 2026-11-03), for the next reflect: should MyTextMate be more opinionated about settings, or
  show students what their settings leave out? Moved partner-school students keep caps and day ranges set in legacy, maybe
  years ago, and 71 of 286 lists cut 322 items on Nov 3; students may not know what they're missing, or what they
  don't need. Options to weigh: better defaults, a one-time "here's what your settings hide", or a tip. Nov 4: not
  yet: 0 of 88 capped lists got a "what's coming up".
- Question (Mr. Levine, 2026-11-03): how fast does word of mouth grow MyTextMate? Each reflect counts new users by
  where they came from: moved from legacy (`tipsHeld = 1`), invite (their thread starts with our `invite`), the partner-school
  Canvas announcement once it's posted (first text is the school's name), and word of mouth (anyone else who isn't a tester). A new
  partner-school user who texts "canvas" before the announcement likely heard from a student who reconnected. Baseline: the
  number opened to everyone on move day (2026-11-02, 9:25 AM ET); by Nov 3, 10 PM, 2 word-of-mouth users, both at
  schools without the key and saved as leads. Both got the Eastern default time zone, since nothing asks a new user where
  they are; one in another time zone was corrected that night, with Mr. Levine's OK. Nov 4 to 12: 6 more.
- Question (2026-10-29): once an empty list goes quiet (roadmap step 9), do quiet users drift away? If `/reflect` shows
  they stop texting, plan a prompt to bring them back (Mr. Levine: avoid repeated texts, prompt to engage if needed).
- Question (2026-10-29), parked until move day: which kinds of people does MyTextMate help most? None of the 14 testers
  is an undergrad, so our partner school's move brings the first undergrads to compare against. Oct 30: all 6 texts since Oct 29 were life admin
  (appointments, meetings), none school, so compare school and life-admin use after move day.
- Note (Canvas follow-up, judged at 50 on 2026-11-19): 12 of 54 connected after it (22%; the bet wanted 30%), 0
  STOPs. Kept: it's the only text that brings unfinished logins back, and Reflect Nov 19 slice 1 looks at the leak itself.
- Question (2026-11-05): where in the Canvas login do students drop? 39 picked a school, 24 finished (62%), Nov 4 to 5.
  Mr. Levine walks through our partner school's Canvas login on a phone first (reflect 2026-11-05 slice 2), then a fix and its bet.
  Nov 7 to 8: 25 picked, 19 finished (76%). Nov 17 to 19, our partner school's announcement: 320 picked, 215 finished (67%):
  Reflect Nov 19 slice 1 finds where the 105 stopped.
- Answered (2026-11-19): partner-school students do tune their list: 76 of 215 who connected Nov 17 to 19 saved settings (477
  changes, mostly hiding classes, the item limit and the list time). Followed by the settings question above.
- Question (2026-11-06): should the privacy notice say anything about users under 13 (COPPA)? K-12 districts have the
  Canvas key on, so younger students can sign up; the new notice says nothing either way (Mr. Levine). Count users at
  K-12 Canvas addresses (connections and leads) before deciding.
- Canvas link counts go by person (2026-11-06): the preview-card bet worked that way, 25 of 31 people picked a school
  (81%; 74% by link, since "yes" then "canvas" makes 2 links), and 21 of 25 finished (84%).
- Noise: the stopped numbers log a "failed" digest on their list days (3 Nov 13 to 15); count them apart under Health.

## Setting up a new computer

1. Install Node 24 (at least 22.15: the digest test uses Node's built-in SQLite) and Claude Code, clone this repo, `npm install`.
2. Log in to the Cloudflare MCP with `/mcp` first (Mr. Levine, 2026-11-06: use the MCP, not `wrangler login`, to
   set up and to reach Cloudflare). Wrangler's login is only for deploys and D1 migrations, and only when one is due.
3. Copy the `~/secrets` folder from the old computer, by USB or another private transfer (never email or chat).
   It holds three files, each described above:
   - `claude-firebase.json`: the Firebase service account key (legacy Firestore and Cloud Functions).
   - `bandwidth-claude.env`: the investigating Bandwidth login (`/reflect` delivery counts).
   - `mytextmate-partner-school.json`: our partner school's settings (the Worker secret `PARTNER_SCHOOL`).
   - `canvas-legacy.env`: the Canvas developer key's client ID and secret.
   - Optional: `stripe-claude.env` (`STRIPE_KEY`, a restricted, agent-tagged Stripe key: Read on customers, charges,
     invoices, balance, balance transactions and payouts; Write on subscriptions, webhook endpoints, products, prices
     and the customer portal, since 2026-11-13; Stripe's approval rules may hold a write for Mr. Levine in Settings,
     Approvals, Requests) and `revenuecat-claude.env` (`REVENUECAT_KEY`, a
     V2 secret key with customer information and project configuration read only). Remake
     either in its dashboard if lost.

   If the old computer is gone: make a new Firebase key in Google Cloud (service account above), a new Bandwidth
   credential in the Bandwidth App, and Claude re-copies the Canvas key from legacy's deployed config with the Firebase key.
4. Copy `.dev.vars` (the Worker's local secrets, needed by `npm run test:ai` and `wrangler dev`) from the old computer
   into the repo folder. If it's gone, fill in `.dev.vars.example` as a new `.dev.vars`. Check it has `CONNECTIONS_KEY`:
   it's the only copy outside Cloudflare, and Cloudflare never shows a secret back (this computer's first copy lacked
   it, 2026-10-29).
5. For the HECVAT script: download EDUCAUSE's HECVAT workbook in a browser into `~/mytextmate-schools/` (never into the
   repo; their site blocks scripts).
6. Start Claude Code in the repo: CLAUDE.md and this file carry the context.
