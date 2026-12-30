import { DEFAULT_MAX_ITEMS, DEFAULT_SHOW_CLASS } from "./defaults";
import { dayText, type DigestParts, digestParts, digestText, partsText, spanText, listedIds, moreText, opener, pullFailedText, quietText } from "./format";
import { once, sendText } from "./send";
import type { Unpaid } from "./connect";
import type { Output } from "./output";
import { EXAM_DAYS, examHeadsUp } from "./exams";
import { nextOccurrence } from "./repeats";
import { localDate, nextSendAt } from "./schedule";
import * as store from "./store";
import { localToUtc } from "./time";
import { type Feature, HISTORY_DAYS, inviteTip, NAME_TIP, pickTip, settingsTip, tipDue } from "./tips";

const DAY = 86_400_000;

// The digest body for one user right now. Also the reply to "what's coming up", which gets no tip.
// `withTip` adds a tip for a feature the user hasn't used yet (the daily digest only) and says which.
// `days` is a range the user asked for ("next 30 days"), or "all" for everything; otherwise their lookAheadDays.
// `date` ("YYYY-MM-DD", local) is one day they asked about ("anything on nov 4?"): only that day shows, with no to-dos.
// `from` and `through` ("YYYY-MM-DD", local, both included) are a stretch they asked about ("what's in January"), shown the same way.
// With nothing in the look-ahead, it's a quiet list, and `quiet` says what it said (see migrations/0028_quiet_list.sql).
// `failed` names inputs whose pull failed (see PullFailed), so the list ends with a note to check them.
// `listIds` is the list's numbering, item 1 first, for the caller to save once it's sent (see numbers.ts).
// `preview` builds the daily list as the settings page shows it: opener, cap and classes like the real one, never a tip.
export async function buildDigest(
  db: D1Database,
  user: store.User,
  now: Date,
  {
    withTip = false,
    days = user.lookAheadDays as number | "all",
    date,
    from,
    through,
    failed = [],
    preview = false,
  }: { withTip?: boolean; days?: number | "all"; date?: string; from?: string; through?: string; failed?: string[]; preview?: boolean } = {},
): Promise<Digest> {
  if (from && through) {
    const inSpan = await eventsInSpan(db, user, now, from, through);
    return { body: spanText(inSpan, from, through, user.timeZone, now), listIds: inSpan.map((event) => event.id) };
  }
  if (date) {
    const onDay = await eventsOnDay(db, user, now, date);
    return { body: dayText(onDay, localToUtc(`${date}T00:00`, user.timeZone), user.timeZone), listIds: onDay.map((event) => event.id) };
  }
  // A weekly or monthly event shows each time it falls in the look-ahead ("gym every mon and wed" shows twice), though
  // only its next time is saved. Past the look-ahead only its next time shows, so a long range doesn't list a weekly
  // class 50 times.
  const until = new Date(now.getTime() + (days === "all" ? 3660 : days) * DAY);
  const repeatsUntil = new Date(Math.min(until.getTime(), now.getTime() + user.lookAheadDays * DAY));
  const upcoming = await upcomingEvents(db, user, now, until, repeatsUntil);
  const todos = await store.listTodos(db, user.id);
  // The daily list opens with the user's greeting (roadmap step 9); a reply to "what's coming up" doesn't.
  const hello = withTip || preview || failed.length ? opener(user) : undefined;
  // Only the daily list stops at their max items and follows their show-class setting; a reply shows everything.
  // 0 items is no limit.
  const maxItems = (user.maxItems ?? DEFAULT_MAX_ITEMS) || null;
  const showClass = user.showClass ?? DEFAULT_SHOW_CLASS;
  // The daily list opens with any exam in the next 7 days, even one past the look-ahead or the cap (decided 2026-11-04).
  const soon = !hello || (!upcoming.length && !todos.length)
    ? []
    : days !== "all" && days <= EXAM_DAYS
      ? await upcomingEvents(db, user, now, new Date(now.getTime() + (EXAM_DAYS + 1) * DAY), repeatsUntil)
      : upcoming;
  const daily = hello ? { maxItems, showClass, headsUp: examHeadsUp(soon, now, user.timeZone, showClass) } : {};
  const listIds = listedIds(upcoming, todos, hello ? maxItems : null);
  // `failed` names inputs whose pull didn't answer: the list can't claim all clear, and ends with a note instead of a tip.
  if (failed.length) return { listIds, body: pullFailedText(failed, upcoming.length || todos.length ? digestText({ upcoming, todos, timeZone: user.timeZone, days, now, hello, ...daily }) : undefined) };
  // A quiet list carries no tip: it may be the only text in days (decided 2026-10-29).
  if (!upcoming.length && !todos.length && days !== "all") {
    const later = await store.listEvents(db, user.id, until, undefined, { limit: 50 });
    const next = later.find((event) => event.repeat !== "daily" && !event.done);
    const body = quietText(next, days, user.timeZone, withTip, hello);
    return { body, listIds, parts: { opener: body, items: [], todos: [], more: "" }, quiet: next ? `next:${next.id}:${next.dateTime}` : "clear" };
  }
  // Nothing dated in the look-ahead but to-dos: the list still names what's next, as an empty one does (2026-11-10,
  // after a tester with one to-do wasn't told about a seminar 7 days out).
  const next = !upcoming.length && days !== "all" ? (await store.listEvents(db, user.id, until, undefined, { limit: 50 })).find((event) => event.repeat !== "daily" && !event.done) : undefined;
  const parts = digestParts({ upcoming, todos, timeZone: user.timeZone, days, now, hello, next, ...daily });
  if (preview) return { body: partsText(parts), listIds, parts };
  const body = partsText(parts);
  // A tip names only items the list shows, not ones past the cap, and no class when classes are off.
  const fits = maxItems === null ? upcoming : upcoming.slice(0, maxItems);
  const shown = {
    upcoming: showClass ? fits : fits.map((event) => ({ ...event, course: null })),
    todos: maxItems === null ? todos : todos.slice(0, Math.max(0, maxItems - upcoming.length)),
  };
  const known = [...user.featuresUsed, ...user.tipsShown];
  // Moved students' tips are held, except the name tip, once (Mr. Levine, 2026-11-06, after 307 of them were greeted by
  // their legal name since move day): on their next list with items, past the weekly limit. The settings tip reaches
  // them too, at its moment, within the weekly limit (Mr. Levine, 2026-11-10): their caps and hidden classes came from
  // legacy, maybe years ago.
  const capped = maxItems !== null && upcoming.length + todos.length > maxItems;
  const heldSettings = user.tipsHeld && known.includes("name") && !known.includes("settings") && capped;
  // So does the invite tip (referral slice 3): partner-school students are who referrals are for first.
  const heldInvite = user.tipsHeld && known.includes("name") && !known.includes("invite");
  // A user's recent history is read only when a tip could show today: at most once a week, and for held tips only the
  // settings and invite tips'.
  const tipNow = withTip && (!user.tipsHeld || heldSettings || heldInvite) && tipDue(user.lastTipAt, now);
  const history = tipNow ? await store.tipHistory(db, user.id, new Date(now.getTime() - HISTORY_DAYS * DAY)) : undefined;
  const settingsText = heldSettings && history ? settingsTip({ upcoming: shown.upcoming, capped, history, maxItems }) : null;
  const inviteText = heldInvite && history ? inviteTip(history) : null;
  const tip = withTip && user.tipsHeld && !known.includes("name")
    ? { feature: "name" as const, text: NAME_TIP }
    : user.tipsHeld
      ? (settingsText && { feature: "settings" as const, text: settingsText }) || (inviteText && { feature: "invite" as const, text: inviteText })
      : tipNow
        ? pickTip({ ...shown, known, now, timeZone: user.timeZone, sendTime: user.sendTime, lastTipAt: user.lastTipAt, history, maxItems, capped })
        : null;
  return tip ? { body: `${body}\n\n${tip.text}`, listIds, tip: tip.feature } : { body, listIds };
}

