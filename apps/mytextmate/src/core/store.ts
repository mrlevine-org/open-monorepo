import type { UserChanges } from "./actions";
import type { DeliveryReport } from "./input";
import { tokenHash } from "./connect";
import { DEFAULT_LOOK_AHEAD_DAYS, DEFAULT_SEND_TIME, DEFAULT_SKIP_DAYS, DEFAULT_TIME_ZONE } from "./defaults";
import { plainLine } from "./plainText";
import { isBlockedCode } from "./blocked";
import { toLocal } from "./time";
import { ACTIVE, TEXTS_OFF } from "./active";
import { isInviteLink } from "./reactions";

// All database reads and writes live here, so the rest of the code never writes SQL.
// Every event query is scoped by userId, so one user can never touch another's events.

export interface User {
  id: string;
  sendTime: string;
  timeZone: string;
  lookAheadDays: number;
  skipDays: number[];
  muted: Muted;
  nextSendAt: string | null; // UTC ISO
  featuresUsed: string[]; // see tips.ts
  tipsShown: string[]; // features whose tip was sent
  quietKey: string | null; // what the last quiet list said (see migrations/0028_quiet_list.sql)
  greeting: string | null; // how daily lists open, "Hi" when null (see migrations/0029_greeting.sql)
  name: string | null;
  maxItems: number | null; // most items in a daily list: 0 for no limit, null for the default (see migrations/0030_max_items.sql)
  showClass: boolean | null; // a pulled item's class on the daily list, null for the default
  listIds: string[]; // the last list's events, item 1 first (see migrations/0032_list_ids.sql)
  tipsHeld: boolean; // no tips until a /reflect turns them on (see migrations/0033_tips_held.sql)
  pausedAt: string | null; // set by PAUSE, cleared by RESUME: no lists or reminders in between
  lastTipAt: string | null; // when their last tip went out, for the one-a-week cap (see migrations/0035_tips_by_moment.sql)
}

// What a user hid from their lists (decided 2026-10-29), shaped like legacy's skip lists so move day copies them across:
// Canvas course IDs, group IDs, planner item types (like "quiz") and single items. Hidden items never show, and the
// Canvas pull skips them. Legacy's single items are bare Canvas IDs (it matched plannable_id); ours are external IDs
// like "assignment:123", which can't mix up an assignment and a quiz that share a number.
export interface Muted {
  classes?: number[];
  groups?: number[];
  types?: string[];
  events?: (number | string)[];
}

export interface StoredEvent {
  id: string;
  title: string;
  dateTime: string | null; // UTC ISO, or null for a to-do
  remindAt: string | null; // UTC ISO of a reminder not sent yet, or null
  done: boolean;
  repeat: string | null; // a repeat rule (see repeats.ts), e.g. "daily" for a habit
  allDay?: boolean; // a date with no time: dateTime is 23:59 that day, and it's shown with no time
  course?: string | null; // a pulled item's class, e.g. "ENC1101"
  externalId?: string | null; // a pulled item's ID at its input, e.g. "assignment:123"; none for a texted event
  appointment?: boolean; // something they go to (dentist, class, meeting), marked when it's saved; never a pulled item
  createdAt?: string; // when it was saved (to-dos), for the done tip's moment
  type?: string | null; // what kind of thing it is, picked in the app, e.g. "Exam"
}

// A row holds only what the user chose: sendTime, timeZone, lookAheadDays and skipDays are null until they do, and are
// read with the defaults in defaults.ts filled in (see migrations/0031_defaults_in_code.sql).
interface UserRow extends Omit<User, "sendTime" | "timeZone" | "lookAheadDays" | "skipDays" | "muted" | "featuresUsed" | "tipsShown" | "showClass" | "listIds" | "tipsHeld"> {
  sendTime: string | null;
  timeZone: string | null;
  lookAheadDays: number | null;
  skipDays: string | null;
  muted: string;
  featuresUsed: string;
  tipsShown: string;
  showClass: number | null;
  listIds: string;
  tipsHeld: number;
}

const USER_COLUMNS =
  "users.id, users.sendTime, users.timeZone, users.lookAheadDays, users.skipDays, users.muted, users.nextSendAt, users.featuresUsed, users.tipsShown, users.quietKey, users.greeting, users.name, users.maxItems, users.showClass, users.listIds, users.tipsHeld, users.pausedAt, users.lastTipAt";

function toUser(row: UserRow): User {
  return {
    ...row,
    sendTime: row.sendTime ?? DEFAULT_SEND_TIME,
    timeZone: row.timeZone ?? DEFAULT_TIME_ZONE,
    lookAheadDays: row.lookAheadDays ?? DEFAULT_LOOK_AHEAD_DAYS,
    skipDays: row.skipDays === null ? DEFAULT_SKIP_DAYS : JSON.parse(row.skipDays),
    muted: JSON.parse(row.muted),
    featuresUsed: JSON.parse(row.featuresUsed),
    tipsShown: JSON.parse(row.tipsShown),
    listIds: JSON.parse(row.listIds),
    tipsHeld: !!row.tipsHeld,
    showClass: row.showClass === null ? null : !!row.showClass,
  };
}

// Finds the user behind a contact, creating a new user with default preferences on first contact.
export async function findOrCreateUser(
  db: D1Database,
  output: string,
  address: string,
): Promise<{ user: User; isNew: boolean }> {
  const find = () =>
    db
      .prepare(
        `SELECT ${USER_COLUMNS} FROM users JOIN contacts ON contacts.userId = users.id WHERE contacts.output = ? AND contacts.address = ?`,
      )
      .bind(output, address)
      .first<UserRow>();

  const existing = await find();
  // Someone imported from legacy who has never had a text from us is new here too, and gets the welcome (re-engagement
  // slice 1).
  if (existing) {
    const imported = await db
      .prepare("SELECT 1 FROM users AS u WHERE u.id = ? AND u.importedAt IS NOT NULL AND NOT EXISTS (SELECT 1 FROM messages AS m WHERE m.userId = u.id)")
      .bind(existing.id)
      .first();
    return { user: toUser(existing), isNew: !!imported };
  }

  const id = crypto.randomUUID();
  // A number that opted out before its old account was deleted starts opted out again (see deleteInactiveUsers).
  await db.batch([
    db
      .prepare("INSERT INTO users (id, optedOut) VALUES (?1, EXISTS (SELECT 1 FROM optOuts WHERE output = ?2 AND address = ?3))")
      .bind(id, output, address),
    db.prepare("INSERT INTO contacts (userId, output, address) VALUES (?, ?, ?)").bind(id, output, address),
    db.prepare("DELETE FROM optOuts WHERE output = ? AND address = ?").bind(output, address),
  ]);
  return { user: toUser((await find())!), isNew: true };
}

export async function updateUser(db: D1Database, userId: string, changes: UserChanges) {
  const values: Record<string, string | number | null> = {
    ...(changes.sendTime !== undefined && { sendTime: changes.sendTime }),
    ...(changes.timeZone !== undefined && { timeZone: changes.timeZone }),
    ...(changes.lookAheadDays !== undefined && { lookAheadDays: changes.lookAheadDays }),
    ...(changes.skipDays !== undefined && { skipDays: JSON.stringify(changes.skipDays) }),
    ...(changes.greeting !== undefined && { greeting: plainLine(changes.greeting, null) }),
    ...(changes.name !== undefined && { name: plainLine(changes.name, null) }),
    ...(changes.maxItems !== undefined && { maxItems: changes.maxItems }),
    ...(changes.showClass !== undefined && { showClass: changes.showClass ? 1 : 0 }),
  };
  const columns = Object.keys(values); // only known column names, never user text
  if (!columns.length) return;
  await db
    .prepare(`UPDATE users SET ${columns.map((column) => `${column} = ?`).join(", ")} WHERE id = ?`)
    .bind(...Object.values(values), userId)
    .run();
}

// Adds features the user used, or whose tip was sent, so those tips never show (see tips.ts).
export async function addFeatures(db: D1Database, userId: string, list: "featuresUsed" | "tipsShown", features: string[]) {
  await db
    .prepare(
      `UPDATE users SET ${list} = (SELECT json_group_array(value) FROM (SELECT value FROM json_each(${list}) UNION SELECT value FROM json_each(?)))
      WHERE id = ?`,
    )
    .bind(JSON.stringify(features), userId)
    .run();
}

// Events from `from` onward, soonest first. `pulledUntil` leaves out pulled events (Canvas items) from then on, so
// the AI isn't shown a whole term of assignments (decided 2026-10-28). The limit only stops a runaway: a full Canvas
// pull can hold thousands of items, and a list too long for a text is cut where it's sent.
export async function listEvents(
  db: D1Database,
  userId: string,
  from: Date,
  until?: Date,
  { pulledUntil, limit = 5000 }: { pulledUntil?: Date; limit?: number } = {},
): Promise<StoredEvent[]> {
  const { results } = await db
    .prepare(
      `SELECT id, title, dateTime, done, repeat, allDay, course, externalId, appointment, type, CASE WHEN remindedAt IS NULL THEN remindAt END AS remindAt FROM events
      WHERE userId = ? AND dateTime >= ? AND dateTime < ? AND (externalId IS NULL OR dateTime < ?) AND hidden = 0 ORDER BY dateTime LIMIT ?`,
    )
    .bind(userId, from.toISOString(), (until ?? new Date("9999-01-01")).toISOString(), (pulledUntil ?? new Date("9999-01-01")).toISOString(), limit)
    .all<Omit<StoredEvent, "done" | "allDay" | "appointment"> & { done: number; allDay: number; appointment: number }>();
  return results.map((row) => ({ ...row, done: row.done === 1, allDay: row.allDay === 1, appointment: row.appointment === 1 }));
}

// Unfinished to-dos (events with no date), oldest first.
export async function listTodos(db: D1Database, userId: string): Promise<StoredEvent[]> {
  const { results } = await db
    .prepare(
      "SELECT id, title, dateTime, done, repeat, course, createdAt, type, CASE WHEN remindedAt IS NULL THEN remindAt END AS remindAt FROM events WHERE userId = ? AND dateTime IS NULL AND done = 0 AND hidden = 0 ORDER BY createdAt LIMIT 50",
    )
    .bind(userId)
    .all<Omit<StoredEvent, "done"> & { done: number }>();
  return results.map((row) => ({ ...row, done: false }));
}

