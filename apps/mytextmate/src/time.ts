// Time zone helpers built on Intl, so no date library is needed. Copied from the old app (src/core/time.ts), only
// what the list needs.
// A "local" Date here stores the person's wall-clock time in its UTC fields.

// The person's current wall-clock time, e.g. 3:45 PM in New York -> Date whose UTC fields read 15:45.
export function toLocal(date: Date, timeZone: string): Date {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
      .formatToParts(date)
      .map((part) => [part.type, Number(part.value)]),
  );
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second));
}

// "2026-10-20T15:00" in New York -> the real UTC moment. Checks twice so daylight-saving changes land correctly.
export function localToUtc(localDateTime: string, timeZone: string): Date {
  const wallClock = new Date(`${localDateTime}:00Z`);
  const offset = (date: Date) => toLocal(date, timeZone).getTime() - Math.floor(date.getTime() / 1000) * 1000;
  const firstGuess = new Date(wallClock.getTime() - offset(wallClock));
  return new Date(wallClock.getTime() - offset(firstGuess));
}

// The person's local date of a moment, e.g. "2026-10-19".
export function localDate(date: Date, timeZone: string): string {
  return toLocal(date, timeZone).toISOString().slice(0, 10);
}

// e.g. "Tue, Oct 27", for an all-day item. `withYear` adds it: "Sat, Jun 12, 2027".
export function formatDayForUser(date: Date, timeZone: string, withYear = false): string {
  return new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", month: "short", day: "numeric", ...(withYear && { year: "numeric" }) }).format(date);
}

// e.g. "Tue, Oct 20, 3:00 PM", or "Sat, Jun 12, 2027, 3:00 PM" `withYear`.
export function formatForUser(date: Date, timeZone: string, withYear = false): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(withYear && { year: "numeric" }),
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

// Whether `date` falls in a later year than `now`, in the person's time zone: replies then show its year, so a date
// saved a year ahead can't pass for this year's (reflect 2026-11-15).
export function laterYear(date: Date, now: Date, timeZone: string): boolean {
  return toLocal(date, timeZone).getUTCFullYear() > toLocal(now, timeZone).getUTCFullYear();
}