// The reply to MORE (Mr. Levine, 2026-11-20): what the last list left off. The whole list as of now, in the daily
// list's order and with its class setting, minus what the last list showed (users.listIds, matched one for one, since a
// weekly repeat can show twice under one ID). `listIds` is the last list and this reply together, in reading order, so
// a second MORE has nothing left and "done 7" counts on from the list; `left` is how many this reply shows.
export async function moreDigest(db: D1Database, user: store.User, now: Date): Promise<{ body: string; listIds: string[]; left: number }> {
  const days = user.lookAheadDays;
  const until = new Date(now.getTime() + days * DAY);
  const showClass = user.showClass ?? DEFAULT_SHOW_CLASS;
  const upcoming = (await upcomingEvents(db, user, now, until, until)).map((event) => (showClass ? event : { ...event, course: null }));
  const todos = await store.listTodos(db, user.id);
  const shown = [...user.listIds];
  const unseen = (event: store.StoredEvent) => {
    const at = shown.indexOf(event.id);
    if (at === -1) return true;
    shown.splice(at, 1);
    return false;
  };
  const restUpcoming = upcoming.filter(unseen), restTodos = todos.filter(unseen);
  return {
    body: moreText(restUpcoming, restTodos, user.timeZone, now, days),
    listIds: [...user.listIds, ...[...restUpcoming, ...restTodos].map((event) => event.id)],
    left: restUpcoming.length + restTodos.length,
  };
}

