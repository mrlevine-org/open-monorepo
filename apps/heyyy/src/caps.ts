// Daily caps (#132, heyyy ADR 0020): the most requests an owner can make in a day, 5, because each one is filed as a
// GitHub issue for Claude Code to handle. The day ends at midnight in New York, Mr. Levine's school.
import type { Database, Owner } from "./auth.ts";
import { FIRST_DRAFT } from "./quiz.ts";

export const OWNER_CAP = 5;

export function capFor(_owner: Owner): number {
  return OWNER_CAP;
}

const DAY_ZONE = "America/New_York";

// When today began, in ms. (On the two days a year the clocks change, this is an hour off.)
export function startOfDay(now = Date.now()): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: DAY_ZONE, hourCycle: "h23", hour: "numeric", minute: "numeric", second: "numeric" }).formatToParts(now);
  const at = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  return now - (((at("hour") * 60 + at("minute")) * 60 + at("second")) * 1000 + (now % 1000));
}

// Requests counted today: every one counts, even a miss, except one that failed because heyyy itself broke, and
// a new site's first draft, which heyyy asked for, not the owner. A split request is one request (ADR 0012). Each
// Try again counts too (ADR 0022), on the day it's asked.
export async function requestsToday(db: Database, ownerId: string, now = Date.now()): Promise<number> {
  const row = await db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM requests WHERE owner_id = ?1 AND created_at >= ?2 AND request != ?3 AND (outcome IS NULL OR outcome != 'error'))
            + (SELECT COUNT(*) FROM retries WHERE owner_id = ?1 AND created_at >= ?2) AS used`,
    )
    .bind(ownerId, startOfDay(now), FIRST_DRAFT)
    .first<{ used: number }>();
  return row?.used ?? 0;
}

export async function requestsLeft(db: Database, owner: Owner, now = Date.now()): Promise<number> {
  return Math.max(0, capFor(owner) - (await requestsToday(db, owner.id, now)));
}

export function leftLine(left: number): string {
  return `${left} ${left === 1 ? "request" : "requests"} left today.`;
}

export function capReached(cap: number): string {
  return `You've used all ${cap} of today's requests. They come back at midnight.`;
}
