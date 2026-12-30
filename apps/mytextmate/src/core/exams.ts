import type { StoredEvent } from "./store";
import { localDate } from "./schedule";

// The exam heads-up at the top of the daily list, improved from legacy's "Good luck on your exam today!" (decided
// 2026-11-04): every exam in the next 7 days in one line, soonest first, naming 3 at most:
//   "Good luck on MAC 1105 today! Next: BSC 1010 tomorrow, CHM 1045 in 3 days."
//   "Exam in 5 days: BSC 1010."
//   "Exams: BSC 1010 tomorrow, CHM 1045 in 3 days."
// An exam is a title with "exam", "midterm" or "test" as a whole word, but not a review, study guide or the like (61 of
// 829 partner-school "exam" titles were). Canvas items are named by their class, texted events by their title.
// One marked as an exam in the app is one, whatever its title (#1335).

export const EXAM_DAYS = 7;
const MAX_NAMED = 3;
const DAY = 86_400_000;

// Checked against every partner-school title ahead on 2026-11-04: "Final Examination" counts; "Test Your Knowledge Quiz" (a weekly
// quiz), "Test Your Lockdown Browser", "Pre-Test", "Midterm Survey of Instruction", "Extra Credit for Civics Test",
// "Tests for Goodness of Fit" and "Exam 3 Report" don't.
const EXAM = /\b(exams?|examinations?|midterms?|test)\b/i;
const NOT_THE_EXAM =
  /\b(review|study|practice|prep|guide|wrapper|reflection|corrections?|retakes?|sign[- ]?ups?|registration|register|schedule|examples?|quiz(zes)?|survey|extra credit|notes|report|(pre|post)[- ]?test|test (your|my))\b/i;

export function isExam(title: string): boolean {
  return EXAM.test(title) && !NOT_THE_EXAM.test(title);
}

export function examHeadsUp(events: StoredEvent[], now: Date, timeZone: string, showClass: boolean): string | undefined {
  const today = Date.parse(localDate(now, timeZone));
  const seen = new Set<string>();
  const exams: { name: string; days: number }[] = [];
  for (const event of events) {
    if (!event.dateTime || event.done || !(event.type === "Exam" || isExam(event.title))) continue;
    const days = Math.round((Date.parse(localDate(new Date(event.dateTime), timeZone)) - today) / DAY);
    if (days < 0 || days > EXAM_DAYS) continue;
    const name = (showClass && event.course) || event.title;
    // Two items for one exam (an exam and its LockDown copy) are named once.
    const key = `${name.toLowerCase()} ${days}`;
    if (seen.has(key)) continue;
    seen.add(key);
    exams.push({ name, days });
  }
  if (!exams.length) return undefined;
  exams.sort((a, b) => a.days - b.days);

  const named = exams.slice(0, MAX_NAMED);
  const more = exams.length - named.length ? ` +${exams.length - named.length} more.` : "";
  const when = (days: number) => (days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`);
  const todays = named.filter((exam) => exam.days === 0).map((exam) => exam.name);
  const later = named.filter((exam) => exam.days > 0);
  const laterText = later.map((exam) => `${exam.name} ${when(exam.days)}`).join(", ");
  if (todays.length) return `Good luck on ${joinAnd(todays)} today!${later.length ? ` Next: ${laterText}.` : ""}${more}`;
  if (later.length === 1) return `Exam ${when(later[0].days)}: ${later[0].name}.${more}`;
  return `Exams: ${laterText}.${more}`;
}

function joinAnd(names: string[]): string {
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
