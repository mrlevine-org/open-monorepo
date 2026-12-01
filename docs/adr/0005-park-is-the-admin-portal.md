# 0005. The park becomes the admin portal for every app

Date: 2026-11-30. Decided by Mr. Levine.

## Decision

The park, Mr. Levine's pixel town built from production data, moves out of MyTextMate into `apps/park` and grows to show every app. It stays behind Cloudflare Access.

## Why

- One admin view for every product, instead of one per app.
- Behind Access, the code can go public while the numbers stay private.