// A saved title with nothing plain left in it, like an emoji alone (see plainText.ts).
const UNTITLED = "Untitled";

// A null dateTime makes a to-do. remindAt, if set, texts a reminder at that time.
export async function createEvent(
  db: D1Database,
  userId: string,
  event: { title: string; dateTime: Date | null; remindAt: Date | null; repeat: string | null; input: string; allDay?: boolean; appointment?: boolean },
) {
  await db
    .prepare("INSERT INTO events (id, userId, title, dateTime, remindAt, repeat, input, allDay, appointment) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(
      crypto.randomUUID(),
      userId,
      plainLine(event.title, UNTITLED),
      event.dateTime?.toISOString() ?? null,
      event.remindAt?.toISOString() ?? null,
      event.repeat,
      event.input,
      event.allDay ? 1 : 0,
      event.appointment ? 1 : 0,
    )
    .run();
}

// One event of the user's, hidden or done too, or null. Its reminder is as saved, sent or not.
export async function findEvent(db: D1Database, userId: string, eventId: string): Promise<(StoredEvent & { hidden: boolean; remindedAt: string | null }) | null> {
  const row = await db
    .prepare("SELECT id, title, dateTime, remindAt, remindedAt, done, repeat, allDay, course, externalId, appointment, type, hidden FROM events WHERE id = ? AND userId = ?")
    .bind(eventId, userId)
    .first<Omit<StoredEvent, "done" | "allDay" | "appointment"> & { remindedAt: string | null; done: number; allDay: number; appointment: number; hidden: number }>();
  return row && { ...row, done: row.done === 1, allDay: row.allDay === 1, appointment: row.appointment === 1, hidden: row.hidden === 1 };
}

// Saves one of the user's own events as the app shows it, new or changed. The app makes a new one's ID, so a save sent
// twice adds it once. A changed reminder goes out again. False when it's not theirs to change, or they have `max` already.
export async function saveOwnEvent(
  db: D1Database,
  userId: string,
  event: { id: string; title: string; dateTime: Date | null; remindAt: Date | null; allDay: boolean; appointment: boolean; type: string | null; course: string | null },
  max: number,
): Promise<boolean> {
  const { meta } = await db
    .prepare(
      `INSERT INTO events (id, userId, title, dateTime, remindAt, input, allDay, appointment, type, course)
        SELECT ?1, ?2, ?3, ?4, ?5, 'app', ?6, ?7, ?8, ?9
        WHERE EXISTS (SELECT 1 FROM events WHERE id = ?1) OR (SELECT COUNT(*) FROM events WHERE userId = ?2 AND externalId IS NULL) < ?10
      ON CONFLICT (id) DO UPDATE SET title = excluded.title, dateTime = excluded.dateTime, remindAt = excluded.remindAt,
        remindedAt = CASE WHEN events.remindAt IS excluded.remindAt THEN events.remindedAt END,
        allDay = excluded.allDay, appointment = excluded.appointment, type = excluded.type, course = excluded.course
      WHERE events.userId = excluded.userId AND events.externalId IS NULL`,
    )
    .bind(
      event.id,
      userId,
      plainLine(event.title, UNTITLED),
      event.dateTime?.toISOString() ?? null,
      event.remindAt?.toISOString() ?? null,
      event.allDay ? 1 : 0,
      event.appointment ? 1 : 0,
      event.type,
      plainLine(event.course, null),
      max,
    )
    .run();
  return meta.changes > 0;
}

// Checks an event off in the app, or back on. False when nothing changed. Unlike by text, the user's own event stays
// until the night (deleteDoneEvents), so a wrong tap can be undone.
export async function setDone(db: D1Database, userId: string, eventId: string, done: boolean): Promise<boolean> {
  const { meta } = await db.prepare("UPDATE events SET done = ?1 WHERE id = ?2 AND userId = ?3 AND done != ?1").bind(done ? 1 : 0, eventId, userId).run();
  return meta.changes > 0;
}

// The users' own events checked off in the app. A pulled one stays done until it passes, or the next pull brings it back.
export async function deleteDoneEvents(db: D1Database) {
  await db.prepare("DELETE FROM events WHERE done = 1 AND externalId IS NULL AND repeat IS NULL").run();
}

// A new remindAt schedules a fresh reminder, even if an earlier one was already sent. A null remindAt removes it.
export async function updateEvent(
  db: D1Database,
  userId: string,
  eventId: string,
  changes: { title?: string; dateTime?: Date; done?: boolean; remindAt?: Date | null; allDay?: boolean },
) {
  const changesReminder = changes.remindAt === undefined ? 0 : 1;
  await db
    .prepare(
      `UPDATE events SET title = COALESCE(?, title), dateTime = COALESCE(?, dateTime), done = COALESCE(?, done), allDay = COALESCE(?, allDay),
        remindAt = CASE WHEN ? THEN ? ELSE remindAt END, remindedAt = CASE WHEN ? THEN NULL ELSE remindedAt END
      WHERE id = ? AND userId = ?`,
    )
    .bind(
      changes.title === undefined ? null : plainLine(changes.title, UNTITLED),
      changes.dateTime?.toISOString() ?? null,
      changes.done === undefined ? null : changes.done ? 1 : 0,
      changes.allDay === undefined ? null : changes.allDay ? 1 : 0,
      changesReminder,
      changes.remindAt?.toISOString() ?? null,
      changesReminder,
      eventId,
      userId,
    )
    .run();
}

// Saves a repeat's rule, e.g. with one more day skipped (see repeats.ts).
export async function setRepeat(db: D1Database, userId: string, eventId: string, repeat: string) {
  await db.prepare("UPDATE events SET repeat = ? WHERE id = ? AND userId = ?").bind(repeat, eventId, userId).run();
}

// Moves a repeating event to its next time. One with a reminder gets a fresh one, just as early (a habit's is at the
// time itself); null means no reminder.
export async function rollRepeat(db: D1Database, eventId: string, next: Date, remindBeforeMs: number | null) {
  const remindAt = remindBeforeMs === null ? null : new Date(next.getTime() - remindBeforeMs).toISOString();
  await db
    .prepare("UPDATE events SET dateTime = ?, remindAt = ?, remindedAt = NULL WHERE id = ?")
    .bind(next.toISOString(), remindAt, eventId)
    .run();
}

// Repeating events whose time has passed with no reminder still to send (the reminder sender moves those). A daily
// habit's reminder is at its time, so the sender moves it, unless the reminder came early.
export async function listPastRepeats(
  db: D1Database,
  now: Date,
): Promise<{ id: string; dateTime: string; repeat: string; timeZone: string; remindAt: string | null }[]> {
  const { results } = await db
    .prepare(
      `SELECT events.id, events.dateTime, events.repeat, events.remindAt, COALESCE(users.timeZone, ?) AS timeZone FROM events JOIN users ON users.id = events.userId
      WHERE events.repeat IS NOT NULL AND events.dateTime <= ? AND (events.remindAt IS NULL OR events.remindedAt IS NOT NULL)
      LIMIT 100`,
    )
    .bind(DEFAULT_TIME_ZONE, now.toISOString())
    .all<{ id: string; dateTime: string; repeat: string; timeZone: string; remindAt: string | null }>();
  return results;
}

// A pulled event (a Canvas item) is marked done instead, or the next pull would bring it back (roadmap step 8, slice 5).
// Done and delete differ only in the reply, so both end here.
export async function deleteEvent(db: D1Database, userId: string, eventId: string) {
  await db.batch([
    db.prepare("UPDATE events SET done = 1 WHERE id = ? AND userId = ? AND externalId IS NOT NULL").bind(eventId, userId),
    db.prepare("DELETE FROM events WHERE id = ? AND userId = ? AND externalId IS NULL").bind(eventId, userId),
  ]);
}

// Saves what the user hid (decided 2026-10-29). Hiding a class or item type removes its pulled items right away (by the
// class's list name and the item type that starts an external ID, e.g. "quiz:12"), and a group's go with the next pull;
// showing one brings them back with the next pull. A single item keeps its row, flagged hidden, so "show club fair"
// and "what's hidden?" know its name.
export async function setMuted(
  db: D1Database,
  userId: string,
  muted: Muted,
  { courses = [], types = [], hideIds = [], showIds = [] }: { courses?: string[]; types?: string[]; hideIds?: string[]; showIds?: string[] } = {},
) {
  await db.batch([
    db.prepare("UPDATE users SET muted = ? WHERE id = ?").bind(JSON.stringify(muted), userId),
    db
      .prepare(
        `DELETE FROM events WHERE userId = ? AND externalId IS NOT NULL AND (course IN (SELECT value FROM json_each(?))
          OR substr(externalId, 1, instr(externalId, ':') - 1) IN (SELECT value FROM json_each(?)))`,
      )
      .bind(userId, JSON.stringify(courses), JSON.stringify(types)),
    db
      .prepare("UPDATE events SET hidden = 1 WHERE userId = ? AND externalId IS NOT NULL AND id IN (SELECT value FROM json_each(?))")
      .bind(userId, JSON.stringify(hideIds)),
    db.prepare("UPDATE events SET hidden = 0 WHERE userId = ? AND id IN (SELECT value FROM json_each(?))").bind(userId, JSON.stringify(showIds)),
  ]);
}

// The user's hidden pulled items still ahead, soonest first.
export async function listHiddenEvents(db: D1Database, userId: string, now: Date): Promise<StoredEvent[]> {
  const { results } = await db
    .prepare(
      "SELECT id, title, dateTime, done, repeat, allDay, course, externalId, NULL AS remindAt FROM events WHERE userId = ? AND hidden = 1 AND dateTime >= ? ORDER BY dateTime LIMIT 200",
    )
    .bind(userId, now.toISOString())
    .all<Omit<StoredEvent, "done" | "allDay"> & { done: number; allDay: number }>();
  return results.map((row) => ({ ...row, done: row.done === 1, allDay: row.allDay === 1 }));
}

