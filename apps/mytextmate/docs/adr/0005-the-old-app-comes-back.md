# 0005. The old app comes back, on Cloudflare

Date: 2026-12-30. Decided by Mr. Levine ([#1330](https://github.com/mrlevine-org/open-monorepo/issues/1330)). Replaces the vision's idea of a new one-screen app. The 30 free days were replaced by [0006](0006-no-free-trial.md) on 2026-12-30.

## Decision

- **The old app's screens and look return, in this repo,** on the newest Ionic and Capacitor, under the same store listings. Only its newer design comes, the one people last saw.
- **MyTextMate's Worker replaces Firebase,** and people sign in with a code by text.
- **The app and the settings page become one set of screens.** The link in a text opens the app when it's installed, and the browser when it isn't. Today's settings page stays until the new one passes its tests.
- **Four things change from the old app:** nobody pastes a Canvas token, calendar links work, an item can be finished from Preview, and changes save by themselves.
- **New people pay $2 a month or $20 a year after 30 days free.** Everyone who uses MyTextMate before subscriptions start stays free, and so do students whose school pays.
- **Old users are invited back once the app and calendar links work,** 100 at a time, after a lawyer checks the words.
- **GitHub builds both versions,** so a release needs no one computer.

## Why

- The code was already written and people know the look. Firebase sat mostly in three files, about 520 lines.
- Canvas's rules forbid asking a student to make a token. Most schools haven't turned on MyTextMate's Canvas key, and a calendar link needs no one's approval.
- One set of screens is less to keep than an app beside a settings page.
- Subscriptions can earn a little without taking anything from the people using it now.

The trade-offs: moving old screens across several Ionic and Angular versions takes care, and both stores review every release.
