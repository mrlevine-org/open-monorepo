import type { Unpaid } from "./connect";
import { reminderText } from "./format";
import { nextOccurrence } from "./repeats";
import { sendText, skipText } from "./send";
import type { Output } from "./output";
import { nextSendAt } from "./schedule";
import * as store from "./store";

// A reminder this late is skipped, so a Worker outage doesn't send a pile of stale reminders at once.
const MAX_LATE_MS = 15 * 60_000;
// An event the next digest comes too late for gets its own reminder this long before (decided 2026-10-27).
const AUTO_REMINDER_MS = 60 * 60_000;

// The automatic reminder for an event at `dateTime`, or null when the next digest shows it first.
// None once that hour has started: the reply to the text that added it is reminder enough.
export function autoRemindAt(dateTime: Date, user: store.User, now: Date): Date | null {
  const digest = nextSendAt(user, now);
  const remindAt = new Date(dateTime.getTime() - AUTO_REMINDER_MS);
  return (!digest || dateTime < digest) && remindAt > now ? remindAt : null;
}

// The reminder of an event moved to `dateTime`: one asked for at its time moves with it, a repeat keeps its own as early
// as before, and any other gets a fresh automatic one, or none if the next digest shows it first. Undefined leaves it.
export function movedRemindAt(event: store.StoredEvent, dateTime: Date, user: store.User, now: Date): Date | null | undefined {
  if (event.repeat === "daily" || (event.remindAt !== null && event.remindAt === event.dateTime)) return dateTime;
  if (!event.repeat) return autoRemindAt(dateTime, user, now);
  return event.remindAt && event.dateTime ? new Date(dateTime.getTime() - (Date.parse(event.dateTime) - Date.parse(event.remindAt))) : undefined;
}

// Runs every minute, next to the digest: sends each due reminder once. A user's reminders due at the same minute go
// out as one text, so 3 tasks at 6 AM don't mean 3 texts at 5 AM (decided 2026-10-27).
// `outputs` maps an output name (e.g. "Bandwidth") to the output that sends through it.
export async function sendDueReminders({
  db,
  outputs,
  now,
  unpaid,
}: {
  db: D1Database;
  outputs: Record<string, Output>;
  now: Date;
  unpaid?: Unpaid | null;
}): Promise<void> {
  const groups = new Map<string, store.DueReminder[]>();
  for (const reminder of await store.listDueReminders(db, now)) {
    const key = `${reminder.userId} ${reminder.remindAt}`;
    groups.set(key, [...(groups.get(key) ?? []), reminder]);
  }

  for (const due of groups.values()) {
    const claimed: store.DueReminder[] = [];
    for (const reminder of due) if (await store.claimReminder(db, reminder.eventId, now)) claimed.push(reminder);
    if (!claimed.length) continue;
    const [first] = claimed;

    // Every reminder text gets a row in the user's thread, sent or not, so /reflect sees failures after the event is deleted.
    const body = reminderText(claimed.map((reminder) => ({ title: reminder.title, dateTime: reminder.dateTime })), first.timeZone);
    const kind = claimed.every((reminder) => reminder.repeat === "daily") ? "habit" : "reminder";
    const text = { userId: first.userId, kind, body, eventId: first.eventId } as const;
    const lateMinutes = Math.round((now.getTime() - new Date(first.remindAt).getTime()) / 60_000);
    const user = await store.findUser(db, first.userId);
    if (user && (user.pausedAt || (unpaid && (await unpaid.is(user))))) {
      // None while paused (#1385) or until they subscribe (#1368). It's still claimed, so it never comes late after.
    } else if (lateMinutes * 60_000 > MAX_LATE_MS) {
      await skipText(db, text, `skipped: ${lateMinutes} minutes late`);
    } else {
      const contact = (await store.listContacts(db, first.userId)).find((contact) => outputs[contact.output]);
      await sendText(db, contact && { output: outputs[contact.output], address: contact.address }, text);
    }

    // A repeating event comes back at its next time, with its reminder just as early, whether this text went out or not.
    // One reminded ahead of its time (an hour early) waits for rollPastRepeats: rolled now, it landed on the same time,
    // with its reminder unsent again, and went out every minute (2026-11-04).
    for (const reminder of claimed) {
      if (!reminder.repeat || Date.parse(reminder.dateTime) > now.getTime()) continue;
      const next = nextOccurrence(reminder.repeat, new Date(reminder.dateTime), reminder.timeZone, now);
      await store.rollRepeat(db, reminder.eventId, next, Date.parse(reminder.dateTime) - Date.parse(reminder.remindAt));
    }
  }
}

// Runs every minute, after reminders: a repeating event whose time has passed moves on to its next time, so the digest
// always shows what's coming (a one-time event is deleted instead). One whose reminder went out ahead of it keeps its
// reminder, just as early.
export async function rollPastRepeats(db: D1Database, now: Date): Promise<void> {
  for (const event of await store.listPastRepeats(db, now)) {
    const remindBeforeMs = event.remindAt === null ? null : Date.parse(event.dateTime) - Date.parse(event.remindAt);
    await store.rollRepeat(db, event.id, nextOccurrence(event.repeat, new Date(event.dateTime), event.timeZone, now), remindBeforeMs);
  }
}
