// Whether a person's daily list is sent (#313): the old app's rules from sendDigest (src/core/digest.ts), with its
// active-user rule from active.ts and store.ts, read from the new tables. It reads and never writes or sends; the
// sending code records what it sends.
import type { DailyList, Db } from "./list.ts";
import { DEFAULT_TIME_ZONE } from "./list.ts";
import { localDate, localToUtc } from "./time.ts";

const DAY = 86_400_000;

export type Skip = "sent today" | "quiet repeat" | "not active" | "texts today";

// A sign of use (Mr. Levine, 2026-11-19 and 2026-11-22): a list with something on it, or a reminder or habit text,
// that reached them; Canvas connected; or a text that saved, changed, finished or deleted an item. Changing a setting,
// asking for the list, a lone "yes", a STOP or chit-chat isn't use. Reads one `texts` row, aliased `t`.
const ACTIVE = `((t.direction = 'in' AND t.kind = 'text' AND (t.actions LIKE '%createEvent%' OR t.actions LIKE '%updateEvent%' OR t.actions LIKE '%deleteEvent%'))
  OR (t.direction = 'out' AND t.status = 'sent' AND t.deliveryError IS NULL AND ((t.kind = 'list' AND t.actions = 'items') OR t.kind IN ('reminder', 'habit')))
  OR (t.kind = 'notice' AND t.actions = 'connected'))`;

// What ends an active stretch (Mr. Levine, 2026-11-20): an empty list that went out, or a STOP. A stopped number ends
// it too: see the active check below.
const OFF = `((t.direction = 'out' AND t.kind = 'list' AND t.actions = 'empty' AND t.status IN ('sent', 'queued', 'sending'))
  OR (t.direction = 'in' AND t.actions = 'stop'))`;

// Whether `list`, due at `dueAt`, goes out to `personId`, or why not.
export async function sendOrSkip(db: Db, personId: string, list: DailyList, dueAt: Date): Promise<{ send: true } | { send: false; why: Skip }> {
  const [person] = await db.all<{ timeZone: string | null; quietKey: string | null }>("SELECT timeZone, quietKey FROM people WHERE id = ?", personId);
  const timeZone = person?.timeZone || DEFAULT_TIME_ZONE;
  const date = localDate(dueAt, timeZone);
  const dayStart = localToUtc(`${date}T00:00`, timeZone).toISOString();
  const dayEnd = localToUtc(`${new Date(Date.parse(date) + DAY).toISOString().slice(0, 10)}T00:00`, timeZone).toISOString();

  // One list per person per local day (the old send log).
  const sent = await db.all("SELECT 1 FROM texts WHERE personId = ? AND direction = 'out' AND kind = 'list' AND createdAt >= ? AND createdAt < ? LIMIT 1", personId, dayStart, dayEnd);
  if (sent.length) return { send: false, why: "sent today" };

  if (list.quiet === "clear") {
    // "All clear" goes only to someone active right now, and ends their active stretch (Mr. Levine, 2026-11-20, after 105
    // people who never finished connecting Canvas got "All clear" as their first list).
    const [active] = await db.all<{ active: number }>(
      `SELECT EXISTS (SELECT 1 FROM texts AS t WHERE t.personId = ?1 AND ${ACTIVE}
        AND t.createdAt > COALESCE((SELECT MAX(t.createdAt) FROM texts AS t WHERE t.personId = ?1 AND ${OFF}), ''))
        AND EXISTS (SELECT 1 FROM people WHERE id = ?1 AND phone IS NOT NULL AND stoppedAt IS NULL) AS active`,
      personId,
    );
    if (!active?.active) return { send: false, why: "not active" };
    // A day with a habit or reminder text isn't empty: no "All clear".
    const texts = await db.all(
      `SELECT 1 FROM items WHERE personId = ?1 AND done = 0 AND hidden = 0
        AND ((repeat = 'daily' AND dateTime IS NOT NULL) OR (remindAt >= ?2 AND remindAt < ?3)) LIMIT 1`,
      personId,
      dayStart,
      dayEnd,
    );
    if (texts.length) return { send: false, why: "texts today" };
  } else if (list.quiet && list.quiet === person?.quietKey) {
    // A "Next up" list goes out once, then not again until it would say something different (decided 2026-10-29).
    return { send: false, why: "quiet repeat" };
  }
  return { send: true };
}
