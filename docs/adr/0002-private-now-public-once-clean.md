# 0002. Private now, public once clean

Date: 2026-11-30. Decided by Mr. Levine. Finished by [0039](0039-open-once-in-a-new-repo.md) on 2026-12-28.

## Decision

The repo stays private until every app in it has been swept for secrets, student data and private deals. Then it goes public. Every app's code is written from day one as if it were already public.

MyTextMate's existing rule still stands: a security review comes before it goes public.

## Why

Some apps hold things that can't go public: mrlevine.com's `grading/` folder handles student work, and MyTextMate has contract details. Sweeping first means nothing leaks when the repo goes public.
