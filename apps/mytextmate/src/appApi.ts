// What the app shows and saves for the person signed in (#1335), by the same rules as texting and the settings page.
//   GET    /api/account                          the person, their settings, events, classes and groups
//   DELETE /api/account                          deletes them and everything they hold
//   PATCH  /api/settings       {sendTime, ...}   only what changed
//   PUT    /api/events/<id>    {title, due, ...}  one of their own, new or changed; {hidden} hides or shows a Canvas item
//   DELETE /api/events/<id>
//   PUT    /api/events/<id>/done  {done}         checks one off, or back on; a repeat's <id> ends in its day, "@2027-01-05"
//   PUT    /api/calendars/<id> {name, url}       a new calendar link, or with no url, a new name for one
//   DELETE /api/calendars/<id>                   takes its events with it
//   GET    /api/list                             the next daily list, in parts
//   GET    /api/schools                          every school that can connect
//   POST   /api/school         {domain}          {url} of the school's Canvas login
// A problem comes back as {problem}, in words for the person.

import type { Pull } from "./core/digest";
import { classLabel, shownTitle, shownType } from "./core/format";
import { saveHiding } from "./core/preferences";
import { movedRemindAt } from "./core/reminders";
import { fallsOnDay, nextOccurrence, repeatWords, withoutSkip, withSkip } from "./core/repeats";
import { localDate } from "./core/schedule";
import * as store from "./core/store";
import { formatForUser, localToUtc, toLocal } from "./core/time";
import { addCalendar, BadLink } from "./integrations/calendar/pull";
import { canvasLogin, KNOWN_SCHOOLS, schoolOf } from "./integrations/canvas/connect";
import { appSettings, nextList, saveAppSettings } from "./settings";
import { cancelFor, checkoutPage, managePage, type Selling, subscriptionOf } from "./subscriptions";
import { type Body, json, LINK_ONLY, read, SIGNED_OUT, signedIn } from "./signIn";

const MAX_BODY = 20_000;
const MAX_EVENTS = 500; // of their own
const MAX_CALENDARS = 10;
const TYPES = ["Appointment", "Assignment", "Event", "Exam", "Meeting", "Note", "Quiz"];
const APPOINTMENTS = ["Appointment", "Meeting"]; // what they go to

const NEW_ID = /^[0-9a-f-]{32,36}$/; // the app makes a new one's ID, as random as ours

const PROBLEMS = {
  request: [400, "Something was missing. Please try again."],
  past: [400, "That time has already passed. Pick one still ahead."],
  repeat: [400, "An event that repeats needs a date."],
  school: [400, "That school can't connect yet."],
  link: [400, "That link isn't a calendar we can read. Copy its .ics link and try again."],
  noAnswer: [502, "That calendar didn't answer. Please try again in a minute."],
  calendars: [409, `That's ${MAX_CALENDARS} calendars, the most you can have. Delete one first.`],
  busy: [429, "That's a lot of tries. Please wait a minute, then try again."],
  signedOut: SIGNED_OUT,
  linkOnly: LINK_ONLY,
  stopped: [403, "You texted STOP, so your texts are off. Text START to MyTextMate, then open the app again."],
  paying: [502, "We couldn't cancel your subscription just now, so nothing was deleted. Please try again in a minute."],
  payments: [502, "That page didn't open, and you weren't charged. Please try again."],
  noPay: [409, "There's nothing for you to pay."],
  gone: [404, "That event is already gone."],
  full: [409, `That's ${MAX_EVENTS} events, the most we can keep. Finish or delete some first.`],
} as const;
const problem = (name: keyof typeof PROBLEMS) => json({ problem: PROBLEMS[name][1] }, PROBLEMS[name][0]);

interface Deps {
  db: D1Database;
  now: Date;
  pull: Pull; // Canvas's
  connectionsKey: string;
  selling: Selling | null; // null while everyone is free
  payer: { name: string; domain: string } | null; // the school that pays for its students
  allow: () => Promise<boolean>; // false when this internet address has asked too much this minute
}

