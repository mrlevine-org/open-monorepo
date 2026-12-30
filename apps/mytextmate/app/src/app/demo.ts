// Made-up data, so every screen can be tried in a browser with no phone, school or texts. Any number and any 6-digit
// code sign in. A number ending in 0 signs in as someone new, with no school and nothing on their list.
import { Injectable } from "@angular/core";
import { type Account, Api, type Calendar, type Item, type List, type Plan, type School, type Settings } from "./api";
import { DEFAULT_SETTINGS } from "./options";
import { addDays, formatDue, nowIn, weekday } from "./time";

const SCHOOLS: School[] = [
  { domain: "canvas.example.edu", name: "Example University" },
  { domain: "sample.example.edu", name: "Sample State College" },
  { domain: "demo.example.edu", name: "Demo Technical College" },
];
const COURSES = [
  { value: 1, label: "ENC 1101" },
  { value: 2, label: "BSC 2010" },
  { value: 3, label: "MAC 1105" },
];
const GROUPS = [{ value: 11, label: "Biology study group" }];

const later = <T>(value: T): Promise<T> => new Promise((resolve) => setTimeout(resolve, 350, value));

@Injectable()
export class DemoApi extends Api {
  private me: Account | null = null;
  private finished = new Set<string>();

  sendCode(_phone: string): Promise<void> {
    return later(undefined);
  }

  async checkCode(phone: string, _code: string): Promise<void> {
    await later(undefined);
    this.madeUp(phone);
  }

  // The same made-up person with another number, or a new one.
  private madeUp(phone: string): void {
    if (this.me) this.me.person.phone = phone;
    else {
      this.me = phone.endsWith("0") ? newPerson(phone) : student(phone);
      if (phone.endsWith("0")) this.me.person.subscription.status = "free"; // from before subscriptions
    }
  }

  begin(): Promise<void> {
    this.me = newPerson("");
    return later(undefined);
  }

  reached(_step: number): void {}

  openLink(_token: string): void {
    this.madeUp("5555550123");
  }

  signOut(): Promise<void> {
    this.me = null;
    this.finished.clear();
    return later(undefined);
  }

  deleteAccount(): Promise<void> {
    return this.signOut();
  }

  account(): Promise<Account | null> {
    return later(structuredClone(this.me));
  }

  schools(): Promise<School[]> {
    return later(SCHOOLS);
  }

  connectSchool(domain: string): Promise<void> {
    const me = this.signedIn();
    me.person.school = SCHOOLS.find((school) => school.domain === domain) ?? null;
    // One school pays for its students, to try that end of setup.
    if (domain === "sample.example.edu") me.person.subscription = { status: "active", paidBy: me.person.school!.name };
    me.items = [...me.items.filter((item) => item.source !== "canvas"), ...canvasItems(nowIn(me.person.settings.timeZone))];
    me.courses = COURSES;
    me.groups = GROUPS;
    return later(undefined);
  }

  saveSettings(change: Partial<Settings>): Promise<void> {
    Object.assign(this.signedIn().person.settings, structuredClone(change));
    return later(undefined);
  }

  saveItem(item: Item): Promise<void> {
    const me = this.signedIn();
    me.items = [...me.items.filter(({ id }) => id !== item.id), { ...item }];
    return later(undefined);
  }

  deleteItem(id: string): Promise<void> {
    const me = this.signedIn();
    me.items = me.items.filter((item) => item.id !== id);
    return later(undefined);
  }

  finishItem(id: string, done: boolean): Promise<void> {
    if (done) this.finished.add(id);
    else this.finished.delete(id);
    return later(undefined);
  }

  saveCalendar(calendar: Calendar): Promise<void> {
    const me = this.signedIn();
    const site = calendar.url ? new URL(calendar.url).hostname : calendar.site;
    me.calendars = [...me.calendars.filter(({ id }) => id !== calendar.id), { ...calendar, name: calendar.name || site!, url: "", site }];
    return later(undefined);
  }

  deleteCalendar(id: string): Promise<void> {
    const me = this.signedIn();
    me.calendars = me.calendars.filter((calendar) => calendar.id !== id);
    return later(undefined);
  }