// Deletes every one-time event whose time has passed, once its reminder (if any) has gone out or been skipped.
// Repeating events move to their next time instead, and to-dos have no time.
// A Canvas item that's done when its time passes is a deadline met (the admin park's Help floor), counted as it goes,
// in all and by Eastern day ("deadlinesMet:2026-11-12"), for the park's trend.
export async function deletePastEvents(db: D1Database, now: Date) {
  const past = "repeat IS NULL AND dateTime <= ?1 AND (remindAt IS NULL OR remindedAt IS NOT NULL)";
  const count = (name: string) =>
    db
      .prepare(
        `INSERT INTO tallies (name, value, updatedAt) SELECT ?2, COUNT(*), ?1 FROM events WHERE ${past} AND done = 1 AND hidden = 0 AND externalId IS NOT NULL
        ON CONFLICT (name) DO UPDATE SET value = value + excluded.value, updatedAt = excluded.updatedAt`,
      )
      .bind(now.toISOString(), name);
  await db.batch([
    count("deadlinesMet"),
    count(`deadlinesMet:${easternDate(now)}`),
    db.prepare(`DELETE FROM events WHERE ${past}`).bind(now.toISOString()),
  ]);
}

// A texted item done before its time (one-time, or a weekly or monthly repeat, not a daily habit) is a deadline met too.
// `by` is -1 when it's checked back on in the app.
export async function countDeadlineMet(db: D1Database, now: Date, by: 1 | -1 = 1) {
  const count = (name: string) =>
    db
      .prepare(
        `INSERT INTO tallies (name, value, updatedAt) VALUES (?2, ?3, ?1)
        ON CONFLICT (name) DO UPDATE SET value = value + excluded.value, updatedAt = excluded.updatedAt`,
      )
      .bind(now.toISOString(), name, by);
  await db.batch([count("deadlinesMet"), count(`deadlinesMet:${easternDate(now)}`)]);
}

const easternDate = (now: Date) => toLocal(now, "America/New_York").toISOString().slice(0, 10);

export async function createFeedback(db: D1Database, userId: string, body: string) {
  await db
    .prepare("INSERT INTO feedback (id, userId, body) VALUES (?, ?, ?)")
    .bind(crypto.randomUUID(), userId, body)
    .run();
}

// --- Messages: every text in and out, one row each ---

export interface MessageRow {
  userId: string;
  direction: "in" | "out";
  kind: "text" | "reply" | "digest" | "reminder" | "habit" | "notice" | "note" | "invite" | "settings"; // notice: on its own, like "Canvas is connected"; note: written by hand (npm run text); invite: the win-back invite (npm run invite); settings: in, saved on the settings page (see settings.ts)
  channel: string; // the input or output, e.g. "Bandwidth"
  body?: string;
  actions?: string; // in: Action types (plus "alreadySaved"), a keyword, "chitChat", "howTo", "noWords" or "unsorted". Out: a digest's "items" or "empty".
  aiResponse?: string;
  replyTo?: string; // out: the text this replies to
  eventId?: string; // out: a reminder's or habit's event
  messageId?: string; // out: from the output, once sent
  status?: "sent" | "queued" | "gaveUp" | "failed"; // out only
  sentAt?: Date; // out: when it went out
  error?: string;
  receivedAt?: Date; // in: when the input first got it
  aiMs?: number; // in: how long the AI took to read it
  segments?: number; // in: how many parts it was billed as (out: saved later, from the delivery report)
  createdAt?: Date; // in: when the Worker got it, so the time spent handling it counts toward the wait (default: now)
}

// Saves one text in or out and returns its row ID.
export async function logMessage(db: D1Database, row: MessageRow): Promise<string> {
  const id = crypto.randomUUID();
  await db
    .prepare(
      `INSERT INTO messages (id, userId, direction, kind, channel, body, actions, aiResponse, replyTo, eventId, messageId, status, sentAt, error, receivedAt, aiMs, segments, createdAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')))`,
    )
    .bind(
      id,
      row.userId,
      row.direction,
      row.kind,
      row.channel,
      row.body ?? null,
      row.actions ?? null,
      row.aiResponse ?? null,
      row.replyTo ?? null,
      row.eventId ?? null,
      row.messageId ?? null,
      row.status ?? null,
      row.sentAt?.toISOString() ?? null,
      row.error ?? null,
      row.receivedAt?.toISOString() ?? null,
      row.aiMs ?? null,
      row.segments ?? null,
      row.createdAt?.toISOString() ?? null,
    )
    .run();
  return id;
}

// Fills in what was done with a text saved on arrival (see handleIncoming), which is then no longer pending.
export async function finishText(db: D1Database, id: string, text: { actions: string; error?: string; aiResponse?: string; aiMs?: number }) {
  await db.batch([
    db
      .prepare("UPDATE messages SET actions = ?, error = ?, aiResponse = ?, aiMs = ? WHERE id = ?")
      .bind(text.actions, text.error ?? null, text.aiResponse ?? null, text.aiMs ?? null, id),
    db.prepare("DELETE FROM pendingTexts WHERE id = ?").bind(id),
  ]);
}

// --- Pending texts: texts in not handled yet (see pending.ts) ---

// Whether a text with the input's own ID is already saved: a queue can hand the same text over twice.
export async function hasText(db: D1Database, messageId: string): Promise<boolean> {
  return !!(await db.prepare("SELECT 1 FROM messages WHERE messageId = ? AND direction = 'in'").bind(messageId).first());
}

export async function addPendingText(db: D1Database, text: { id: string; address: string; isNew: boolean; at: Date }) {
  await db.prepare("INSERT INTO pendingTexts (id, address, isNew, tryAt) VALUES (?, ?, ?, ?)").bind(text.id, text.address, text.isNew ? 1 : 0, text.at.toISOString()).run();
}

// The AI answered and changes are about to begin, so this text is never run again.
export async function markApplying(db: D1Database, id: string) {
  await db.prepare("UPDATE pendingTexts SET applying = 1 WHERE id = ?").bind(id).run();
}

export interface PendingText {
  id: string;
  userId: string;
  input: string;
  address: string;
  body: string;
  isNew: boolean;
  createdAt: Date;
  tryAt: Date;
  applying: boolean;
  notedAt: Date | null;
  timeZone: string | null;
}

export async function listPendingTexts(db: D1Database, id?: string): Promise<PendingText[]> {
  const { results } = await db
    .prepare(
      `SELECT p.id, m.userId, m.channel AS input, p.address, m.body, p.isNew, m.createdAt, p.tryAt, p.applying, p.notedAt, u.timeZone
       FROM pendingTexts AS p JOIN messages AS m ON m.id = p.id JOIN users AS u ON u.id = m.userId
       WHERE ?1 IS NULL OR p.id = ?1 ORDER BY m.createdAt`,
    )
    .bind(id ?? null)
    .all<Record<string, string | number | null>>();
  return results.map((row) => ({
    id: row.id as string,
    userId: row.userId as string,
    input: row.input as string,
    address: row.address as string,
    body: (row.body as string) ?? "",
    isNew: row.isNew === 1,
    createdAt: new Date(row.createdAt as string),
    tryAt: new Date(row.tryAt as string),
    applying: row.applying === 1,
    notedAt: row.notedAt ? new Date(row.notedAt as string) : null,
    timeZone: row.timeZone as string | null,
  }));
}

// Starts another try, unless one started since `seen` (two sweeps never take the same text). Returns whether it's ours.
export async function claimPendingText(db: D1Database, id: string, seen: Date, now: Date): Promise<boolean> {
  const result = await db.prepare("UPDATE pendingTexts SET tryAt = ? WHERE id = ? AND tryAt = ? AND applying = 0").bind(now.toISOString(), id, seen.toISOString()).run();
  return result.meta.changes === 1;
}

// A try that ended early (the AI didn't answer) frees the text for the next sweep, instead of waiting out its 5 minutes.
export async function releasePendingText(db: D1Database, id: string) {
  await db.prepare("UPDATE pendingTexts SET tryAt = '2000-01-01T00:00:00.000Z' WHERE id = ? AND applying = 0").bind(id).run();
}

export async function notePendingText(db: D1Database, id: string, now: Date) {
  await db.prepare("UPDATE pendingTexts SET notedAt = ? WHERE id = ?").bind(now.toISOString(), id).run();
}

// The user's last text since `since` and the reply they got, so a follow-up like "6am" has context.
export async function findLastMessage(db: D1Database, userId: string, since: Date): Promise<{ body: string; reply: string } | null> {
  return db
    .prepare(
      `SELECT text.body, reply.body AS reply FROM messages AS text JOIN messages AS reply ON reply.replyTo = text.id
      WHERE text.userId = ? AND text.direction = 'in' AND text.createdAt >= ? AND text.body IS NOT NULL AND reply.body IS NOT NULL
      ORDER BY text.createdAt DESC LIMIT 1`,
    )
    .bind(userId, since.toISOString())
    .first<{ body: string; reply: string }>();
}

// Whether they texted an invite link since `since`, saved as an auto-reply (#738).
export async function sentInviteLinkSince(db: D1Database, userId: string, since: Date): Promise<boolean> {
  const { results } = await db
    .prepare("SELECT body FROM messages WHERE userId = ? AND direction = 'in' AND actions = 'autoReply' AND createdAt >= ?")
    .bind(userId, since.toISOString())
    .all<{ body: string }>();
  return results.some((row) => isInviteLink(row.body ?? ""));
}

