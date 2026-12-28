# Glossary Map

Each app has its own glossary: its few nouns, used the same way in code, the database and chat. Add a line here when an app gets one.

## Contexts

- [heyyy](./apps/heyyy/GLOSSARY.md): Mr. Levine building people's sites. Owners, sites, requests and changes.
- [mytextmate](./apps/mytextmate/GLOSSARY.md): one text a day. People, items, lists, texts and sources.
- [classroom](./apps/classroom/GLOSSARY.md): Mr. Levine's student records. Players, plays, scores, students, gradables, holds and grades.
- [209](./apps/classroom/209/GLOSSARY.md): the lab logins, inside classroom. Students, rosters, periods, lab accounts, slips and the testing account.
- [agent](./apps/agent/GLOSSARY.md): what runs the monorepo. Agents, jobs, models, boxes and trials.
- [mrlevine](./sites/mrlevine/GLOSSARY.md): Mr. Levine's classes. Courses, lessons, units, concepts and Unit Journals.
- [mrslevine](./sites/mrslevine/GLOSSARY.md): Mrs. Levine's teaching site. Thoughts, centers and photos.
- [3sweetcrumbs](./sites/3sweetcrumbs/GLOSSARY.md): the home bakery's site. Loaves, tiers, the cake cart, packages, bookings and orders.

## Relationships

- **Admin → every app:** admin reads each app's production data to show it in one view ([ADR 0017](docs/adr/0017-a-daily-watcher-in-admin.md)).
- **mrlevine → classroom:** a game page on www.mrlevine.com saves a player's score in classroom, at www.mrlevine.com/api/... ([ADR 0019](docs/adr/0019-content-in-the-site-records-in-classroom.md)).
- **classroom → admin:** Mr. Levine decides classroom's holds in admin.
