// The one tip at the end of a daily list, copied from the old app's src/core/tips.ts (and TipHistory from store.ts):
// only choosing a tip. Recording that one was shown (tipsShown, lastTipAt) and which features a text used belong to the
// sending and replying code.
import type { Db, Item } from "./list.ts";
import { localDate, toLocal } from "./time.ts";


// One tip at the end of a digest teaches a feature the user hasn't used yet (decided 2026-10-26).
// Each tip shows once, and never for a feature the user already uses.
// Tips by moment (Mr. Levine, 2026-11-02): tips are rare and come when the user needs them. A tip shows only when its
// moment comes, and a user gets at most one a week. The greeting, every-other-week, to-do and "what's hidden?" tips are
// dropped until real texts show a moment for them; their features stay here so /reflect still sees them used.
export const FEATURES = ["done", "remind", "habit", "repeat", "biweekly", "schedule", "todo", "name", "hide", "hidden", "settings", "invite"] as const;
export type Feature = (typeof FEATURES)[number];

// Shown once to moved students, though their other tips are held (see buildDigest, decided 2026-11-06).
export const NAME_TIP = `Tip: want your list to call you something else? Text "call me" and a name.`;

// The tips with a moment, in order.
const TIMED: Feature[] = ["remind", "done", "habit", "repeat", "schedule", "hide", "settings", "invite"];
// The settings tip's moment: this many capped lists in the last 4 weeks, today's included (Mr. Levine, 2026-11-10).
const CAPPED_LISTS = 3;
// The invite tip's moment: this many lists in the last 4 weeks, today's included (referral slice 3, decided 2026-11-09).
const LISTS_BEFORE_INVITE = 7;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const TIP_EVERY_MS = 7 * DAY;
// A to-do this old may be done and not cleared: the done tip's moment.
const STALE_TODO_MS = 3 * DAY;
// How far back the habit, weekly repeat and list time moments look (reply wording is kept 30 days).
export const HISTORY_DAYS = 28;
// The earliest list time a tip offers, like the reply that offers an earlier list (decided 2026-10-27).
const EARLIEST_LIST_HOUR = 5;

// Whether a week has passed since the user's last tip, so the digest only reads their history when a tip could show.
export function tipDue(lastTipAt: string | null, now: Date): boolean {
  return !lastTipAt || now.getTime() - Date.parse(lastTipAt) >= TIP_EVERY_MS;
}

// The tip whose moment has come, for a feature the user doesn't know yet, or null. `upcoming` (numbered first) always
// have a dateTime; `todos` never do.
export function pickTip({
  upcoming,
  todos,
  known,
  now,
  timeZone,
  sendTime,
  lastTipAt,
  history = { addedReplies: [], listAsks: [], hiddenByClass: {}, cappedLists: 0, lists: 0, canvas: false },
  maxItems = null,
  capped = false,
}: {
  upcoming: Item[];
  todos: Item[];
  known: string[];
  now: Date;
  timeZone: string;
  sendTime: string;
  lastTipAt: string | null;
  history?: TipHistory;
  maxItems?: number | null; // the list's cap, or null for none
  capped?: boolean; // whether today's list stops at its cap ("+3 more")
}): { feature: Feature; text: string } | null {
  if (!tipDue(lastTipAt, now)) return null;
  for (const feature of TIMED) {
    if (known.includes(feature)) continue;
    const text = tipText(feature, { upcoming, todos, now, timeZone, sendTime, history, maxItems, capped });
    if (text) return { feature, text };
  }
  return null;
}

interface Moment {
  upcoming: Item[];
  todos: Item[];
  now: Date;
  timeZone: string;
  sendTime: string;
  history: TipHistory;
  maxItems: number | null;
  capped: boolean;
}

