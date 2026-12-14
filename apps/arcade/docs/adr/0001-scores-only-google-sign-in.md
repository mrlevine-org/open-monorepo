# 0001. Scores only, players sign in with Google, at arcade.mrlevine.com

Date: 2026-12-06. Decided by Mr. Levine.

## Decision

- **arcade keeps players and scores, nothing else.** It never talks to Canvas and never makes a grade. A teacher's own tools read the scores; for Mr. Levine's classes that's ungraded ([root ADR 0011](../../../../docs/adr/0011-arcade-and-ungraded.md)).
- **Players sign in with Google.** A player is known by their email. Launching from Canvas with LTI comes later, once Mr. Levine's school approves it (#287); either way leads to the same player.
- **It lives at arcade.mrlevine.com for now,** and moves to its own domain once other teachers use it. (Replaced on 2026-12-13 by root [ADR 0018](../../../../docs/adr/0018-one-mr-levine-brand.md): arcade is for Mr. Levine's classroom, so it stays at arcade.mrlevine.com.)

## Why

- Without Canvas inside it, any CS teacher can use arcade, whatever their school's gradebook.
- Students are already signed in to their school Google account, so it's one click. On 2026-12-06 all 199 of Mr. Levine's Canvas students had a school email whose name matches their Canvas login_id, so a Google email matches a Canvas student directly.
- A subdomain needs no domain bought before Q3.

The trade-off: a student whose Google account isn't their Canvas email can't be matched until a teacher links them. One test student confirms the match before Q3.