// The body of the last text we sent them since `since`, of any kind (a reply, the "Canvas is connected!" notice), or
// null. A bare "7am" right after one that offers a list time means the list (reflect 2026-11-23).
// Whether a list, reminder or reply MyTextMate sent this person since `since` held every word of `title`, so it named
// something they had, which may have passed since (#598). Wins and "Nothing called ..." replies don't count: they
// only repeat the name the person gave.
export async function sentNaming(db: D1Database, userId: string, title: string, since: Date): Promise<boolean> {
  const words = title.toLowerCase().match(/[a-z0-9']+/g) ?? [];
  if (!words.length) return false;
  const row = await db
    .prepare(
      `SELECT 1 FROM messages WHERE userId = ? AND direction = 'out' AND createdAt >= ? AND body IS NOT NULL
      AND body NOT LIKE 'Nice, %' AND body NOT LIKE 'Nothing called %' AND body NOT LIKE 'Which one?%' AND ${words.map(() => "lower(body) LIKE ?").join(" AND ")} LIMIT 1`,
    )
    .bind(userId, since.toISOString(), ...words.map((word) => `%${word}%`))
    .first();
  return !!row;
}

export async function lastOutBodySince(db: D1Database, userId: string, since: Date): Promise<string | null> {
  const row = await db
    .prepare("SELECT body FROM messages WHERE userId = ? AND direction = 'out' AND createdAt >= ? AND body IS NOT NULL ORDER BY createdAt DESC LIMIT 1")
    .bind(userId, since.toISOString())
    .first<{ body: string }>();
  return row?.body ?? null;
}

// --- Daily digest ---

// New users, who get their first nextSendAt from the scheduler. Opted-out users wait until they text START. A legacy
// account imported quietly waits until MyTextMate has texted them or they've texted in (re-engagement slice 1): until
// then their list would only be the quiet one, built and dropped every day (4,869 of them at 5 AM, beside our partner school's lists).
export async function listUnscheduledUsers(db: D1Database): Promise<User[]> {
  const { results } = await db
    .prepare(
      `SELECT ${USER_COLUMNS} FROM users WHERE optedOut = 0 AND pausedAt IS NULL AND nextSendAt IS NULL AND source IS NOT '${GUEST}'
        AND (importedAt IS NULL OR EXISTS (SELECT 1 FROM messages AS m WHERE m.userId = users.id)) LIMIT 100`,
    )
    .all<UserRow>();
  return results.map(toUser);
}

// Claims every due digest in one query, however many there are, so each is queued once.
// One still unsent after `staleBefore` (its queue message was lost) is claimed again; the send log still stops a second text.
export async function claimDueDigests(db: D1Database, now: Date, staleBefore: Date): Promise<{ userId: string; dueAt: string }[]> {
  const { results } = await db
    .prepare(
      `UPDATE users SET queuedFor = nextSendAt
      WHERE optedOut = 0 AND pausedAt IS NULL AND source IS NOT '${GUEST}' AND nextSendAt <= ? AND (queuedFor IS NULL OR queuedFor <> nextSendAt OR nextSendAt <= ?)
      RETURNING id AS userId, nextSendAt AS dueAt`,
    )
    .bind(now.toISOString(), staleBefore.toISOString())
    .all<{ userId: string; dueAt: string }>();
  return results;
}

export async function findUser(db: D1Database, userId: string): Promise<User | null> {
  const row = await db.prepare(`SELECT ${USER_COLUMNS} FROM users WHERE id = ? AND optedOut = 0`).bind(userId).first<UserRow>();
  return row && toUser(row);
}

// Lets go of a claimed digest that wasn't sent, so a retry can claim it.
export async function releaseSend(db: D1Database, userId: string, date: string) {
  await db.prepare("DELETE FROM sendLog WHERE userId = ? AND date = ?").bind(userId, date).run();
}

// Paused gets no daily list until RESUME (#527); `at` is when, or null to resume.
export async function setPaused(db: D1Database, userId: string, at: Date | null) {
  await db.prepare("UPDATE users SET pausedAt = ? WHERE id = ?").bind(at?.toISOString() ?? null, userId).run();
}

export async function setOptedOut(db: D1Database, userId: string, optedOut: boolean) {
  await db.prepare("UPDATE users SET optedOut = ? WHERE id = ?").bind(optedOut ? 1 : 0, userId).run();
}

// Refused this many times in a row, a number gets no more texts (decided 2026-11-02).
const REFUSALS_TO_STOP = 3;

// Counts a refused text against its number, or starts the count over when one gets through. The third refusal in a
// row stops the number, with the last refusal as the reason.
export async function recordDelivery(db: D1Database, report: DeliveryReport) {
  // Its segment count, delivered or not, for the admin park's cost of this month.
  if (report.messageId && report.segments !== undefined) {
    await db.prepare("UPDATE messages SET segments = ? WHERE messageId = ?").bind(report.segments, report.messageId).run();
  }
  if (report.delivered) {
    await db.prepare("UPDATE contacts SET refusedInRow = 0 WHERE output = ? AND address = ? AND refusedInRow > 0").bind(report.output, report.address).run();
    return;
  }
  await db
    .prepare(
      `UPDATE contacts SET refusedInRow = refusedInRow + 1,
        stoppedAt = CASE WHEN refusedInRow + 1 >= ? AND stoppedAt IS NULL THEN strftime('%Y-%m-%dT%H:%M:%fZ', 'now') ELSE stoppedAt END,
        stoppedWhy = CASE WHEN refusedInRow + 1 >= ? AND stoppedAt IS NULL THEN ? ELSE stoppedWhy END
      WHERE output = ? AND address = ?`,
    )
    .bind(REFUSALS_TO_STOP, REFUSALS_TO_STOP, `refused ${REFUSALS_TO_STOP} times in a row: ${report.error ?? "no reason given"}`, report.output, report.address)
    .run();
  // The text itself keeps why, so the win-back invites can watch for carrier blocks (see winback.ts), and when the
  // report came.
  if (report.messageId) {
    await db
      .prepare("UPDATE messages SET deliveryError = ?, failedAt = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE messageId = ?")
      .bind(report.error ?? "no reason given", report.messageId)
      .run();
  }
}

// Why a number gets no texts, or null when it does.
export async function stoppedWhy(db: D1Database, output: string, address: string): Promise<string | null> {
  const row = await db.prepare("SELECT stoppedWhy FROM contacts WHERE output = ? AND address = ? AND stoppedAt IS NOT NULL").bind(output, address).first<{ stoppedWhy: string }>();
  return row ? row.stoppedWhy : null;
}

// A text from a stopped number shows it works again, so it gets texts again.
export async function startNumberOver(db: D1Database, output: string, address: string) {
  await db
    .prepare("UPDATE contacts SET refusedInRow = 0, stoppedAt = NULL, stoppedWhy = NULL WHERE output = ? AND address = ? AND (stoppedAt IS NOT NULL OR refusedInRow > 0)")
    .bind(output, address)
    .run();
}

export async function setLastTipAt(db: D1Database, userId: string, at: Date) {
  await db.prepare("UPDATE users SET lastTipAt = ? WHERE id = ?").bind(at.toISOString(), userId).run();
}

// What a user did lately that a tip's moment looks for (see tips.ts): the "Added:" replies they got (past events are
// deleted as they pass, so the replies are the record), when they asked for their list, and how many items they hid
// from each class. Replies keep their wording 30 days.
// A list that stopped at its cap, by its last line: '+3 more. Reply MORE to see them.' since 2026-11-20, 'Reply
// "what's coming up" to see them.' before.
const CAPPED_SQL = "body LIKE '%more. Reply % to see them.%'";

export interface TipHistory {
  addedReplies: { createdAt: string; body: string }[];
  listAsks: string[]; // UTC ISO times of texts that read their list
  hiddenByClass: Record<string, number>;
  cappedLists: number; // lists that stopped at their cap ("+3 more")
  lists: number; // lists sent
  canvas: boolean; // whether their Canvas connection works
}

export async function tipHistory(db: D1Database, userId: string, since: Date): Promise<TipHistory> {
  const [replies, asks, hidden, capped, lists, canvas] = await Promise.all([
    db
      .prepare("SELECT createdAt, body FROM messages WHERE userId = ? AND kind = 'reply' AND createdAt >= ? AND body LIKE '%Added: %' ORDER BY createdAt LIMIT 200")
      .bind(userId, since.toISOString())
      .all<{ createdAt: string; body: string }>(),
    db
      .prepare("SELECT createdAt FROM messages WHERE userId = ? AND direction = 'in' AND createdAt >= ? AND actions LIKE '%readEvents%' ORDER BY createdAt LIMIT 200")
      .bind(userId, since.toISOString())
      .all<{ createdAt: string }>(),
    db
      .prepare("SELECT course, COUNT(*) AS n FROM events WHERE userId = ? AND externalId IS NOT NULL AND hidden = 1 AND course IS NOT NULL GROUP BY course")
      .bind(userId)
      .all<{ course: string; n: number }>(),
    db
      .prepare(`SELECT COUNT(*) AS n FROM messages WHERE userId = ? AND kind = 'digest' AND createdAt >= ? AND ${CAPPED_SQL}`)
      .bind(userId, since.toISOString())
      .first<{ n: number }>(),
    db
      .prepare("SELECT COUNT(*) AS n FROM messages WHERE userId = ? AND kind = 'digest' AND status = 'sent' AND createdAt >= ?")
      .bind(userId, since.toISOString())
      .first<{ n: number }>(),
    db.prepare("SELECT 1 AS n FROM connections WHERE userId = ? AND input = 'canvas' AND brokenAt IS NULL").bind(userId).first<{ n: number }>(),
  ]);
  return {
    addedReplies: replies.results,
    listAsks: asks.results.map((row) => row.createdAt),
    hiddenByClass: Object.fromEntries(hidden.results.map((row) => [row.course, row.n])),
    cappedLists: capped?.n ?? 0,
    lists: lists?.n ?? 0,
    canvas: !!canvas,
  };
}

// Whether someone has nothing that could ever be on their list: no open item saved (any date, to-dos too, hidden ones
// left out) and no working Canvas connection (reflect 2026-11-16) or calendar.
export async function hasNothingToList(db: D1Database, userId: string): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT NOT EXISTS (SELECT 1 FROM events WHERE userId = ?1 AND done = 0 AND hidden = 0)
        AND NOT EXISTS (SELECT 1 FROM connections WHERE userId = ?1 AND input = 'canvas' AND brokenAt IS NULL)
        AND NOT EXISTS (SELECT 1 FROM calendars WHERE userId = ?1 AND brokenAt IS NULL) AS empty`,
    )
    .bind(userId)
    .first<{ empty: number }>();
  return !!row?.empty;
}

// Whether someone is active right now for the daily list (see active.ts): a sign of use since the last empty list that
// went out, and a number our texts can still reach. The contract term doesn't count here (TEXTS_OFF).
export async function activeNow(db: D1Database, userId: string): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT EXISTS (SELECT 1 FROM messages AS m WHERE m.userId = ?1 AND ${ACTIVE}
          AND m.createdAt > COALESCE((SELECT MAX(m.createdAt) FROM messages AS m WHERE m.userId = ?1 AND ${TEXTS_OFF}), ''))
        AND EXISTS (SELECT 1 FROM contacts WHERE userId = ?1 AND stoppedAt IS NULL) AS active`,
    )
    .bind(userId)
    .first<{ active: number }>();
  return !!row?.active;
}

