// Works out a person's daily list (GLOSSARY.md: List): which items it shows, in order, and its text. Copied from the
// old app's buildDigest (src/core/digest.ts). It reads and never writes, so the new Worker can run it without sending
// anything. The wording is in wording.ts.
import { examHeadsUp, EXAM_DAYS } from "./exams.ts";
import { nextOccurrence } from "./repeats.ts";
import { localDate } from "./time.ts";
import { HISTORY_DAYS, inviteTip, NAME_TIP, pickTip, settingsTip, tipDue, tipHistory, type Feature } from "./tips.ts";
import { digestText, opener, pullFailedText, quietText } from "./wording.ts";

const DAY = 86_400_000;

// What a person's row holds when they never chose (the old app's defaults.ts): null means "use the default".
export const DEFAULT_SEND_TIME = "08:00";
export const DEFAULT_TIME_ZONE = "America/New_York";
export const DEFAULT_LOOK_AHEAD_DAYS = 7;
export const DEFAULT_MAX_ITEMS = 6; // 0 is no limit
export const DEFAULT_SHOW_CLASS = true;

// The one thing the code needs from a database: rows for a query (an UPDATE gives none). A D1 binding or a test's
// SQLite fits behind it.
export interface Db {
  all<T>(sql: string, ...params: (string | number | null)[]): Promise<T[]>;
}

// A database that can also run several statements all or nothing, which saving a pull needs.
export interface BatchDb extends Db {
  batch(statements: { sql: string; params: (string | number | null)[] }[]): Promise<void>;
}

export interface Item {
  id: string;
  title: string;
  dateTime: string | null; // UTC ISO, or null for a to-do
  allDay: boolean;
  repeat: string | null;
  course: string | null;
  externalId: string | null; // its ID at its source, e.g. "quiz:123"; empty for a texted item
  appointment: boolean; // something they go to (dentist, class, meeting); never a pulled item
  remindAt: string | null; // UTC ISO of a reminder not sent yet, or null
  createdAt: string; // when it was saved (to-dos), for the done tip
  done: boolean;
}

interface ItemRow extends Omit<Item, "allDay" | "appointment" | "done"> {
  allDay: number;
  appointment: number;
  done: number;
}

const COLUMNS = "id, title, dateTime, allDay, repeat, course, externalId, appointment, CASE WHEN remindedAt IS NULL THEN remindAt END AS remindAt, createdAt, done";
const toItem = (row: ItemRow): Item => ({ ...row, allDay: row.allDay === 1, appointment: row.appointment === 1, done: row.done === 1 });

// A person's settings with the defaults filled in.
export interface Settings {
  timeZone: string;
  sendTime: string;
  lookAheadDays: number;
  maxItems: number | null; // null is no limit
  showClass: boolean;
  greeting: string | null;
  name: string | null;
  featuresUsed: string[]; // features they use, so their tips never show
  tipsShown: string[]; // features whose tip was sent
  tipsHeld: boolean; // a moved student: no tips but the name tip, until their moment
  lastTipAt: string | null;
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
    featuresUsed: string;
    tipsShown: string;
    tipsHeld: number;
    lastTipAt: string | null;
  }>("SELECT timeZone, sendTime, lookAheadDays, maxItems, showClass, greeting, name, featuresUsed, tipsShown, tipsHeld, lastTipAt FROM people WHERE id = ?", personId);
  if (!row) throw new Error(`no person ${personId}`);
  return {
    timeZone: row.timeZone ?? DEFAULT_TIME_ZONE,
    sendTime: row.sendTime ?? DEFAULT_SEND_TIME,
    lookAheadDays: row.lookAheadDays ?? DEFAULT_LOOK_AHEAD_DAYS,
    maxItems: (row.maxItems ?? DEFAULT_MAX_ITEMS) || null,
    showClass: row.showClass === null ? DEFAULT_SHOW_CLASS : row.showClass === 1,
    greeting: row.greeting,
    name: row.name,
    featuresUsed: JSON.parse(row.featuresUsed),
    tipsShown: JSON.parse(row.tipsShown),
    tipsHeld: row.tipsHeld === 1,
    lastTipAt: row.lastTipAt,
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
  tip?: Feature; // the feature whose tip ends the list: the sender records it as shown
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
  const body = digestText({ upcoming, todos, timeZone, days, now, hello, next, ...daily });
  const tip = await tipFor(db, personId, settings, now, upcoming, todos);
  return tip ? { ids, body: `${body}

${tip.text}`, tip: tip.feature } : { ids, body };
}

// The tip that ends the list, or null. A tip names only items the list shows, not ones past the cap, and no class when
// classes are off.
async function tipFor(db: Db, personId: string, settings: Settings, now: Date, upcoming: Item[], todos: Item[]): Promise<{ feature: Feature; text: string } | null> {
  const { timeZone, sendTime, maxItems, showClass, featuresUsed, tipsShown, tipsHeld, lastTipAt } = settings;
  const fits = maxItems === null ? upcoming : upcoming.slice(0, maxItems);
  const shown = {
    upcoming: showClass ? fits : fits.map((item) => ({ ...item, course: null })),
    todos: maxItems === null ? todos : todos.slice(0, Math.max(0, maxItems - upcoming.length)),
  };
  const known = [...featuresUsed, ...tipsShown];
  // Moved students' tips are held, except the name tip, once (Mr. Levine, 2026-11-06, after 307 of them were greeted by
  // their legal name since move day): on their next list with items, past the weekly limit. The settings tip reaches
  // them too, at its moment, within the weekly limit (Mr. Levine, 2026-11-10): their caps and hidden classes came from
  // legacy, maybe years ago.
  const capped = maxItems !== null && upcoming.length + todos.length > maxItems;
  const heldSettings = tipsHeld && known.includes("name") && !known.includes("settings") && capped;
  // So does the invite tip (referral slice 3): partner-school students are who referrals are for first.
  const heldInvite = tipsHeld && known.includes("name") && !known.includes("invite");
  // A person's recent history is read only when a tip could show today: at most once a week, and for held tips only the
  // settings and invite tips'.
  const tipNow = (!tipsHeld || heldSettings || heldInvite) && tipDue(lastTipAt, now);
  const history = tipNow ? await tipHistory(db, personId, new Date(now.getTime() - HISTORY_DAYS * DAY)) : undefined;
  const settingsText = heldSettings && history ? settingsTip({ upcoming: shown.upcoming, capped, history, maxItems }) : null;
  const inviteText = heldInvite && history ? inviteTip(history) : null;
  if (tipsHeld && !known.includes("name")) return { feature: "name", text: NAME_TIP };
  if (tipsHeld) return (settingsText && { feature: "settings", text: settingsText }) || (inviteText && { feature: "invite", text: inviteText }) || null;
  return tipNow ? pickTip({ ...shown, known, now, timeZone, sendTime, lastTipAt, history, maxItems, capped }) : null;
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
    times.push({ ...item, dateTime: next.toISOString(), remindAt: null }); // only the first can have a reminder pending
  }
}
