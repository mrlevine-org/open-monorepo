# 0017. Owners sign in with a code from their email, not a link

Date: 2026-12-03. Decided by Mr. Levine.

Replaces part of [0002](0002-sites-in-cloudflare-artifacts.md) (sign-in is an email link).

## Decision

- **The sign-in email carries a short code,** and the owner types it into heyyy on the page they started from. No link in the email.
- The code works once, for a short time, with a limit on wrong tries.

## Why

- An owner can read the email on their phone and type the code on their computer; a link only signs in the device that opens it (raised by Mr. Levine).
- It also ends the confirm page heyyy needed because email scanners open links before people do.

The trade-offs: typing a code is one more step than tapping a link on the same device. A short code needs a strict limit on guesses.
