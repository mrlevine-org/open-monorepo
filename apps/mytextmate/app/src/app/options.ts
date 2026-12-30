import type { Choice, Settings } from "./api";
import { formatTime } from "./time";

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export const DAYS: Choice<number>[] = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((label, i) => ({ value: (i + 1) % 7, label }));
export const SEND_TIMES: Choice<string>[] = range(0, 23).map((hour) => `${String(hour).padStart(2, "0")}:00`).map((value) => ({ value, label: formatTime(value) }));
export const MAX_ITEMS: Choice<number>[] = [...range(1, 8).map((value) => ({ value, label: `${plural(value, "event")} at a time` })), { value: 0, label: "All my events at a time" }];
export const LOOK_AHEAD: Choice<number>[] = range(1, 7).map((value) => ({ value, label: `${plural(value, "day")} in advance` }));

const US_ZONES: Choice<string>[] = [
  { value: "America/New_York", label: "Eastern Time" },
  { value: "America/Chicago", label: "Central Time" },
  { value: "America/Denver", label: "Mountain Time" },
  { value: "America/Phoenix", label: "Arizona Time" },
  { value: "America/Los_Angeles", label: "Pacific Time" },
  { value: "America/Anchorage", label: "Alaska Time" },
  { value: "Pacific/Honolulu", label: "Hawaii Time" },
];
export const TIME_ZONES: Choice<string>[] = [
  ...US_ZONES,
  ...Intl.supportedValuesOf("timeZone").filter((zone) => !US_ZONES.some(({ value }) => value === zone)).map((value) => ({ value, label: value.replaceAll("_", " ") })),
];

export const GREETINGS: Choice<string>[] = [
  { value: "", label: "Good morning" },
  ...["Aloha", "Bonjour", "Ciao", "Dear", "Greetings", "Guten Tag", "Hello", "Hey", "Hi", "Hola", "Howdy", "Kon'nichiwa", "Namaste", "Ni Hao", "Privet", "Salaam", "Salutations", "Shalom", "Yo"].map((value) => ({ value, label: value })),
];

// Every kind Canvas sends but announcements, which MyTextMate already skips.
export const CANVAS_TYPES: Choice<string>[] = [
  { value: "assignment", label: "Assignment" },
  { value: "calendar_event", label: "Calendar Event" },
  { value: "discussion_topic", label: "Discussion Topic" },
  { value: "assessment_request", label: "Peer Review" },
  { value: "planner_note", label: "Planner Note" },
  { value: "quiz", label: "Quiz" },
  { value: "wiki_page", label: "Wiki Page" },
];

export const EVENT_TYPES = ["Appointment", "Assignment", "Event", "Exam", "Meeting", "Note", "Quiz"];

export const DEFAULT_SETTINGS: Settings = {
  sendTime: "07:00",
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  days: [0, 1, 2, 3, 4, 5, 6],
  greeting: "",
  name: "",
  maxItems: 0,
  lookAheadDays: 7,
  showClass: true,
  showCompleted: false,
  hiddenCourses: [],
  hiddenGroups: [],
  hiddenTypes: [],
};

// The choices, with the person's own first when it isn't one of them: a list set by text to 6:45 AM still shows it.
export function withCurrent<T>(choices: Choice<T>[], value: T, label: string): Choice<T>[] {
  return choices.some((choice) => choice.value === value) ? choices : [{ value, label }, ...choices];
}
