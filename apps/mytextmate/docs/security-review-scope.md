# Security review: scope

For the security reviewer. Written 2026-11-17, updated 2026-12-30 for the open repo. Pay and terms are agreed separately. The accessibility report has [its own review](accessibility-review-scope.md).

## What MyTextMate is

One daily text with what's coming up, for people who'd otherwise forget. Students get Canvas deadlines; anyone can text events in plain language. Runs on Cloudflare (a Worker, a D1 database, queues, Workers AI), written in TypeScript. Texts go through Bandwidth. A school pays by invoice, and its security questionnaire (HECVAT) is signed by us, so what we state has to be true.

## Goal

Find what an attacker could do to students' data, to our number, or to the service, and say how to fix it, ranked. The code has been public since 2026-12-28, so start with anything already out that shouldn't be.

## In scope (review code, settings and public behavior)

1. **Every public address**, with a threat model for each:
   - `/bandwidth/inbound`: Bandwidth's callbacks, guarded by HTTP Basic. A forged one could make us text any number.
   - Canvas pages (`/canvas/<token>`, the login's return address): one-time links, a school picker, the OAuth code swap.
   - Settings pages: one-time links, a form that changes a student's settings.
   - The app's sign-in (`/api/code`, `/api/session`, `/api/phone`): a 6-digit code by text, with limits on codes and guesses. A gap could open someone's account, flood a phone, or run up our texting bill.
   - What the app shows and saves (the rest of `/api/`, `src/appApi.ts`): each request carries the token signing in gave. A gap could show or change someone else's list, or delete their account.
   - The app in a browser (`/home`, `/login`, `/account`, `/open/<token>`): a texted settings link works as a sign-in until it runs out, but can't delete the account or change its number. A gap could let a forwarded text do more than that.
   - The phone app (`app/`, `src/phoneApp.ts`): its sign-in is kept on the phone, and only its own two addresses may call `/api/` from a web view.
   - Payments (`src/subscriptions.ts`, off for now): Stripe's webhook, checked by its signature, and the pages it sends people to. A gap could make someone look paid up, or open someone else's receipts.
   - Calendar links (`src/integrations/calendar/`): the Worker fetches an address a person gives it. A gap could reach something private, leak a link, or tie the Worker up with a hostile file.
   - Invite pages (`/i/<code>`), the website (`www`), and the text-only page.
   - The admin park (`/park`, `/park/data`): behind Cloudflare Access, checked again in the Worker.
2. **Texts in as an attack surface**: every text is untrusted input read by an AI that turns it into actions (prompt injection, a text that makes the AI act on another user's data, resource abuse, texting loops).
3. **Secrets and data at rest**: Canvas logins are encrypted with a key held as a Worker secret. Check how secrets are stored, used and rotated, and that no secret or student data is in the repo or its history. Include the token GitHub uses to deploy to Cloudflare (#117).
4. **Dependencies and build**: `npm audit`, the Worker's configuration (`wrangler.jsonc`), security headers, CSP, and the GitHub workflows that test and deploy it.
5. **Our written claims**: `docs/security-and-privacy.md` and our HECVAT answers (sent to the reviewer privately), checked against the code. Anything untrue is a finding.
6. **The monthly scan and quarterly access review**: are they enough, and what's missing.

## Out of scope

- The rest of this repo: only `apps/mytextmate`, the shared `packages` it uses, and what deploys it.
- Attacks on Cloudflare, Bandwidth, Instructure or Anthropic themselves.
- Denial of service, load testing and social engineering of anyone.
- Physical security.

## Access

- The code, its history and the docs above, which are public: `github.com/mrlevine-org/open-monorepo`.
- Our HECVAT answers, sent privately.
- Testing of the public addresses, from the reviewer's own accounts and a test number we provide, only after we agree a window.
- **No** access to the production database, Bandwidth, Canvas or Cloudflare accounts, and no student data of any kind. A reviewer who ever sees some stops and tells us.

## Rules

- A short confidentiality agreement before the review starts.
- Findings go to us privately until fixed: never in a GitHub issue, a pull request or a comment, which are public at once.
- Stop and tell us at once about anything critical, instead of waiting for the report.

## What the reviewer hands back

1. A ranked list of findings: what, where, how an attacker uses it, and a suggested fix.
2. A threat model of the addresses above, one page each at most.
3. A yes or no on each claim checked in the HECVAT and the security program.
4. A written opinion on whether anything in the public repo or its history puts people at risk, and what to change.

## Timeline

Kickoff call (30 minutes), then 2 to 3 weeks of part-time review, then a read-out call. We fix the findings, and the reviewer checks them again before any sign-off.
