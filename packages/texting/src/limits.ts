// The daily limit and quiet hours for texting Mr. Levine (root ADR 0017, #1277).
// Plain rules with no way to send: apps/admin decides what to text and calls these.

export const MOST_A_DAY = 5;

const TIME_ZONE = "America/New_York";
const QUIET_START_HOUR = 21;
const QUIET_END_HOUR = 7;

const formatter = new Intl.DateTimeFormat("en-US", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function partsIn(now: Date): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const parts: Record<string, number> = {};
  for (const part of formatter.formatToParts(now)) {
    if (part.type !== "literal") parts[part.type] = Number(part.value);
  }
  return {
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hour: parts.hour,
    minute: parts.minute,
    second: parts.second,
  };
}

function offsetAt(instant: number): number {
  const p = partsIn(new Date(instant));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(instant / 1000) * 1000;
}

function easternTime(year: number, month: number, day: number, hour: number): Date {
  const wall = Date.UTC(year, month - 1, day, hour, 0, 0);
  const firstOffset = offsetAt(wall);
  const guess = wall - firstOffset;
  const secondOffset = offsetAt(guess);
  return new Date(secondOffset === firstOffset ? guess : wall - secondOffset);
}

/** `now` outside quiet hours, or the next 7:00 AM Eastern inside them. */
export function whenToSend(now: Date): Date {
  const p = partsIn(now);
  if (p.hour >= QUIET_END_HOUR && p.hour < QUIET_START_HOUR) return new Date(now.getTime());
  const target = p.hour >= QUIET_START_HOUR ? new Date(Date.UTC(p.year, p.month - 1, p.day + 1)) : new Date(Date.UTC(p.year, p.month - 1, p.day));
  return easternTime(target.getUTCFullYear(), target.getUTCMonth() + 1, target.getUTCDate(), QUIET_END_HOUR);
}

/** The Eastern day, `YYYY-MM-DD`, that the count belongs to. */
export function dayOf(now: Date): string {
  const p = partsIn(now);
  return `${String(p.year).padStart(4, "0")}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

/** Splits `waiting` (oldest first) into texts to send now and those left for later. */
export function toSend(waiting: string[], sentToday: number): { texts: string[]; left: string[] } {
  const room = Math.max(0, MOST_A_DAY - sentToday);
  if (room === 0) return { texts: [], left: [...waiting] };
  if (waiting.length <= room) return { texts: [...waiting], left: [] };
  const head = waiting.slice(0, room - 1);
  const more = waiting.length - room;
  return { texts: [...head, `${waiting[room - 1]}\n+${more} more, see the board`], left: [] };
}
