// The comparison before cutover (#19 slice 3, #331): the texts the new code would send in a window, worked out from a
// fill of the old database, beside the texts the old Worker sent in that window. Run by scripts/compare.ts on this PC
// only: both sides hold people's texts, which never enter the repo.
import { dailyList, type Db } from "./list.ts";
import { remindersDue } from "./reminders.ts";
import { digestOn, scheduled } from "./schedule.ts";
import { sendOrSkip } from "./send.ts";

const MINUTE = 60_000;
const DAY = 86_400_000;

export interface Sent {
  personId: string;
  kind: "list" | "reminder" | "habit";
  at: string; // UTC ISO: when it was due (new) or written (old)
  body: string;
}

// Every list, reminder and habit text the new code would send from `from` to `to`, leaving out `skip` (people with
// Canvas, until it's pulled: #330). Lists are worked out at their due minute, each person's at most once a day.
export async function workOutWindow(db: Db, from: Date, to: Date, skip: Set<string>): Promise<Sent[]> {
  const out: Sent[] = [];
  for (const person of await scheduled(db)) {
    if (skip.has(person.id)) continue;
    const dues = new Set<number>();
    for (let day = from.getTime(); day < to.getTime() + DAY; day += DAY) {
      const due = digestOn(new Date(day), person)?.getTime();
      if (due !== undefined && due >= from.getTime() && due < to.getTime()) dues.add(due);
    }
    for (const due of [...dues].sort()) {
      const at = new Date(due);
      const list = await dailyList(db, person.id, at);
      if ((await sendOrSkip(db, person.id, list, at)).send) out.push({ personId: person.id, kind: "list", at: at.toISOString(), body: list.body });
    }
  }
  for (let minute = Math.ceil(from.getTime() / MINUTE) * MINUTE; minute < to.getTime(); minute += MINUTE) {
    const at = new Date(minute).toISOString();
    for (const text of await remindersDue(db, new Date(minute))) if (!skip.has(text.personId)) out.push({ personId: text.personId, kind: text.kind, at, body: text.body });
  }
  return out.sort((a, b) => a.at.localeCompare(b.at) || a.personId.localeCompare(b.personId));
}

export interface Comparison {
  same: number;
  different: { old: Sent; new: Sent }[];
  onlyOld: Sent[];
  onlyNew: Sent[];
}

// Pairs each old text with a new one for the same person and kind within `slack` of it (the old Worker writes a text
// a few seconds to minutes after it's due), soonest first, then compares their wording.
export function compareTexts(newTexts: Sent[], oldTexts: Sent[], slackMs = 30 * MINUTE): Comparison {
  const unmatched = [...newTexts];
  const result: Comparison = { same: 0, different: [], onlyOld: [], onlyNew: [] };
  for (const old of [...oldTexts].sort((a, b) => a.at.localeCompare(b.at))) {
    const gap = (text: Sent) => Math.abs(Date.parse(text.at) - Date.parse(old.at));
    const candidates = unmatched.filter((text) => text.personId === old.personId && text.kind === old.kind && gap(text) <= slackMs);
    const match = candidates.sort((a, b) => gap(a) - gap(b))[0];
    if (!match) {
      result.onlyOld.push(old);
      continue;
    }
    unmatched.splice(unmatched.indexOf(match), 1);
    if (match.body === old.body) result.same++;
    else result.different.push({ old, new: match });
  }
  result.onlyNew = unmatched;
  return result;
}
