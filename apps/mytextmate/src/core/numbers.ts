import type { Action } from "./actions";

// Lists number their items, and a reply can use the number: "done 3", "remind me 2", "delete 1 and 4" (decided
// 2026-11-01). A number means that item in the last list the user got (users.listIds), since numbers change as events
// pass. Code works it out, not the AI: the AI sees each number swapped for its event's title, and its update or delete
// then points at that event. A bare number counts only after a word like done, remind or delete, so "move 3 to 4pm"
// moves item 3, and "remind me at 5" is still a time.
const VERB = String.raw`\b(?:done(?: with)?|finished|completed|remind me(?: about| of)?|remind|delete|remove|rm|cancel|move|skip|hide)`;
// A number not followed by what makes it a time, date or amount ("5:30", "2pm", "3rd", "2 days").
const NUMBER = String.raw`#?(\d{1,2})(?!\d|\s*(?::|\/|\.\d|am\b|pm\b|a\b|p\b|st\b|nd\b|rd\b|th\b|o'?clock|hours?\b|hrs?\b|mins?\b|minutes?\b|days?\b|weeks?\b))`;
const NUMBERS = new RegExp(String.raw`(${VERB}\s+(?:(?:no\.?|number)\s*)?)(${NUMBER}(?:\s*(?:,|and|&)\s*${NUMBER})*)`, "gi");
// "3 done", "#3 is done"
const DONE_AFTER = new RegExp(String.raw`^(\s*)${NUMBER}(?=\s+(?:is\s+)?(?:done|finished)\b)`, "i");

// The text with each list number swapped for its event's title in quotes, and the events they name, in order.
// Numbers past the end of the list, or for events no longer saved, are left as typed.
export function readNumbers(text: string, listIds: string[], titles: Map<string, string>): { text: string; ids: string[] } {
  const ids: string[] = [];
  const swap = (typed: string, digits: string) => {
    const id = listIds[Number(digits) - 1];
    const title = id && titles.get(id);
    if (!title) return typed;
    ids.push(id);
    return `"${title}"`;
  };
  let swapped = text.replace(NUMBERS, (_, verb: string, numbers: string) => verb + numbers.replace(new RegExp(NUMBER, "gi"), swap));
  if (!ids.length) swapped = swapped.replace(DONE_AFTER, (typed, space: string, digits: string) => space + swap(typed.trim(), digits));
  return { text: swapped, ids: [...new Set(ids)] };
}

// Points the AI's updates and deletes at the numbered events, in order, when there's one for each number. Otherwise the
// AI's own reading stands, since the text may mix numbers with names.
export function pointAtNumbers(actions: Action[], ids: string[]): Action[] {
  const targets: Action[] = actions.filter((action) => action.type === "updateEvent" || action.type === "deleteEvent");
  if (!ids.length || targets.length !== ids.length) return actions;
  return actions.map((action) => {
    const index = targets.indexOf(action);
    if (index < 0) return action;
    if (action.type === "deleteEvent") return { type: "deleteEvent", eventId: ids[index] };
    if (action.type === "updateEvent") return action.eventId === null ? { type: "updateEvent", eventId: ids[index], done: true } : { ...action, eventId: ids[index] };
    return action;
  });
}
