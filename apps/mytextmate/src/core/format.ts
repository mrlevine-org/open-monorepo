import type { UserChanges } from "./actions";
import { isBlocked } from "./blocked";
import { type Matched, typeLabel, typeName } from "./hiding";
import type { Keyword } from "./keywords";
import type { Course, Group, Muted, StoredEvent } from "./store";
import { localDate } from "./schedule";
import { repeatWords } from "./repeats";
import { formatDayForUser, formatForUser, laterYear, localToUtc, toLocal } from "./time";

// Reply text lives here so the daily digest and replies read the same way.
// Plain characters only: an emoji makes every SMS segment hold 70 characters instead of 160.

// e.g. "Tue, Oct 27, 3:00 PM: Dentist", "Wed, Oct 28: Pack for Orlando" all day, or "To do: Send the invite" with no date.
// A date in a later year than `now` shows its year: "Sat, Jun 12, 2027, 3:00 PM: Dentist" (reflect 2026-11-15).
export function eventLine(event: StoredEvent, timeZone: string, now = new Date()): string {
  const format = event.allDay ? formatDayForUser : formatForUser;
  const when = event.dateTime ? format(new Date(event.dateTime), timeZone, laterYear(new Date(event.dateTime), now, timeZone)) : "To do";
  return `${when}: ${named(event)}${event.done ? " (done)" : ""}`;
}

// The title, plus the class of a pulled item: "Essay 2 (ENC1101)" (decided 2026-10-28). Lists also mark a quiz,
// "Quiz: Chapter 5 (MAC 1105)" (decided 2026-11-03); replies leave it out, as "Hidden: Fri, Nov 6: Club fair".
// One picked in the app shows its kind the same way, "Exam: Biology" (#1335).
function named(event: StoredEvent, withType = false): string {
  const type = withType && shownType(event);
  const title = type ? `${type}: ${shownTitle(event)}` : shownTitle(event);
  return event.course ? `${title} (${event.course})` : title;
}

// Respondus adds " - Requires Respondus LockDown Browser", maybe "+ Webcam" or "+ Screen Recording", to a quiz's title
// in Canvas. Lists keep what a student must have ready, shorter: "Exam 2 (LockDown + webcam)" (decided 2026-11-03,
// when 384 partner-school items of 147 students had it).
const LOCKDOWN = /\s*-\s*Requires Respondus LockDown Browser(?:\s*\+\s*(Webcam|Screen Recording))?\s*$/i;

function lockdownShort(title: string): string {
  return title.replace(LOCKDOWN, (_, extra?: string) => ` (LockDown${extra ? ` + ${extra.toLowerCase()}` : ""})`);
}

// A Canvas title that starts with its own class code ("BSC 1007C - CRN 12346 - Intro to Biology", "QMB3302 CRN12347
// Class Meeting") drops it where the class shows after it: "Intro to Biology (BSC 1007C)" (reflect 2026-11-05, after 5 of
// 353 partner-school lists showed a CRN). With class names off, the title keeps its code. A title that is only the code stays.
function withoutClass(title: string, course: string | null | undefined): string {
  if (!course) return title;
  const code = course.split(" - ")[0].trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s*");
  const rest = title.replace(new RegExp(`^${code}(?:\\s*-?\\s*CRN\\s*\\d+)?(?:\\s*[-:|]\\s*|\\s+)`, "i"), "");
  return /[a-z0-9]/i.test(rest) ? rest : title;
}

// A class as lists and replies show it: the school's short form when it has one ("MAC 1105"), or the full code.
export function classLabel(course: Course): string {
  return course.label ?? course.code;
}

export function shownType(event: StoredEvent): string | null {
  return event.externalId ? typeLabel(event.externalId, event.title) : (event.type ?? null);
}

export function shownTitle(event: StoredEvent): string {
  return event.externalId ? withoutClass(lockdownShort(event.title), event.course) : event.title;
}

