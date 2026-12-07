# Glossary Map

Each app has its own glossary: its few nouns, used the same way in code, the database and chat. Add a line here when an app gets one.

## Contexts

- [heyyy](./apps/heyyy/GLOSSARY.md): the AI site builder. Owners, sites, requests and changes.
- [mytextmate](./apps/mytextmate/GLOSSARY.md): one text a day. People, items, lists, texts and sources.
- [arcade](./apps/arcade/GLOSSARY.md): the games. Games, rules, players, plays and scores.
- [ungraded](./apps/ungraded/GLOSSARY.md): grading Mr. Levine's classes. Students, classwork, quizzes, tests, holds and grades.
- [209](./apps/209/GLOSSARY.md): the lab logins. Students, rosters, periods, lab accounts, slips and the testing account.

## Relationships

- **Park → every app:** the park reads each app's production data to show it in one admin view ([ADR 0005](docs/adr/0005-park-is-the-admin-portal.md)).
- **ungraded → arcade:** ungraded reads arcade's scores and matches each player's email to a Canvas student ([ADR 0011](docs/adr/0011-arcade-and-ungraded.md)).
- **ungraded → park:** Mr. Levine decides ungraded's holds in the park.
- **ungraded → heyyy:** an ungraded student is a heyyy student; both read the same Canvas roster ([ADR 0008](docs/adr/0008-mvps-by-q3.md)).
