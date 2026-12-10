# 0012. www.mrlevine.com becomes a library and a courses site

Replaced by [0015](0015-port-mrlevine-as-one-site.md) on 2026-12-10.

Hosting replaced by [0013](0013-heyyy-sites-in-the-monorepo.md) on 2026-12-09: library and courses are heyyy sites.

Date: 2026-12-08. Decided by Mr. Levine.

Decides what [0010](0010-heyyy-mvp-two-sites.md) left open (whether mrlevine.com's lessons move to heyyy, #108): they don't. They're remade in this repo.

## Decision

Today's lesson site is remade from scratch as two apps, both live on Mon 2027-01-04 for AP CSP and AI in the World.

- **library** (`apps/library`, at `library.mrlevine.com/<entry>`): a library of computer science for everyone, built from the standards. One entry per concept. Nothing in it is about Mr. Levine's school, and it never links to the courses site. Licensed CC BY-NC-SA 4.0, like the CSTA standards it quotes.
- **courses** (`apps/courses`, at `www.mrlevine.com/courses/...`): Mr. Levine's classes at his school. Each course has 3 units a quarter, and each unit lists its library entries and its gradables: 1 quiz, 1 test and at least 1 classwork. A unit has an order and a quarter, no dates. Every gradable is due at the end of its quarter. On any day, a course shows its current unit, which Mr. Levine moves forward by hand.
- **Standards:** each entry carries the CSTA 2026 standards it covers and the IDs of the new AP CSP framework (effective fall 2027). Only entries the May 2027 exam needs also carry the current framework's IDs. AI in the World uses CSTA only. AP's wording is never copied, only its IDs.
- **Code.org is a tool,** linked from a unit when it helps, not the course's backbone.
- **Writing:** Claude suggests ideas, Mr. Levine drafts, and Claude suggests edits, researches and automates.
- **Hosting:** both apps are Workers serving static assets, deployed from GitHub like every other app ([0009](0009-deploy-from-github.md)). Cloudflare says new projects start on Workers, not Pages. Videos move to R2.
- **Nothing moves as is.** Old lesson URLs stop working. The old repo's grading code is replaced by ungraded; anything worth reusing is noted on #112 and #114 before the old repo is archived, and `/grade-unit` retires once Q2 grades are posted.

## Why

- Mr. Levine thinks in units and gradables, per the school's 3 classwork, 3 quiz and 3 test grades a quarter, not in daily lessons. Three units a quarter, each with one quiz and one test, meets that requirement on its own.
- A library anyone can use is worth more than one school's lesson plans. Keeping school details out of it is what lets it travel, as keeping Canvas out of arcade does ([0011](0011-arcade-and-ungraded.md)).
- Building to the new AP framework now means the work lasts past this spring, while this spring's class still gets its exam's IDs.
- With no dates, there's no school calendar to keep up, and a snow day changes nothing.

The trade-offs: a full remake competes with both MVPs for the same deadline. Without dates, students get no built-in pace beyond the current unit. Old Canvas links to lessons break. The new AP framework is a preview until College Board publishes the final version in spring 2027, so its IDs get checked again then.