// How a user's daily lists open, like legacy's: "Yo Sam", or "Yo" with no name (roadmap step 9, decided 2026-10-29).
// With no greeting picked, it goes by their send time: Good morning before noon, Good afternoon until 5 PM, then Good
// evening (decided 2026-10-30).
// A name or greeting with a slur or strong profanity is never texted, even one saved before the check (decided
// 2026-11-06): the list opens with the greeting alone, or the send time's.
export function opener({ greeting, name, sendTime }: { greeting: string | null; name: string | null; sendTime: string }): string {
  const hour = Number(sendTime.slice(0, 2));
  const hello = (!isBlocked(greeting) && greeting) || (hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening");
  return `${hello}${name && !isBlocked(name) ? ` ${name}` : ""}`;
}

// The greeting to save: a time-of-day one ("good morning") is saved as none, so it follows the send time, and a list
// moved to 6 PM says "Good evening" (decided 2026-10-30). Legacy's "Good morning" and the like move over the same way.
export function savedGreeting(greeting: string): string | null {
  return /^good (morning|afternoon|evening)$/i.test(greeting.trim()) ? null : greeting;
}

// A sentence after the opener, lowercased as legacy does: "Hi Sam, all clear: ...". No opener leaves it as is.
function greeted(hello: string | undefined, sentence: string): string {
  return hello ? `${hello}, ${sentence[0].toLowerCase()}${sentence.slice(1)}` : sentence;
}

// The look-ahead in words: "your next 7 days", or "your day" for 1 (decided 2026-11-05: "your next 1 days" read oddly).
const range = (days: number) => (days === 1 ? "your day" : `your next ${days} days`);
const inRange = (days: number) => (days === 1 ? "today" : `in the next ${days} days`);

// The reply to a new greeting or name: the opener the lists will have, and the one it replaces, so a wrong reading is
// caught right away (decided 2026-10-30), e.g. 'Your lists will start: "Good morning Sunshine, here's your next 7
// days:" (was "Hi Sam")'. A time-of-day greeting they picked says it changes with the list's time (decided 2026-10-30).
export function openerChangeText(before: string, after: string, days: number, followsTime = false): string {
  const start = `Your lists will start: "${after}, here's ${range(days)}:"${before === after ? "" : ` (was "${before}")`}`;
  return followsTime ? `${start}
It changes with your list's time, like "Good evening" at night.` : start;
}

// A list with nothing in the look-ahead: an all-clear, or the next thing past it ("Nothing in the next 7 days. Next up:
// Fri, Nov 20: Final exam."). The daily one says when MyTextMate will text again, since it's sent only once until it
// changes (decided 2026-10-29, like legacy's plannerEmpty), and opens with the user's greeting.
export function quietText(next: StoredEvent | undefined, days: number, timeZone: string, daily: boolean, hello?: string): string {
  if (!next) return greeted(hello, `All clear: nothing ${inRange(days)}.${daily ? " I'll text you when something comes up." : ""}`);
  return greeted(hello, `Nothing ${inRange(days)}. Next up: ${eventLine(next, timeZone)}.${daily ? " I'll text you when it gets closer or something new comes up." : ""}`);
}

// A list when an input's pull failed (decided 2026-10-30): what's saved, then a note to check the input, e.g.
// "Canvas didn't answer just now, so check it for anything new." With nothing saved it never says "All clear".
export function pullFailedText(sources: string[], list: string | undefined): string {
  const names = and(sources);
  const them = sources.length > 1 ? "them" : "it";
  if (!list) return `${names} didn't answer just now, so I can't tell what's coming up. Check ${them} today.`;
  return `${list}\n\n${names} didn't answer just now, so check ${them} for anything new.`;
}

// The daily digest, also sent for "what's coming up". Upcoming events grouped by day, then to-dos (events with no date).
// Past events are deleted as they pass, so there's nothing to look back on. The daily one opens with `hello`
// ("Hi Sam, here's your next 7 days:"); a reply has none.
//
//   Next 7 days:
//
//   [Today] Fri, Nov 6
//   Pack for Orlando
//
//   [Tomorrow] Sat, Nov 7, 3:00 PM
//   Dentist
//
//   Mon, Nov 9, 11:59 PM
//   Essay 2 (ENC 1101)
//
//   To do:
//   - Send the invite
//   - Do chores
// Legacy's layout, which partner-school students read for years (Mr. Levine, 2026-11-06, from early feedback): each item's
// date on its own line, today and tomorrow in brackets, a blank line between items, and no numbers. `upcoming` always
// have a dateTime; `todos` never do. A reply's "done 3" still means the third item in list order (see numbers.ts and
// listedIds), though lists no longer show numbers.
// The daily list also stops at `maxItems`, counting in list order (dated items, then to-dos), and ends "+3 more. Reply
// MORE to see them." (see moreLine), and leaves a pulled item's class off when `showClass` is false (roadmap step 9,
// decided 2026-10-30, like legacy's maxAssignments and includeClass).
export function digestText(list: DigestList): string {
  return partsText(digestParts(list));
}

interface DigestList {
  upcoming: StoredEvent[];
  todos: StoredEvent[];
  timeZone: string;
  days: number | "all";
  now: Date;
  hello?: string;
  maxItems?: number | null;
  showClass?: boolean;
  headsUp?: string; // the exam heads-up, right under the opener (see exams.ts)
  next?: StoredEvent; // with nothing dated in range, the next thing after it, named like an empty list's "Next up"
}

// A list in parts, so the app can show it as it's texted with each item its own button (#1335).
export interface DigestParts {
  opener: string; // everything above the items
  items: { event: StoredEvent; when: string; text: string }[];
  todos: { event: StoredEvent; text: string }[];
  more: string;
}

export function digestParts({ upcoming: allUpcoming, todos: allTodos, timeZone, days, now, hello, maxItems = null, showClass = true, headsUp, next }: DigestList): DigestParts {
  const upcoming = maxItems === null ? allUpcoming : allUpcoming.slice(0, maxItems);
  const todos = maxItems === null ? allTodos : allTodos.slice(0, maxItems - upcoming.length);
  const more = allUpcoming.length + allTodos.length - upcoming.length - todos.length;
  if (!upcoming.length && !todos.length) {
    return { opener: greeted(hello, days === "all" ? "All clear: nothing coming up." : `All clear: nothing ${inRange(days)}.`), items: [], todos: [], more: "" };
  }

  const lines = [
    hello
      ? `${hello}, here's ${days === "all" ? "everything coming up" : range(days)}:`
      : days === "all" ? "Everything coming up:" : days === 1 ? "Your day:" : `Next ${days} days:`,
  ];
  if (headsUp) lines.push(headsUp);
  if (!upcoming.length) lines.push(next && days !== "all" ? `Nothing ${inRange(days)}. Next up: ${eventLine(next, timeZone)}.` : "Nothing coming up.");
  const text = (event: StoredEvent) => named(showClass ? event : { ...event, course: null }, true);
  return {
    opener: lines.join("\n"),
    items: upcoming.map((event) => {
      const date = new Date(event.dateTime!);
      // A reply ("what's coming up", "show everything") shows a later year's; the daily list, a week ahead, doesn't need it.
      const withYear = !hello && laterYear(date, now, timeZone);
      const when = event.allDay ? formatDayForUser(date, timeZone, withYear) : formatForUser(date, timeZone, withYear);
      return { event, when: `${dayTag(date, now, timeZone)}${when}`, text: `${text(event)}${event.done ? " (done)" : ""}` };
    }),
    todos: todos.map((event) => ({ event, text: text(event) })),
    more: more ? moreLine(more) : "",
  };
}

export function partsText({ opener, items, todos, more }: DigestParts): string {
  // One to-do a line (Mr. Levine, 2026-11-12, after a user with 8 to-dos asked for "no spaces in between"), each
  // starting "- " right under "To do:", so a long one that wraps still reads as one item (Mr. Levine, 2026-11-13).
  return [
    opener,
    ...items.map(({ when, text }) => `${when}\n${text}`),
    ...(todos.length ? [`To do:\n${todos.map(({ text }) => `- ${text}`).join("\n")}`] : []),
    ...(more ? [more] : []),
  ].join("\n\n");
}

// The daily list's last line when it stops at its cap: reply MORE for only the rest (Mr. Levine, 2026-11-20; it said
// 'Reply "what's coming up"', which sent the whole list again).
export const MORE_WORD = "more";
export function moreLine(more: number): string {
  return `+${more} more. Reply MORE to see them.`;
}

// The reply to MORE (Mr. Levine, 2026-11-20): only what the last list left off, in its own layout, with no heading, so
// it reads as the rest of the list. With nothing left off, one short line.
export function moreText(upcoming: StoredEvent[], todos: StoredEvent[], timeZone: string, now: Date, days: number): string {
  if (!upcoming.length && !todos.length) return `That's everything for ${days === 1 ? "today" : `the next ${days} days`}.`;
  const items = upcoming.map((event) => {
    const date = new Date(event.dateTime!);
    const when = event.allDay ? formatDayForUser(date, timeZone, laterYear(date, now, timeZone)) : formatForUser(date, timeZone, laterYear(date, now, timeZone));
    return `${dayTag(date, now, timeZone)}${when}\n${named(event, true)}`;
  });
  if (todos.length) items.push(`To do:\n${todos.map((event) => `- ${named(event, true)}`).join("\n")}`);
  return items.join("\n\n");
}

// The reply to a question about one day ("anything on nov 4?"), whose local midnight is `day`:
//
//   Wed, Nov 4:
//   4:30 PM Reading class
//
// or "Nothing on Wed, Nov 4."
export function dayText(events: StoredEvent[], day: Date, timeZone: string): string {
  const name = formatDayForUser(day, timeZone);
  if (!events.length) return `Nothing on ${name}.`;
  return [`${name}:`, ...events.map((event) => itemLine(event, timeZone))].join("\n");
}

// The reply to a question about a stretch ("what's in January"), from the local day `from` to `through` ("YYYY-MM-DD"):
//
//   Jan 1, 2027 to Jan 31, 2027:
//
//   Mon, Jan 4, 6:00 AM
//   Gym (every Monday)
//
//   Fri, Jan 8, 3:00 PM
//   Dentist
//
// or "Nothing from Jan 1, 2027 to Jan 31, 2027." Items are laid out as in any list reply (#531). A repeat may show only
// once (see eventsInSpan), so its line says how it repeats (Mr. Levine, 2026-12-13, #587).
export function spanText(events: StoredEvent[], from: string, through: string, timeZone: string, now: Date): string {
  const name = (date: string) => formatDayForUser(localToUtc(`${date}T12:00`, timeZone), timeZone, true).replace(/^\w{3}, /, "");
  const label = `${name(from)} to ${name(through)}`;
  if (!events.length) return `Nothing from ${label}.`;
  const items = events.map((event) => {
    const date = new Date(event.dateTime!);
    const when = event.allDay ? formatDayForUser(date, timeZone, laterYear(date, now, timeZone)) : formatForUser(date, timeZone, laterYear(date, now, timeZone));
    const repeats = event.repeat ? ` (${repeatWords(event.repeat)})` : "";
    return `${dayTag(date, now, timeZone)}${when}\n${named(event, true)}${repeats}${event.done ? " (done)" : ""}`;
  });
  return `${label}:\n\n${items.join("\n\n")}`;
}

// The reply to a question about saved items by name ("when is my dentist appt?"), #524: each one it could be, a repeat
// with how it repeats, e.g. "Tue, Jan 12, 2027, 3:00 PM: Dentist", or, with none, 'Nothing called eye doctor appt is on
// your list. Reply "show everything" to see it all.' (Mr. Levine, 2026-12-13).
export function askedText(events: StoredEvent[], title: string, timeZone: string, now: Date): string {
  if (!events.length) return `Nothing called ${title} is on your list. Reply "show everything" to see it all.`;
  return events.map((event) => `${eventLine(event, timeZone, now)}${event.repeat ? ` (${repeatWords(event.repeat)})` : ""}`).join("\n");
}

// The event IDs a list shows, item 1 first, as digestText numbers them: dated items, then to-dos, up to `maxItems`.
export function listedIds(upcoming: StoredEvent[], todos: StoredEvent[], maxItems: number | null = null): string[] {
  const shown = maxItems === null ? [...upcoming, ...todos] : [...upcoming, ...todos].slice(0, maxItems);
  return shown.map((event) => event.id);
}

// An item's date line, as lists show it: "[Today] Fri, Nov 6, 3:00 PM", "Mon, Nov 9" (all day).
const DATE_LINE = /^(\[(Today|Tomorrow)\] )?[A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}(, \d{4})?(, \d{1,2}:\d{2}\s[AP]M)?$/;
// A one-day reply's item: "4:30 PM Reading class".
const TIMED_LINE = /^\d{1,2}:\d{2}\s[AP]M /;
// What can follow the to-dos: "+3 more. ...", a tip, or a note that Canvas didn't answer.
const AFTER_TODOS = /^\+\d+ more|^Tip: | didn't answer just now/;

// Which lines end a list item, so a text too long to send is cut between items (see fit in send.ts): the line under
// an item's date, each to-do, and a one-day reply's timed line. Not the opener, the date lines, or notes. The to-dos
// end at the first note after them.
export function itemEnds(lines: string[]): boolean[] {
  let todos = false;
  return lines.map((line, index) => {
    if (line === "To do:") return !(todos = true);
    if (todos && AFTER_TODOS.test(line)) todos = false;
    if (!line) return false;
    return todos || (index > 0 && DATE_LINE.test(lines[index - 1])) || TIMED_LINE.test(line);
  });
}

// The reply to "delete" or "remove" something that isn't saved, which never adds it (reflect 2026-11-12), e.g. "Nothing
// called Lara on Tue, Nov 17. That day: 3:30 PM Ferro Pizza Tamarac." With no day named, "Nothing called Lara is on your
// list." `day` is the local "YYYY-MM-DD" and what's on it.
export function notFoundText(title: string, day: { date: string; events: StoredEvent[] } | undefined, timeZone: string, now: Date): string {
  if (!day) return `Nothing called ${title} is on your list.`;
  const noon = localToUtc(`${day.date}T12:00`, timeZone);
  const name = formatDayForUser(noon, timeZone, laterYear(noon, now, timeZone));
  if (!day.events.length) return `Nothing called ${title} on ${name}, and nothing else is on that day.`;
  return `Nothing called ${title} on ${name}. That day: ${day.events.map((event) => itemLine(event, timeZone)).join(", ")}.`;
}

// Events left off because their month and day passed in the last 2 months, by local "YYYY-MM-DD" (reflect 2026-11-15),
// e.g. "Fri, Nov 13 already passed, so I left it off."
export function passedText(dates: string[], timeZone: string): string {
  const names = dates.map((date) => formatDayForUser(localToUtc(`${date}T12:00`, timeZone), timeZone));
  return `${and(names)} already passed, so I left ${names.length > 1 ? "them" : "it"} off.`;
}

// e.g. "3:00 PM Dentist", or "Pack for Orlando" all day
function itemLine(event: StoredEvent, timeZone: string): string {
  return `${event.allDay ? "" : `${timeOf(event, timeZone)} `}${named(event, true)}${event.done ? " (done)" : ""}`;
}

// "[Today] " or "[Tomorrow] " in front of an item's date, like legacy's; nothing for a later day.
function dayTag(date: Date, now: Date, timeZone: string): string {
  const day = localDate(date, timeZone);
  if (day === localDate(now, timeZone)) return "[Today] ";
  if (day === localDate(new Date(now.getTime() + 86_400_000), timeZone)) return "[Tomorrow] ";
  return "";
}

// e.g. "3:00 PM"
function timeOf(event: { dateTime: string | null }, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" }).format(new Date(event.dateTime!));
}

// A reminder text, sent at the event's time or an hour before it, e.g. "Reminder: Leave for practice at 3:30 PM".
// Reminders due at the same minute share one text, grouped by time:
// "Reminder: Send Karl/jon smiles, Confirm new DRP count and Email for lumpers at 6:00 AM"
export function reminderText(events: { title: string; dateTime: string }[], timeZone: string): string {
  const byTime = new Map<string, string[]>();
  for (const event of events) {
    const time = timeOf(event, timeZone);
    byTime.set(time, [...(byTime.get(time) ?? []), event.title]);
  }
  return `Reminder: ${[...byTime].map(([time, titles]) => `${and(titles)} at ${time}`).join("; ")}`;
}

// "A", "A and B", "A, B and C"
function and(items: string[]): string {
  return items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items.at(-1)}` : items[0];
}

// The reply to "hide ENC1101 and peer reviews" or "show ENC1101", with how to bring back what was hidden, and the
// user's classes when a word matched none of them. `connectWords` ("canvas") connect an input that has classes.
// A single item is named with its date: 'Hidden: Sat, Oct 31: Club fair. Reply "show club fair" to bring it back.'
export function hiddenText(
  matched: Matched,
  hide: boolean,
  { courses, groups }: { courses: Course[]; groups: Group[] },
  connectWords: string[],
  timeZone: string,
): string {
  const names = [
    ...matched.classes.map((course) => ({ shown: classLabel(course), show: classLabel(course) })),
    ...matched.groups.map((group) => ({ shown: group.name, show: group.name.toLowerCase() })),
    ...matched.types.map((item) => ({ shown: item.name, show: item.name })),
    ...matched.items.map((item) => ({ shown: hide ? eventLine(item, timeZone) : item.title, show: item.title.toLowerCase() })),
  ];
  const lines: string[] = [];
  if (names.length && hide) {
    lines.push(`Hidden: ${and(names.map((name) => name.shown))}. Reply "show ${names[0].show}" to bring ${names.length > 1 ? "one" : "it"} back.`);
  }
  if (names.length && !hide) lines.push(`Showing again: ${and(names.map((name) => name.shown))}.`);
  if (matched.unknown.length) {
    const unknown = and(matched.unknown.map((word) => `"${word}"`));
    const yours = [...courses.map(classLabel), ...groups.map((group) => group.name)];
    if (yours.length) lines.push(`I couldn't find ${unknown} in your ${groups.length ? "classes or groups" : "classes"}: ${yours.join(", ")}.`);
    else if (connectWords.length) lines.push(`I couldn't find ${unknown}: no classes are connected yet. Reply "${connectWords[0]}" to connect yours.`);
    else lines.push(`I couldn't find ${unknown} in your classes.`);
  }
  return lines.join("\n");
}

