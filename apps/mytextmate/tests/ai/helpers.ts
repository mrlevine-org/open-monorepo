// Matching rules for tests/ai/cases.ts. Dates use New York time, like /test-interpret.

export type Expected = Record<string, unknown>;
// `previous` is the user's last text and its reply, sent to the AI as a follow-up's context.
// `lastSent` is the last text MyTextMate sent them since, like their list or a reminder (#748).
type Previous = { previous?: { text: string; reply: string }; lastSent?: string };
// "chit-chat" means a text that needs no reply ("ok", "thanks"); an empty list gets "Sorry, I didn't get that".
// "how-to" is a question about using MyTextMate, which gets the how-to reply.
// { actions, alreadySaved } is a text that repeats saved events (alreadySaved holds their IDs), and { actions, passed }
// one with dates left off because they passed (local "YYYY-MM-DD").
type Outcome = Expected[] | ((actual: unknown) => boolean) | "chit-chat" | "how-to" | { actions: Expected[]; alreadySaved?: string[]; passed?: string[] };
// `events: "later"` sends what a second look does instead of the six sample events: Canvas items past 30 days (#590).
// `events: "takeback"` sends one thing added 3 times ("cake1" to "cake3") and "party" beside it (#748).
export type Case = ({ text: string; expect: Outcome } | { text: string; oneOf: Outcome[] }) & Previous & { events?: "later" | "takeback" };

const TIME_ZONE = "America/New_York";
const DAY = 86_400_000;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

// Matches any value. Use where wording doesn't matter, like an event title.
export const any = (_value: unknown) => true;

// Matches any value except a missing one. Use where a field must be there but its shape isn't settled, like `repeat`.
export const present = (value: unknown) => value !== undefined;

// Matches a "YYYY-MM-DDTHH:mm" on the given date, at any time.
export const onDate = (day: string) => (value: unknown) => typeof value === "string" && value.startsWith(day);

// Matches a "YYYY-MM-DDTHH:mm" on this weekday, in any week (a weekday whose time already passed today moves a week ahead).
export const onWeekday = (name: string) => (value: unknown) =>
  typeof value === "string" && new Date(`${value.slice(0, 10)}T00:00:00Z`).getUTCDay() === WEEKDAYS.indexOf(name);

// Today's date in New York, plus `offset` days, as "YYYY-MM-DD".
export function date(offset: number): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE }).format(new Date()); // "YYYY-MM-DD"
  return new Date(Date.parse(`${parts}T00:00:00Z`) + offset * DAY).toISOString().slice(0, 10);
}

// The next time "HH:mm" comes in New York: today if it hasn't passed yet, otherwise tomorrow.
export function nextTime(time: string): string {
  const now = new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date());
  return `${date(time > now ? 0 : 1)}T${time}`;
}

// The first date from today on with this weekday. Matches the AI prompt's rule for a bare weekday name.
export function nextWeekday(name: string): string {
  for (let offset = 0; offset < 7; offset++) {
    if (new Date(`${date(offset)}T00:00:00Z`).getUTCDay() === WEEKDAYS.indexOf(name)) return date(offset);
  }
  throw new Error(`unknown weekday ${name}`);
}

// The "YYYY-MM-DD" `days` after this one.
export function dayAfter(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
}

// A "YYYY-MM-DD"'s weekday, e.g. "Sunday".
export function weekdayName(day: string): string {
  return WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()];
}

// A "YYYY-MM-DD" the way replies show it, e.g. "Sat, Oct 31".
export function shortDate(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });
}

// The first "YYYY-MM-DDTHH:mm" at `time` on one of these weekdays, still ahead in New York. Matches repeats.ts firstLocal.
export function nextWeekly(days: string[], time: string): string {
  return nextMatching((day) => days.includes(WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()]), time);
}

// The first "YYYY-MM-DDTHH:mm" at `time` on this day of the month, still ahead in New York (days 1 to 28 only).
export function nextMonthly(dayOfMonth: number, time: string): string {
  return nextMatching((day) => Number(day.slice(8)) === dayOfMonth, time);
}

function nextMatching(matches: (day: string) => boolean, time: string): string {
  const today = nextTime(time).startsWith(date(0)); // false once `time` has passed today
  for (let offset = today ? 0 : 1; offset < 400; offset++) {
    if (matches(date(offset))) return `${date(offset)}T${time}`;
  }
  throw new Error("no matching date in the next year");
}

// A "YYYY-MM-DD" as people write a month and day: "11/28" (`slash`) or "November 28" (`monthDay`).
export const slash = (day: string) => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;
export const monthDay = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric" });

// The next date from today on with this month and day. A null month means "the next time this day of the month comes".
export function nextDate(month: number | null, dayOfMonth: number): string {
  for (let offset = 0; offset < 366; offset++) {
    const [, m, d] = date(offset).split("-").map(Number);
    if (d === dayOfMonth && (month === null || m === month)) return date(offset);
  }
  throw new Error(`no date ${month}/${dayOfMonth} in the next year`);
}

// True if `actual` matches `expected`: same length, same order, and every expected field matches.
// Fields missing from `expected` must be missing from `actual` too, so extra changes count as misses. The exception is
// "appointment", which only times a tip (2026-11-02): it's checked only by a case that names it (`appointment: undefined`
// for one that must not be).
export function matches(actual: unknown, expected: unknown): boolean {
  if (typeof expected === "function") return expected(actual);
  if (Array.isArray(expected)) {
    return Array.isArray(actual) && actual.length === expected.length && expected.every((item, i) => matches(actual[i], item));
  }
  if (expected && typeof expected === "object") {
    if (!actual || typeof actual !== "object") return false;
    const keys = new Set([...Object.keys(expected), ...Object.keys(actual)].filter((key) => key !== "appointment" || key in expected));
    return [...keys].every((key) => matches((actual as Expected)[key], (expected as Expected)[key]));
  }
  return actual === expected;
}
