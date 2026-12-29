import type { Repeat } from "./repeats";

// Every input becomes a list of these actions (see CLAUDE.md Role of AI).
// Names are a CRUD verb plus the table they change.
export type Action =
  // localDateTime is "YYYY-MM-DDTHH:mm" in the user's time zone; none for a to-do.
  // remind: also text the user (see Remind below).
  // repeat: "daily" for an obvious habit (meds, vitamins), which always has a time and a reminder; or a weekly or
  // monthly rule (see repeats.ts), whose localDateTime is its first time.
  // unsupportedRepeat: they asked for a repeat we can't do yet ("every other tuesday"), so this is only the next one.
  // allDay: a date with no time ("pack for Orlando tomorrow"), whose localDateTime is 23:59 that day.
  // appointment: something they go to at that time (dentist, class, meeting), not a task they do: the reminder tip waits
  // for a day with one (tips by moment, 2026-11-02).
  | { type: "createEvent"; title: string; localDateTime?: string; remind?: Remind; repeat?: Repeat; unsupportedRepeat?: true; allDay?: true; appointment?: true }
  // days: a range they asked for ("next 30 days"), or "all" for everything; otherwise their lookAheadDays.
  // date: "YYYY-MM-DD" in the user's time zone, when they ask about one day ("anything on nov 4?"): only that day shows.
  // hidden: they ask what they've hidden ("what's hidden?").
  // from, through: a stretch they asked about ("what's in January", "anything between now and March"), "YYYY-MM-DD" in
  // the user's time zone, both ends included: only those days show, with no to-dos (#531).
  // title, eventIds: a question about saved items by name ("when is my dentist appt?"): their words, as typed, and every
  // saved item it could be; none means nothing by that name is saved (#524).
  | { type: "readEvents"; days?: number | "all"; date?: string; hidden?: true; from?: string; through?: string; title?: string; eventIds?: string[] }
  | { type: "updateEvent"; eventId: string; title?: string; localDateTime?: string; done?: boolean; remind?: Remind; allDay?: boolean }
  // One time of a weekly or monthly repeat is off ("no book club march 12"): that local day, "YYYY-MM-DD", is skipped
  // and the rest of the repeat stays (Mr. Levine, 2026-11-23).
  | { type: "updateEvent"; eventId: string; skip: string; title?: never; localDateTime?: never; done?: never; remind?: never; allDay?: never }
  // Done with something no longer saved (past events are deleted as they pass): only the win is left to give.
  | { type: "updateEvent"; eventId: null; title: string; done: true }
  | { type: "deleteEvent"; eventId: string }
  // "Delete" or "remove" something that isn't saved never adds it (reflect 2026-11-12): the reply says nothing by that
  // name is on that day ("YYYY-MM-DD", local), or on their list with no day, and lists what is.
  | { type: "deleteEvent"; eventId: null; title: string; localDate?: string }
  | { type: "createFeedback"; body: string; feature?: true }
  | { type: "updateUser"; changes: UserChanges };

// true: text at the time ("remind me to leave at 5:30"). "early": an hour before, for an appointment or event they go to
// ("remind me dentist appt 10/28 @ 11"): a text at 11:00 would come when they should already be there (2026-10-27).
// { at }: a time they named for a saved event's reminder, "YYYY-MM-DDTHH:mm" local ("remind me to do the quiz today at
// 11:30" for a quiz due at 1:30): the time they name wins (reflect 2026-11-17).
export type Remind = true | "early" | { at: string };

// Settings a user can change by text. Each is checked before saving.
export interface UserChanges {
  sendTime?: string; // "HH:mm"
  timeZone?: string; // e.g. "America/Chicago"
  lookAheadDays?: number;
  skipDays?: number[]; // 0 = Sunday
  greeting?: string | null; // how daily lists open ("Yo"): up to 5 words, letters only; null follows the send time
  name?: string; // what lists call them ("Sam")
  maxItems?: number; // most items in a daily list, 1 to 20; 0 for no limit
  showClass?: boolean; // a pulled item's class on the daily list ("Essay 2 (ENC1101)")
  // The user's words for classes, groups, kinds of items or single items to hide from their lists, or bring back
  // ("ENC1101", "bio study group", "peer reviews", "club fair"). Code matches them (see hiding.ts).
  hide?: string[];
  show?: string[];
}
