// Who is due a list in a given minute (#326). The old app sets each person's `nextSendAt` and claims whoever has passed
// it (src/core/schedule.ts, `queueDueDigests` in src/core/digest.ts). The new Worker only reads, so it works out from
// their send time, time zone and skip days whether their list falls in this minute.
import { DEFAULT_SEND_TIME, DEFAULT_TIME_ZONE, type Db } from "./list.ts";
import { localToUtc, toLocal } from "./time.ts";

const MINUTE = 60_000;

// The moment a person's list is due on the local day of `date`, or null if that's a skip day. Copied from the old
// `digestOn`.
export function digestOn(date: Date, { sendTime, timeZone, skipDays }: { sendTime: string; timeZone: string; skipDays: number[] }): Date | null {
  const day = toLocal(date, timeZone);
  if (skipDays.includes(day.getUTCDay())) return null;
  return localToUtc(`${day.toISOString().slice(0, 10)}T${sendTime}`, timeZone);
}

// The people whose list is due in the minute `now` falls in, by ID. Leaves out who opted out, and quiet legacy imports
// MyTextMate never texted and who never texted in (the old app never schedules them: their list would only be the quiet
// one, built and dropped every day).
export async function duePeople(db: Db, now: Date): Promise<string[]> {
  const start = Math.floor(now.getTime() / MINUTE) * MINUTE;
  return (await scheduled(db))
    .filter((person) => {
      const due = digestOn(now, person);
      return due !== null && due.getTime() >= start && due.getTime() < start + MINUTE;
    })
    .map((person) => person.id);
}

// Everyone who gets lists (see duePeople), with their send time, time zone and skip days, defaults filled in.
export async function scheduled(db: Db): Promise<{ id: string; sendTime: string; timeZone: string; skipDays: number[] }[]> {
  const rows = await db.all<{ id: string; sendTime: string | null; timeZone: string | null; skipDays: string | null }>(
    `SELECT id, sendTime, timeZone, skipDays FROM people WHERE optedOut = 0
      AND (nextSendAt IS NOT NULL OR importedAt IS NULL OR EXISTS (SELECT 1 FROM texts WHERE texts.personId = people.id))
      ORDER BY id`,
  );
  return rows.map((row) => ({ id: row.id, sendTime: row.sendTime ?? DEFAULT_SEND_TIME, timeZone: row.timeZone ?? DEFAULT_TIME_ZONE, skipDays: JSON.parse(row.skipDays ?? "[]") }));
}
