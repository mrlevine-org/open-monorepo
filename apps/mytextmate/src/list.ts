// Works out a person's daily list (GLOSSARY.md: List): which items it shows, in order, and its text. Copied from the
// old app's buildDigest (src/core/digest.ts). It reads and never writes, so the new Worker can run it without sending
// anything. The wording is in wording.ts.
import { examHeadsUp, EXAM_DAYS } from "./exams.ts";
import { nextOccurrence } from "./repeats.ts";
import { localDate } from "./time.ts";
import { digestText, opener, pullFailedText, quietText } from "./wording.ts";

const DAY = 86_400_000;

// What a person's row holds when they never chose (the old app's defaults.ts): null means "use the default".
export const DEFAULT_SEND_TIME = "08:00";
export const DEFAULT_TIME_ZONE = "America/New_York";
export const DEFAULT_LOOK_AHEAD_DAYS = 7;
export const DEFAULT_MAX_ITEMS = 6; // 0 is no limit
export const DEFAULT_SHOW_CLASS = true;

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
  externalId: string | null; // its ID at its source, e.g. "quiz:123"; empty for a texted item
  done: boolean;
}

interface ItemRow extends Omit<Item, "allDay" | "done"> {
  allDay: number;
  done: number;
}

const COLUMNS = "id, title, dateTime, allDay, repeat, course, externalId, done";
const toItem = (row: ItemRow): Item => ({ ...row, allDay: row.allDay === 1, done: row.done === 1 });

// A person's settings with the defaults filled in.
export interface Settings {
  timeZone: string;
  sendTime: string;
  lookAheadDays: number;
  maxItems: number | null; // null is no limit
  showClass: boolean;
  greeting: string | null;
  name: string | null;
}

async function settingsOf(db: Db, personId: string): Promise<Settings> {
  const [row] = await db.all<{
    timeZone: string | null;
    sendTime: string | null;
    lookAheadDays: number | null;
    maxItems: number | null;
    showClass: number | null;
    greeting: string | null;
    name: string | null;
  }>("SELECT timeZone, sendTime, lookAheadDays, maxItems, showClass, greeting, name FROM people WHERE id = ?", personId);
  if (!row) throw new Error(`no person ${personId}`);
  return {
    timeZone: row.timeZone ?? DEFAULT_TIME_ZONE,
    sendTime: row.sendTime ?? DEFAULT_SEND_TIME,
    lookAheadDays: row.lookAheadDays ?? DEFAULT_LOOK_AHEAD_DAYS,
    maxItems: (row.maxItems ?? DEFAULT_MAX_ITEMS) || null,
    showClass: row.showClass === null ? DEFAULT_SHOW_CLASS : row.showClass === 1,
    greeting: row.greeting,
    name: row.name,
  };
}

// Dated items from now until `until`, in order, with each repeat's times until `repeatsUntil`. Habits have their own
// daily text, so they're left out. Done items never show.
async function datedItems(db: Db, personId: string, timeZone: string, now: Date, until: Date, repeatsUntil: Date): Promise<Item[]> {
  const rows = await db.all<ItemRow>(
    `SELECT ${COLUMNS} FROM items WHERE personId = ? AND dateTime >= ? AND dateTime < ? AND hidden = 0 ORDER BY dateTime LIMIT 5000`,
    personId,
    now.toISOString(),
    until.toISOString(),
  );
  return rows
    .map(toItem)
    .filter((item) => item.repeat !== "daily")
    .flatMap((item) => (item.repeat ? occurrences(item, item.repeat, timeZone, repeatsUntil) : [item]))
    .sort((a, b) => sortKey(a, timeZone).localeCompare(sortKey(b, timeZone)))
    .filter((item) => !item.done);
}

