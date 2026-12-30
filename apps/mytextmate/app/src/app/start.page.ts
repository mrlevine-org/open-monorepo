import { Component, computed, effect, ElementRef, inject, signal, untracked, viewChild } from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";
import { ActivatedRoute, Router, RouterLink } from "@angular/router";
import { IonButton, IonContent, IonIcon, IonInput, IonItem, IonLabel, IonProgressBar, IonRadio, IonRadioGroup, IonRouterLink, IonSearchbar, IonSelect, IonSelectOption, IonSpinner } from "@ionic/angular";
import { addIcons } from "ionicons";
import { arrowBackOutline, briefcaseOutline, cardOutline, cartOutline, checkmarkCircle, ellipseOutline, giftOutline, medkitOutline, schoolOutline } from "ionicons/icons";
import { type Account, Api, type School } from "./api";
import { SEND_TIMES } from "./options";
import { Loading, Problem } from "./parts";
import { PhoneForm } from "./phone-form";
import { Plans } from "./plans";
import { matches } from "./school.page";
import { isLink, newId, Store, wordsOf } from "./store";
import { addDays, formatDue, formatTime, nowIn } from "./time";

addIcons({ arrowBackOutline, briefcaseOutline, cardOutline, cartOutline, checkmarkCircle, ellipseOutline, giftOutline, medkitOutline, schoolOutline });

const LAST = 7;
const KINDS = [
  { name: "Schoolwork", icon: "school-outline", ask: "What's due next?", example: "History essay" },
  { name: "Work", icon: "briefcase-outline", ask: "What's next at work?", example: "Team meeting" },
  { name: "Appointments", icon: "medkit-outline", ask: "What's your next appointment?", example: "Dentist" },
  { name: "Bills", icon: "card-outline", ask: "Which bill is next?", example: "Phone bill" },
  { name: "Birthdays", icon: "gift-outline", ask: "Whose birthday is next?", example: "Mom's birthday" },
  { name: "Errands", icon: "cart-outline", ask: "What do you keep meaning to do?", example: "Return library books" },
];
const TIMES = [
  { value: "07:00", label: "7:00 AM, as the day starts" },
  { value: "12:00", label: "12:00 PM, at lunch" },
  { value: "17:00", label: "5:00 PM, after class or work" },
  { value: "20:00", label: "8:00 PM, the night before" },
];
const AHEAD = [
  { value: 1, label: "One day: just what's next" },
  { value: 3, label: "3 days: time to get ready" },
  { value: 7, label: "7 days: the whole week" },
];

// Setup for someone new (ADR 0006): what slips, then their own list on the screen, then their number and the price.
// Each step has its own address, so the Back button goes back one.
@Component({
  selector: "app-start",
  imports: [IonButton, IonContent, IonIcon, IonInput, IonItem, IonLabel, IonProgressBar, IonRadio, IonRadioGroup, IonRouterLink, IonSearchbar, IonSelect, IonSelectOption, IonSpinner, Loading, PhoneForm, Plans, Problem, RouterLink],
  templateUrl: "start.page.html",
  styleUrl: "start.page.css",
})
export class StartPage {
  protected readonly store = inject(Store);
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly params = toSignal(inject(ActivatedRoute).queryParamMap);
  private readonly heading = viewChild<ElementRef<HTMLElement>>("heading");
  private readonly content = viewChild.required(IonContent);

  protected readonly LAST = LAST;
  protected readonly KINDS = KINDS;
  protected readonly TIMES = TIMES;
  protected readonly AHEAD = AHEAD;
  protected readonly OTHER_TIMES = SEND_TIMES.filter(({ value }) => !TIMES.some((time) => time.value === value));
  protected readonly formatDue = formatDue;
  protected readonly formatTime = formatTime;

  protected readonly account = this.store.account;
  protected readonly settings = computed(() => this.account()?.person.settings);
  protected readonly step = computed(() => (this.account() ? Math.min(LAST, Math.max(1, Math.floor(Number(this.params()?.get("step"))) || 1)) : 1));
  protected readonly problem = signal("");
  protected readonly busy = signal(false);

  // 1. What slips
  protected readonly picked = signal<string[]>([]);

  // 2. Their list, one thing at a time, asking about what they picked
  protected readonly adding = signal<"thing" | "canvas" | "calendar">("thing");
  private readonly asked = signal(0);
  protected readonly kind = computed(() => {
    const kinds = KINDS.filter(({ name }) => this.picked().includes(name));
    return kinds.length ? kinds[this.asked() % kinds.length] : KINDS[5];
  });
  protected readonly title = signal("");
  protected readonly date = signal("");
  protected readonly time = signal("");
  protected readonly link = signal("");
  protected readonly own = computed(() => this.account()?.items.filter((item) => item.source === "text") ?? []);
  protected readonly canvasItems = computed(() => this.account()?.items.filter((item) => item.source === "canvas").length ?? 0);
  protected readonly started = computed(() => !!this.account() && (this.own().length > 0 || !!this.account()!.person.school || this.account()!.calendars.length > 0));
  protected readonly schools = signal<School[] | null>(null);
  protected readonly search = signal("");
  protected readonly found = computed(() => (this.schools() ?? []).filter((school) => matches(school, this.search())).slice(0, 6));
  protected readonly connecting = signal("");

