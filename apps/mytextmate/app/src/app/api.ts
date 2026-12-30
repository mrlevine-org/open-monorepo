// What the app asks of MyTextMate. The screens only know this, so the made-up data (demo.ts) and the real thing (live.ts)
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
  hiddenCourses: number[];
  hiddenGroups: number[];
  hiddenTypes: string[];
}

export interface Subscription {
  status: "free" | "none" | "active" | "pastDue" | "paused";
  paidBy: string | null; // the school that pays, or null
}

export interface Person {
  phone: string; // ten digits, or "" while they're still setting up
  school: School | null;
  settings: Settings;
  subscription: Subscription;
}

export interface School {
  domain: string;
  name: string;
  broken?: boolean; // Canvas stopped answering for them, so they need to connect again
}

export interface Item {
  id: string;
  title: string;
  type: string;
  course: string;
  due: string | null; // "2027-01-05T23:59" in their time zone, or null for a to-do
  allDay: boolean; // a date with no time, due at 23:59
  repeats: string; // "every Monday", or ""
  source: "text" | "canvas" | "calendar";
  hidden: boolean;
}

export interface Calendar {
  id: string;
  name: string;
  url: string; // only a new one's: a saved link stays private
  site?: string; // where a saved one is from, "calendar.google.com"
  broken?: boolean; // its link stopped working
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
  goesOut: string; // "Thu, Dec 31, 7:00 AM", or "" when no day has one
  quiet: boolean; // it says the same as the last one, so it won't be sent
  opener: string;
  items: { id: string; when: string; text: string; done: boolean }[];
  todos: { id: string; text: string; done: boolean }[];
  more: string;
}

export type Plan = "monthly" | "yearly";

// Something that won't work however often it's tried, in words for the person.
export class Problem extends Error {}

export abstract class Api {
  abstract sendCode(phone: string): Promise<void>;
  abstract checkCode(phone: string, code: string): Promise<void>; // signs in, or moves the person signed in to this number
  abstract begin(): Promise<void>; // starts setup for someone new, who gives their number at the end of it
  abstract reached(step: number): void; // counts a setup screen, and not who saw it
  abstract openLink(token: string): void; // signs in with the settings link in a text, for as long as it works
  abstract signOut(): Promise<void>;
  abstract deleteAccount(): Promise<void>;
  abstract account(): Promise<Account | null>; // null when signed out
  abstract schools(): Promise<School[]>;
  abstract connectSchool(domain: string): Promise<void>; // done once they're back from their school's Canvas login
  abstract saveSettings(change: Partial<Settings>): Promise<void>;
  abstract saveItem(item: Item): Promise<void>;
  abstract deleteItem(id: string): Promise<void>;
  abstract finishItem(id: string, done: boolean): Promise<void>;
  abstract saveCalendar(calendar: Calendar): Promise<void>;
  abstract deleteCalendar(id: string): Promise<void>;
  abstract nextList(): Promise<List>;
  // Each gives the address of the page to pay or cancel on, or null when it's done here.
  abstract subscribe(plan: Plan): Promise<string | null>;
  abstract manageSubscription(): Promise<string | null>;
}
