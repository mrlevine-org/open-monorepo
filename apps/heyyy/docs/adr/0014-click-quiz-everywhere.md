# 0014. Owners ask through a click quiz: pick an option or type in Other, then press Send

Replaced by [0020](0020-requests-become-github-issues.md) on 2026-12-09.

Date: 2026-12-03. Decided by Mr. Levine.

Replaces part of [0010](0010-owner-experience.md) (one request box with three example chips).

## Decision

- **One click-quiz pattern for the start quiz (#169) and the request area (#171),** modeled on Claude's: 2 to 4 numbered options, each a short label with a one-line description, one tagged "Recommended", and an "Other" box to type in.
- **Pick, then Send.** Tapping an option selects it; typing in Other selects Other. Nothing runs until the owner presses Send.
- **On the site page, the options are the brief's Ideas** (#171), and Other is where an owner types any request.
- **heyyy's own look stays** (ADR 0010's coral and cream). Only the pattern is borrowed.
- **Built as plain HTML:** radio buttons and a Send button in a form, so it works with a keyboard, a screen reader and no JavaScript.

## Why

- Two different ways to ask on one site page would be confusing. Claude's click quiz is the inspiration for heyyy, and Mr. Levine likes it (raised by Mr. Levine).
- On a phone, a wrong tap that sent at once would start a 40-second change and use one of the owner's capped requests (#132). Undo puts the site back but not the request.
- Send is how the owner asks, not an "Are you sure?" after asking, so ADR 0013's rule against confirms on reversible changes still holds.

The trade-offs: one extra tap per request. A description under every option makes the quiz longer on a small phone.
