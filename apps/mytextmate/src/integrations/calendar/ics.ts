// Reads a calendar file (.ics) into what's still ahead (#1336): each event, and each time a repeating one falls soon.

import ICAL from "ical.js";
import { localDate } from "../../core/schedule";
import { localToUtc } from "../../core/time";

const DAY = 86_400_000;
const REPEATS_AHEAD = 60 * DAY; // past the longest look-ahead (30 days)
const MAX_ITEMS = 2000;
const MAX_STEPS = 50_000; // times counted through in one file, so a hostile rule can't run forever

export interface CalendarItem {
  key: string; // the same for the same event, every read
  title: string;
  course: string | null;
  dateTime: Date;
  allDay: boolean; // ends at 23:59 that day, like every all-day event here
}

// `timeZone` is the person's, for events that name none. Throws when it isn't a calendar.
export function readCalendar(text: string, timeZone: string, now: Date): { name: string | null; items: CalendarItem[] } {
  const root = new ICAL.Component(ICAL.parse(text));
  if (root.name !== "vcalendar") throw new Error("not a calendar");
  const zones = new Map(root.getAllSubcomponents("vtimezone").map((zone) => [String(zone.getFirstPropertyValue("tzid")), new ICAL.Timezone(zone)]));
  const name = root.getFirstPropertyValue("x-wr-calname");
  const items: CalendarItem[] = [];
  const add = (component: ICAL.Component, uid: string, at: ICAL.Time, original: ICAL.Time) => {
    const dateTime = momentOf(at, component, zones, timeZone);
    if (!dateTime || dateTime <= now || items.length >= MAX_ITEMS || cancelled(component)) return;
    items.push({ key: `${uid}|${original.toString()}`, ...titleOf(component), dateTime, allDay: at.isDate });
  };

  // One time of a repeat that was moved or cancelled is an event of its own, naming the time it replaces.
  const events = root.getAllSubcomponents("vevent");
  const replaced = new Set<string>();
  for (const component of events) {
    const original = component.getFirstPropertyValue("recurrence-id") as ICAL.Time | null;
    if (original) replaced.add(`${uidOf(component)}|${original.toString()}`);
  }
  let steps = 0;
  for (const component of events) {
    const start = component.getFirstPropertyValue("dtstart") as ICAL.Time | null;
    if (!start) continue;
    const uid = uidOf(component);
    const original = component.getFirstPropertyValue("recurrence-id") as ICAL.Time | null;
    if (original || !(component.hasProperty("rrule") || component.hasProperty("rdate"))) {
      add(component, uid, start, original ?? start);
      continue;
    }
    const until = now.getTime() + REPEATS_AHEAD;
    const times = new ICAL.RecurExpansion({ component, dtstart: start });
    for (let at = times.next(); at && steps++ < MAX_STEPS; at = times.next()) {
      const dateTime = momentOf(at, component, zones, timeZone);
      if (!dateTime || dateTime.getTime() > until) break;
      if (!replaced.has(`${uid}|${at.toString()}`)) add(component, uid, at, at);
    }
  }
  return { name: typeof name === "string" ? name : null, items };
}

const uidOf = (component: ICAL.Component) => String(component.getFirstPropertyValue("uid") ?? component.getFirstPropertyValue("summary"));
const cancelled = (component: ICAL.Component) => String(component.getFirstPropertyValue("status")).toUpperCase() === "CANCELLED";

// Canvas's own calendar ends each title with its class: "Essay 2 [ENC1101]".
function titleOf(component: ICAL.Component): { title: string; course: string | null } {
  const title = String(component.getFirstPropertyValue("summary") ?? "").replace(/\s+/g, " ").trim().slice(0, 200) || "Calendar event";
  const [, short, course] = (/^event-(assignment|calendar-event)-/.test(uidOf(component)) && title.match(/^(.+) \[([^\]]+)\]$/)) || [];
  return course ? { title: short, course } : { title, course: null };
}

// A time in a file is UTC, a clock time in a zone the file names or defines, or a clock time wherever the person is.
function momentOf(at: ICAL.Time, component: ICAL.Component, zones: Map<string, ICAL.Timezone>, timeZone: string): Date | null {
  const pad = (n: number, length = 2) => String(n).padStart(length, "0");
  const day = `${pad(at.year, 4)}-${pad(at.month)}-${pad(at.day)}`;
  if (at.isDate) return valid(localToUtc(`${day}T23:59`, timeZone));
  const local = `${day}T${pad(at.hour)}:${pad(at.minute)}`;
  if (at.zone === ICAL.Timezone.utcTimezone) return valid(new Date(`${local}:00Z`));
  const named = component.getFirstProperty("dtstart")?.getFirstParameter("tzid");
  if (named && isTimeZone(named)) return valid(localToUtc(local, named));
  const defined = named && zones.get(named);
  if (defined) return valid(new Date(Date.parse(`${local}:00Z`) - defined.utcOffset(at) * 1000));
  return valid(localToUtc(local, timeZone));
}

const valid = (date: Date) => (Number.isNaN(date.getTime()) ? null : date);

function isTimeZone(timeZone: string): boolean {
  try {
    localDate(new Date(0), timeZone);
    return true;
  } catch {
    return false;
  }
}
