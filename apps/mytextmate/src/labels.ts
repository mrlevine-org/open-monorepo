// Copied from the old app (src/integrations/canvas/labels.ts); Course now comes from canvas.ts.
import type { Course } from "./canvas.ts";
// Short class labels, by school, for lists and hide replies (decided 2026-11-03). A school's Canvas course codes come
// from its registration system, so each school gets its own rule once enough of its codes have been seen; any other
// school keeps its full codes. The full code stays saved, so "hide" still matches it and a rule can change any time.
const SHORTEN: Record<string, (code: string) => string> = {
  // "MAC 1105 - CRN 12348 - MWF - 202608" is "MAC 1105": the section number, meeting days and term mean nothing on a
  // list. All 858 partner-school courses of fall 2026 have this shape, and none of 286 students had two that shorten alike.
  "school.instructure.com": (code) => code.split(" - ")[0].trim(),
};

// Each course with its label: the school's short form, unless two of the student's courses with items ahead (`listed`,
// by course ID) would look alike, which then keep their full codes (/reflect counts those). Only listed courses count,
// so an old term's copy of a retaken class, with nothing ahead, never makes the current one long (decided 2026-11-04:
// it did for 16 students).
export function withLabels(domain: string, courses: Course[], listed: Set<number>): Course[] {
  const shorten = SHORTEN[domain];
  if (!shorten) return courses;
  const short = courses.map((course) => shorten(course.code) || course.code);
  return courses.map((course, index) => {
    const same = (label: string, other: number) => listed.has(courses[other].id) && label.toLowerCase() === short[index].toLowerCase();
    const alike = listed.has(course.id) && short.filter(same).length > 1;
    return alike ? course : { ...course, label: short[index] };
  });
}
