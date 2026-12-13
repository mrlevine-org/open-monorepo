// Time zone helpers built on Intl, so no date library is needed.
// A "local" Date here stores the user's wall-clock time in its UTC fields.

// The user's current wall-clock time, e.g. 3:45 PM in New York -> Date whose UTC fields read 15:45.
export function toLocal(date: Date, timeZone: string): Date {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
      .formatToParts(date)
      .map((part) => [part.type, Number(part.value)]),
  );
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second));
}

// "2026-10-20T15:00" in New York -> the real UTC moment. Checks twice so daylight-saving changes land correctly.
export function localToUtc(localDateTime: string, timeZone: string): Date {
  const wallClock = new Date(`${localDateTime}:00Z`);
  const offset = (date: Date) => toLocal(date, timeZone).getTime() - Math.floor(date.getTime() / 1000) * 1000;
  const firstGuess = new Date(wallClock.getTime() - offset(wallClock));
  return new Date(wallClock.getTime() - offset(firstGuess));
}

// e.g. "Tue, Oct 27", for an all-day event. `withYear` adds it: "Sat, Jun 12, 2027".
export function formatDayForUser(date: Date, timeZone: string, withYear = false): string {
  return new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", month: "short", day: "numeric", ...(withYear && { year: "numeric" }) }).format(date);
}

// e.g. "Tue, Oct 20, 3:00 PM", or "Sat, Jun 12, 2027, 3:00 PM" `withYear`.
export function formatForUser(date: Date, timeZone: string, withYear = false): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(withYear && { year: "numeric" }),
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

// Whether `date` falls in a later year than `now`, in the user's time zone: replies then show its year, so a date saved a
// year ahead can't pass for this year's (reflect 2026-11-15).
export function laterYear(date: Date, now: Date, timeZone: string): boolean {
  return toLocal(date, timeZone).getUTCFullYear() > toLocal(now, timeZone).getUTCFullYear();
}

// A time written without a colon ("meet Jordan 1230 tomorrow") gets one ("12:30"), so it's read like any other time,
// by the usual AM and PM rules (reflect 2026-11-15: one was dropped and its event saved all day). Only a 3 or 4 digit
// number from 100 to 1259 with real minutes, and only when the text has no other time. Never a year, a price, a phone
// number, a room, a course ("MAC 1105"), a street number or a count ("100 pages"), or a number after a month name.
const BARE_TIME = /(^|[\s(,@~-])(0?)(1[0-2]|[1-9])([0-5]\d)(\s*(?:a\.?m\.?|p\.?m\.?|a|p))?(?=$|[\s),.!?;-])/gi;
const OTHER_TIME = /\d:\d\d|\b\d{1,2}\s*(a\.?m\.?|p\.?m\.?)(?![a-z])|\b(noon|midnight)\b/i;
const NOT_BEFORE = /(\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?|\b(room|rm|suite|ste|apt|unit|bldg|building|hall|exit|route|rte|rt|hwy|highway|flight|bus|no\.?|number|class|course|section|sec|page|pages|chapter|ch|lot|gate|zip)|#|\$|\d[\s-]?)\s*$/i;
// A course: capital letters ("MAC 1105"), or a common subject written small ("bio 1010").
const CODE_BEFORE = /\b[A-Z]{2,4}\s*$/;
const SUBJECT_BEFORE = /\b(bio|chem|chm|psy|psych|eng|enc|mac|mat|math|bsc|his|hist|phy|phys|eco|econ|soc|spc|sta|stat|cop|cgs|cis|cs|cse|art|mus|phi|rel|pos|amh|syg|eex|acg|fin|gen|spn|fre|ast|geo|gly|ant|edu|nur|hsc|ism|qmb)\s*$/i;
const NOT_AFTER = /^\s*(-?\s*\d|%|\$|(pages?|words?|calories|cal|points?|pts|dollars|bucks|miles?|mi|km|steps|mg|ml|lbs?|pounds|oz|minutes?|mins?|hours?|hrs?|seconds?|people|students|kids|reps|sets|questions|problems|exam|quiz|test|class|lab|hw|homework|final|midterm|essay|paper|assignment|project|lecture|discussion)\b|([A-Z][a-z]*\s+){0,3}(st|street|ave|avenue|rd|road|blvd|boulevard|dr|drive|ln|lane|way|ct|court|pl|place|pkwy|parkway|hwy|ter|terrace|cir|circle|trl|trail)\b\.?)/i;

// A phone number, however it's written ("(844) 625-5299", "844-625-5299", "844.625.5299"): "(844)" was read as 8:44 AM
// (reflect 2026-11-19).
const PHONE = /\(?\b\d{3}\)?[\s.-]*\d{3}[\s.-]?\d{4}\b/g;

export function colonTimes(text: string): string {
  if (OTHER_TIME.test(text)) return text;
  const phones = [...text.matchAll(PHONE)].map((match) => [match.index!, match.index! + match[0].length]);
  const found: { index: number; length: number; time: string }[] = [];
  for (const match of text.matchAll(BARE_TIME)) {
    const [whole, before, , hour, minutes, ampm = ""] = match;
    const at = match.index! + before.length;
    if (phones.some(([start, end]) => at >= start && at < end)) continue;
    if (NOT_BEFORE.test(text.slice(0, at)) || CODE_BEFORE.test(text.slice(0, at)) || SUBJECT_BEFORE.test(text.slice(0, at)) || NOT_AFTER.test(text.slice(match.index! + whole.length))) continue;
    found.push({ index: at, length: whole.length - before.length, time: `${hour}:${minutes}${ampm}` });
  }
  // Two such numbers can't both be the time, so neither is read as one.
  if (found.length !== 1) return text;
  const [{ index, length, time }] = found;
  return text.slice(0, index) + time + text.slice(index + length);
}