// Null until the tip's moment.
function tipText(feature: Feature, { upcoming, todos, now, timeZone, sendTime, history, maxItems, capped }: Moment): string | null {
  switch (feature) {
    // It says what a reminder is (decided 2026-11-01: "want a reminder text too?" wasn't understood), and names the
    // event in a few of its own words, since lists have no numbers (decided 2026-11-06). Its moment: an
    // appointment today, something they go to, at least an hour away, so the text can come an hour before. Never a
    // Canvas item: those are due dates, not places to be.
    case "remind": {
      const today = localDate(now, timeZone);
      const index = upcoming.findIndex(
        (event) =>
          event.appointment &&
          !event.done &&
          !event.remindAt &&
          !event.allDay &&
          !event.externalId &&
          localDate(new Date(event.dateTime!), timeZone) === today &&
          Date.parse(event.dateTime!) - now.getTime() >= HOUR,
      );
      if (index < 0) return null;
      return `Tip: want a separate text an hour before ${shortTitle(upcoming[index].title)}? Reply "remind me about ${replyWords(upcoming[index].title)}".`;
    }
    // Dated events clear themselves once they pass, so "done" only matters for a to-do, which stays until it's done.
    // Its moment: a to-do that has sat 3+ days. It names the to-do in a few of its own words.
    case "done": {
      const index = todos.findIndex((todo) => todo.createdAt && now.getTime() - Date.parse(todo.createdAt) >= STALE_TODO_MS);
      if (index < 0) return null;
      return `Tip: done with ${shortTitle(todos[index].title)}? Reply "done ${replyWords(todos[index].title)}" to clear it.`;
    }
    // Its moment: the same thing added for two days in a row, with a time, in their own words.
    case "habit": {
      const pair = sameTitleApart(addedLines(history), [1]);
      if (!pair?.time) return null;
      return `Tip: ${pair.title} every day? Text "${pair.title.toLowerCase()} every day ${spokenTime(pair.time)}" and I'll text you each day at that time.`;
    }
    // Its moment: the same thing added for the same weekday in two different weeks.
    case "repeat": {
      const pair = sameTitleApart(addedLines(history), [7, 14]);
      if (!pair) return null;
      const day = pair.weekday.toLowerCase();
      return `Tip: ${pair.title} every ${pair.weekday}? Text "${pair.title.toLowerCase()} every ${day}${pair.time ? ` ${spokenTime(pair.time)}` : ""}" and it stays on your list each week.`;
    }
    // Its moment: asking for their list before it came, on two different days. It offers the hour of the earliest ask,
    // never before 5 AM.
    case "schedule": {
      const early = history.listAsks.map((at) => toLocal(new Date(at), timeZone).toISOString()).filter((local) => local.slice(11, 16) < sendTime);
      if (new Set(early.map((local) => local.slice(0, 10))).size < 2) return null;
      const hour = Math.max(EARLIEST_LIST_HOUR, Math.min(...early.map((local) => Number(local.slice(11, 13)))));
      if (`${String(hour).padStart(2, "0")}:00` >= sendTime) return null;
      return `Tip: checking your list before it comes? Text "send my list at ${spokenTime(`${String(hour).padStart(2, "0")}:00`)}" to get it earlier.`;
    }
    // Its moment: they've hidden 2+ items from one class that's still on their list.
    case "hide": {
      const course = upcoming.find((event) => event.course && (history.hiddenByClass[event.course] ?? 0) >= 2)?.course;
      return course ? `Tip: don't need ${course} on your list? Reply "hide ${course}".` : null;
    }
    case "settings":
      return settingsTip({ upcoming, capped, history, maxItems });
    case "invite":
      return inviteTip(history);
    default:
      return null;
  }
}

// The settings page's tip (settings page slice 4, Mr. Levine, 2026-11-10). Its moment: today's list stops at its cap
// ("+3 more"), and so did 2 more in the last 4 weeks: the people a setting would help most (27% of partner-school lists are
// capped). Classes are named only for someone with pulled items. Shown to moved students too (see buildDigest).
export function settingsTip({ upcoming, capped, history, maxItems }: { upcoming: Item[]; capped: boolean; history: TipHistory; maxItems: number | null }): string | null {
  if (maxItems === null || !capped || history.cappedLists + 1 < CAPPED_LISTS) return null;
  const classes = upcoming.some((event) => event.externalId) ? ", or which classes it shows" : "";
  return `Tip: your list stops at ${maxItems} ${maxItems === 1 ? "item" : "items"}. Text "settings" to change that${classes}.`;
}

// The end of a "what's coming up" reply after that day's list stopped at its cap (reflect 2026-11-15: 4 of the 5
// students who asked had a capped list that day). It's the settings tip in other words, so it shares its once-ever: a
// person sees one or the other, once (Mr. Levine, 2026-11-15), and never after they've used settings.
export const MORE_EACH_DAY_TIP = 'Want more each day? Text "settings".';

// The ask to invite a friend (referral slice 3, decided 2026-11-09; Octalysis: Humanity Hero, Social Treasure, no Black
// Hat). Asked once, once someone has had a week of lists, so they know what they'd be inviting a friend to. Shown to
// moved students too (see buildDigest), since partner-school students are who the referrals are for first. Split like the invite
// itself (Mr. Levine, 2026-11-10): deadlines for someone whose Canvas works, a daily list for everyone else.
export const INVITE_TIP = {
  canvas: `Tip: know someone who'd like their deadlines texted too? Text "invite" for a link to send them.`,
  other: `Tip: know someone who'd like a daily list of what's coming up? Text "invite" for a link to send them.`,
};
export function inviteTip(history: TipHistory): string | null {
  return history.lists + 1 >= LISTS_BEFORE_INVITE ? INVITE_TIP[history.canvas ? "canvas" : "other"] : null;
}

