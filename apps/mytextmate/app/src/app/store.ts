// What the screens show, and saving it. Every change shows right away and saves by itself, in order.
import { inject, Injectable, signal } from "@angular/core";
import { type Account, Api, type Calendar, type Item, type List, Problem, type Settings } from "./api";

const OFFLINE = "Check your connection, then try again.";

@Injectable({ providedIn: "root" })
export class Store {
  private readonly api = inject(Api);
  readonly account = signal<Account | null>(null);
  readonly list = signal<List | null>(null);
  readonly status = signal<"" | "saving" | "saved" | "failed" | "refused">("");
  readonly refused = signal(""); // why the last change can't be saved
  readonly trouble = signal(""); // why nothing can be shown
  readonly added = new Set<string>(); // items and calendars made since the app opened

  private loading?: Promise<Account | null>;
  private queue: (() => Promise<void>)[] = [];
  private running = false;
  private unsaved: Partial<Settings> = {};
  private stale = false; // a save changed more than the screen knows, like the items of a class shown again
  private changes = 0;
  private fading?: ReturnType<typeof setTimeout>;
  private readonly waiting = new Map<string, { timer: ReturnType<typeof setTimeout>; job: () => Promise<void> }>();

  constructor() {
    // Leaving the app saves what's still being typed.
    document.addEventListener("visibilitychange", () => document.hidden && this.flush());
  }

  // The account, asked for once.
  load(): Promise<Account | null> {
    return this.loading ?? this.reload();
  }

  // Changes made meanwhile stay as they are on the screen, and the next save asks again.
  reload(): Promise<Account | null> {
    const changes = this.changes;
    this.loading = this.api.account().then((account) => {
      this.trouble.set("");
      if (changes !== this.changes) {
        this.stale = true;
        return this.account();
      }
      // One with no name yet is only here.
      account?.items.push(...(this.account()?.items.filter((item) => !item.title.trim()) ?? []));
      account?.calendars.push(...(this.account()?.calendars.filter(({ id, site }) => !site && !account.calendars.some((saved) => saved.id === id)) ?? []));
      // By date, to-dos last.
      account?.items.sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999"));
      this.account.set(account);
      return account;
    });
    this.loading.catch((error) => {
      this.loading = undefined;
      if (!this.account()) this.trouble.set(wordsOf(error));
    });
    return this.loading;
  }

  forget(): void {
    this.account.set(null);
    this.list.set(null);
    this.status.set("");
    this.queue = [];
    this.unsaved = {};
    this.loading = undefined;
  }

  saveSettings(change: Partial<Settings>, typing = false): void {
    const account = this.account()!;
    const settings = { ...account.person.settings, ...change };
    this.account.set({ ...account, person: { ...account.person, settings } });
    this.unsaved = { ...this.unsaved, ...change };
    this.save("settings", () => this.sendSettings(), typing);
  }

  // Only what changed, so a setting texted meanwhile isn't put back.
  private async sendSettings(): Promise<void> {
    const change = this.unsaved;
    if (!Object.keys(change).length) return;
    this.unsaved = {};
    try {
      await this.api.saveSettings(change);
    } catch (error) {
      if (!(error instanceof Problem)) this.unsaved = { ...change, ...this.unsaved };
      throw error;
    }
    if (change.timeZone || change.hiddenCourses || change.hiddenGroups || change.hiddenTypes) this.stale = true;
  }

  saveItem(item: Item, typing = false): void {
    this.account.update((account) => account && { ...account, items: replace(account.items, item) });
    // One with no name yet waits for it.
    if (item.title.trim()) this.save(item.id, () => this.api.saveItem(item), typing);
    else this.cancel(item.id);
  }

  deleteItem(id: string): void {
    this.account.update((account) => account && { ...account, items: account.items.filter((item) => item.id !== id) });
    this.save(id, () => this.api.deleteItem(id));
  }

