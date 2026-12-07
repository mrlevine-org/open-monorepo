// The list run (#315, #326): every minute the new Worker works out the list of each person due one (src/schedule.ts)
// and only counts them. It sends nothing, and holds no texting credentials, so it can't (only one Worker ever sends:
// CLAUDE.md).
import { type CanvasSecrets, ConnectionBroken, findCanvas, markBroken } from "./canvas.ts";
import { type BatchDb, type Db, dailyList } from "./list.ts";
import { pullItems } from "./pull.ts";
import { duePeople } from "./schedule.ts";
import { sendOrSkip } from "./send.ts";

// People per queue message. A list and its send rules take about 11 queries, so 50 stays under D1's ~1,000 queries per run.
export const BATCH = 50;

export interface Batch {
  personIds: string[];
  now: string; // the run's moment, UTC ISO, so every batch works out the same minute
  attempt?: number; // for one person held after a failed Canvas pull: how many times it was tried (see workOut)
}

// A list whose Canvas pull failed is held and tried again this many times, this far apart, before it goes out with a
// note (the old Worker's PULL_RETRY_SECONDS and DIGEST_RETRIES: about 10 minutes, decided 2026-10-30).
export const PULL_RETRIES = 3;
export const PULL_RETRY_SECONDS = 200;

// Everyone due a list in this minute, in batches for the queue.
export async function batches(db: Db, now: Date): Promise<Batch[]> {
  const ids = await duePeople(db, now);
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
  pulled: number; // Canvas pulls that worked
  held: number; // people held after a failed pull, to be tried again (not in `lists`)
  pullFailed: number; // lists worked out with the "Canvas didn't answer" note, after the last try
  reconnect: number; // Canvas logins newly refused: each gets the reconnect text, once, when sending exists
  sent: 0; // always: this Worker never sends
}

export interface WorkOutOptions {
  logError?: (message: string) => void;
  // Canvas, only once the Worker has its secrets, at cutover (ADR 0003). Without it nothing calls Canvas.
  canvas?: { secrets: CanvasSecrets; fetcher?: typeof fetch };
  attempt?: number; // this batch's try (Batch.attempt)
  hold?: (personId: string) => void; // queues one person again, PULL_RETRY_SECONDS later
}

// Works out each person's list and counts them, pulling their Canvas first when `canvas` is given. One person's error
// never stops the rest.
export async function workOut(db: BatchDb, personIds: string[], now: Date, { logError = console.error, canvas, attempt = 0, hold }: WorkOutOptions = {}): Promise<Counts> {
  const counts: Counts = { lists: 0, quiet: 0, tips: 0, wouldSend: 0, errors: 0, pulled: 0, held: 0, pullFailed: 0, reconnect: 0, sent: 0 };
  for (const personId of personIds) {
    try {
      const failed: string[] = [];
      const source = canvas && (await findCanvas(db, personId));
      // A broken connection waits for the student to reconnect: asking again only gets refused again.
      if (canvas && source && !source.brokenAt) {
        try {
          await pullItems(db, source, canvas.secrets, now, canvas.fetcher);
          counts.pulled++;
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          if (error instanceof ConnectionBroken) {
            // Only the student can fix it. The list still goes, with what's saved.
            logError(`Canvas for ${personId} at ${source.domain} stopped working: ${message}`);
            if (await markBroken(db, personId, now)) counts.reconnect++;
          } else if (hold && attempt < PULL_RETRIES) {
            // Canvas didn't answer: the list waits and tries again, so a short outage costs a few minutes, not the list.
            logError(`Canvas pull for ${personId} failed, trying again: ${message}`);
            hold(personId);
            counts.held++;
            continue;
          } else {
            // The last try: the list goes out with what's saved and a note, so no one trusts a list that may be missing
            // something (decided 2026-10-30).
            logError(`Canvas pull for ${personId} failed: ${message}`);
            failed.push("Canvas");
            counts.pullFailed++;
          }
        }
      }
      const list = await dailyList(db, personId, now, { failed });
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

// The batch's log line, e.g. "List run: 50 lists worked out (12 quiet, 3 with a tip), 41 would go out, 0 errors, 0 sent",
// with Canvas's counts once there are any: "Canvas: 30 pulled, 1 held, 0 failed, 0 reconnect".
export const summary = ({ lists, quiet, tips, wouldSend, errors, pulled, held, pullFailed, reconnect, sent }: Counts) =>
  `List run: ${lists} lists worked out (${quiet} quiet, ${tips} with a tip), ${wouldSend} would go out, ${errors} errors, ${sent} sent` +
  (pulled || held || pullFailed || reconnect ? `. Canvas: ${pulled} pulled, ${held} held, ${pullFailed} failed, ${reconnect} reconnect` : "");