// One "Added:" line from a reply, e.g. "Added: Mon, Nov 2, 9:00 PM: Vitamins" (format.ts eventLine).
interface AddedLine {
  title: string;
  date: string; // "YYYY-MM-DD"
  weekday: string; // "Mon"
  time?: string; // "HH:mm"; none for an all-day event
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const ADDED = /^Added: (Mon|Tue|Wed|Thu|Fri|Sat|Sun), (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{1,2})(?:, (\d{1,2}):(\d\d) (AM|PM))?: (.+)$/;

function addedLines(history: TipHistory): AddedLine[] {
  return history.addedReplies.flatMap(({ createdAt, body }) =>
    body.split("\n").flatMap((line) => {
      const match = line.trim().match(ADDED);
      if (!match) return [];
      const [, weekday, monthName, day, hour, minute, half, title] = match;
      const month = MONTHS.indexOf(monthName) + 1;
      const sent = new Date(createdAt);
      // The reply names no year: the date is on or after the day it was sent, so a January date sent in December is next year's.
      const year = sent.getUTCFullYear() + (month < sent.getUTCMonth() + 1 - 6 ? 1 : 0);
      const date = `${year}-${String(month).padStart(2, "0")}-${day.padStart(2, "0")}`;
      const time = hour ? `${String((Number(hour) % 12) + (half === "PM" ? 12 : 0)).padStart(2, "0")}:${minute}` : undefined;
      return [{ title, date, weekday, ...(time && { time }) }];
    }),
  );
}

// The latest title added for two dates this many days apart, if any.
function sameTitleApart(lines: AddedLine[], apart: number[]): AddedLine | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    const later = lines[i];
    const twin = lines.find(
      (other) => other !== later && other.title.toLowerCase() === later.title.toLowerCase() && apart.includes(Math.abs(Date.parse(later.date) - Date.parse(other.date)) / DAY),
    );
    if (twin) return later;
  }
  return null;
}

// "21:00" as "9pm", "07:30" as "7:30am".
function spokenTime(time: string): string {
  const [hour, minute] = time.split(":").map(Number);
  return `${hour % 12 || 12}${minute ? `:${String(minute).padStart(2, "0")}` : ""}${hour < 12 ? "am" : "pm"}`;
}

// A long title cut to its first 3 words, so a tip stays short.
// A title's first 3 words, lowercase, for a reply a tip suggests: "Send the invite to Sam" is "send the invite".
function replyWords(title: string): string {
  return title.split(/\s+/).slice(0, 3).join(" ").toLowerCase().replace(/[,:;.!?]+$/, "");
}

function shortTitle(title: string): string {
  const words = title.split(/\s+/);
  return words.length > 4 ? `${words.slice(0, 3).join(" ").replace(/[,:;]$/, "")}...` : title;
}


// What a person's last weeks show, read only when a tip could show today. Copied from the old app's store.ts, with the
// new tables' names: a reply's wording is kept 30 days, so the replies are the record.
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

export async function tipHistory(db: Db, personId: string, since: Date): Promise<TipHistory> {
  const from = since.toISOString();
  const [replies, asks, hidden, capped, lists, canvas] = await Promise.all([
    db.all<{ createdAt: string; body: string }>(
      "SELECT createdAt, body FROM texts WHERE personId = ? AND kind = 'reply' AND createdAt >= ? AND body LIKE '%Added: %' ORDER BY createdAt LIMIT 200",
      personId,
      from,
    ),
    db.all<{ createdAt: string }>(
      "SELECT createdAt FROM texts WHERE personId = ? AND direction = 'in' AND createdAt >= ? AND actions LIKE '%readEvents%' ORDER BY createdAt LIMIT 200",
      personId,
      from,
    ),
    db.all<{ course: string; n: number }>(
      "SELECT course, COUNT(*) AS n FROM items WHERE personId = ? AND externalId IS NOT NULL AND hidden = 1 AND course IS NOT NULL GROUP BY course",
      personId,
    ),
    db.all<{ n: number }>(`SELECT COUNT(*) AS n FROM texts WHERE personId = ? AND kind = 'list' AND createdAt >= ? AND ${CAPPED_SQL}`, personId, from),
    db.all<{ n: number }>("SELECT COUNT(*) AS n FROM texts WHERE personId = ? AND kind = 'list' AND status = 'sent' AND createdAt >= ?", personId, from),
    db.all<{ n: number }>("SELECT 1 AS n FROM sources WHERE personId = ? AND kind = 'canvas' AND brokenAt IS NULL", personId),
  ]);
  return {
    addedReplies: replies,
    listAsks: asks.map((row) => row.createdAt),
    hiddenByClass: Object.fromEntries(hidden.map((row) => [row.course, row.n])),
    cappedLists: capped[0]?.n ?? 0,
    lists: lists[0]?.n ?? 0,
    canvas: canvas.length > 0,
  };
}