// The reply to "what's hidden?": every class, group, item type and single item the user hid, and how to bring one
// back. Hidden classes and groups the user is no longer in (a past term) are left out.
export function hiddenListText(muted: Muted, { courses, groups }: { courses: Course[]; groups: Group[] }, items: StoredEvent[], timeZone: string): string {
  const lines = [
    ...courses.filter((course) => muted.classes?.includes(course.id)).map(classLabel),
    ...groups.filter((group) => muted.groups?.includes(group.id)).map((group) => group.name),
    ...(muted.types ?? []).map(typeName),
    ...items.map((item) => eventLine(item, timeZone)),
  ];
  if (!lines.length) return "Nothing is hidden from your list.";
  return `Hidden from your list:\n${lines.join("\n")}\nReply "show" and a name to bring one back.`;
}

// Ends the reply for an event the next digest comes too late for. One before its day's list also offers an earlier list
// at the reminder's hour (never before 5 AM), e.g. 'That's before your 8:00 AM list, so I'll text you at 6:00 AM. Or
// reply "send my list at 6am".' One after it (later today, once the list went out) gets only "I'll text you at 4:00 PM.",
// since no list time would help (decided 2026-10-30, after a 5 AM list was offered a move to 4 PM).
export function autoReminderNote(remindAt: Date, beforeList: boolean, sendTime: string, timeZone: string): string {
  const at = timeOf({ dateTime: remindAt.toISOString() }, timeZone);
  if (!beforeList) return `I'll text you at ${at}.`;
  const note = `That's before your ${formatTime(sendTime)} list, so I'll text you at ${at}.`;
  const hour = toLocal(remindAt, timeZone).getUTCHours();
  return hour >= 5 ? `${note} Or reply "send my list at ${hour % 12 || 12}${hour < 12 ? "am" : "pm"}".` : note;
}

