// Works out which items a person's list shows, in order (GLOSSARY.md: List). Copied from the old app's buildDigest
// (src/core/digest.ts), only the choosing and numbering; the wording of the text comes in the next slice. It reads
// and never writes, so the new Worker can run it without sending anything.
import { nextOccurrence } from "./repeats.ts";
import { localDate } from "./time.ts";

const DAY = 86_400_000;

// What a person's row holds when they never chose (the old app's defaults.ts): null means "use the default".
export const DEFAULT_TIME_ZONE = "America/New_York";
export const DEFAULT_LOOK_AHEAD_DAYS = 7;
export const DEFAULT_MAX_ITEMS = 6; // 0 is no limit

// The one thing the list needs from a database: rows for a query. A D1 binding or a test's SQLite fits behind it.
export interface Db {
  all<T>(sql: string, ...params: (string | number)[]): Promise<T[]>;
}

export interface Item {
  id: string;
  title: string;
  dateTime: string | null; // UTC ISO, or null for a to-do
  allDay: boolean;
  repeat: string | null;
  course: string | null;
  done: boolean;
}

interface ItemRow extends Omit<Item, "allDay" | "done"> {
  allDay: number;
  done: number;
}

const COLUMNS = "id, title, dateTime, allDay, repeat, course, done";
const toItem = (row: ItemRow): Item => ({ ...row, allDay: row.allDay === 1, done: row.done === 1 });

export interface ListItems {
  upcoming: Item[]; // dated items in the look-ahead, repeats shown each time they fall
  todos: Item[]; // items with no date, oldest first
  shown: Item[]; // what the list shows: dated, then to-dos, up to the person's cap
  ids: string[]; // `shown`'s IDs, item 1 first: what `people.list` holds once a list is sent
}

// The items for `personId`'s daily list at `now`. The cap is their maxItems: 0 is no limit, empty is the default.
export async function listItems(db: Db, personId: string, now: Date): Promise<ListItems> {
  const [person] = await db.all<{ timeZone: string | null; lookAheadDays: number | null; maxItems: number | null }>(
    "SELECT timeZone, lookAheadDays, maxItems FROM people WHERE id = ?",
    personId,
  );
  if (!person) throw new Error(`no person ${personId}`);
  const timeZone = person.timeZone ?? DEFAULT_TIME_ZONE;
  const lookAheadDays = person.lookAheadDays ?? DEFAULT_LOOK_AHEAD_DAYS;
  const cap = (person.maxItems ?? DEFAULT_MAX_ITEMS) || null;
  const until = new Date(now.getTime() + lookAheadDays * DAY);

  const dated = (
    await db.all<ItemRow>(
      `SELECT ${COLUMNS} FROM items WHERE personId = ? AND dateTime >= ? AND dateTime < ? AND hidden = 0 ORDER BY dateTime LIMIT 5000`,
      personId,
      now.toISOString(),
      until.toISOString(),
    )
  ).map(toItem);
  const upcoming = dated
    .filter((item) => item.repeat !== "daily") // a habit has its own daily text
    .flatMap((item) => (item.repeat ? occurrences(item, item.repeat, timeZone, until) : [item]))
    .sort((a, b) => sortKey(a, timeZone).localeCompare(sortKey(b, timeZone)))
    .filter((item) => !item.done);
  const todos = (
    await db.all<ItemRow>(
      `SELECT ${COLUMNS} FROM items WHERE personId = ? AND dateTime IS NULL AND done = 0 AND hidden = 0 ORDER BY createdAt LIMIT 50`,
      personId,
    )
  ).map(toItem);

  const all = [...upcoming, ...todos];
  const shown = cap === null ? all : all.slice(0, cap);
  return { upcoming, todos, shown, ids: shown.map((item) => item.id) };
}

// By day, then all-day items first, then by time.
function sortKey(item: Item, timeZone: string): string {
  return `${localDate(new Date(item.dateTime!), timeZone)} ${item.allDay ? 0 : 1} ${item.dateTime}`;
}

// A repeating item's times from its saved next one until `until`.
function occurrences(item: Item, repeat: string, timeZone: string, until: Date): Item[] {
  const times = [item];
  for (let next = new Date(item.dateTime!); ; ) {
    next = nextOccurrence(repeat, next, timeZone, next);
    if (next >= until) return times;
    times.push({ ...item, dateTime: next.toISOString() });
  }
}
