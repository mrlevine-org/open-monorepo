import { localToUtc, toLocal } from "./time";

const DAY = 86_400_000;

// The next moment after `after` that a user's digest is due: their sendTime on the next day
// that isn't a skip day, converted to UTC (localToUtc handles daylight-saving changes).
// Returns null if every day is skipped.
export function nextSendAt(
  user: { sendTime: string; timeZone: string; skipDays: number[] },
  after: Date,
): Date | null {
  const localToday = toLocal(after, user.timeZone);
  for (let offset = 0; offset <= 7; offset++) {
    const day = new Date(localToday.getTime() + offset * DAY);
    if (user.skipDays.includes(day.getUTCDay())) continue;
    const candidate = localToUtc(`${day.toISOString().slice(0, 10)}T${user.sendTime}`, user.timeZone);
    if (candidate > after) return candidate;
  }
  return null;
}

// The user's local date of a moment, e.g. "2026-10-19". Keys the send log.
export function localDate(date: Date, timeZone: string): string {
  return toLocal(date, timeZone).toISOString().slice(0, 10);
}

// The digest due on the user's local day of `date`, or null if that's a skip day.
export function digestOn(date: Date, user: { sendTime: string; timeZone: string; skipDays: number[] }): Date | null {
  const day = toLocal(date, user.timeZone);
  if (user.skipDays.includes(day.getUTCDay())) return null;
  return localToUtc(`${day.toISOString().slice(0, 10)}T${user.sendTime}`, user.timeZone);
}
