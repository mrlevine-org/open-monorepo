// The morning run (#315): once a day the new Worker works out every active person's list and only counts them. It
// sends nothing, and holds no texting credentials, so it can't (only one Worker ever sends: CLAUDE.md). When each
// person's list is due, and sending it, come with #313.
import { type Db, dailyList } from "./list.ts";
import { sendOrSkip } from "./send.ts";

// People per queue message. A list and its send rules take about 11 queries, so 50 stays under D1's ~1,000 queries per run.
export const BATCH = 50;

export interface Batch {
  personIds: string[];
  now: string; // the run's moment, UTC ISO, so every batch works out the same morning
}

// Everyone still in (not opted out), in batches for the queue.
export async function batches(db: Db, now: Date): Promise<Batch[]> {
  const rows = await db.all<{ id: string }>("SELECT id FROM people WHERE optedOut = 0 ORDER BY id");
  const ids = rows.map((row) => row.id);
  const out: Batch[] = [];
  for (let i = 0; i < ids.length; i += BATCH) out.push({ personIds: ids.slice(i, i + BATCH), now: now.toISOString() });
  return out;
}

export interface Counts {
  lists: number; // lists worked out
  quiet: number; // of those, "All clear" or "Next up" lists
  tips: number; // of those, lists ending with a tip
  wouldSend: number; // of those, lists the send rules would send (src/send.ts)
  errors: number; // people whose list couldn't be worked out
  sent: 0; // always: this Worker never sends
}

// Works out each person's list and counts them. One person's error never stops the rest.
export async function workOut(db: Db, personIds: string[], now: Date, logError: (message: string) => void = console.error): Promise<Counts> {
  const counts: Counts = { lists: 0, quiet: 0, tips: 0, wouldSend: 0, errors: 0, sent: 0 };
  for (const personId of personIds) {
    try {
      const list = await dailyList(db, personId, now);
      counts.lists++;
      if (list.quiet) counts.quiet++;
      if (list.tip) counts.tips++;
      if ((await sendOrSkip(db, personId, list, now)).send) counts.wouldSend++;
    } catch (error) {
      counts.errors++;
      logError(`${personId}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return counts;
}

// The batch's log line, e.g. "Morning run: 50 lists worked out (12 quiet, 3 with a tip), 41 would go out, 0 errors, 0 sent".
export const summary = ({ lists, quiet, tips, wouldSend, errors, sent }: Counts) =>
  `Morning run: ${lists} lists worked out (${quiet} quiet, ${tips} with a tip), ${wouldSend} would go out, ${errors} errors, ${sent} sent`;
