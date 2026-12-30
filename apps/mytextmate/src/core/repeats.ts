import { localDate } from "./schedule";
import { localToUtc, toLocal } from "./time";

// Repeat rules, stored in events.repeat:
//   "daily"       an obvious habit (meds, vitamins): its own text every day, and kept out of the digest
//   "weekly:1,3"  every week on those days (0 = Sunday), listed in the digest each time
//   "biweekly:2"  every other week on those days, counted from the event's saved next time (decided 2026-10-29)
//   "monthly:23"  every month on that day, or the month's last day when it's shorter, listed in the digest each time
// An event stores only its next time; once that passes it moves on to the one after (decided 2026-10-27).
// A weekly, every-other-week or monthly rule can end with the local days it skips this once: "weekly:4|skip:2026-12-03"
// (Mr. Levine, 2026-11-23, after "no game night Dec 3" became a to-do). Every next time, list and reminder passes them over.
export type Repeat = "daily" | `weekly:${string}` | `biweekly:${string}` | `monthly:${number}`;

const DAY = 86_400_000;
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

// True if the rule falls on this local day (a Date whose UTC fields hold the local date). Every other week counts from
// `anchor`, a local day it falls on; with no anchor, its first day is the start.
function fallsOn(repeat: string, day: Date, anchor?: Date): boolean {
  const { kind, value, skips } = parse(repeat);
  if (skips.includes(day.toISOString().slice(0, 10))) return false;
  if (kind === "daily") return true;
  if (kind === "weekly") return value.split(",").map(Number).includes(day.getUTCDay());
  if (kind === "biweekly") return value.split(",").map(Number).includes(day.getUTCDay()) && (!anchor || (weekOf(day) - weekOf(anchor)) % 2 === 0);
  if (kind === "monthly") {
    const lastDay = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 0)).getUTCDate();
    return day.getUTCDate() === Math.min(Number(value), lastDay);
  }
  return false;
}

// Which week a local day is in, counting weeks from Sunday: two days are an even number of weeks apart when these are.
function weekOf(day: Date): number {
  return Math.round((day.getTime() - day.getUTCDay() * DAY) / (7 * DAY));
}

// The first local date ("YYYY-MM-DD") from `from` on that the rule falls on.
function nextLocalDate(repeat: string, from: string, anchor?: Date): string {
  for (let offset = 0; offset < 400; offset++) {
    const day = new Date(Date.parse(`${from}T00:00:00Z`) + offset * DAY);
    if (fallsOn(repeat, day, anchor)) return day.toISOString().slice(0, 10);
  }
  throw new Error(`repeat rule never falls: ${repeat}`);
}

// The first time after `after` (and not before `dateTime`) that the rule falls on, at `dateTime`'s local wall-clock
// time, so a clock change doesn't shift it.
export function nextOccurrence(repeat: string, dateTime: Date, timeZone: string, after: Date): Date {
  const time = toLocal(dateTime, timeZone).toISOString().slice(11, 16);
  const anchor = new Date(`${localDate(dateTime, timeZone)}T00:00:00Z`);
  let from = localDate(dateTime > after ? dateTime : after, timeZone);
  for (;;) {
    const date = nextLocalDate(repeat, from, anchor);
    const next = localToUtc(`${date}T${time}`, timeZone);
    if (next > after) return next;
    from = new Date(Date.parse(`${date}T00:00:00Z`) + DAY).toISOString().slice(0, 10);
  }
}

// The first "YYYY-MM-DDTHH:mm" the rule falls on at `time`, still ahead of `localNow` (see time.ts for "local" Dates).
export function firstLocal(repeat: string, localNow: Date, time: string): string {
  const today = localNow.toISOString().slice(0, 10);
  const date = nextLocalDate(repeat, today);
  const passed = date === today && time <= localNow.toISOString().slice(11, 16);
  return `${passed ? nextLocalDate(repeat, new Date(localNow.getTime() + DAY).toISOString().slice(0, 10)) : date}T${time}`;
}

// e.g. "every day", "every Monday and Wednesday", "every other Tuesday", "every month on the 23rd"
export function repeatWords(repeat: string, short = false): string {
  const { kind, value } = parse(repeat);
  if (kind === "weekly" || kind === "biweekly") {
    const days = value.split(",").map((day) => DAY_NAMES[Number(day)].slice(0, short ? 3 : undefined));
    return `every ${kind === "biweekly" ? "other " : ""}${days.length > 1 ? `${days.slice(0, -1).join(", ")} and ${days.at(-1)}` : days[0]}`;
  }
  if (kind === "monthly") return `every month on the ${ordinal(Number(value))}`;
  return "every day";
}

// A rule's kind ("weekly"), its value ("1,3") and the local days it skips ("YYYY-MM-DD").
function parse(repeat: string): { kind: string; value: string; skips: string[] } {
  const [rule, skipped = ""] = repeat.split("|skip:");
  const [kind, value = ""] = rule.split(":");
  return { kind, value, skips: skipped ? skipped.split(",") : [] };
}

// Whether the rule, skips aside, falls on this local day ("YYYY-MM-DD"), counting every other week from `anchor`'s
// week: one time of a repeat can only be skipped on a day it falls on.
export function fallsOnDay(repeat: string, day: string, anchor?: string): boolean {
  const { kind, value } = parse(repeat);
  return kind !== "daily" && fallsOn(`${kind}:${value}`, new Date(`${day}T00:00:00Z`), anchor ? new Date(`${anchor}T00:00:00Z`) : undefined);
}

// The rule with one more local day skipped, leaving out skips before `today`.
export function withSkip(repeat: string, day: string, today: string): string {
  const { kind, value, skips } = parse(repeat);
  const kept = [...new Set([...skips, day])].filter((each) => each >= today).sort();
  return `${kind}:${value}${kept.length ? `|skip:${kept.join(",")}` : ""}`;
}

// The rule with that skip taken back.
export function withoutSkip(repeat: string, day: string): string {
  const { kind, value, skips } = parse(repeat);
  const kept = skips.filter((each) => each !== day);
  return `${kind}:${value}${kept.length ? `|skip:${kept.join(",")}` : ""}`;
}

// 1 -> "1st", 22 -> "22nd", 13 -> "13th"
function ordinal(n: number): string {
  const suffix = n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th";
  return `${n}${suffix}`;
}