  // Close to what's texted, which apps/mytextmate/src/core/format.ts writes.
  nextList(): Promise<List> {
    const { person, items } = this.signedIn();
    const { sendTime, timeZone, days, greeting, name, maxItems, lookAheadDays, showClass, hiddenCourses, hiddenTypes } = person.settings;
    const now = nowIn(timeZone);
    let goesOut = `${now.slice(0, 10)}T${sendTime}`;
    if (goesOut <= now) goesOut = addDays(goesOut, 1);
    for (let tries = 0; tries < 7 && !days.includes(weekday(goesOut)); tries++) goesOut = addDays(goesOut, 1);

    const until = addDays(goesOut, lookAheadDays);
    const hiddenNames = COURSES.filter(({ value }) => hiddenCourses.includes(value)).map(({ label }) => label);
    const shown = items.filter((item) => !item.hidden && !(item.source === "canvas" && (hiddenNames.includes(item.course) || hiddenTypes.includes(typeOf(item)))));
    const text = (item: Item) => `${item.type ? `${item.type}: ` : ""}${item.title || "(unnamed event)"}${showClass && item.course ? ` (${item.course})` : ""}`;
    const tag = (due: string) => (due.slice(0, 10) === goesOut.slice(0, 10) ? "[Today] " : due.slice(0, 10) === addDays(goesOut, 1).slice(0, 10) ? "[Tomorrow] " : "");
    const dated = shown.filter((item) => item.due && item.due >= goesOut && item.due < until).sort((a, b) => a.due!.localeCompare(b.due!));
    const todos = shown.filter((item) => !item.due);
    const cap = maxItems || Infinity;
    const first = dated.slice(0, cap);
    const rest = todos.slice(0, Math.max(0, cap - first.length));
    const more = dated.length + todos.length - first.length - rest.length;
    const hour = Number(sendTime.slice(0, 2));
    const hello = `${greeting || (hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening")}${name ? ` ${name}` : ""}`;
    const span = lookAheadDays === 1 ? "your day" : `your next ${lookAheadDays} days`;
    return later({
      goesOut: days.length ? formatDue(goesOut) : "",
      quiet: false,
      opener: first.length + rest.length ? `${hello}, here's ${span}:` : `${hello}, all clear: nothing in ${span}.`,
      items: first.map((item) => ({ id: item.id, when: `${tag(item.due!)}${formatDue(item.due)}`, text: text(item), done: this.finished.has(item.id) })),
      todos: rest.map((item) => ({ id: item.id, text: text(item), done: this.finished.has(item.id) })),
      more: more ? `+${more} more. Reply MORE to see them.` : "",
    });
  }

  subscribe(_plan: Plan): Promise<null> {
    this.signedIn().person.subscription = { status: "active", paidBy: null };
    return later(null);
  }

  manageSubscription(): Promise<null> {
    this.signedIn().person.subscription = { status: "none", paidBy: null };
    return later(null);
  }

  private signedIn(): Account {
    if (!this.me) throw new Error("Signed out");
    return this.me;
  }
}

const typeOf = (item: Item) => ({ Quiz: "quiz", Discussion: "discussion_topic" })[item.type] ?? "assignment";

function newPerson(phone: string): Account {
  return { person: { phone, school: null, settings: { ...DEFAULT_SETTINGS }, subscription: { status: "none", paidBy: null } }, items: [], calendars: [], courses: [], groups: [] };
}

function student(phone: string): Account {
  const me = newPerson(phone);
  const now = nowIn(me.person.settings.timeZone);
  const own = (id: string, title: string, type: string, due: string | null): Item => ({ id, title, type, course: "", due, allDay: false, repeats: "", source: "text", hidden: false });
  me.person.school = SCHOOLS[0];
  me.person.settings = { ...me.person.settings, greeting: "Hey", name: "Sam" };
  me.items = [
    own("t1", "Dentist", "Appointment", `${addDays(now, 1).slice(0, 10)}T15:00`),
    own("t2", "Call Grandma", "", `${addDays(now, 3).slice(0, 10)}T18:30`),
    own("t3", "Buy lab goggles", "", null),
    ...canvasItems(now),
    { id: "i1", title: "Swim practice", type: "", course: "", due: `${addDays(now, 4).slice(0, 10)}T17:00`, allDay: false, repeats: "", source: "calendar", hidden: false },
  ];
  me.calendars = [{ id: "k1", name: "Swim team", url: "", site: "calendar.example.com" }];
  me.courses = COURSES;
  me.groups = GROUPS;
  return me;
}

function canvasItems(now: string): Item[] {
  const due = (id: string, title: string, type: string, course: string, days: number): Item => ({ id, title, type, course, due: `${addDays(now, days).slice(0, 10)}T23:59`, allDay: false, repeats: "", source: "canvas", hidden: false });
  return [due("c1", "Essay 2 draft", "", "ENC 1101", 1), due("c2", "Chapter 5", "Quiz", "MAC 1105", 2), due("c3", "Cell structure", "Discussion", "BSC 2010", 5), due("c4", "Lab report", "", "BSC 2010", 6)];
}