export async function appApi(request: Request, deps: Deps): Promise<Response | null> {
  const { db, now, pull } = deps;
  const [, root, name, id, done, ...rest] = new URL(request.url).pathname.split("/");
  if (root !== "api" || rest.length) return null;
  const person = await signedIn(request, { db, now });
  if (!person) return problem("signedOut");
  const { userId } = person;
  const route = `${request.method} ${name}${id === undefined ? "" : "/id"}${done === undefined ? "" : `/${done}`}`;
  // Someone who texted STOP can still leave for good.
  if (route === "DELETE account") {
    if (person.byLink) return problem("linkOnly");
    try {
      await cancelFor(db, userId, deps.selling);
    } catch (error) {
      console.error(`Not deleted: ${error instanceof Error ? error.message : "error"}`);
      return problem("paying");
    }
    await store.deleteUser(db, userId);
    return json({});
  }
  const user = await store.findUser(db, userId);
  if (!user) return problem("stopped");
  const body = ["GET", "DELETE"].includes(request.method) ? {} : await read(request, MAX_BODY);
  if (!body) return problem("request");
  switch (route) {
    case "GET account":
      return account(user, deps);
    case "PATCH settings": {
      const problems = await saveAppSettings(db, user, now, body, pull);
      return problems.length ? json({ problem: problems.join(" ") }, 400) : json({});
    }
    case "PUT events/id":
      return saveEvent(db, user, now, id, body);
    case "DELETE events/id": {
      const event = await store.findEvent(db, user.id, id);
      if (event?.externalId) return problem("request"); // a Canvas item is hidden instead
      if (event) await store.deleteEvent(db, user.id, id);
      return json({});
    }
    case "PUT events/id/done":
      return typeof body.done === "boolean" ? finish(db, user, now, id, body.done) : problem("request");
    case "PUT calendars/id":
      return saveCalendar(user, id, body, deps);
    case "DELETE calendars/id":
      await store.deleteCalendar(db, user.id, id);
      return json({});
    case "GET list":
      return list(db, user, now);
    case "POST subscription":
      return body.plan === "monthly" || body.plan === "yearly" ? payments(deps, (selling) => checkoutPage(db, user, selling, deps.payer, body.plan as "monthly" | "yearly", now)) : problem("request");
    // It shows their card's last digits and receipts, so a forwarded text can't open it.
    case "POST manage":
      return person.byLink ? problem("linkOnly") : payments(deps, (selling) => managePage(db, user.id, selling));
    case "GET schools":
      return json(Object.keys(KNOWN_SCHOOLS).map(schoolOf).sort((a, b) => a.name.localeCompare(b.name)));
    case "POST school": {
      const url = await canvasLogin(db, user.id, body.domain, now);
      return url ? json({ url }) : problem("school");
    }
    default:
      return null;
  }
}

// The address of a page on Stripe, for the app to open.
async function payments({ selling, allow }: Deps, page: (selling: Selling) => Promise<string | null>): Promise<Response> {
  if (!selling) return problem("noPay");
  if (!(await allow())) return problem("busy");
  try {
    const url = await page(selling);
    return url ? json({ url }) : problem("noPay");
  } catch (error) {
    console.error(`No payment page: ${error instanceof Error ? error.message : "error"}`);
    return problem("payments");
  }
}

async function account(user: store.User, { db, now, selling, payer }: Deps): Promise<Response> {
  const [subscription, contacts, connection, { courses, groups }, calendars, dated, hidden, todos] = await Promise.all([
    subscriptionOf(db, user, selling, payer, now),
    store.listContacts(db, user.id),
    store.findConnection(db, user.id, "canvas"),
    store.listCourses(db, user.id),
    store.listCalendars(db, user.id),
    store.listEvents(db, user.id, now),
    store.listHiddenEvents(db, user.id, now),
    store.listTodos(db, user.id),
  ]);
  const shown = (event: store.StoredEvent, isHidden = false) => ({
    id: event.id,
    title: shownTitle(event),
    type: shownType(event) ?? "",
    course: event.course ?? "",
    due: event.dateTime && localTime(new Date(event.dateTime), user.timeZone),
    allDay: !!event.allDay,
    repeats: event.repeat ? repeatWords(event.repeat) : "",
    source: !event.externalId ? "text" : event.externalId.startsWith("ics:") ? "calendar" : "canvas",
    hidden: isHidden,
  });
  return json({
    person: {
      phone: contacts[0]?.address.slice(-10) ?? "",
      school: connection && { ...schoolOf(connection.domain), broken: !!connection.brokenAt },
      settings: appSettings(user),
      subscription,
    },
    items: [...dated.filter((event) => !event.done).map((event) => shown(event)), ...hidden.filter((event) => !event.done).map((event) => shown(event, true)), ...todos.map((event) => shown(event))],
    calendars: calendars.map(({ id, name, site, brokenAt }) => ({ id, name, url: "", site, broken: !!brokenAt })),
    courses: courses.map((course) => ({ value: course.id, label: classLabel(course) })),
    groups: groups.map((group) => ({ value: group.id, label: group.name })),
  });
}

