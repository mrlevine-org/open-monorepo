# 0017. A daily watcher in apps/admin

Where it runs replaced by [0033](0033-an-agent-runs-the-monorepo.md) on 2026-12-25: the watcher is one of the agent's jobs, and admin shows what it finds.

Date: 2026-12-13. Decided by Mr. Levine (#603). Replaces [0005](0005-park-is-the-admin-portal.md)'s name and folder.

## Decision

- **The admin portal is `apps/admin`, not `apps/park`.** It is Mr. Levine's portal for every app. The park, the pixel town, is one feature of it, built to be engaging with the Octalysis framework. [0016](0016-private-admin-data-in-the-park-database.md)'s park database is admin's database.
- **Admin's first job is a daily watcher for every app with users:** MyTextMate now, heyyy and mrlevine.com next. Over time it replaces the manual `/reflect` (#568).
- **Once a day, on admin's Worker cron, with Workers AI,** it reads each app's texts, errors and deliveries, grades each text and finds the misses.
- **It finds and files; it never changes code or live data.** Each kind of miss is one public issue, with the problem and a count ("mytextmate: "done" sometimes adds a new item instead of finishing one: 3 times since Dec 12, 2 people"). No one's words or numbers. A later hit of the same kind updates that issue's count. The real texts stay in admin, behind Cloudflare Access. Fixes happen in sessions.
- **It texts Mr. Levine,** from admin through `packages/texting`, when:
  - it files a new kind of miss;
  - a heyyy owner sends a first request;
  - something broke: errors, failed lists, refused sends;
  - the watcher itself failed or didn't run, so silence means all is well.
- **At most 5 texts a day,** the rest folded into one ("+3 more, see the board"), **and only 7 AM to 9 PM Eastern;** anything later waits until 7 AM. heyyy's alerts go through admin too, so there is one cap.

## Why

- Mr. Levine wants the monorepo to improve itself without him there; `/reflect` needs him present.
- Workers AI keeps it on Cloudflare and cheap. A scheduled Claude agent would grade better; that was the trade-off.
- Find and file keeps the rule that live changes need his OK.
- Issues are public; people's texts and numbers are not.
- One admin app for every product is simpler than a watcher beside the park.
