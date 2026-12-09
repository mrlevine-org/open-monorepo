# 0010. Owners work from a friendly, phone-first site page that shows their site, never the plumbing

Replaced by [0020](0020-requests-become-github-issues.md) on 2026-12-09.

Request box with chips replaced in part by [0014](0014-click-quiz-everywhere.md) on 2026-12-03.

Naming first replaced by [0016](0016-quiz-before-name.md) on 2026-12-03.

Date: 2026-12-03. Decided by Mr. Levine.

## Decision

- **Home is the site page:** the owner's site previewed big, a link to it live, one request box with three example chips, and the last five changes. An owner with two or more sites picks one first. A new owner names their site, then lands on its page with chips for a new site.
- **Waiting shows live steps:** reading your site, making the change, checking everyone can read it, putting it live. Requests run in the background while the page follows along.
- **Results stay on the site page:** a banner says "Done!" with what changed and "See it live", and the preview reloads. A miss uses the same banner and says nothing changed.
- **No Build button.** A change goes live on its own. If a saved change fails to go live, the owner sees that it's saved but not live yet, with one Try again button.
- **No plumbing on owner pages:** no commits, built files or check reports. Mr. Levine reads them in Cloudflare's logs until the park has a heyyy screen (#21).
- **Friendly and warm:** plain, chatty words; deep coral `#C2410C` on cream `#FFF8F0`, near-black text `#1C1917`, muted text `#57534E`; the wordmark is "heyyy" in bold coral; a rounded system font (`ui-rounded`, then the system font).
- **Phone first:** one column built for a phone; on a wide screen the preview sits beside the request box.

## Why

- Owners are bakery owners, family and teenagers, mostly on phones. They came to change a website, so the website and one box to ask belong in front of them.
- A request takes about 40 seconds. A silent page that long looks broken; honest steps make the wait feel like progress.
- Commits, file lists and builds are how heyyy works, not what owners need. Showing them made heyyy look unfinished (raised by Mr. Levine, #143).
- "heyyy" is a greeting, so the product should feel like one. Coral on cream is warm without being loud enough to feel unserious to a business owner.
- Every color pair passes WCAG 2.1 AA for normal text: coral on cream 4.92:1, white on coral 5.18:1, text on cream 16.6:1, muted text on cream 7.24:1 (checked 2026-12-03).

The trade-offs: live steps need requests to run in the background, which is more to build than a plain wait. Hiding the details means Mr. Levine debugs from logs, not the page, until the park's heyyy screen exists. A rounded font only shows where the device has one.
