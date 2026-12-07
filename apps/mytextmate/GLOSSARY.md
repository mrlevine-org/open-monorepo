# Glossary

MyTextMate's nouns. Use them the same way in code, the database and chat. Each table is named after its noun.

| Noun | Table | Means |
|---|---|---|
| **Person** | `people` | Someone who texts MyTextMate, with their phone number and their settings, such as when their list comes. |
| **Item** | `items` | Anything on a list: one-time, a to-do, or a repeat (a habit is an item that repeats daily). Items come from a person's texts or from a source. |
| **List** | a column on `people` | The day's numbered text of a person's items. Its numbers stay with the person, so "done 3" means item 3 of their last list. |
| **Text** | `texts` | Every text in and out. |
| **Source** | `sources` | Where items come from, other than texts: Canvas now, calendars next. |

Words to avoid: user (say person), event (say item), message (say text), connection (say source). A one-time web link, for connecting Canvas or opening settings, is plumbing: it has a table but isn't a noun here.