// Ends the reply for "remind me" on an all-day event: that day's digest is the reminder (decided 2026-10-27).
export function allDayRemindNote(sendTime: string, today: boolean): string {
  return today ? "It's on your list for today." : `It'll be in your ${formatTime(sendTime)} list that day.`;
}

// Ends the reply for an event earlier on its day than that day's digest, so the user picks a heads-up, e.g.
// 'That's before your 8:00 AM list. Reply "remind me about dentist" or "send my list at 6am".'
// The list is offered an hour before the event, but never before 5 AM.
export function earlyEventNote(title: string, dateTime: Date, sendTime: string, timeZone: string): string {
  const remind = `"remind me about ${title.toLowerCase()}"`;
  const hour = toLocal(dateTime, timeZone).getUTCHours() - 1;
  const list = hour >= 5 ? ` or "send my list at ${hour % 12 || 12}${hour < 12 ? "am" : "pm"}"` : "";
  return `That's before your ${formatTime(sendTime)} list. Reply ${remind}${list}.`;
}

// A repeating event's line in a reply, e.g. "Every day at 6:30 PM: Evening meds",
// "Every Mon and Wed at 6:00 PM: Gym", or all day "Every other Tue: Laundry" and "Every month on the 23rd: Pay rent"
export function repeatLine(title: string, repeat: string, dateTime: Date, timeZone: string, allDay = false): string {
  const words = repeatWords(repeat, true);
  return `${words[0].toUpperCase()}${words.slice(1)}${allDay ? "" : ` at ${timeOf({ dateTime: dateTime.toISOString() }, timeZone)}`}: ${title}`;
}