  // 5. What's on their list but further off than it looks
  protected readonly later = computed(() => {
    const settings = this.settings();
    if (!settings) return [];
    const now = nowIn(settings.timeZone);
    const shown = new Set(this.store.list()?.items.map(({ id }) => id));
    return this.own().filter((item) => item.due && item.due > addDays(now, settings.lookAheadDays) && !shown.has(item.id)).slice(0, 3);
  });

  // 6. What they put in, to tell their new account from one they had
  private made: string[] = [];

  // 7. Whether there's anything to pay
  protected readonly subscription = computed(() => this.account()?.person.subscription);

  constructor() {
    let first = true;
    effect(() => {
      const step = this.step();
      untracked(() => {
        this.problem.set("");
        this.api.reached(step);
        if (step === 5) void this.loadList();
        if (step === 6) this.made = [...this.own(), ...this.account()!.calendars].map(({ id }) => id);
        // A new step is read out from its heading, like a new page.
        if (!first) setTimeout(() => {
          this.heading()?.nativeElement.focus();
          void this.content().scrollToTop();
        });
        first = false;
      });
    });
  }

  protected go(step: number): void {
    void this.router.navigate([], { queryParams: { step } });
  }

  protected pick(name: string): void {
    this.problem.set("");
    this.picked.update((all) => (all.includes(name) ? all.filter((each) => each !== name) : [...all, name]));
  }

  protected async begin(): Promise<void> {
    if (!this.picked().length) return this.problem.set("Pick at least one.");
    this.problem.set("");
    if (!this.account()) {
      this.busy.set(true);
      try {
        await this.api.begin();
        await this.store.reload();
      } catch (error) {
        this.problem.set(`That didn't work. ${wordsOf(error)}`);
      }
      this.busy.set(false);
    }
    if (this.account()) this.go(2);
  }

  protected add(): void {
    const title = this.title().trim();
    if (!title) return this.problem.set(`Type what it is first, like "${this.kind().example}".`);
    if (this.time() && !this.date()) return this.problem.set("Pick its date too.");
    this.problem.set("");
    const due = this.date() ? `${this.date()}T${this.time() || "23:59"}` : null;
    this.store.saveItem({ id: newId(), title, type: "", course: "", due, allDay: !!due && !this.time(), repeats: "", source: "text", hidden: false });
    this.asked.update((asked) => asked + 1);
    for (const field of [this.title, this.date, this.time]) field.set("");
  }

  protected show(adding: "thing" | "canvas" | "calendar"): void {
    this.problem.set("");
    this.adding.set(adding);
    if (adding !== "canvas" || this.schools()) return;
    this.api.schools().then((schools) => this.schools.set(schools), (error) => this.problem.set(`The schools didn't load. ${wordsOf(error)}`));
  }

  protected async connect(school: School): Promise<void> {
    this.problem.set("");
    this.connecting.set(school.domain);
    try {
      await this.api.connectSchool(school.domain);
      const connected = (await this.store.reload())?.person.school;
      if (connected?.domain === school.domain && !connected.broken) this.adding.set("thing");
      else this.problem.set("Your school didn't connect. Please try again.");
    } catch (error) {
      this.problem.set(`Your school didn't connect. ${wordsOf(error)}`);
    }
    this.connecting.set("");
  }

  protected async addCalendar(): Promise<void> {
    if (!isLink(this.link())) return this.problem.set("Paste the calendar's whole link. It starts with https:// or webcal://.");
    this.problem.set("");
    this.busy.set(true);
    try {
      await this.api.saveCalendar({ id: newId(), name: "", url: this.link().trim() });
      await this.store.reload();
      this.link.set("");
      this.adding.set("thing");
    } catch (error) {
      this.problem.set(`That calendar didn't connect. ${wordsOf(error)}`);
    }
    this.busy.set(false);
  }

  // Nobody reaches the price without a list to look at.
  protected listDone(): void {
    if (this.title().trim()) this.add();
    if (this.problem()) return;
    if (this.started()) this.go(3);
    else this.problem.set("Add one thing first, so there's a list to see.");
  }

  protected async loadList(): Promise<void> {
    this.problem.set("");
    this.store.list.set(null);
    try {
      await this.store.loadList();
    } catch (error) {
      this.problem.set(`Your list didn't load. ${wordsOf(error)}`);
    }
  }

  // Someone who was here before gets their own account back, not a new one.
  protected signedIn(account: Account): void {
    const has = new Set([...account.items, ...account.calendars].map(({ id }) => id));
    if (this.made.every((id) => has.has(id))) this.go(LAST);
    else void this.router.navigateByUrl("/home", { replaceUrl: true });
  }
}