// What's on one local day ("YYYY-MM-DD") from now on, in order, repeats included, habits and done items left out.
export async function eventsOnDay(db: D1Database, user: store.User, now: Date, date: string): Promise<store.StoredEvent[]> {
  const end = localToUtc(`${new Date(Date.parse(date) + DAY).toISOString().slice(0, 10)}T00:00`, user.timeZone);
  return (await upcomingEvents(db, user, now, end, end)).filter((event) => localDate(new Date(event.dateTime!), user.timeZone) === date);
}

// What's on the local days `from` to `through` ("YYYY-MM-DD", both included) from now on, in order, habits and done
// items left out (#531). A repeat shows each time within the look-ahead, as the daily list shows it, and past it only
// its first time in the span, so a weekly class doesn't fill a stretch to March (Mr. Levine, 2026-12-13, #587).
export async function eventsInSpan(db: D1Database, user: store.User, now: Date, from: string, through: string): Promise<store.StoredEvent[]> {
  const end = localToUtc(`${new Date(Date.parse(through) + DAY).toISOString().slice(0, 10)}T00:00`, user.timeZone);
  const lookAhead = now.getTime() + user.lookAheadDays * DAY;
  const shown = new Set<string>();
  return (await upcomingEvents(db, user, now, end, end)).filter((event) => {
    const day = localDate(new Date(event.dateTime!), user.timeZone);
    if (day < from || day > through) return false;
    if (!event.repeat) return true;
    const first = !shown.has(event.id);
    shown.add(event.id);
    return first || Date.parse(event.dateTime!) < lookAhead;
  });
}

export interface Digest {
  body: string;
  listIds: string[];
  tip?: Feature;
  quiet?: string;
  parts?: DigestParts; // a preview's
}

// Dated events from now until `until`, in order, with each repeat's times until `repeatsUntil`. Habits have their own
// daily text, so they're left out and the list stays short. Done events never show (decided 2026-10-29).
async function upcomingEvents(db: D1Database, user: store.User, now: Date, until: Date, repeatsUntil: Date): Promise<store.StoredEvent[]> {
  const listed = (await store.listEvents(db, user.id, now, until))
    .filter((event) => event.repeat !== "daily")
    .flatMap((event) => (event.repeat ? occurrences(event, event.repeat, user.timeZone, repeatsUntil) : [event]))
    .sort((a, b) => sortKey(a, user.timeZone).localeCompare(sortKey(b, user.timeZone)));
  return listed.filter((event) => !event.done);
}

// By day, then all-day events first, then by time.
function sortKey(event: store.StoredEvent, timeZone: string): string {
  return `${localDate(new Date(event.dateTime!), timeZone)} ${event.allDay ? 0 : 1} ${event.dateTime}`;
}

// A repeating event's times from its saved next one until `until`. Only the first can have a reminder pending.
function occurrences(event: store.StoredEvent, repeat: string, timeZone: string, until: Date): store.StoredEvent[] {
  const times = [event];
  for (let next = new Date(event.dateTime!); ; ) {
    next = nextOccurrence(repeat, next, timeZone, next);
    if (next >= until) return times;
    times.push({ ...event, dateTime: next.toISOString(), remindAt: null });
  }
}

// A digest waiting to be sent: whose, and the nextSendAt it was due at.
export interface DueDigest {
  userId: string;
  dueAt: string; // UTC ISO
}

// A digest due this long ago and still unsent is queued again (its queue message was lost).
const STALE_MS = 30 * 60_000;

// Runs every minute: queues every due digest, however many share the minute, and gives new users their first time.
// `queue` hands digests to the queue that sends them (see sendQueuedDigest).
export async function queueDueDigests({
  db,
  queue,
  now,
}: {
  db: D1Database;
  queue: (digests: DueDigest[]) => Promise<void>;
  now: Date;
}): Promise<void> {
  for (const user of await store.listUnscheduledUsers(db)) await store.setNextSendAt(db, user.id, nextSendAt(user, now));
  const due = await store.claimDueDigests(db, now, new Date(now.getTime() - STALE_MS));
  if (due.length) await queue(due);
}

// Brings a user's events from an input up to date (like Canvas assignments) before their digest is built.
export type Pull = (db: D1Database, userId: string, now: Date) => Promise<void>;

// What a pull throws when its input didn't answer (an outage or an error, not a refused login). `source` names the input
// for the user's note, so core never names a company.
export class PullFailed extends Error {
  readonly source: string;
  constructor(source: string, message: string) {
    super(message);
    this.source = source;
  }
}

