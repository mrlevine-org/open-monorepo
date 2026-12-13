import { plainText } from "./plainText";
import type { Course, Group, Muted, StoredEvent } from "./store";

// Hiding by text (Canvas slices 8a and 8b, 2026-10-29): the AI copies the user's words ("ENC1101", "peer reviews",
// "bio study group", "club fair"), and code matches them to the classes, groups, item types and single items the
// user's hidden list holds, shaped like legacy's.

// Each kind of planner item a user can hide, by its type, with the name the reply uses and the words that mean it.
// Legacy's most hidden types (2026-10-29): pages 305, Canvas to-dos 217, peer reviews 189, calendar events 151.
const ITEM_TYPES: { type: string; name: string; words: string[] }[] = [
  { type: "assignment", name: "assignments", words: ["assignment", "homework", "hw"] },
  { type: "quiz", name: "quizzes", words: ["quiz", "quizzes", "test"] },
  { type: "discussion_topic", name: "discussions", words: ["discussion", "discussion post", "discussion board"] },
  { type: "wiki_page", name: "pages", words: ["page", "wiki page", "canvas page"] },
  { type: "assessment_request", name: "peer reviews", words: ["peer review"] },
  { type: "calendar_event", name: "calendar events", words: ["calendar event", "canvas event"] },
  { type: "planner_note", name: "Canvas to-dos", words: ["canvas to-do", "canvas todo", "planner note", "note"] },
  { type: "announcement", name: "announcements", words: ["announcement"] },
];

// The kinds a student can hide on the settings page: every kind but announcements, which pulls already skip.
export const HIDEABLE_TYPES: { type: string; name: string }[] = ITEM_TYPES.filter((item) => item.type !== "announcement").map(({ type, name }) => ({ type, name }));

export interface Matched {
  classes: Course[];
  groups: Group[];
  types: { type: string; name: string }[];
  items: StoredEvent[]; // single pulled items
  unknown: string[]; // words that matched nothing
}

// Matches each of the user's words to an item type; else, for a word with "group" in it, to groups first; else to every
// class whose code or name holds it ("bio" hides both BSC2010 Biology and BSC2011 Biology Lab, and the reply names
// each: decided 2026-10-29), then to groups, then to single `items` by title.
export function matchHidden(words: string[], { courses, groups, items }: { courses: Course[]; groups: Group[]; items: StoredEvent[] }): Matched {
  const matched: Matched = { classes: [], groups: [], types: [], items: [], unknown: [] };
  const add = <T>(list: T[], found: T[], same: (a: T, b: T) => boolean) => {
    for (const each of found) if (!list.some((other) => same(other, each))) list.push(each);
  };
  for (const word of words) {
    const key = squash(word.replace(/^(my|the)\s+/i, "").replace(/\s+(class|classes|course|courses)$/i, ""));
    const itemType = ITEM_TYPES.find((item) => item.words.some((each) => [squash(each), `${squash(each)}s`].includes(key)));
    if (itemType) {
      add(matched.types, [itemType], (a, b) => a.type === b.type);
      continue;
    }
    const groupKey = key.replace(/groups?$/, "") || key;
    const inGroups = groupKey.length < 2 ? [] : groups.filter((group) => squash(group.name).includes(groupKey));
    const inClasses = key.length < 2 ? [] : courses.filter((course) => squash(course.code).includes(key) || squash(course.name).includes(key));
    const inItems = key.length < 3 ? [] : items.filter((item) => squash(item.title).includes(key));
    const saysGroup = /\bgroups?\b/i.test(word);
    if (saysGroup && inGroups.length) add(matched.groups, inGroups, (a, b) => a.id === b.id);
    else if (inClasses.length) add(matched.classes, inClasses, (a, b) => a.id === b.id);
    else if (inGroups.length) add(matched.groups, inGroups, (a, b) => a.id === b.id);
    else if (inItems.length) add(matched.items, inItems, (a, b) => a.id === b.id);
    else matched.unknown.push(word);
  }
  return matched;
}

// The hidden list with what matched added (hide) or taken off (show). An item is kept by its external ID; showing one
// also takes off legacy's bare ID for it ("assignment:123" was hidden in legacy as 123).
export function changeMuted(muted: Muted, matched: Matched, hide: boolean): Muted {
  const change = <T>(list: T[] | undefined, values: T[]) =>
    hide ? [...new Set([...(list ?? []), ...values])] : (list ?? []).filter((value) => !values.includes(value));
  const itemIds = matched.items.map((item) => item.externalId!);
  const bareIds = hide ? [] : itemIds.map((id) => Number(id.split(":")[1]));
  const changed: Muted = {
    ...muted,
    classes: change(muted.classes, matched.classes.map((course) => course.id)),
    groups: change(muted.groups, matched.groups.map((group) => group.id)),
    types: change(muted.types, matched.types.map((item) => item.type)),
    events: change<number | string>(muted.events, [...itemIds, ...bareIds]),
  };
  // Empty lists are left out, so a user who never hid anything keeps "{}".
  return Object.fromEntries(Object.entries(changed).filter(([, list]) => list?.length));
}

// Lists put "Quiz:" before a pulled quiz's title, as legacy did for every type ("Quiz: VLN6"), unless the title already
// says it ("Exam 2"). Only quizzes: other types' titles say what to do, and a quiz looks like homework without it
// (decided 2026-11-03: 236 of 740 partner-school quiz titles don't say quiz, test or exam).
const QUIZ_SAID = /\b(quiz|quizzes|test|exam|midterm|final)\b/i;

// e.g. "Quiz" for "quiz:123" titled "Chapter 5", or null.
export function typeLabel(externalId: string, title: string): string | null {
  return externalId.startsWith("quiz:") && !QUIZ_SAID.test(title) ? "Quiz" : null;
}

// The reply's name for a hidden item type, e.g. "peer reviews".
export function typeName(type: string): string {
  return ITEM_TYPES.find((item) => item.type === type)?.name ?? type;
}

// Lowercase letters and digits only, so "ENC 1101", "enc1101" and "Enc-1101" match, and "Español" matches the plain
// "Espanol" that's saved.
function squash(text: string): string {
  return plainText(text).toLowerCase().replace(/[^a-z0-9]/g, "");
}
