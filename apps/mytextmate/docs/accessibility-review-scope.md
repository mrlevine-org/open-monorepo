# Accessibility review: scope

For the accessibility reviewer. Written 2026-12-30. Pay and terms are agreed separately.

## Goal

Check that MyTextMate's accessibility report ([vpat.md](vpat.md)) is true, by using the service the way disabled students do. Schools read this report before they sign, so anything untrue in it is a finding.

## In scope

1. **The website:** every page at `www.mytextmate.com`.
2. **Connecting Canvas:** the texted link, the school search and the page that confirms it worked.
3. **The settings page:** the texted link, the form, its errors and its saved message.
4. **The app in a browser** (`app.mytextmate.com/login`): signing in, the list, adding an event, a calendar, and the settings.
5. **The texts themselves:** signing up, the daily list, and changing or finishing an item, with a screen reader on.
6. **The report:** each row's level and its explanation, against WCAG 2.1 A and AA.

## How to test

- Screen readers, which we haven't tested yet: VoiceOver on iPhone and Mac, TalkBack on Android, and NVDA on Windows.
- Keyboard only, 200% zoom, a 320-pixel-wide window, and more space between letters and lines.
- With made-up items and a test Canvas account, never a real student's.

## Out of scope

- Canvas's own login page and each phone's messaging app. Their makers publish their own reports.
- Security, which has [its own review](security-review-scope.md).

## What the reviewer hands back

1. A yes or no on each row of the report, with what it should say when it's no.
2. A ranked list of problems: the page, what happens, who it stops, and a suggested fix.
3. What was tested: the date, devices, browsers and screen readers, for the report's Evaluation Methods.

Findings hold no security details or student data, so they can be public issues. We fix them, and the reviewer checks them again.

## When

- **First:** the whole scope.
- **Once a year after that:** the whole scope, before the report's yearly update.
- **In between:** only the page that changed, when a new page opens or one is redesigned.