// "Done" that names no item ("completed to do", #598) with several to-dos: which one? Numbers work too, since the reply
// is saved as their list (Mr. Levine, 2026-12-13).
export function whichTodoText(titles: string[]): string {
  return `Which one? Your to-dos:\n${titles.map((title) => `- ${title}`).join("\n")}\nReply "done" and its name.`;
}
export const NO_TODOS_TEXT = "There's nothing on your to-do list.";

// A short win for finishing a one-time event or to-do, e.g. "Nice, Essay done!"
export function doneText(title: string): string {
  return `Nice, ${title} done!`;
}

// A short, specific win for finishing a repeating event, e.g. "Nice, Evening meds done for today! Next one: tomorrow at 6:30 PM."
// or "Nice, Gym done! Next one: Wed, Oct 28, 6:00 PM." It never mentions missed days.
export function repeatDoneText(title: string, repeat: string, next: Date, timeZone: string, now: Date, allDay = false): string {
  return `Nice, ${title} done${repeat === "daily" ? " for today" : ""}! Next one: ${nextOneWhen(next, timeZone, now, allDay)}.`;
}

// One time of a repeat skipped: "Skipped Thu, Dec 3: Game night. Next one: tomorrow at 2:00 PM." (Mr. Levine,
// 2026-11-23). `skipped` is the local day, "YYYY-MM-DD".
export function repeatSkippedText(title: string, skipped: string, next: Date, timeZone: string, now: Date, allDay = false): string {
  const day = localToUtc(`${skipped}T12:00`, timeZone);
  return `Skipped ${formatDayForUser(day, timeZone, laterYear(day, now, timeZone))}: ${title}. Next one: ${nextOneWhen(next, timeZone, now, allDay)}.`;
}

