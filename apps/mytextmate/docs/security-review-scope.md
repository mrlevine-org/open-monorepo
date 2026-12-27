# Security review: scope

Draft 2026-11-17, for the security reviewer. Pay and terms are agreed separately.

## What MyTextMate is

One daily text with what's coming up, for people who'd otherwise forget. Students get Canvas deadlines; anyone can text events in plain language. Runs on Cloudflare (a Worker, a D1 database, queues, Workers AI), written in TypeScript. Texts go through Bandwidth. A school pays by invoice, and its security questionnaire (HECVAT) is signed by us, so what we state has to be true.

## Goal

Find what an attacker could do to students' data, to our number, or to the service, and say how to fix it, ranked. The repo goes public only once the reviewer signs off.

## In scope (review code, settings and public behavior)

1. **Every public address**, with a threat model for each:
   - `/bandwidth/inbound`: Bandwidth's callbacks, guarded by HTTP Basic. A forged one could make us text any number.
   - Canvas pages (`/canvas/<token>`, the login's return address): one-time links, a school picker, the OAuth code swap.
   - Settings pages: one-time links, a form that changes a student's settings.
   - Invite pages (`/i/<code>`), the website (`www`), and the text-only page.
   - The admin park (`/park`, `/park/data`): behind Cloudflare Access, checked again in the Worker.
2. **Texts in as an attack surface**: every text is untrusted input read by an AI that turns it into actions (prompt injection, a text that makes the AI act on another user's data, resource abuse, texting loops).
3. **Secrets and data at rest**: Canvas logins are encrypted with a key held as a Worker secret. Check how secrets are stored, used and rotated, and that no secret or student data is in the repo or its history.
4. **Dependencies and build**: `npm audit`, the Worker's configuration (`wrangler.jsonc`), security headers, CSP.
5. **Our written claims**: `docs/security-and-privacy.md` and our HECVAT answers (sent to the reviewer privately), checked against the code. Anything untrue is a finding.
6. **The monthly scan and quarterly access review**: are they enough, and what's missing.

## Out of scope

- Attacks on Cloudflare, Bandwidth, Instructure or Anthropic themselves.
- Denial of service, load testing and social engineering of anyone.
- Physical security.

## Access

- Read access to the GitHub repo and its history.
- Read access to the docs above.
- Testing of the public addresses, from his own accounts and a test number we give him, only after we agree a window.
- **No** access to the production database, Bandwidth, Canvas or Cloudflare accounts, and no student data of any kind. If he ever sees some, he stops and tells us.

## Rules

- A short confidentiality agreement before he starts.
- Findings go to us privately, never public, until fixed.
- Stop and tell us at once about anything critical, instead of waiting for the report.

## What he hands back

1. A ranked list of findings: what, where, how an attacker uses it, and a suggested fix.
2. A threat model of the addresses above, one page each at most.
3. A yes or no on each claim in the HECVAT and the security program he checked.
4. A written opinion on whether the repo is safe to publish, and what must change first.

## Timeline

Kickoff call (30 minutes), then 2 to 3 weeks of part-time review, then a read-out call. Findings fixed and re-checked by him before any sign-off.
