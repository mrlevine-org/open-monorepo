// What the app asks of MyTextMate. The screens only know this, so the made-up data (demo.ts) and the real thing (#1335)
// are interchangeable. Nouns are the glossary's: person, item, list, source.

export interface Settings {
  sendTime: string; // "07:00", in their time zone
  timeZone: string;
  days: number[]; // the days the list comes, 0 = Sunday
  greeting: string; // "" goes by the time of day: Good morning, afternoon or evening
  name: string;
  maxItems: number; // 0 for no limit
  lookAheadDays: number;
  showClass: boolean;
  showCompleted: boolean; // Canvas work already checked off there
  hiddenCourses: number[];
  hiddenGroups: number[];
  hiddenTypes: string[];
}

export interface Subscription {
  status: "trial" | "active" | "pastDue" | "paused" | "ended";
  paidBy: string | null; // the school that pays, or null
  trialEnds: string | null; // "2027-01-15"
}

export interface Person {
  phone: string; // ten digits
  school: School | null;
  settings: Settings;
  subscription: Subscription;
}

export interface School {
  domain: string;
  name: string;
  abbreviation: string;
}

export interface Item {
  id: string;
  title: string;
  type: string;
  course: string;
  due: string | null; // "2027-01-05T23:59" in their time zone, or null for a to-do
  source: "text" | "canvas" | "calendar";
  hidden: boolean;
}

export interface Calendar {
  id: string;
  name: string;
  url: string;
}

export interface Choice<T> {
  value: T;
  label: string;
}

export interface Account {
  person: Person;
  items: Item[];
  calendars: Calendar[];
  courses: Choice<number>[];
  groups: Choice<number>[];
}

// The next list as it will be texted, in parts, so each item can be tapped to finish it.
export interface List {
  goesOut: string; // "Thu, Dec 31, 7:00 AM"
  opener: string;
  items: { id: string; when: string; text: string; done: boolean }[];
  todos: { id: string; text: string; done: boolean }[];
  more: string;
}

export type Plan = "monthly" | "yearly";

// Something that went wrong, in words for the person.
export class Problem extends Error {}

export abstract class Api {
  abstract sendCode(phone: string): Promise<void>;
  abstract checkCode(phone: string, code: string): Promise<void>; // signs in, or moves the person signed in to this number
  abstract signOut(): Promise<void>;
  abstract deleteAccount(): Promise<void>;
  abstract account(): Promise<Account | null>; // null when signed out
  abstract schools(): Promise<School[]>;
  abstract connectSchool(domain: string): Promise<void>;
  abstract saveSettings(settings: Settings): Promise<void>;
  abstract saveItem(item: Item): Promise<void>;
  abstract deleteItem(id: string): Promise<void>;
  abstract finishItem(id: string, done: boolean): Promise<void>;
  abstract saveCalendar(calendar: Calendar): Promise<void>;
  abstract deleteCalendar(id: string): Promise<void>;
  abstract nextList(): Promise<List>;
  abstract subscribe(plan: Plan): Promise<void>;
}
