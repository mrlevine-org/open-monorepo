import { localDate, localToUtc, toLocal } from "./time.ts";

// Repeat rules, stored in items.repeat (copied from the old app's src/core/repeats.ts, only what the list needs):
//   "daily"       an obvious habit (meds, vitamins): its own text every day, and kept out of the list
//   "weekly:1,3"  every week on those days (0 = Sunday), listed each time
//   "biweekly:2"  every other week on those days, counted from the item's saved next time
//   "monthly:23"  every month on that day, or the month's last day when it's shorter, listed each time
// A weekly, every-other-week or monthly rule can end with the local days it skips: "weekly:4|skip:2026-12-03".
// An item stores only its next time.

const DAY = 86_400_000;

// A rule's kind ("weekly"), its value ("1,3") and the local days it skips ("YYYY-MM-DD").
function parse(repeat: string): { kind: string; value: string; skips: string[] } {
  const [rule, skipped = ""] = repeat.split("|skip:");
  const [kind, value = ""] = rule.split(":");
  return { kind, value, skips: skipped ? skipped.split(",") : [] };
}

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