// Runs for each digest the queue hands over: sends it once, then schedules that user's next one.
// `outputs` maps an output name (e.g. "Bandwidth") to the output that sends through it. `pulls` run first.
// "retry" means a pull's input didn't answer and this isn't the `lastTry`, so the queue holds the digest and tries again.
export async function sendQueuedDigest({
  db,
  outputs,
  digest,
  now,
  pulls = [],
  unpaid,
  lastTry = true,
}: {
  db: D1Database;
  outputs: Record<string, Output>;
  digest: DueDigest;
  now: Date;
  pulls?: Pull[];
  unpaid?: Unpaid | null;
  lastTry?: boolean;
}): Promise<"retry" | void> {
  const user = await store.findUser(db, digest.userId);
  if (!user) return; // opted out, or gone, since it was queued
  // Already sent and rescheduled (this message came twice), so don't touch the new time.
  if (user.nextSendAt !== digest.dueAt) return;
  // No daily list until they subscribe (#1368). Its time still moves on, so the first one after that comes on time.
  if (unpaid && (await unpaid.is(user))) return store.setNextSendAt(db, user.id, nextSendAt(user, now));
  // A failed pull never costs the digest: it's tried again a few times, then the digest goes out with the events
  // already saved and a note, so no one trusts a list that may be missing something (decided 2026-10-30).
  const failed: string[] = [];
  for (const pull of pulls) {
    await pull(db, user.id, now).catch((error) => {
      console.error(`Pull for ${user.id} failed${lastTry ? "" : ", trying again"}: ${error instanceof Error ? error.message : String(error)}`);
      if (error instanceof PullFailed && !failed.includes(error.source)) failed.push(error.source);
    });
  }
  if (failed.length && !lastTry) return "retry";
  await sendDigest(db, outputs, user, new Date(digest.dueAt), now, failed);
  await store.setNextSendAt(db, user.id, nextSendAt(user, now));
}

async function sendDigest(db: D1Database, outputs: Record<string, Output>, user: store.User, dueAt: Date, now: Date, failed: string[]) {
  // The send log allows one digest per user per local date, even if this runs twice.
  const date = localDate(dueAt, user.timeZone);
  if (!(await store.claimSend(db, user.id, date))) return;

  let digest: Digest;
  let contact: { output: string; address: string } | undefined;
  try {
    digest = await buildDigest(db, user, now, failed.length ? { failed } : { withTip: true });
    contact = (await store.listContacts(db, user.id)).find((contact) => outputs[contact.output]);
  } catch (error) {
    // Nothing was sent, so the lock is let go and the queue's retry can send it (a lost digest otherwise).
    await once(() => store.releaseSend(db, user.id, date));
    throw error;
  }
  if (digest.quiet === "clear") {
    // "All clear" goes only to someone active right now, and it ends their active stretch (Mr. Levine, 2026-11-20, after
    // 105 people who never finished connecting Canvas got "All clear" as their first list). Nobody in the 8th house gets
    // one. Read fresh each time, so any sign of use since the last empty list means the next one goes out, even if it
    // says the same thing. A day with a habit or reminder text isn't empty: no "All clear", and they stay active.
    if (!(await store.activeNow(db, user.id))) return;
    const dayStart = localToUtc(`${date}T00:00`, user.timeZone);
    const dayEnd = localToUtc(`${new Date(Date.parse(date) + DAY).toISOString().slice(0, 10)}T00:00`, user.timeZone);
    if (await store.textsOnDay(db, user.id, dayStart, dayEnd)) return;
  } else if (digest.quiet && digest.quiet === user.quietKey) {
    // A "Next up" list goes out once, then not again until it would say something different (decided 2026-10-29).
    return;
  }
  // The digest itself, sent or not, goes in the user's thread.
  // Marked "items" or "empty", so the park's War Room can count lists with something on them after the wording is
  // cleared at 30 days (Mr. Levine, 2026-11-18). An empty one ends an active stretch (active.ts), so a failed pull's
  // list with nothing saved is "unknown" instead: an outage isn't the user's list running out.
  const actions = failed.length && !digest.listIds.length ? "unknown" : digest.quiet || !digest.listIds.length ? "empty" : "items";
  await sendText(db, contact && { output: outputs[contact.output], address: contact.address }, { userId: user.id, kind: "digest", body: digest.body, actions });
  await store.setListIds(db, user.id, digest.listIds);
  if ((digest.quiet ?? null) !== user.quietKey) await store.setQuietKey(db, user.id, digest.quiet ?? null);
  // A tip shows once, and starts the week before the next one. If this fails, the queue retries, and the lock stops a
  // second digest.
  if (digest.tip) {
    await store.addFeatures(db, user.id, "tipsShown", [digest.tip]);
    await store.setLastTipAt(db, user.id, now);
  }
}
