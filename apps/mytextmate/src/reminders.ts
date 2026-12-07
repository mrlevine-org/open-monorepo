// The reminder and habit texts due in a given minute (#314), from the old app's sendDueReminders
// (src/core/reminders.ts) and listDueReminders (src/core/store.ts). A habit is an item that repeats daily, so it is
// the same text with another kind. It reads and never writes or sends: the old code claims each reminder
// (`remindedAt`) and rolls repeats forward, which the sending code will do. The wording is in wording.ts.
import { DEFAULT_TIME_ZONE, type Db } from "./list.ts";
import { nextOccurrence } from "./repeats.ts";
import { reminderText } from "./wording.ts";

const MINUTE = 60_000;

export interface ReminderText {
  personId: string;
  kind: "habit" | "reminder"; // habit when every item in it repeats daily
  body: string;
  itemIds: string[];
}

interface Row {
  id: string;
  personId: string;
  title: string;
  dateTime: string;
  remindAt: string;
  repeat: string | null;
  timeZone: string | null;
}

// The texts due in the minute `now` falls in, one per person per reminder time, in the order the items were saved.
// A one-time item is due when its `remindAt` falls in the minute and it wasn't reminded. A repeating item is due when
// its series does: the copy's `remindAt` may be a past or future occurrence, so the series is followed from it, as the
// old app rolls it forward (its reminder as early before the item as it was). Late reminders aren't read: the old app
// skips one more than 15 minutes late, and the comparison is of texts that go out on time.
export async function remindersDue(db: Db, now: Date): Promise<ReminderText[]> {
  const start = Math.floor(now.getTime() / MINUTE) * MINUTE;
  const rows = await db.all<Row>(
    `SELECT items.id, items.personId, items.title, items.dateTime, items.remindAt, items.repeat, people.timeZone
       FROM items JOIN people ON people.id = items.personId
      WHERE items.done = 0 AND items.hidden = 0 AND people.optedOut = 0 AND items.remindAt IS NOT NULL AND items.dateTime IS NOT NULL
        AND ((items.repeat IS NULL AND items.remindedAt IS NULL AND items.remindAt >= ? AND items.remindAt < ?) OR items.repeat IS NOT NULL)
      ORDER BY items.rowid`,
    new Date(start).toISOString(),
    new Date(start + MINUTE).toISOString(),
  );
  const groups = new Map<string, { personId: string; timeZone: string; items: { id: string; title: string; dateTime: string; repeat: string | null }[] }>();
  for (const row of rows) {
    const timeZone = row.timeZone ?? DEFAULT_TIME_ZONE;
    let dateTime = row.dateTime;
    if (row.repeat) {
      const before = Date.parse(row.dateTime) - Date.parse(row.remindAt);
      const at = nextOccurrence(row.repeat, new Date(row.remindAt), timeZone, new Date(start - 1)).getTime();
      if (at >= start + MINUTE) continue;
      dateTime = new Date(at + before).toISOString();
    }
    const key = `${row.personId} ${row.repeat ? start : Date.parse(row.remindAt)}`;
    const group = groups.get(key) ?? { personId: row.personId, timeZone, items: [] };
    group.items.push({ id: row.id, title: row.title, dateTime, repeat: row.repeat });
    groups.set(key, group);
  }
  return [...groups.values()].map(({ personId, timeZone, items }) => ({
    personId,
    kind: items.every((item) => item.repeat === "daily") ? "habit" : "reminder",
    body: reminderText(items, timeZone),
    itemIds: items.map((item) => item.id),
  }));
}
