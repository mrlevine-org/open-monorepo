# 0005. Any Google account can sign in

Date: 2026-12-20. Decided by Mr. Levine (#814).

Replaces part of [0004](0004-api-route-students-first.md) (students only, limited to the school's Google Workspace domain). Its route stands, and teacher email and password still come later (#815).

## Decision

- **Any Google account can sign in and play.** No domain limit.
- **Grading still counts only students:** a player whose email matches a Canvas student ([0003](0003-scores-google-sign-in.md)). Anyone else's scores never reach Canvas.

## Why

- Mr. Levine and his friends can make accounts and play the games for fun, which tests them before students do.
- It's simpler: no domain setting to keep secret or get wrong.

The trade-off: anyone can make an account, so classroom keeps emails of people who aren't students. Sign-in is rate-limited, and stores only what it needs: a name, an email, a picture, Google's tokens, and each session's IP address and browser.