  saveCalendar(calendar: Calendar, typing = false): void {
    this.account.update((account) => account && { ...account, calendars: replace(account.calendars, calendar) });
    // A link that isn't one yet waits until it is. A new one brings its events.
    const job = async () => {
      await this.api.saveCalendar(calendar);
      if (calendar.url) this.stale = true;
    };
    if (calendar.site || isLink(calendar.url)) this.save(calendar.id, job, typing);
    else this.cancel(calendar.id);
  }

  deleteCalendar(id: string): void {
    this.account.update((account) => account && { ...account, calendars: account.calendars.filter((calendar) => calendar.id !== id) });
    this.save(id, async () => {
      await this.api.deleteCalendar(id);
      this.stale = true;
    });
  }

  finish(id: string, done: boolean): void {
    const mark = <T extends { id: string; done: boolean }>(rows: T[]) => rows.map((row) => (row.id === id ? { ...row, done } : row));
    this.list.update((list) => list && { ...list, items: mark(list.items), todos: mark(list.todos) });
    this.save(`finish ${id}`, async () => {
      await this.api.finishItem(id, done);
      this.stale = true;
    });
  }

  // The next list, after everything still saving has saved.
  async loadList(): Promise<void> {
    this.flush();
    while (this.running) await new Promise((resolve) => setTimeout(resolve, 50));
    this.list.set(await this.api.nextList());
  }

  retry(): void {
    void this.run();
  }

  // Typing waits for a pause, so a name saves once and not once a letter. A newer change to the same thing replaces it.
  private save(key: string, job: () => Promise<void>, typing = false): void {
    this.changes++;
    clearTimeout(this.waiting.get(key)?.timer);
    this.status.set("saving");
    if (typing) {
      this.waiting.set(key, { timer: setTimeout(() => this.start(key), 600), job });
      return;
    }
    this.waiting.delete(key);
    this.queue.push(job);
    void this.run();
  }

  private cancel(key: string): void {
    clearTimeout(this.waiting.get(key)?.timer);
    this.waiting.delete(key);
    if (!this.running && !this.waiting.size && this.status() === "saving") this.status.set("");
  }

  private start(key: string): void {
    const waiting = this.waiting.get(key);
    if (!waiting) return;
    clearTimeout(waiting.timer);
    this.waiting.delete(key);
    this.queue.push(waiting.job);
    void this.run();
  }

  private flush(): void {
    for (const key of [...this.waiting.keys()]) this.start(key);
  }

  private async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    this.status.set("saving");
    try {
      let refused = "";
      while (this.queue.length) {
        try {
          await this.queue[0]();
        } catch (error) {
          if (!(error instanceof Problem)) throw error;
          refused = error.message; // it never will save, so the rest go on without it
        }
        this.queue.shift();
      }
      this.refused.set(refused);
      this.status.set(refused ? "refused" : this.waiting.size ? "saving" : "saved");
      if (this.stale && !this.waiting.size) {
        this.stale = false;
        void this.reload();
      }
      clearTimeout(this.fading);
      this.fading = setTimeout(() => this.status.update((status) => (status === "saved" ? "" : status)), 3000);
    } catch {
      this.status.set("failed"); // the change stays first in line for "Try again"
    } finally {
      this.running = false;
    }
  }
}

// "webcal://school.edu/me.ics" too, and not "https://sch" on the way there.
export const isLink = (url: string) => /^(https?|webcals?):\/\/[^/\s]+\.[^/\s]+\/\S+$/i.test(url.trim());

// An ID as random as MyTextMate's own. Not randomUUID, which a phone on the computer's own address doesn't have.
export const newId = () => [...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, "0")).join("");

export const wordsOf = (error: unknown) => (error instanceof Problem ? error.message : OFFLINE);

function replace<T extends { id: string }>(all: T[], one: T): T[] {
  return all.some(({ id }) => id === one.id) ? all.map((each) => (each.id === one.id ? one : each)) : [one, ...all];
}
