import { Component, computed, effect, inject, signal, untracked } from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";
import { ActivatedRoute, Router } from "@angular/router";
import { IonAccordion, IonAccordionGroup, IonButton, IonContent, IonIcon, IonInput, IonItem, IonLabel, IonSegment, IonSegmentButton, IonSelect, IonSelectOption, IonToggle } from "@ionic/angular";
import { addIcons } from "ionicons";
import { addOutline, calendarNumber, chatbox, checkmarkCircle, ellipseOutline, options, trashOutline } from "ionicons/icons";
import type { Choice, Item } from "./api";
import { CANVAS_TYPES, DAYS, EVENT_TYPES, GREETINGS, LOOK_AHEAD, MAX_ITEMS, SEND_TIMES, TIME_ZONES, withCurrent } from "./options";
import { Loading, Problem, Saved } from "./parts";
import { Store, wordsOf } from "./store";
import { addDays, formatDue, formatTime, nowIn } from "./time";

addIcons({ addOutline, calendarNumber, chatbox, checkmarkCircle, ellipseOutline, options, trashOutline });

const VIEWS = ["events", "preferences", "preview"] as const;
type View = (typeof VIEWS)[number];

@Component({
  selector: "app-home",
  imports: [IonAccordion, IonAccordionGroup, IonButton, IonContent, IonIcon, IonInput, IonItem, IonLabel, IonSegment, IonSegmentButton, IonSelect, IonSelectOption, IonToggle, Loading, Problem, Saved],
  templateUrl: "home.page.html",
  styleUrl: "home.page.css",
})
export class HomePage {
  protected readonly store = inject(Store);
  private readonly router = inject(Router);
  private readonly params = toSignal(inject(ActivatedRoute).queryParamMap);

  protected readonly view = computed<View>(() => {
    const tab = this.params()?.get("tab") as View;
    return VIEWS.includes(tab) ? tab : "events";
  });
  protected readonly settings = computed(() => this.store.account()?.person.settings);
  protected readonly items = computed(() => this.store.account()?.items ?? []);
  protected readonly courses = computed(() => this.store.account()?.courses ?? []);
  protected readonly groups = computed(() => this.store.account()?.groups ?? []);
  protected readonly school = computed(() => this.store.account()?.person.school);
  protected readonly open = signal<string | undefined>(undefined); // the event being edited
  protected readonly listProblem = signal("");

  protected readonly DAYS = DAYS;
  protected readonly CANVAS_TYPES = CANVAS_TYPES;
  protected readonly EVENT_TYPES = EVENT_TYPES;
  protected readonly formatDue = formatDue;
  protected readonly sendTimes = computed(() => withCurrent(SEND_TIMES, this.settings()!.sendTime, formatTime(this.settings()!.sendTime)));
  protected readonly timeZones = computed(() => withCurrent(TIME_ZONES, this.settings()!.timeZone, this.settings()!.timeZone));
  protected readonly greetings = computed(() => {
    const { greeting, sendTime } = this.settings()!;
    // The one that goes by the time of day reads as it will be texted.
    const byTime = sendTime < "12" ? "Good morning" : sendTime < "17" ? "Good afternoon" : "Good evening";
    return withCurrent(GREETINGS, greeting, greeting).map((choice) => (choice.value ? choice : { value: "", label: byTime }));
  });
  protected readonly maxItems = computed(() => withCurrent(MAX_ITEMS, this.settings()!.maxItems, `${this.settings()!.maxItems} events at a time`));
  protected readonly lookAhead = computed(() => withCurrent(LOOK_AHEAD, this.settings()!.lookAheadDays, `${this.settings()!.lookAheadDays} days in advance`));

  constructor() {
    effect(() => {
      if (this.view() === "preview") untracked(() => this.loadList());
    });
  }

  protected show(view: unknown): void {
    void this.router.navigate([], { queryParams: { tab: view }, replaceUrl: true });
  }

  protected async loadList(): Promise<void> {
    this.listProblem.set("");
    this.store.list.set(null);
    try {
      await this.store.loadList();
    } catch (error) {
      this.listProblem.set(`Your preview didn't load. ${wordsOf(error)}`);
    }
  }

  // Selects show what's on; settings keep what's hidden, so a new class shows by itself.
  protected shown<T>(choices: Choice<T>[], hidden: T[]): T[] {
    return choices.map(({ value }) => value).filter((value) => !hidden.includes(value));
  }

  // Fields inside an open event send their own ionChange up here too.
  protected opened(event: Event): void {
    if (event.target === event.currentTarget) this.open.set((event as CustomEvent).detail.value);
  }

  protected addItem(): void {
    // The ID it's saved with. Not randomUUID, which a phone on the computer's own address doesn't have.
    const id = [...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    this.store.added.add(id);
    const due = `${addDays(nowIn(this.settings()!.timeZone), 1).slice(0, 10)}T23:59`;
    this.store.saveItem({ id, title: "", type: "", course: "", due, allDay: false, repeats: "", source: "text", hidden: false });
    setTimeout(() => this.open.set(id)); // once it's on the page
  }

  // Cleared, it's a to-do, but one that repeats keeps its date. A time of its own ends "all day".
  protected setDue(item: Item, due: string): void {
    if (due || !item.repeats) this.store.saveItem({ ...item, due: due || null, allDay: item.allDay && due.endsWith("T23:59") }, true);
  }

  protected image(item: Item): string {
    return item.source === "text" ? (item.course ? "images/mytextmate-canvas.webp" : "images/mytextmate.webp") : `images/${item.source}.webp`;
  }

  protected sourceName(item: Item): string {
    return { text: "MyTextMate", canvas: "Canvas", calendar: "Calendar" }[item.source];
  }
}