// Unfinished to-dos (items with no date), oldest first.
async function todoItems(db: Db, personId: string): Promise<Item[]> {
  const rows = await db.all<ItemRow>(
    `SELECT ${COLUMNS} FROM items WHERE personId = ? AND dateTime IS NULL AND done = 0 AND hidden = 0 ORDER BY createdAt LIMIT 50`,
    personId,
  );
  return rows.map(toItem);
}

export interface ListItems {
  upcoming: Item[]; // dated items in the look-ahead, repeats shown each time they fall
  todos: Item[]; // items with no date, oldest first
  shown: Item[]; // what the list shows: dated, then to-dos, up to the person's cap
  ids: string[]; // `shown`'s IDs, item 1 first: what `people.list` holds once a list is sent
}

// The items for `personId`'s daily list at `now`. The cap is their maxItems: 0 is no limit, empty is the default.
export async function listItems(db: Db, personId: string, now: Date): Promise<ListItems> {
  const { timeZone, lookAheadDays, maxItems } = await settingsOf(db, personId);
  const until = new Date(now.getTime() + lookAheadDays * DAY);
  const upcoming = await datedItems(db, personId, timeZone, now, until, until);
  const todos = await todoItems(db, personId);
  const all = [...upcoming, ...todos];
  const shown = maxItems === null ? all : all.slice(0, maxItems);
  return { upcoming, todos, shown, ids: shown.map((item) => item.id) };
}

// The first item after the look-ahead that isn't a habit or done: what a quiet list names as next.
async function nextAfter(db: Db, personId: string, until: Date): Promise<Item | undefined> {
  const rows = await db.all<ItemRow>(
    `SELECT ${COLUMNS} FROM items WHERE personId = ? AND dateTime >= ? AND hidden = 0 ORDER BY dateTime LIMIT 50`,
    personId,
    until.toISOString(),
  );
  return rows.map(toItem).find((item) => item.repeat !== "daily" && !item.done);
}

export interface DailyList {
  body: string;
  ids: string[]; // the list's numbering, item 1 first
  quiet?: string; // set when nothing is in the look-ahead: "clear", or "next:<item>:<its time>" (see send rules below)
}

// The daily list's text, opening with the person's greeting, and its numbering. `failed` names sources whose pull
// didn't answer: the list can't claim all clear, and ends with a note to check them. A quiet list says so in `quiet`;
// the old app sends one only once until it would say something different, and "All clear" only to someone active, which
// are sending rules and come with the sending code.
export async function dailyList(db: Db, personId: string, now: Date, { failed = [] }: { failed?: string[] } = {}): Promise<DailyList> {
  const settings = await settingsOf(db, personId);
  const { timeZone, lookAheadDays: days, maxItems, showClass } = settings;
  const { upcoming, todos, ids } = await listItems(db, personId, now);
  const hello = opener(settings);
  const until = new Date(now.getTime() + days * DAY);
  const empty = !upcoming.length && !todos.length;
  // The list opens with any exam in the next 7 days, even one past the look-ahead or the cap (decided 2026-11-04).
  const soon = empty
    ? []
    : days <= EXAM_DAYS
      ? await datedItems(db, personId, timeZone, now, new Date(now.getTime() + (EXAM_DAYS + 1) * DAY), until)
      : upcoming;
  const daily = { maxItems, showClass, headsUp: examHeadsUp(soon, now, timeZone, showClass) };
  // A failed pull never says "All clear": what's saved, then a note to check the source.
  if (failed.length) return { ids, body: pullFailedText(failed, empty ? undefined : digestText({ upcoming, todos, timeZone, days, now, hello, ...daily })) };
  const next = upcoming.length ? undefined : await nextAfter(db, personId, until);
  if (empty) return { ids, body: quietText(next, days, timeZone, true, hello), quiet: next ? `next:${next.id}:${next.dateTime}` : "clear" };
  // Nothing dated in the look-ahead but to-dos: the list still names what's next (2026-11-10).
  return { ids, body: digestText({ upcoming, todos, timeZone, days, now, hello, next, ...daily }) };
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
