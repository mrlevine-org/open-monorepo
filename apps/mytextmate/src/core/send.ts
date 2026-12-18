import { type Output, RetryableSendError } from "./output";
import { itemEnds } from "./format";
import { plainText } from "./plainText";
import * as store from "./store";

// A refused send is retried every minute for this long, then given up.
const MAX_AGE_MS = 3 * 60 * 60_000;
// A send this late starts with an apology, so an old reply isn't read as a new one.
const LATE_MS = 10 * 60_000;

// What a text out is, apart from how it went (see store.MessageRow).
export type OutgoingText = Pick<store.MessageRow, "userId" | "kind" | "body" | "replyTo" | "eventId"> & Partial<Pick<store.MessageRow, "actions">>;

// A text MyTextMate sends a user on its own (like "Canvas is connected"), to their first contact an output can reach.
// `outputs` maps an output name (e.g. "Bandwidth") to the output that sends through it.
export async function textUser(db: D1Database, outputs: Record<string, Output>, text: OutgoingText) {
  const contact = (await store.listContacts(db, text.userId)).find((contact) => outputs[contact.output]);
  return sendText(db, contact && { output: outputs[contact.output], address: contact.address }, text);
}

// Sends one text and saves it in the user's thread, whatever happens. A refusal the output says might pass later
// (a rate limit or outage) is saved as "queued", and the every-minute retry takes it from there.
// `to` is missing when the user has no contact with a known output.
// Every text goes out in plain characters (see plainText.ts), cut to fit the output, and the thread keeps exactly what
// was sent. A number whose texts keep being refused gets none (see store.recordDelivery).
export async function sendText(db: D1Database, to: { output: Output; address: string } | undefined, text: OutgoingText) {
  if (!to) return skipText(db, text, "no contact with a known output");
  const stopped = await store.stoppedWhy(db, to.output.name, to.address);
  if (stopped) return skipText(db, text, `number stopped: ${stopped}`);
  const body = fit(plainText(text.body!), to.output.maxLength);
  const row = { ...text, body, direction: "out" as const, channel: to.output.name };
  let id: string;
  try {
    ({ id } = await to.output.send(to.address, body));
  } catch (error) {
    const queued = error instanceof RetryableSendError;
    return store.logMessage(db, { ...row, status: queued ? "queued" : "failed", error: describe(error) });
  }
  // The text is out, so this row is the only record of it: one database hiccup gets a second try.
  return once(() => store.logMessage(db, { ...row, status: "sent", messageId: id, sentAt: new Date() }));
}

// Runs `write` again once, after a moment, if it fails.
export async function once<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch {
    await new Promise((resolve) => setTimeout(resolve, 200));
    return write();
  }
}

// Saves a text that was never sent, e.g. a reminder skipped for being too late.
export async function skipText(db: D1Database, text: OutgoingText, reason: string) {
  return store.logMessage(db, { ...text, direction: "out", channel: "none", status: "failed", error: reason });
}

// Runs every minute, next to the digest: retries each queued text, oldest first.
// `outputs` maps an output name (e.g. "Bandwidth") to the output that sends through it.
export async function sendQueued({
  db,
  outputs,
  now,
}: {
  db: D1Database;
  outputs: Record<string, Output>;
  now: Date;
}): Promise<void> {
  for (const queued of await store.listQueued(db, now)) {
    const ageMs = now.getTime() - new Date(queued.dueAt).getTime();
    const output = outputs[queued.channel];
    if (ageMs > MAX_AGE_MS || !output || !queued.address || !queued.body) {
      await store.recordRetry(db, queued.id, { status: "gaveUp", error: ageMs > MAX_AGE_MS ? "gave up: too old" : "gave up: nothing to send it with" });
      continue;
    }
    const stopped = await store.stoppedWhy(db, queued.channel, queued.address);
    if (stopped) {
      await store.recordRetry(db, queued.id, { status: "gaveUp", error: `gave up: number stopped: ${stopped}` });
      continue;
    }
    if (!(await store.claimRetry(db, queued.id, queued.attempts))) continue;

    let sent: { id: string } | undefined;
    try {
      // Plain again, for a text queued under older rules (see plainText.ts).
      const body = fit(plainText(ageMs > LATE_MS ? `Sorry, this is late: ${queued.body}` : queued.body), output.maxLength);
      sent = await output.send(queued.address, body);
      // The text is out: one database hiccup gets a second try, and if both fail it stays "sending", not queued.
      await once(() => store.recordRetry(db, queued.id, { status: "sent", messageId: sent!.id, sentAt: now, body }));
    } catch (error) {
      if (sent) {
        console.error(`Sent but not saved as sent, left "sending": ${queued.id}: ${describe(error)}`);
        continue;
      }
      const retryable = error instanceof RetryableSendError;
      await once(() => store.recordRetry(db, queued.id, { status: retryable ? "queued" : "failed", error: describe(error) }));
      // Still refused: wait for the next minute instead of pressing a rate limit with the rest of the queue.
      if (retryable) break;
    }
  }
}

// A text too long for its output is cut after the last list item that fits, ending with how many items didn't:
// "+12 more", so it always arrives instead of being refused (decided 2026-10-28). Date lines left behind aren't
// counted. A text with no list item that fits is cut mid-line with "...".
export function fit(body: string, maxLength?: number): string {
  if (!maxLength || body.length <= maxLength) return body;
  const lines = body.split("\n");
  const items = itemEnds(lines);
  let keptLength = -1; // the kept lines joined with "\n"
  let best = -1; // how many lines to keep
  for (let keep = 1; keep <= lines.length; keep++) {
    keptLength += lines[keep - 1].length + 1;
    if (keptLength > maxLength) break;
    if (items[keep - 1]) best = keep;
  }
  // Fewer kept lines mean more items left over, so step back until the note fits too.
  for (; best > 0; best--) {
    if (!items[best - 1]) continue;
    const more = `\n+${items.slice(best).filter(Boolean).length} more`;
    const text = lines.slice(0, best).join("\n") + more;
    if (text.length <= maxLength) return text;
  }
  return `${body.slice(0, maxLength - 3)}...`;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