// Whether a habit or reminder texts someone on the local day starting at `dayStart` (UTC) and ending at `dayEnd`: a timed
// daily habit texts every day, and a reminder set inside that day. Such a day isn't empty, so it gets no "All clear".
export async function textsOnDay(db: D1Database, userId: string, dayStart: Date, dayEnd: Date): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT 1 AS n FROM events WHERE userId = ?1 AND done = 0 AND hidden = 0
        AND ((repeat = 'daily' AND dateTime IS NOT NULL) OR (remindAt >= ?2 AND remindAt < ?3)) LIMIT 1`,
    )
    .bind(userId, dayStart.toISOString(), dayEnd.toISOString())
    .first<{ n: number }>();
  return !!row;
}


// Saves the numbering of the list a user just got, so "done 3" means its third item.
export async function setListIds(db: D1Database, userId: string, listIds: string[]) {
  await db.prepare("UPDATE users SET listIds = ? WHERE id = ?").bind(JSON.stringify(listIds), userId).run();
}

// The legal name and school email from a paying school's Canvas profile, for that school's usage report only: never
// texted, and kept apart from `name`, the one the student picked. A missing value keeps what was saved.
export async function setSchoolProfile(db: D1Database, userId: string, profile: { legalName: string | null; schoolEmail: string | null }) {
  await db
    .prepare("UPDATE users SET legalName = COALESCE(?, legalName), schoolEmail = COALESCE(?, schoolEmail) WHERE id = ?")
    .bind(profile.legalName, profile.schoolEmail, userId)
    .run();
}

export async function setQuietKey(db: D1Database, userId: string, quietKey: string | null) {
  await db.prepare("UPDATE users SET quietKey = ? WHERE id = ?").bind(quietKey, userId).run();
}

export async function setNextSendAt(db: D1Database, userId: string, nextSendAt: Date | null) {
  await db.prepare("UPDATE users SET nextSendAt = ? WHERE id = ?").bind(nextSendAt?.toISOString() ?? null, userId).run();
}

export async function listContacts(db: D1Database, userId: string): Promise<{ output: string; address: string }[]> {
  const { results } = await db
    .prepare("SELECT output, address FROM contacts WHERE userId = ?")
    .bind(userId)
    .all<{ output: string; address: string }>();
  return results;
}

// Claims the user's digest for a local date. False means it was already claimed, so don't send again.
export async function claimSend(db: D1Database, userId: string, date: string): Promise<boolean> {
  const { meta } = await db.prepare("INSERT OR IGNORE INTO sendLog (userId, date) VALUES (?, ?)").bind(userId, date).run();
  return meta.changes === 1;
}

// Whether the user's digest for this local date already went out (or is going out now).
export async function sentOn(db: D1Database, userId: string, date: string): Promise<boolean> {
  return !!(await db.prepare("SELECT 1 FROM sendLog WHERE userId = ? AND date = ?").bind(userId, date).first());
}

// --- Reminders ---

export interface DueReminder {
  eventId: string;
  userId: string;
  title: string;
  dateTime: string; // UTC ISO of the event, which an automatic reminder comes an hour before
  remindAt: string; // UTC ISO
  timeZone: string;
  repeat: string | null;
}

// Reminders whose time has passed and haven't gone out, for users who haven't texted STOP.
export async function listDueReminders(db: D1Database, now: Date): Promise<DueReminder[]> {
  const { results } = await db
    .prepare(
      `SELECT events.id AS eventId, events.userId, events.title, events.dateTime, events.remindAt, events.repeat,
        COALESCE(users.timeZone, ?) AS timeZone FROM events
        JOIN users ON users.id = events.userId
      WHERE events.remindedAt IS NULL AND events.remindAt <= ? AND events.done = 0 AND events.hidden = 0 AND users.optedOut = 0 AND users.source IS NOT '${GUEST}'
      LIMIT 100`,
    )
    .bind(DEFAULT_TIME_ZONE, now.toISOString())
    .all<DueReminder>();
  return results;
}

// Claims a reminder so it goes out once, even if this runs twice. False means it was already claimed.
export async function claimReminder(db: D1Database, eventId: string, now: Date): Promise<boolean> {
  const { meta } = await db
    .prepare("UPDATE events SET remindedAt = ? WHERE id = ? AND remindedAt IS NULL")
    .bind(now.toISOString(), eventId)
    .run();
  return meta.changes === 1;
}

// --- Retries: texts the output refused for now ---

export interface QueuedText {
  id: string;
  userId: string;
  channel: string;
  address: string | null; // the user's address for that output, if they still have one
  body: string | null;
  attempts: number;
  dueAt: string; // UTC ISO: when it was due to go out (its sendAfter, else when it was queued)
}

// Queued texts that are due, oldest first: one with a sendAfter still ahead waits (#765).
export async function listQueued(db: D1Database, now: Date): Promise<QueuedText[]> {
  const { results } = await db
    .prepare(
      `SELECT messages.id, messages.userId, messages.channel, contacts.address, messages.body, messages.attempts,
        COALESCE(messages.sendAfter, messages.createdAt) AS dueAt
      FROM messages LEFT JOIN contacts ON contacts.userId = messages.userId AND contacts.output = messages.channel
      WHERE messages.status = 'queued' AND (messages.sendAfter IS NULL OR messages.sendAfter <= ?)
      ORDER BY dueAt LIMIT 100`,
    )
    .bind(now.toISOString())
    .all<QueuedText>();
  return results;
}

// Claims one retry, marking it "sending" until recordRetry says how it went. False means another run already took it,
// so don't send again. A text that goes out but can't be saved as sent stays "sending", never queued, so it can't go
// out again every minute (found 2026-11-04; /reflect lists any left "sending" under Broke).
export async function claimRetry(db: D1Database, id: string, attempts: number): Promise<boolean> {
  const { meta } = await db
    .prepare("UPDATE messages SET attempts = attempts + 1, status = 'sending' WHERE id = ? AND attempts = ? AND status = 'queued'")
    .bind(id, attempts)
    .run();
  return meta.changes === 1;
}

// How a retry went. A sent text keeps its last refusal in `error`, so /reflect can count texts sent late.
export async function recordRetry(
  db: D1Database,
  id: string,
  result: { status: "sent"; messageId: string; sentAt: Date; body: string } | { status: "queued" | "gaveUp" | "failed"; error: string },
) {
  if (result.status === "sent") {
    await db
      .prepare("UPDATE messages SET status = 'sent', messageId = ?, sentAt = ?, body = ? WHERE id = ?")
      .bind(result.messageId, result.sentAt.toISOString(), result.body, id)
      .run();
  } else {
    await db.prepare("UPDATE messages SET status = ?, error = ? WHERE id = ?").bind(result.status, result.error, id).run();
  }
}

// --- Cleanup, hourly ---

// The tables that hold an account's data, children first (each row is tied to the account).
const USER_TABLES = ["events", "connections", "feedback", "leads", "links", "messages", "sendLog", "sessions", "calendars", "subscriptions", "contacts"];

// Accounts with no text in and no text sent since `before` (2 years ago), and created before it, are deleted with
// everything they hold (Security and Privacy Program, retention; security follow-up 3, 2026-11-05). An opted-out
// account's numbers are kept in optOuts, and nothing else. The clock starts at each account's first record here: the
// move brought no legacy activity dates (Mr. Levine, 2026-11-05). Up to `limit` a run; returns how many.
export async function deleteInactiveUsers(db: D1Database, before: Date, limit = 50): Promise<number> {
  const { results } = await db
    .prepare(
      `SELECT id FROM users AS u WHERE u.createdAt < ?1 AND NOT EXISTS (
        SELECT 1 FROM messages AS m WHERE m.userId = u.id AND m.createdAt >= ?1 AND (m.direction = 'in' OR m.status = 'sent')
      ) AND NOT EXISTS (SELECT 1 FROM subscriptions AS s WHERE s.userId = u.id AND s.status != 'ended') LIMIT ?2`,
    )
    .bind(before.toISOString(), limit)
    .all<{ id: string }>();
  for (const { id } of results) await deleteUser(db, id);
  return results.length;
}

// Deletes a person and everything they hold: after 2 years unused, or when they ask in the app. After STOP, only their
// number is kept, so it's never texted again.
export async function deleteUser(db: D1Database, userId: string) {
  await db.batch(
    [
      `INSERT OR IGNORE INTO optOuts (output, address) SELECT output, address FROM contacts
        WHERE userId = ?1 AND EXISTS (SELECT 1 FROM users WHERE id = ?1 AND optedOut = 1)`,
      "DELETE FROM codes WHERE address IN (SELECT address FROM contacts WHERE userId = ?1)",
      ...USER_TABLES.map((table) => `DELETE FROM ${table} WHERE userId = ?1`),
      "DELETE FROM users WHERE id = ?1",
    ].map((sql) => db.prepare(sql).bind(userId)),
  );
}

export interface SavedSubscription {
  customerId: string | null; // Stripe's
  subscriptionId: string | null;
  status: "active" | "pastDue" | "paused" | "ended";
}

// What says whether someone pays (see subscriptions.ts): when they joined, their school's Canvas, and their subscription.
export async function findSubscription(db: D1Database, userId: string): Promise<{ joined: string; source: string | null; domain: string | null; saved: SavedSubscription | null }> {
  const row = await db
    .prepare(
      `SELECT u.createdAt AS joined, u.source, c.domain, s.customerId, s.subscriptionId, s.status FROM users AS u
        LEFT JOIN connections AS c ON c.userId = u.id AND c.input = 'canvas'
        LEFT JOIN subscriptions AS s ON s.userId = u.id WHERE u.id = ?`,
    )
    .bind(userId)
    .first<{ joined: string; source: string | null; domain: string | null } & SavedSubscription>();
  if (!row) throw new Error("No such person");
  const { joined, source, domain, ...saved } = row;
  return { joined, source, domain, saved: saved.status ? saved : null };
}

// False when it isn't theirs to have: the account is gone, or it has another subscription that still runs.
export async function saveSubscription(db: D1Database, userId: string, saved: SavedSubscription, now: Date): Promise<boolean> {
  const { meta } = await db
    .prepare(
      `INSERT INTO subscriptions (userId, customerId, subscriptionId, status, updatedAt)
        SELECT id, ?2, ?3, ?4, ?5 FROM users WHERE id = ?1
        ON CONFLICT (userId) DO UPDATE SET customerId = ?2, subscriptionId = ?3, status = ?4, updatedAt = ?5
        WHERE subscriptions.subscriptionId = ?3 OR subscriptions.status = 'ended'`,
    )
    .bind(userId, saved.customerId, saved.subscriptionId, saved.status, now.toISOString())
    .run();
  return meta.changes > 0;
}

// Everyone who still pays after texting STOP.
export async function stoppedPayers(db: D1Database): Promise<({ userId: string } & SavedSubscription)[]> {
  const { results } = await db
    .prepare(
      `SELECT s.userId, s.customerId, s.subscriptionId, s.status FROM subscriptions AS s JOIN users AS u ON u.id = s.userId
        WHERE u.optedOut = 1 AND s.status <> 'ended' AND s.subscriptionId IS NOT NULL`,
    )
    .all<{ userId: string } & SavedSubscription>();
  return results;
}

// Wording older than 30 days is cleared (decided 2026-10-25). What happened stays: kind, status, errors, actions.
export async function clearOldWording(db: D1Database, before: Date) {
  await db
    .prepare("UPDATE messages SET body = NULL, aiResponse = NULL WHERE body IS NOT NULL AND createdAt < ?")
    .bind(before.toISOString())
    .run();
}

// The digest lock only matters for today, so a week back is plenty.
export async function deleteOldSendLocks(db: D1Database, beforeDate: string) {
  await db.prepare("DELETE FROM sendLog WHERE date < ?").bind(beforeDate).run();
}

// --- Invites (referral slice 1, see migrations/0042_invites.sql) ---

// Easy to read aloud and type: no 0/O or 1/I.
const CODE_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

// The user's own invite code, made the first time they ask.
export async function inviteCodeOf(db: D1Database, userId: string): Promise<string> {
  const saved = await db.prepare("SELECT inviteCode FROM users WHERE id = ?").bind(userId).first<{ inviteCode: string | null }>();
  if (saved?.inviteCode) return saved.inviteCode;
  for (;;) {
    const bytes = crypto.getRandomValues(new Uint8Array(4));
    const code = [...bytes].map((byte) => CODE_LETTERS[byte % CODE_LETTERS.length]).join("");
    // Never a code that reads as anything rude (see blocked.ts): another try instead.
    if (isBlockedCode(code)) continue;
    const { meta } = await db
      .prepare("UPDATE users SET inviteCode = ? WHERE id = ? AND inviteCode IS NULL AND NOT EXISTS (SELECT 1 FROM users WHERE inviteCode = ?)")
      .bind(code, userId, code)
      .run();
    if (meta.changes) return code;
    const again = await db.prepare("SELECT inviteCode FROM users WHERE id = ?").bind(userId).first<{ inviteCode: string | null }>();
    if (again?.inviteCode) return again.inviteCode;
  }
}

// Who owns an invite code, or null.
export async function inviterOf(db: D1Database, code: string): Promise<string | null> {
  const row = await db.prepare("SELECT id FROM users WHERE inviteCode = ?").bind(code.toUpperCase()).first<{ id: string }>();
  return row?.id ?? null;
}

export async function setInvitedBy(db: D1Database, userId: string, inviterId: string) {
  await db.prepare("UPDATE users SET invitedBy = ? WHERE id = ? AND invitedBy IS NULL").bind(inviterId, userId).run();
}

// One more visit to an invite page today, counted with no cookies.
export async function countInviteVisit(db: D1Database, code: string, now: Date) {
  await db
    .prepare("INSERT INTO inviteVisits (code, date, visits) VALUES (?, ?, 1) ON CONFLICT (code, date) DO UPDATE SET visits = visits + 1")
    .bind(code, now.toISOString().slice(0, 10))
    .run();
}

// One more person at a setup screen today, or paying, counted with nothing about who (#1369).
export const SETUP_STEPS = 7;
export const PAID_STEP = 8;
export async function countSetup(db: D1Database, step: number, now: Date) {
  await db
    .prepare("INSERT INTO setupCounts (date, step, people) VALUES (?, ?, 1) ON CONFLICT (date, step) DO UPDATE SET people = people + 1")
    .bind(now.toISOString().slice(0, 10), step)
    .run();
}

// One-time links (see connect.ts). Each is found by its token's hash, and only while it's unexpired. `usedAt` says
// whether it has done its job.
export interface Link {
  userId: string;
  purpose: string;
  domain: string | null;
  domainName: string | null;
  usedAt: string | null;
  createdAt: string;
  expiresAt: string;
}

export async function createLink(db: D1Database, token: string, link: { userId: string; purpose: string; expiresAt: Date }) {
  await db
    .prepare("INSERT INTO links (tokenHash, userId, purpose, expiresAt) VALUES (?, ?, ?, ?)")
    .bind(await tokenHash(token), link.userId, link.purpose, link.expiresAt.toISOString())
    .run();
}

// A link by its token, expired or not: the caller decides what an expired one may still do (see canvas/connect.ts).
// Links are deleted a day after they expire.
export async function findLink(db: D1Database, token: string, purpose: string): Promise<Link | null> {
  return db
    .prepare("SELECT userId, purpose, domain, domainName, usedAt, createdAt, expiresAt FROM links WHERE tokenHash = ? AND purpose = ?")
    .bind(await tokenHash(token), purpose)
    .first<Link>();
}

// How someone started, kept for the park (park charts slice 1, 2026-11-17): the school's short name for a first text of its keyword.
export async function setSource(db: D1Database, userId: string, source: string) {
  await db.prepare("UPDATE users SET source = ? WHERE id = ? AND source IS NULL").bind(source, userId).run();
}

export async function setLinkDomain(db: D1Database, token: string, domain: string, domainName: string | null) {
  await db.prepare("UPDATE links SET domain = ?, domainName = ? WHERE tokenHash = ?").bind(domain, domainName, await tokenHash(token)).run();
}

// When the user's newest link for this purpose was made, or null.
// The first link of this kind made for the user (in the order they were saved) among those asked for since `since`: of
// several asks at once, only the first one's link is sent (2026-11-20). "Asked for" is read from the expiry, which is
// always the text's own time plus `linkMs`, so a text handled late is judged by when it was sent, like everything else.
export async function firstLinkSince(db: D1Database, userId: string, purpose: string, since: Date, linkMs: number): Promise<string | null> {
  const row = await db
    .prepare("SELECT tokenHash FROM links WHERE userId = ? AND purpose = ? AND expiresAt >= ? ORDER BY rowid LIMIT 1")
    .bind(userId, purpose, new Date(since.getTime() + linkMs).toISOString())
    .first<{ tokenHash: string }>();
  return row?.tokenHash ?? null;
}

export async function deleteLink(db: D1Database, token: string) {
  await db.prepare("DELETE FROM links WHERE tokenHash = ?").bind(await tokenHash(token)).run();
}

export async function latestLinkAt(db: D1Database, userId: string, purpose: string): Promise<Date | null> {
  const row = await db.prepare("SELECT MAX(createdAt) AS at FROM links WHERE userId = ? AND purpose = ?").bind(userId, purpose).first<{ at: string | null }>();
  return row?.at ? new Date(row.at) : null;
}

// When the user last texted something handled as `actions` (like "connected:canvas"), or null.
export async function lastTextAt(db: D1Database, userId: string, actions: string): Promise<Date | null> {
  const row = await db
    .prepare("SELECT MAX(createdAt) AS at FROM messages WHERE userId = ? AND direction = 'in' AND actions = ?")
    .bind(userId, actions)
    .first<{ at: string | null }>();
  return row?.at ? new Date(row.at) : null;
}

// The invite's wording when it's the latest message in the user's thread (nothing since, either way), else null.
// `textId` is the text being handled, saved on arrival, so it isn't the last message.
export async function lastInviteBody(db: D1Database, userId: string, textId: string): Promise<string | null> {
  const row = await db
    .prepare("SELECT kind, body FROM messages WHERE userId = ? AND id != ? ORDER BY createdAt DESC LIMIT 1")
    .bind(userId, textId)
    .first<{ kind: string; body: string | null }>();
  // A welcome that asks for a word counts too (re-engagement slice 4, Mr. Levine, 2026-11-15), and so does the welcome
  // in front of a first reply, which asks for CANVAS since 2026-11-19.
  const welcomed = row?.kind === "reply" && row.body?.startsWith("Hi! I'm MyTextMate.");
  return row?.kind === "invite" || row?.kind === "welcome" || welcomed ? row!.body : null;
}

// How many replies a user got since `since`, sent or not.
export async function countReplies(db: D1Database, userId: string, since: Date): Promise<number> {
  const row = await db
    .prepare("SELECT COUNT(*) AS n FROM messages WHERE userId = ? AND createdAt >= ? AND direction = 'out' AND kind = 'reply'")
    .bind(userId, since.toISOString())
    .first<{ n: number }>();
  return row?.n ?? 0;
}

// Marks a link used. False if it already was, so two loads at once can't both act on it.
export async function useLink(db: D1Database, token: string, now: Date): Promise<boolean> {
  const { meta } = await db
    .prepare("UPDATE links SET usedAt = ? WHERE tokenHash = ? AND usedAt IS NULL")
    .bind(now.toISOString(), await tokenHash(token))
    .run();
  return meta.changes > 0;
}

// A user's login to an input (see migrations/0021_connections.sql). Tokens arrive already encrypted. Connecting again
// replaces the old connection, and clears brokenAt.
export interface Connection {
  userId: string;
  input: string;
  domain: string;
  accountId: string | null;
  accessToken: string;
  refreshToken: string | null;
  expiresAt: string | null;
  brokenAt?: string | null; // when it stopped working (see migrations/0024_broken_connections.sql)
}

export async function saveConnection(db: D1Database, connection: Connection) {
  await db
    .prepare(
      `INSERT INTO connections (userId, input, domain, accountId, accessToken, refreshToken, expiresAt) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (userId, input) DO UPDATE SET domain = excluded.domain, accountId = excluded.accountId,
        accessToken = excluded.accessToken, refreshToken = excluded.refreshToken, expiresAt = excluded.expiresAt,
        connectedAt = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), brokenAt = NULL`,
    )
    .bind(connection.userId, connection.input, connection.domain, connection.accountId, connection.accessToken, connection.refreshToken, connection.expiresAt)
    .run();
}

export async function findConnection(db: D1Database, userId: string, input: string): Promise<Connection | null> {
  return db
    .prepare("SELECT userId, input, domain, accountId, accessToken, refreshToken, expiresAt, brokenAt FROM connections WHERE userId = ? AND input = ?")
    .bind(userId, input)
    .first<Connection>();
}

// Marks a connection as stopped working. True only for the call that marked it, so the student is texted once.
export async function markConnectionBroken(db: D1Database, userId: string, input: string, at: Date): Promise<boolean> {
  const { meta } = await db
    .prepare("UPDATE connections SET brokenAt = ? WHERE userId = ? AND input = ? AND brokenAt IS NULL")
    .bind(at.toISOString(), userId, input)
    .run();
  return meta.changes === 1;
}

export async function updateConnectionToken(db: D1Database, userId: string, input: string, accessToken: string, expiresAt: string | null) {
  await db
    .prepare("UPDATE connections SET accessToken = ?, expiresAt = ? WHERE userId = ? AND input = ?")
    .bind(accessToken, expiresAt, userId, input)
    .run();
}

// A person's calendar links (see integrations/calendar/pull.ts and migrations/0062_calendars.sql).
export interface Calendar {
  id: string;
  userId: string;
  name: string;
  url: string; // encrypted
  site: string;
  brokenAt?: string | null; // when the link stopped working
}

export async function listCalendars(db: D1Database, userId: string): Promise<Calendar[]> {
  const { results } = await db.prepare("SELECT id, userId, name, url, site, brokenAt FROM calendars WHERE userId = ? ORDER BY createdAt").bind(userId).all<Calendar>();
  return results;
}

// Saves a new calendar, or a new link for one of theirs. False when it's not theirs, or they have `max` already.
export async function saveCalendar(db: D1Database, calendar: Calendar, max: number): Promise<boolean> {
  const { meta } = await db
    .prepare(
      `INSERT INTO calendars (id, userId, name, url, site) SELECT ?1, ?2, ?3, ?4, ?5
        WHERE EXISTS (SELECT 1 FROM calendars WHERE id = ?1) OR (SELECT COUNT(*) FROM calendars WHERE userId = ?2) < ?6
      ON CONFLICT (id) DO UPDATE SET name = excluded.name, url = excluded.url, site = excluded.site, brokenAt = NULL WHERE calendars.userId = excluded.userId`,
    )
    .bind(calendar.id, calendar.userId, plainLine(calendar.name, calendar.site), calendar.url, calendar.site, max)
    .run();
  return meta.changes > 0;
}

export async function renameCalendar(db: D1Database, userId: string, id: string, name: string): Promise<boolean> {
  const { meta } = await db.prepare("UPDATE calendars SET name = COALESCE(?, site) WHERE id = ? AND userId = ?").bind(plainLine(name, null), id, userId).run();
  return meta.changes > 0;
}

// True only for the call that marked it, so they're texted once.
export async function markCalendarBroken(db: D1Database, id: string, at: Date): Promise<boolean> {
  const { meta } = await db.prepare("UPDATE calendars SET brokenAt = ? WHERE id = ? AND brokenAt IS NULL").bind(at.toISOString(), id).run();
  return meta.changes > 0;
}

// Its events go with it.
export async function deleteCalendar(db: D1Database, userId: string, id: string) {
  await db.batch([
    db.prepare("DELETE FROM events WHERE userId = ?1 AND input = 'calendar' AND externalId LIKE 'ics:' || ?2 || ':%' AND EXISTS (SELECT 1 FROM calendars WHERE id = ?2 AND userId = ?1)").bind(userId, id),
    db.prepare("DELETE FROM calendars WHERE userId = ?1 AND id = ?2").bind(userId, id),
  ]);
}

// One item an input pulled, like a Canvas assignment.
export interface PulledEvent {
  externalId: string;
  title: string;
  course: string | null;
  dateTime: Date;
  allDay: boolean;
  done: boolean;
  reopened?: boolean; // the input took it back (a Canvas redo request): not done, even if it was done before
  hidden?: boolean; // the user hid this one item: saved, but never listed
}

// Items per query: a student's whole pull is a few queries, not one per item, so a queue batch of 50 digests stays
// under D1's 1,000 queries per run however many assignments they have.
const SYNC_CHUNK = 500;

// Makes the user's events from `input` from `from` on match a fresh pull: new items are added, changed ones updated
// (unchanged ones aren't written at all), and ones no longer there removed. A pull that stopped before reading
// everything (`complete` false) removes nothing, since the missing ones may just be unread. Done stays done once it's
// done here, so a pull never undoes a student's "done". All or nothing. `within` starts every ID of this pull when the
// input has several, like one of a person's calendars, so the others' events stay.
export async function syncPulledEvents(
  db: D1Database,
  userId: string,
  input: string,
  items: PulledEvent[],
  { from, complete, within = "" }: { from: Date; complete: boolean; within?: string },
) {
  const statements: D1PreparedStatement[] = [];
  for (let i = 0; i < items.length; i += SYNC_CHUNK) {
    const rows = items.slice(i, i + SYNC_CHUNK).map((item) => ({
      id: crypto.randomUUID(),
      title: plainLine(item.title, UNTITLED),
      dateTime: item.dateTime.toISOString(),
      done: item.done ? 1 : 0,
      allDay: item.allDay ? 1 : 0,
      externalId: item.externalId,
      course: plainLine(item.course, null),
      hidden: item.hidden ? 1 : 0,
    }));
    statements.push(
      db
        .prepare(
          // "WHERE true" lets SQLite tell the upsert's ON CONFLICT from a join.
          `INSERT INTO events (id, userId, title, dateTime, input, done, allDay, externalId, course, hidden)
          SELECT json_extract(value, '$.id'), ?, json_extract(value, '$.title'), json_extract(value, '$.dateTime'), ?,
            json_extract(value, '$.done'), json_extract(value, '$.allDay'), json_extract(value, '$.externalId'), json_extract(value, '$.course'),
            json_extract(value, '$.hidden')
          FROM json_each(?) WHERE true
          ON CONFLICT (userId, input, externalId) WHERE externalId IS NOT NULL DO UPDATE SET title = excluded.title,
            dateTime = excluded.dateTime, allDay = excluded.allDay, course = excluded.course, done = MAX(events.done, excluded.done),
            hidden = excluded.hidden
          WHERE events.title IS NOT excluded.title OR events.dateTime IS NOT excluded.dateTime OR events.allDay IS NOT excluded.allDay
            OR events.course IS NOT excluded.course OR excluded.done > events.done OR events.hidden IS NOT excluded.hidden`,
        )
        .bind(userId, input, JSON.stringify(rows)),
    );
  }
  // Done is never undone by a pull, except when the input takes an item back (a teacher's redo request, 2026-10-29),
  // which outranks an earlier done from the input or the user's text.
  const reopened = items.filter((item) => item.reopened).map((item) => item.externalId);
  if (reopened.length) {
    statements.push(
      db
        .prepare("UPDATE events SET done = 0 WHERE userId = ? AND input = ? AND done = 1 AND externalId IN (SELECT value FROM json_each(?))")
        .bind(userId, input, JSON.stringify(reopened)),
    );
  }
  if (complete) {
    statements.push(
      db
        .prepare(
          "DELETE FROM events WHERE userId = ?1 AND input = ?2 AND externalId IS NOT NULL AND dateTime >= ?3 AND externalId NOT IN (SELECT value FROM json_each(?4)) AND substr(externalId, 1, length(?5)) = ?5",
        )
        .bind(userId, input, from.toISOString(), JSON.stringify(items.map((item) => item.externalId)), within),
    );
  }
  if (statements.length) await db.batch(statements);
}

export async function savePullStats(
  db: D1Database,
  userId: string,
  input: string,
  stats: { at: Date; items: number; stopped: boolean; courses: Course[]; groups?: Group[] },
) {
  await db
    .prepare(
      "UPDATE connections SET lastPullAt = ?, lastPullItems = ?, lastPullStopped = ?, courses = ?, groups = COALESCE(?, groups) WHERE userId = ? AND input = ?",
    )
    .bind(
      stats.at.toISOString(),
      stats.items,
      stats.stopped ? 1 : 0,
      JSON.stringify(
        stats.courses.map((course) => ({
          ...course,
          code: plainLine(course.code, UNTITLED),
          name: plainLine(course.name, UNTITLED),
          ...(course.label && { label: plainLine(course.label, UNTITLED) }),
        })),
      ),
      stats.groups ? JSON.stringify(stats.groups.map((group) => ({ ...group, name: plainLine(group.name, UNTITLED) }))) : null,
      userId,
      input,
    )
    .run();
}

// A class at an input, saved by each pull so "hide ENC1101" can find its ID (see migrations/0026_courses.sql).
// `code` is how the list names it, e.g. "ENC1101"; it's what a pulled event's `course` holds.
export interface Course {
  id: number;
  code: string;
  name: string;
  label?: string; // shown on lists when the school has a short form (see integrations/canvas/labels.ts)
}

// A group at an input, like a Canvas study group, saved by each pull like classes (see migrations/0027_hidden_items.sql).
export interface Group {
  id: number;
  name: string;
}

// Every class and group from all of the user's connections.
export async function listCourses(db: D1Database, userId: string): Promise<{ courses: Course[]; groups: Group[] }> {
  const { results } = await db.prepare("SELECT courses, groups FROM connections WHERE userId = ?").bind(userId).all<{ courses: string; groups: string }>();
  return {
    courses: results.flatMap((row) => JSON.parse(row.courses) as Course[]),
    groups: results.flatMap((row) => JSON.parse(row.groups) as Group[]),
  };
}

// A student whose school hasn't turned on an input yet. The first time per school is kept.
export async function saveLead(db: D1Database, lead: { userId: string; domain: string; name: string | null }) {
  await db.prepare("INSERT OR IGNORE INTO leads (userId, domain, name) VALUES (?, ?, ?)").bind(lead.userId, lead.domain, lead.name).run();
}

// Called with a cutoff 30 days back (2026-11-17), so the park's funnel can count who picked a school and never finished
// Canvas's login. An old row holds only a hash of a dead token, the user and the school picked.
export async function deleteOldLinks(db: D1Database, before: Date) {
  await db.prepare("DELETE FROM links WHERE expiresAt < ?").bind(before.toISOString()).run();
}

// --- Signing in to the app (see signIn.ts and migrations/0060_sign_in.sql) ---

// Whether a number may be texted: not after STOP, even from an account since deleted, and not one that refuses our texts.
export async function canText(db: D1Database, output: string, address: string): Promise<boolean> {
  const no = await db
    .prepare(
      `SELECT 1 FROM contacts JOIN users ON users.id = contacts.userId
        WHERE contacts.output = ?1 AND contacts.address = ?2 AND (users.optedOut = 1 OR contacts.stoppedAt IS NOT NULL)
      UNION ALL SELECT 1 FROM optOuts WHERE output = ?1 AND address = ?2`,
    )
    .bind(output, address)
    .first();
  return !no;
}

// Saves a new code, unless a limit is reached: at most `max` since `since`, to this number or to all. One query, so two
// asks at once can't both take the last one. Returns its ID, or null.
export async function addCode(
  db: D1Database,
  { address, codeHash, now }: { address: string; codeHash: string; now: Date },
  limits: { since: Date; max: number; all: boolean }[],
): Promise<string | null> {
  const id = crypto.randomUUID();
  const under = limits.map(({ all }) => `(SELECT COUNT(*) FROM codes WHERE createdAt > ? ${all ? "" : "AND address = ?"}) < ?`);
  const { meta } = await db
    .prepare(`INSERT INTO codes (id, address, codeHash, createdAt) SELECT ?, ?, ?, ? WHERE ${under.join(" AND ")}`)
    .bind(id, address, codeHash, now.toISOString(), ...limits.flatMap(({ since, max, all }) => [since.toISOString(), ...(all ? [] : [address]), max]))
    .run();
  return meta.changes ? id : null;
}

export async function deleteCode(db: D1Database, id: string) {
  await db.prepare("DELETE FROM codes WHERE id = ?").bind(id).run();
}

// Counts a try at the number's newest code, and returns it while it's still good: unused, sent since `since`, and with
// tries left.
export async function tryCode(db: D1Database, address: string, tries: number, since: Date): Promise<{ id: string; codeHash: string } | null> {
  return db
    .prepare(
      `UPDATE codes SET tries = tries + 1
        WHERE id = (SELECT id FROM codes WHERE address = ? ORDER BY createdAt DESC, rowid DESC LIMIT 1) AND usedAt IS NULL AND tries < ? AND createdAt > ?
        RETURNING id, codeHash`,
    )
    .bind(address, tries, since.toISOString())
    .first<{ id: string; codeHash: string }>();
}

// Marks a code used. False if it already was, so two right tries at once can't both sign in.
export async function useCode(db: D1Database, id: string, now: Date): Promise<boolean> {
  const { meta } = await db.prepare("UPDATE codes SET usedAt = ? WHERE id = ? AND usedAt IS NULL").bind(now.toISOString(), id).run();
  return meta.changes > 0;
}

export async function addSession(db: D1Database, token: string, userId: string, now: Date) {
  const at = now.toISOString();
  await db.prepare("INSERT INTO sessions (tokenHash, userId, createdAt, usedAt) VALUES (?, ?, ?, ?)").bind(await tokenHash(token), userId, at, at).run();
}

// Whose session a token is, when it was used since `since`. Saves that it was used, at most once a day.
export async function useSession(db: D1Database, token: string, now: Date, since: Date): Promise<string | null> {
  const hash = await tokenHash(token);
  const session = await db.prepare("SELECT userId, usedAt FROM sessions WHERE tokenHash = ? AND usedAt > ?").bind(hash, since.toISOString()).first<{ userId: string; usedAt: string }>();
  if (session && now.getTime() - Date.parse(session.usedAt) > 86_400_000) await db.prepare("UPDATE sessions SET usedAt = ? WHERE tokenHash = ?").bind(now.toISOString(), hash).run();
  return session?.userId ?? null;
}

export async function deleteSession(db: D1Database, token: string) {
  await db.prepare("DELETE FROM sessions WHERE tokenHash = ?").bind(await tokenHash(token)).run();
}

export async function deleteOtherSessions(db: D1Database, userId: string, token: string) {
  await db.prepare("DELETE FROM sessions WHERE userId = ? AND tokenHash != ?").bind(userId, await tokenHash(token)).run();
}

// --- Guests: someone setting up, who gives their number at the end of it (#1373) ---

// A guest is a user with this as their source and no contact, so nothing can text them. Their number makes them a person;
// without one, they're deleted after a day.
export const GUEST = "guest";

// The new guest's ID, or null when `max` others came since `since`.
export async function addGuest(db: D1Database, timeZone: string | null, now: Date, { since, max }: { since: Date; max: number }): Promise<string | null> {
  const id = crypto.randomUUID();
  const { meta } = await db
    .prepare("INSERT INTO users (id, source, timeZone, createdAt) SELECT ?1, ?2, ?3, ?4 WHERE (SELECT COUNT(*) FROM users WHERE source = ?2 AND createdAt > ?5) < ?6")
    .bind(id, GUEST, timeZone, now.toISOString(), since.toISOString(), max)
    .run();
  return meta.changes ? id : null;
}

export async function isGuest(db: D1Database, userId: string): Promise<boolean> {
  return !!(await db.prepare("SELECT 1 FROM users WHERE id = ? AND source = ?").bind(userId, GUEST).first());
}

// Gives a guest their number. False when it already has its own account, and nothing changes.
export async function nameGuest(db: D1Database, userId: string, output: string, address: string): Promise<boolean> {
  const [added] = await db.batch([
    db.prepare("INSERT INTO contacts (userId, output, address) VALUES (?, ?, ?) ON CONFLICT (output, address) DO NOTHING").bind(userId, output, address),
    db.prepare("UPDATE users SET source = NULL WHERE id = ?1 AND source = ?2 AND EXISTS (SELECT 1 FROM contacts WHERE userId = ?1)").bind(userId, GUEST),
  ]);
  return added.meta.changes > 0;
}

// Moves what a guest set up into the account their number already had (#1378): what they typed, their calendars, and
// their Canvas login when the account has no working one. The account's own settings stay.
export async function keepSetup(db: D1Database, guestId: string, userId: string) {
  const working = "SELECT 1 FROM connections WHERE userId = ?2 AND input = 'canvas' AND brokenAt IS NULL";
  await db.batch(
    [
      `UPDATE OR IGNORE events SET userId = ?2 WHERE userId = ?1 AND (externalId IS NULL OR input <> 'canvas' OR NOT EXISTS (${working}))`,
      "UPDATE calendars SET userId = ?2 WHERE userId = ?1",
      "DELETE FROM connections WHERE userId = ?2 AND input = 'canvas' AND brokenAt IS NOT NULL AND EXISTS (SELECT 1 FROM connections WHERE userId = ?1 AND input = 'canvas')",
      "UPDATE OR IGNORE connections SET userId = ?2 WHERE userId = ?1",
    ].map((sql) => db.prepare(sql).bind(guestId, userId)),
  );
}

export async function deleteOldGuests(db: D1Database, before: Date) {
  const old = "SELECT id FROM users WHERE source = ?1 AND createdAt < ?2";
  await db.batch([...USER_TABLES.map((table) => `DELETE FROM ${table} WHERE userId IN (${old})`), `DELETE FROM users WHERE id IN (${old})`].map((sql) => db.prepare(sql).bind(GUEST, before.toISOString())));
}

// Moves a person to a new number, which starts with a clean record. False when it's someone else's already.
export async function changeAddress(db: D1Database, userId: string, output: string, address: string): Promise<boolean> {
  const { meta } = await db
    .prepare(
      `UPDATE contacts SET address = ?1, refusedInRow = 0, stoppedAt = NULL, stoppedWhy = NULL WHERE userId = ?2 AND output = ?3
        AND NOT EXISTS (SELECT 1 FROM contacts AS other WHERE other.output = ?3 AND other.address = ?1 AND other.userId != ?2)`,
    )
    .bind(address, userId, output)
    .run();
  return meta.changes > 0;
}

// The welcome to someone who joined outside of texting, for the every-minute job to send and retry.
export async function queueWelcome(db: D1Database, userId: string, channel: string, body: string, now: Date) {
  await db
    .prepare("INSERT INTO messages (id, userId, direction, kind, channel, body, status, attempts, createdAt) VALUES (?, ?, 'out', 'welcome', ?, ?, 'queued', 0, ?)")
    .bind(crypto.randomUUID(), userId, channel, body, now.toISOString())
    .run();
}

// Codes a day old, and sessions unused since `unused`.
export async function deleteOldSignIns(db: D1Database, now: Date, unused: Date) {
  await db.batch([
    db.prepare("DELETE FROM codes WHERE createdAt < ?").bind(new Date(now.getTime() - 86_400_000).toISOString()),
    db.prepare("DELETE FROM sessions WHERE usedAt < ?").bind(unused.toISOString()),
  ]);
}