// When a repeat's next time is: "tomorrow at 2:00 PM", "tomorrow" for an all-day one, else its day (and time).
function nextOneWhen(next: Date, timeZone: string, now: Date, allDay: boolean): string {
  const isTomorrow = localDate(next, timeZone) === localDate(new Date(now.getTime() + 86_400_000), timeZone);
  const withYear = laterYear(next, now, timeZone);
  if (allDay) return isTomorrow ? "tomorrow" : formatDayForUser(next, timeZone, withYear);
  return isTomorrow ? `tomorrow at ${timeOf({ dateTime: next.toISOString() }, timeZone)}` : formatForUser(next, timeZone, withYear);
}

// Ends the reply for a repeat we can't do yet ("every 3 weeks"), which was added once.
export const UNSUPPORTED_REPEAT_NOTE = "I can only repeat every week, every other week or every month for now, so I added the next one.";

// Sent once, in front of the reply to someone's first text. Someone who texted an invite code is told a friend sent
// them, never who: "friend" for everyone, partner-school students too (Mr. Levine, 2026-11-10; referral slice 2). A first text
// is an opt-in, whatever it says ("canvas", a school's keyword, an invite code, an event), so the welcome always carries the
// disclosures carriers expect in an opt-in confirmation (CTIA; Mr. Levine, 2026-11-10: it was only on START).
// Never sent in production since 2026-11-19: everyone gets connectWelcomeText below. This is only the fallback for a
// MyTextMate with no Canvas input (some tests), which can't make a link.
const OPT_IN = "Msg & data rates may apply. Reply HELP for help, STOP to opt out.";
export function welcomeText(sendTime: string, invited = false): string {
  const note = invited ? " A friend invited you." : "";
  return `Hi! I'm MyTextMate.${note} Want your Canvas deadlines texted to you each morning? Reply CANVAS to connect your classes, or text me anything to remember ("dentist tues 3pm"). ${OPT_IN}`;
}

