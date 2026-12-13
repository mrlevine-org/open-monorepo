import type { UserChanges } from "./actions";
import { savedGreeting } from "./format";
import { changeMuted, type Matched } from "./hiding";
import { nextSendAt } from "./schedule";
import * as store from "./store";

// A text that's only a time ("7am"), or a correction of one ("no 9pm"), right after a text of ours about the list's time
// ('Want a different time? Text "send my list at 7am"', "Settings updated: daily text at 9:00 AM") asks for the list at
// that time: "7am" became an event named "7am", with a reminder at 6 AM (reflect 2026-11-23). Returns the text as
// "send my list at 7am", which the AI reads reliably, or unchanged.
const LIST_TIME_ANSWER = /^\s*(?:(?:no|nope|actually|i meant|sorry)\b[,.!]?\s*)?(\d{1,2}(?::\d\d)?\s*(?:a\.?m\.?|p\.?m\.?|a|p)?)\s*[.!]?\s*$/i;
const ABOUT_LIST_TIME = /send my list at|daily text at|list already comes at/i;

export function asListTime(text: string, ours: string | null | undefined): string {
  const time = text.match(LIST_TIME_ANSWER)?.[1];
  return time && ours && ABOUT_LIST_TIME.test(ours) ? `send my list at ${time.trim()}` : text;
}

// A user's settings, changed by text or on the settings page by the same rules (settings page slice 2, 2026-11-10).
export type Settings = Omit<UserChanges, "hide" | "show">;

// A greeting or name: words of letters (and ' . -), 30 characters at most, without the punctuation around it
// ("good morning sunshine!"). Anything else, like a link or a number, is dropped (decided 2026-10-30: any short greeting).
// A name is up to 3 words, a greeting up to 5 ("Du bist gut genug": Mr. Levine, 2026-11-13; it was 3).
export const NAME_WORDS = 3;
export const GREETING_WORDS = 5;
export function shortWords(text: string, maxWords = NAME_WORDS): string | undefined {
  const trimmed = text.trim().replace(/^[^\p{L}]+|[^\p{L}.]+$/gu, "").replace(/\s+/g, " ");
  return trimmed && trimmed.length <= 30 && trimmed.split(" ").length <= maxWords && /^[\p{L}' .-]+$/u.test(trimmed) ? trimmed : undefined;
}

// Hides or shows what matched, by text or on the settings page (settings page slice 3, 2026-11-10). Hiding a class or
// item type removes its items now, and a single item is flagged hidden or shown right away. Returns whether a pull is
// needed: a hidden group's items go, and a shown class, group or item type's come back, with the next pull.
export async function saveHiding(db: D1Database, user: store.User, matched: Matched, hiding: boolean): Promise<boolean> {
  user.muted = changeMuted(user.muted, matched, hiding);
  const ids = matched.items.map((item) => item.id);
  await store.setMuted(
    db,
    user.id,
    user.muted,
    hiding ? { courses: matched.classes.map((course) => course.code), types: matched.types.map((item) => item.type), hideIds: ids } : { showIds: ids },
  );
  return matched.groups.length > 0 || (!hiding && (matched.classes.length > 0 || matched.types.length > 0));
}

// Saves only what changed, so every other setting keeps following its default (Mr. Levine, 2026-10-30). A time-of-day
// greeting ("Good morning") is saved as none, so it follows the send time (decided 2026-10-30). A new send time, time
// zone or skip days moves the next list to its next time to come: one that already passed today starts tomorrow (Mr.
// Levine, 2026-11-20, after a new student who set 8:30 AM at 1:21 PM got a "Good morning" list right away; it sent
// today's list then, decided 2026-10-28). `user` is updated in place, so later changes in the same text use the new settings.
export async function saveSettings(db: D1Database, user: store.User, settings: Settings, now: Date): Promise<void> {
  if (settings.greeting) settings.greeting = savedGreeting(settings.greeting);
  await store.updateUser(db, user.id, settings);
  Object.assign(user, settings);
  if (settings.name === "") user.name = null;
  if (settings.greeting === "") user.greeting = null;
  if (settings.sendTime || settings.timeZone || settings.skipDays) {
    const next = nextSendAt(user, now);
    await store.setNextSendAt(db, user.id, next);
    user.nextSendAt = next?.toISOString() ?? null;
  }
}
