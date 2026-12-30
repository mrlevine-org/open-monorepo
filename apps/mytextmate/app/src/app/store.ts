// What the screens show, and saving it. Every change shows right away and saves by itself, in order.
import { inject, Injectable, signal } from "@angular/core";
import { type Account, Api, type Calendar, type Item, type List, type Settings } from "./api";

@Injectable({ providedIn: "root" })
export class Store {
  private readonly api = inject(Api);
  readonly account = signal<Account | null>(null);
  readonly list = signal<List | null>(null);
  readonly status = signal<"" | "saving" | "saved" | "failed">("");

  private loading?: Promise<Account | null>;
  private queue: (() => Promise<void>)[] = [];
  private running = false;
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

  reload(): Promise<Account | null> {
    return (this.loading = this.api.account().then((account) => {
      // By date, to-dos last.
      account?.items.sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999"));
      this.account.set(account);
      return account;
    }));
  }

  forget(): void {
    this.account.set(null);
    this.list.set(null);
    this.status.set("");
    this.queue = [];
    this.loading = undefined;
  }

  saveSettings(change: Partial<Settings>, typing = false): void {
    const account = this.account()!;
    const settings = { ...account.person.settings, ...change };
    this.account.set({ ...account, person: { ...account.person, settings } });
    this.save("settings", () => this.api.saveSettings(this.account()!.person.settings), typing);
  }

  saveItem(item: Item, typing = false): void {
    this.account.update((account) => account && { ...account, items: replace(account.items, item) });
    this.save(item.id, () => this.api.saveItem(item), typing);
  }

  deleteItem(id: string): void {
    this.account.update((account) => account && { ...account, items: account.items.filter((item) => item.id !== id) });
    this.save(id, () => this.api.deleteItem(id));
  }

  saveCalendar(calendar: Calendar, typing = false): void {
    this.account.update((account) => account && { ...account, calendars: replace(account.calendars, calendar) });
    // A link that isn't one yet waits until it is.
    if (URL.canParse(calendar.url)) this.save(calendar.id, () => this.api.saveCalendar(calendar), typing);
  }

  deleteCalendar(id: string): void {
    this.account.update((account) => account && { ...account, calendars: account.calendars.filter((calendar) => calendar.id !== id) });
    this.save(id, () => this.api.deleteCalendar(id));
  }

  finish(id: string, done: boolean): void {
    const mark = <T extends { id: string; done: boolean }>(rows: T[]) => rows.map((row) => (row.id === id ? { ...row, done } : row));
    this.list.update((list) => list && { ...list, items: mark(list.items), todos: mark(list.todos) });
    this.save(`finish ${id}`, () => this.api.finishItem(id, done));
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
      while (this.queue.length) {
        await this.queue[0]();
        this.queue.shift();
      }
      this.status.set(this.waiting.size ? "saving" : "saved");
      clearTimeout(this.fading);
      this.fading = setTimeout(() => this.status.update((status) => (status === "saved" ? "" : status)), 3000);
    } catch {
      this.status.set("failed"); // the change stays first in line for "Try again"
    } finally {
      this.running = false;
    }
  }
}

function replace<T extends { id: string }>(all: T[], one: T): T[] {
  return all.some(({ id }) => id === one.id) ? all.map((each) => (each.id === one.id ? one : each)) : [one, ...all];
}