// The welcome everyone new gets, by text or from the old app (2026-11-19, shortened by Mr. Levine):
// with the person's own Canvas link, or, when their Canvas already works (an old-app sign-up), "because your Canvas is
// connected" in its place (Mr. Levine). One text, so the order holds and STOP is in it; the link after a colon, so no
// ")" touches it on Android. The time is the default for anyone new by text; an old-app sign-up chose theirs there.
export function connectWelcomeText(sendTime: string, invited: boolean, label: string, url: string | null): string {
  const note = invited ? " A friend invited you." : "";
  const time = timeOfChoosing(sendTime);
  const how = url ? `if you click this link to log into your school's ${label} account: ${url}` : `because your ${label} is already connected.`;
  return `Welcome to MyTextMate!${note} I will automatically text you your assignments every day at a time of your choosing ${time} ${how}\n\nYou can also text this number to add events or other reminders. Reply HELP to learn how MyTextMate can lighten your mental load. Msg & data rates may apply. Reply STOP to opt out.`;
}

// The welcome for someone new who'd pay, with the link to setup, and what follows "Added: ..." until they do (Mr. Levine,
// 2026-12-30, #1368, word for word).
export function setupWelcomeText(url: string): string {
  return `Welcome to MyTextMate! One text a day with what's coming up, so nothing slips your mind. See your own list in about a minute: ${url}\n\n$2 a month, or free if your school pays. ${OPT_IN}`;
}
// The welcome for someone who has already set up, in the app or a browser: they've seen their list and the price.
export const SET_UP_TEXT = `Welcome to MyTextMate! Your list is saved. Text me anything else you don't want to forget, like "dentist tues 3pm". ${OPT_IN}`;
export function connectedUnpaidText(label: string, url: string): string {
  return `${label} is connected! Subscribe to get your deadlines every day: ${url}`;
}
export function subscribeNote(url: string): string {
  return `Subscribe to get your daily list and reminders: ${url}`;
}

// The welcome's and HELP's "(default is 8am)", or "(yours is 7am)" for any other time.
function timeOfChoosing(sendTime: string): string {
  const [h, m] = sendTime.split(":").map(Number);
  const at = `${h % 12 || 12}${m ? ":" + String(m).padStart(2, "0") : ""}${h < 12 ? "am" : "pm"}`;
  return sendTime === "08:00" ? "(default is 8am)" : `(yours is ${at})`;
}

// HELP's reply leads with Canvas, in the welcome's words, then 4 tips (Mr. Levine, 2026-11-20, word for
// word; reflect Nov 19 slice 8): the welcome says "Reply HELP to learn how MyTextMate can lighten your mental load".
// Carriers require the name, a way to get help, the rates line and STOP. Someone whose Canvas works isn't told to connect.
export function helpText(sendTime: string, canvasWorks: boolean): string {
  const time = timeOfChoosing(sendTime);
  const top = canvasWorks
    ? `Your Canvas is already connected, so I will automatically text you your assignments every day at a time of your choosing ${time}.`
    : `Reply CANVAS to receive a link where you can connect to your school's Canvas account, and I will automatically text you your assignments every day at a time of your choosing ${time}.`;
  return [
    `MyTextMate: ${top}`,
    "",
    '1. Text anything with a date ("dentist tues 3pm") and it\'s on your list until the day passes.',
    '2. Text something with no date ("buy stamps") and it\'s a to-do: it stays on your list until you text "bought stamps".',
    "3. Don't want to do any of that? No worries, you'll just get your Canvas assignments.",
    '4. Make it yours: "send my list at 7am", "call me Sam", or "settings" for more.',
    "",
    "Other questions? Text our help line at (954) 603-4733. A human answers, so response times may vary. Msg & data rates may apply. Reply STOP to opt out.",
  ].join("\n");
}

// Texted once Canvas connects: when the list comes and how to change it (Mr. Levine, 2026-11-19, wording word for word;
// "every day" only when no day is skipped).
export function connectedText(sendTime: string, skipDays: number[]): string {
  return `Canvas is connected! Your deadlines come ${skipDays.length ? "" : "every day "}at ${formatTime(sendTime)}. Want a different time? Text "send my list at 7am".`;
}


// Replies to a question about using MyTextMate ("how do I change my settings?"), instead of "Sorry" or silence
// (reflect 2026-11-06). Hiding a class is only for someone with Canvas.
export function howToText(hasCanvas: boolean): string {
  return [
    "Here's what you can text me:",
    '- Something to remember: "dentist tues 3pm"',
    '- "What\'s coming up" to see your list',
    '- "Send my list at 7am"',
    '- "Call me Sam"',
    ...(hasCanvas ? ['- "Hide MAC 1105" to hide a class'] : []),
    // Settings page slice 4 (Mr. Levine, 2026-11-10).
    '- "Settings" to change your list on a page',
  ].join("\n");
}

