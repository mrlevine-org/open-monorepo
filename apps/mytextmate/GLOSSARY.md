# Glossary

MyTextMate's nouns. Use them in chat and in new code. The tables still have their old names ([ADR 0004](docs/adr/0004-move-the-old-worker-as-is.md)); renaming them is a later choice.

| Noun | Table | Means |
|---|---|---|
| **Person** | `users` (phone in `contacts`) | Someone who texts MyTextMate, with their phone number and their settings, such as when their list comes. |
| **Item** | `events` | Anything on a list: one-time, a to-do, or a repeat (a habit is an item that repeats daily). Items come from a person's texts or from a source. |
| **List** | sent as `messages` of kind `digest` | The day's numbered text of a person's items. Its numbers stay with the person, so "done 3" means item 3 of their last list. |
| **Text** | `messages` | Every text in and out. |
| **Source** | `connections` | Where items come from, other than texts: Canvas now, calendars next. |

For a college joining ([ADR 0007](docs/adr/0007-a-college-signs-itself-up.md)):

| Noun | Table | Means |
|---|---|---|
| **College** | `schools` | A school that pays, or may pay, for all of its students. |
| **Quote** | none yet | One college's price for its headcount, for one semester or a full year. |
| **Checklist** | none yet | The one page a college shares to finish joining: five steps, each done or waiting. |

Words to avoid: user (say person), event (say item), message (say text), connection (say source). A one-time web link, for connecting Canvas or opening settings, is plumbing: it has a table but isn't a noun here.