async function saveEvent(db: D1Database, user: store.User, now: Date, id: string, body: Body): Promise<Response> {
  const event = await store.findEvent(db, user.id, id);
  if (event?.externalId) {
    if (typeof body.hidden !== "boolean") return problem("request");
    if (body.hidden !== event.hidden) await saveHiding(db, user, { classes: [], groups: [], types: [], items: [event], unknown: [] }, body.hidden);
    return json({});
  }
  const { title, type, course, due, allDay } = body;
  if ((!event && !NEW_ID.test(id)) || typeof title !== "string" || !title.trim() || typeof type !== "string" || typeof course !== "string") return problem("request");
  if (due !== null && (typeof due !== "string" || !isLocalTime(due))) return problem("request");
  const was = event?.dateTime ?? null;
  const same = due !== null && was !== null && due === localTime(new Date(was), user.timeZone);
  const dateTime = due === null ? null : same ? new Date(was) : localToUtc(due, user.timeZone);
  if (!dateTime && event?.repeat) return problem("repeat");
  if (dateTime && !same && dateTime <= now) return problem("past");
  const wholeDay = allDay === true && !!due?.endsWith("T23:59"); // no time of its own: that day's list is its reminder
  const saved = event?.remindAt ? new Date(event.remindAt) : null;
  let remindAt = same ? saved : null;
  if (dateTime && !same && !wholeDay) {
    const before: store.StoredEvent = { id, title, dateTime: was, remindAt: event?.remindedAt ? null : (event?.remindAt ?? null), done: false, repeat: event?.repeat ?? null };
    const moved = movedRemindAt(before, dateTime, user, now);
    remindAt = moved === undefined ? saved : moved;
  }
  const kept = await store.saveOwnEvent(
    db,
    user.id,
    {
      id,
      title: title.slice(0, 200),
      dateTime,
      remindAt,
      allDay: wholeDay,
      appointment: type ? APPOINTMENTS.includes(type) : !!event?.appointment,
      type: TYPES.includes(type) ? type : null,
      course: course.slice(0, 60),
    },
    MAX_EVENTS,
  );
  return kept ? json({}) : problem("full");
}

async function saveCalendar(user: store.User, id: string, { name, url }: Body, { db, now, connectionsKey, allow }: Deps): Promise<Response> {
  if (!NEW_ID.test(id) || typeof name !== "string") return problem("request");
  const words = name.trim().slice(0, 60);
  if (!url) return (await store.renameCalendar(db, user.id, id, words)) ? json({}) : problem("request");
  if (typeof url !== "string") return problem("request");
  if (!(await allow())) return problem("busy");
  try {
    return (await addCalendar(db, user, connectionsKey, { id, name: words, link: url, max: MAX_CALENDARS }, now)) ? json({}) : problem("calendars");
  } catch (error) {
    console.warn(`New calendar not read: ${error instanceof Error ? error.message : "error"}`);
    return problem(error instanceof BadLink ? "link" : "noAnswer");
  }
}

// Done as by text: a one-time event leaves the list, and a repeat skips that day. Undone, it's as it was.
async function finish(db: D1Database, user: store.User, now: Date, row: string, done: boolean): Promise<Response> {
  const [id, day] = row.split("@");
  const event = await store.findEvent(db, user.id, id);
  if (!event) return problem("gone");
  if (!event.repeat) {
    const changed = await store.setDone(db, user.id, id, done);
    // A Canvas one is counted when its time passes.
    if (changed && !event.externalId && event.dateTime && Date.parse(event.dateTime) > now.getTime()) await store.countDeadlineMet(db, now, done ? 1 : -1);
    return json({});
  }
  const next = new Date(event.dateTime!);
  const nextDay = localDate(next, user.timeZone);
  if (!day || !isLocalTime(`${day}T00:00`) || !fallsOnDay(event.repeat, day, nextDay)) return problem("request");
  const repeat = done ? withSkip(event.repeat, day, localDate(now, user.timeZone)) : withoutSkip(event.repeat, day);
  if (repeat === event.repeat) return json({});
  await store.setRepeat(db, user.id, id, repeat);
  const thatTime = localToUtc(`${day}T${localTime(next, user.timeZone).slice(11)}`, user.timeZone);
  const moved = done && day === nextDay ? nextOccurrence(repeat, next, user.timeZone, next) : !done && thatTime < next && thatTime > now ? thatTime : null;
  if (moved) await store.rollRepeat(db, id, moved, event.remindAt ? next.getTime() - Date.parse(event.remindAt) : null);
  if (thatTime > now) await store.countDeadlineMet(db, now, done ? 1 : -1);
  return json({});
}

async function list(db: D1Database, user: store.User, now: Date): Promise<Response> {
  const next = await nextList(db, user, now);
  if (!next) return json({ goesOut: "", quiet: false, opener: "", items: [], todos: [], more: "" });
  const { opener, items, todos, more } = next.digest.parts!;
  const rowId = (event: store.StoredEvent) => (event.repeat ? `${event.id}@${localDate(new Date(event.dateTime!), user.timeZone)}` : event.id);
  return json({
    goesOut: next.due ? "going out now" : formatForUser(next.at, user.timeZone),
    quiet: next.unchanged,
    opener,
    items: items.map(({ event, when, text }) => ({ id: rowId(event), when, text, done: false })),
    todos: todos.map(({ event, text }) => ({ id: event.id, text, done: false })),
    more,
  });
}

// "2027-01-05T23:59" on their clock.
const localTime = (date: Date, timeZone: string) => toLocal(date, timeZone).toISOString().slice(0, 16);

function isLocalTime(due: string): boolean {
  const date = /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(due) ? new Date(`${due}:00Z`) : null;
  return !!date && !Number.isNaN(date.getTime()) && date.toISOString().startsWith(due) && date.getUTCFullYear() < 2100;
}
