# Glossary Map

Each app has its own glossary: its few nouns, used the same way in code, the database and chat. Add a line here when an app gets one.

## Contexts

- [heyyy](./apps/heyyy/GLOSSARY.md): the AI site builder. Owners, sites, requests and changes.
- [mrlevine](./apps/mrlevine/GLOSSARY.md): the grading app. Students, games, quizzes, tests and grades.

## Relationships

- **Park → every app:** the park reads each app's production data to show it in one admin view ([ADR 0005](docs/adr/0005-park-is-the-admin-portal.md)).
- **mrlevine → heyyy:** a mrlevine student is a heyyy student; both read the same Canvas roster ([ADR 0008](docs/adr/0008-mvps-by-q3.md)).
