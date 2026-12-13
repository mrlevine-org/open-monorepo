import type { Action } from "./actions";
import type { KnownEvent } from "./interpreter";

// Two copies of one event lost a user's every-other-week series (2026-11-01): "House cleansed Tuesday at 8:20" added a
// one-time copy of their saved "House cleaned" every other Tuesday, and "it's on there twice" then deleted the series.
// So, whatever the AI answered (decided 2026-11-01):
// - A saved event texted again on the same day with a new time gets that time, instead of a copy.
// - Deleting one of two copies keeps the repeat.
// `events` leaves out pulled items (like Canvas), whose times come from where they're pulled from.
export function mergeCopies(actions: Action[], events: KnownEvent[]): Action[] {
  const deleting = new Set(actions.flatMap((action) => (action.type === "deleteEvent" ? [action.eventId] : [])));
  return actions.map((action) => {
    if (action.type === "createEvent" && action.localDateTime && !action.allDay && !action.repeat) {
      const saved = events.find(
        (event) =>
          !event.done &&
          event.localDateTime?.slice(0, 10) === action.localDateTime!.slice(0, 10) &&
          (event.allDay || event.localDateTime !== action.localDateTime) &&
          sameTitle(event.title, action.title),
      );
      if (!saved) return action;
      return { type: "updateEvent", eventId: saved.id, localDateTime: action.localDateTime, ...(saved.allDay && { allDay: false }), ...(action.remind && { remind: action.remind }) };
    }
    if (action.type === "deleteEvent") {
      const deleted = events.find((event) => event.id === action.eventId);
      if (!deleted?.repeat) return action;
      const copy = events.find(
        (event) => !event.repeat && event.localDateTime === deleted.localDateTime && !deleting.has(event.id) && sameTitle(event.title, deleted.title),
      );
      return copy ? { type: "deleteEvent", eventId: copy.id } : action;
    }
    return action;
  });
}

// An update keeps the event's title unless the text renames it (reflect 2026-11-05: a text naming an event by its date
// and a few of its words, then a new time, cut its title down to those words). So a new title that only drops words
// from the saved one keeps the saved one, unless the text says rename.
export function keepTitles(actions: Action[], events: KnownEvent[], text: string): Action[] {
  if (/\b(renam|retitl)/i.test(text)) return actions;
  return actions.map((action) => {
    if (action.type !== "updateEvent" || action.eventId === null || !action.title) return action;
    const saved = events.find((event) => event.id === action.eventId);
    if (!saved || !dropsWords(saved.title, action.title)) return action;
    const { title: _, ...rest } = action;
    return rest;
  });
}

// Whether `shorter` is `longer` with some of its words left out, in order ("Pick up bread" of "Pick up 6 loaves of bread").
function dropsWords(longer: string, shorter: string): boolean {
  const [x, y] = [words(longer), words(shorter)];
  if (y.length === 0 || y.length >= x.length) return false;
  let i = 0;
  for (const word of x) if (word === y[i]) i++;
  return i === y.length;
}

const words = (title: string) => title.toLowerCase().match(/[a-z0-9']+/g) ?? [];

// The same words, allowing one typo in each word of 5 letters or more ("cleansed" for "cleaned"). Short words must
// match exactly, so "Call mom" and "Call tom" stay apart.
function sameTitle(a: string, b: string): boolean {
  const [x, y] = [words(a), words(b)];
  return x.length > 0 && x.length === y.length && x.every((word, i) => word === y[i] || (Math.min(word.length, y[i].length) >= 5 && oneEdit(word, y[i])));
}

// Whether one letter added, removed or changed turns `a` into `b`.
function oneEdit(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1);
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}
