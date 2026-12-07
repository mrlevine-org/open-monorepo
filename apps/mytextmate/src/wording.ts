// The wording of a person's daily list, copied from the old app's src/core/format.ts (and exams.ts, blocked.ts) so
// the new Worker words each list the same way. Only the daily list's pieces are here; the quiet list, a failed pull
// and tips come next.
// Plain characters only: an emoji makes every SMS segment hold 70 characters instead of 160.
import { isBlocked } from "./blocked.ts";
import type { Item } from "./list.ts";
import { formatDayForUser, formatForUser, laterYear, localDate } from "./time.ts";

// Lists put "Quiz:" before a pulled quiz's title, as legacy did for every type ("Quiz: VLN6"), unless the title already
// says it ("Exam 2"). Only quizzes (decided 2026-11-03). Copied from hiding.ts.
const QUIZ_SAID = /\b(quiz|quizzes|test|exam|midterm|final)\b/i;
function typeLabel(externalId: string, title: string): string | null {
  return externalId.startsWith("quiz:") && !QUIZ_SAID.test(title) ? "Quiz" : null;
}

// e.g. "Tue, Oct 27, 3:00 PM: Dentist", "Wed, Oct 28: Pack for Orlando" all day, or "To do: Send the invite" with no date.
// A date in a later year than `now` shows its year: "Sat, Jun 12, 2027, 3:00 PM: Dentist" (reflect 2026-11-15).
export function eventLine(event: Item, timeZone: string, now = new Date()): string {
  const format = event.allDay ? formatDayForUser : formatForUser;
  const when = event.dateTime ? format(new Date(event.dateTime), timeZone, laterYear(new Date(event.dateTime), now, timeZone)) : "To do";
  return `${when}: ${named(event)}${event.done ? " (done)" : ""}`;
}

// The title, plus the class of a pulled item: "Essay 2 (ENC1101)" (decided 2026-10-28). Lists also mark a quiz,
// "Quiz: Chapter 5 (MAC 1105)" (decided 2026-11-03); replies leave it out, as "Hidden: Fri, Nov 6: Club fair".
export function named(event: Item, withType = false): string {
  const type = withType && event.externalId ? typeLabel(event.externalId, event.title) : null;
  const shown = event.externalId ? withoutClass(lockdownShort(event.title), event.course) : event.title;
  const title = type ? `${type}: ${shown}` : shown;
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

// A sentence after the opener, lowercased as legacy does: "Hi Sam, all clear: ...". No opener leaves it as is.
export function greeted(hello: string | undefined, sentence: string): string {
  return hello ? `${hello}, ${sentence[0].toLowerCase()}${sentence.slice(1)}` : sentence;
}

// The look-ahead in words: "your next 7 days", or "your day" for 1 (decided 2026-11-05: "your next 1 days" read oddly).
export const range = (days: number) => (days === 1 ? "your day" : `your next ${days} days`);
export const inRange = (days: number) => (days === 1 ? "today" : `in the next ${days} days`);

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
export function digestText({
  upcoming: allUpcoming,
  todos: allTodos,
  timeZone,
  days,
  now,
  hello,
  maxItems = null,
  showClass = true,
  headsUp,
  next,
}: {
  upcoming: Item[];
  todos: Item[];
  timeZone: string;
  days: number | "all";
  now: Date;
  hello?: string;
  maxItems?: number | null;
  showClass?: boolean;
  headsUp?: string; // the exam heads-up, right under the opener (see exams.ts)
  next?: Item; // with nothing dated in range, the next thing after it, named like an empty list's "Next up"
}): string {
  const upcoming = maxItems === null ? allUpcoming : allUpcoming.slice(0, maxItems);
  const todos = maxItems === null ? allTodos : allTodos.slice(0, maxItems - upcoming.length);
  const more = allUpcoming.length + allTodos.length - upcoming.length - todos.length;
  if (!upcoming.length && !todos.length) return greeted(hello, days === "all" ? "All clear: nothing coming up." : `All clear: nothing ${inRange(days)}.`);

  const sections: string[] = [];

  const lines = [
    hello
      ? `${hello}, here's ${days === "all" ? "everything coming up" : range(days)}:`
      : days === "all" ? "Everything coming up:" : days === 1 ? "Your day:" : `Next ${days} days:`,
  ];
  if (headsUp) lines.push(headsUp);
  if (!upcoming.length) lines.push(next && days !== "all" ? `Nothing ${inRange(days)}. Next up: ${eventLine(next, timeZone)}.` : "Nothing coming up.");
  for (const event of upcoming) {
    const date = new Date(event.dateTime!);
    // A reply ("what's coming up", "show everything") shows a later year's; the daily list, a week ahead, doesn't need it.
    const withYear = !hello && laterYear(date, now, timeZone);
    const when = event.allDay ? formatDayForUser(date, timeZone, withYear) : formatForUser(date, timeZone, withYear);
    const shown = showClass ? event : { ...event, course: null };
    lines.push("", `${dayTag(date, now, timeZone)}${when}`, `${named(shown, true)}${event.done ? " (done)" : ""}`);
  }
  sections.push(lines.join("\n"));

  // One to-do a line (Mr. Levine, 2026-11-12, after a user with 8 to-dos asked for "no spaces in between"), each
  // starting "- " right under "To do:", so a long one that wraps still reads as one item (Mr. Levine, 2026-11-13).
  if (todos.length) sections.push(`To do:\n${todos.map((event) => `- ${event.title}`).join("\n")}`);
  if (more) sections.push(moreLine(more));
  return sections.join("\n\n");
}

// The daily list's last line when it stops at its cap: reply MORE for only the rest (Mr. Levine, 2026-11-20; it said
// 'Reply "what's coming up"', which sent the whole list again).
export const MORE_WORD = "more";
export function moreLine(more: number): string {
  return `+${more} more. Reply MORE to see them.`;
}

// "[Today] " or "[Tomorrow] " in front of an item's date, like legacy's; nothing for a later day.
function dayTag(date: Date, now: Date, timeZone: string): string {
  const day = localDate(date, timeZone);
  if (day === localDate(now, timeZone)) return "[Today] ";
  if (day === localDate(new Date(now.getTime() + 86_400_000), timeZone)) return "[Tomorrow] ";
  return "";
}

// A list with nothing in the look-ahead: an all-clear, or the next thing past it ("Nothing in the next 7 days. Next up:
// Fri, Nov 20: Final exam."). The daily one says when MyTextMate will text again, since it's sent only once until it
// changes (decided 2026-10-29, like legacy's plannerEmpty), and opens with the user's greeting.
export function quietText(next: Item | undefined, days: number, timeZone: string, daily: boolean, hello?: string): string {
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

// "A", "A and B", "A, B and C"
export function and(items: string[]): string {
  return items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items.at(-1)}` : items[0];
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