// Replies to carrier keywords (see keywords.ts).
export function keywordText(keyword: Keyword, sendTime: string, canvasWorks = false): string {
  switch (keyword) {
    case "help":
      return helpText(sendTime, canvasWorks);
    case "stop":
      return "You're unsubscribed from MyTextMate and won't get any more texts. Reply START to come back.";
    case "start":
      return `Welcome back! Your list is back on, every day at ${formatTime(sendTime)}. Reply STOP to opt out.`;
  }
}

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function userChanges(changes: UserChanges): string {
  return `Settings updated: ${settingParts(changes).join("; ")}`;
}

// A setting texted to the value it already has says so, never nothing (reflect 2026-11-19, after "Send my list at
// 7am" from someone whose list already came at 7 got no reply): "Your list already comes at 7:00 AM." for the list
// time alone, "Already set: ..." otherwise.
export function alreadySetText(same: UserChanges): string {
  const keys = Object.keys(same);
  if (keys.length === 1 && same.sendTime) return `Your list already comes at ${formatTime(same.sendTime)}.`;
  return `Already set: ${settingParts(same).join("; ")}.`;
}

function settingParts(changes: UserChanges): string[] {
  return [
    changes.sendTime && `daily text at ${formatTime(changes.sendTime)}`,
    changes.timeZone && `time zone ${changes.timeZone}`,
    changes.lookAheadDays && `looking ${changes.lookAheadDays} ${changes.lookAheadDays === 1 ? "day" : "days"} ahead`,
    changes.skipDays &&
      (changes.skipDays.length ? `no text on ${changes.skipDays.map((day) => DAY_NAMES[day]).join(", ")}` : "a text every day"),
    changes.maxItems !== undefined && (changes.maxItems === 0 ? "no limit on items a day" : `up to ${changes.maxItems} items a day`),
    changes.showClass !== undefined && (changes.showClass ? "class names shown" : "class names hidden"),
  ].filter(Boolean) as string[];
}

// "07:30" -> "7:30 AM"
export function formatTime(time: string): string {
  const [hour, minute] = time.split(":").map(Number);
  return `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
}

// The reply to a text with no words, almost always a picture.
// The reply to a name or greeting with a slur or strong profanity, which isn't saved (decided 2026-11-06).
export const BLOCKED_NAME_TEXT = `I can't use that name. Text "call me" and another one.`;
export const BLOCKED_GREETING_TEXT = `I can't use that greeting. Text "greet me with" and another one.`;

// Asking for the list with nothing saved and no working Canvas: "All clear" would be false comfort (reflect
// 2026-11-16, after "what assignments do I have due" got "All clear" from someone whose Canvas wasn't connected).
export const EMPTY_LIST_TEXT = `Nothing on your list yet. Reply CANVAS to connect your classes, or text me anything to remember ("dentist tues 3pm").`;
export const NO_WORDS_TEXT =`I can't read pictures yet. Text me the details instead, like "dentist tues 3pm".`;

// For events a text only repeated, e.g. "Already on your list: ADT, Dentist Me"
export function alreadySavedText(titles: string[]): string {
  return `Already on your list: ${titles.join(", ")}`;
}

// Says when a reminder the user asked for goes out: "I'll text you then.", "I'll text you at 10:00 AM, an hour before."
// or, at a time they named (reflect 2026-11-17), "I'll text you at 11:30 AM." ("Sat, Nov 21, 7:30 PM" on another day).
export function reminderNote(remindAt: Date, dateTime: Date, timeZone: string): string {
  if (remindAt.getTime() === dateTime.getTime()) return "I'll text you then.";
  const at = timeOf({ dateTime: remindAt.toISOString() }, timeZone);
  if (dateTime.getTime() - remindAt.getTime() === 60 * 60_000) return `I'll text you at ${at}, an hour before.`;
  if (localDate(remindAt, timeZone) !== localDate(dateTime, timeZone)) return `I'll text you ${formatForUser(remindAt, timeZone)}.`;
  return `I'll text you at ${at}.`;
}

// PAUSE and RESUME's replies (Mr. Levine, 2026-12-30, #1385), and the end of the reply when someone paused adds something.
export const PAUSED_TEXT = "Paused. No lists or reminders until you text RESUME.";
export const PAUSED_NOTE = "You're paused. Text RESUME to get your list and reminders.";
export function resumedText(next: Date | null, timeZone: string, now: Date): string {
  if (!next) return "Resumed. Your reminders are back on.";
  const day = localDate(next, timeZone);
  const when =
    day === localDate(now, timeZone) ? "today" : day === localDate(new Date(now.getTime() + 86_400_000), timeZone) ? "tomorrow" : `on ${formatDayForUser(next, timeZone, false)}`;
  return `Resumed. Your reminders are back on, and your list comes again ${when} at ${timeOf({ dateTime: next.toISOString() }, timeZone)}.`;
}
