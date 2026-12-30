import { Component, computed, inject, signal } from "@angular/core";
import { Router, RouterLink } from "@angular/router";
import { IonButton, IonContent, IonIcon, IonItem, IonLabel, IonRouterLink, IonSearchbar, IonSpinner } from "@ionic/angular";
import { addIcons } from "ionicons";
import { arrowForwardOutline, helpOutline, schoolOutline } from "ionicons/icons";
import { Api, type School } from "./api";
import { Loading, Problem } from "./parts";
import { Store, wordsOf } from "./store";

addIcons({ arrowForwardOutline, helpOutline, schoolOutline });

// By name or initials.
export function matches({ name }: School, search: string): boolean {
  const words = search.trim().toLowerCase();
  return name.toLowerCase().includes(words) || (name.match(/\b[A-Z]/g) ?? []).join("").toLowerCase().includes(words);
}

@Component({
  selector: "app-school",
  imports: [IonButton, IonContent, IonIcon, IonItem, IonLabel, IonRouterLink, IonSearchbar, IonSpinner, Loading, Problem, RouterLink],
  template: `
    <ion-content>
      <div class="container">
        <div class="heading-row">
          <h1 class="heading">My School</h1>
          @if (isNew()) { <ion-button class="skip" routerLink="/account/calendars">Skip ➝</ion-button> }
        </div>
        @if (current(); as school) { <p>Current: {{ school.name }}{{ school.broken ? ". Canvas stopped connecting, so pick your school again." : "" }}</p> }
        @if (connecting()) { <p role="status">Sign in to Canvas, then come back here.</p> }
        @if (isNew()) { <p>Pick your school to connect Canvas. You can connect your own calendars in the next step.</p> }
        @if (problem(); as text) { <app-problem [text]="text" /> }
        @if (schools(); as schools) {
          <ion-searchbar aria-label="Search schools" placeholder="Search name or abbreviation" (ionInput)="search.set($event.detail.value ?? '')" />
          <div>
            <ion-item button detail="true" detailIcon="arrow-forward-outline" routerLink="/account/calendars" [queryParams]="{ help: 'canvas' }">
              <span slot="start" class="badge"><ion-icon aria-hidden="true" name="help-outline" /></span>
              <ion-label>My School Is Not Listed</ion-label>
            </ion-item>
            @for (school of found(); track school.domain) {
              <ion-item button detail="true" detailIcon="arrow-forward-outline" [disabled]="!!connecting()" (click)="connect(school)">
                <span slot="start" class="badge">
                  @if (connecting() === school.domain) { <ion-spinner name="crescent" aria-label="Connecting" /> } @else { <ion-icon aria-hidden="true" name="school-outline" /> }
                </span>
                <ion-label>{{ school.name }}</ion-label>
              </ion-item>
            }
          </div>
          @if (!found().length) { <p role="status">No school matches that search.</p> }
        } @else if (!problem()) {
          <app-loading />
        }
      </div>
    </ion-content>
  `,
  styles: `
    .badge { display: grid; place-items: center; width: 56px; height: 56px; margin: 8px 16px 8px 0; border-radius: 10px; background: #fff; color: var(--ion-background-color); font-size: 32px; }
    .skip { margin-left: auto; }
  `,
})
export class SchoolPage {
  private readonly api = inject(Api);
  private readonly store = inject(Store);
  private readonly router = inject(Router);

  protected readonly current = computed(() => this.store.account()?.person.school);
  protected readonly isNew = computed(() => !this.current() && !this.store.account()?.calendars.length);
  protected readonly schools = signal<School[] | null>(null);
  protected readonly search = signal("");
  protected readonly found = computed(() => (this.schools() ?? []).filter((school) => matches(school, this.search())));
  protected readonly connecting = signal("");
  protected readonly problem = signal("");

  constructor() {
    this.api.schools().then((schools) => this.schools.set(schools), () => this.problem.set("The schools didn't load. Check your connection, then try again."));
  }

  protected async connect(school: School): Promise<void> {
    const next = this.isNew() ? "/account/calendars" : "/home";
    this.problem.set("");
    this.connecting.set(school.domain);
    try {
      await this.api.connectSchool(school.domain);
      const connected = (await this.store.reload())?.person.school;
      if (connected?.domain === school.domain && !connected.broken) await this.router.navigateByUrl(next);
      else this.problem.set("Your school didn't connect. Please try again.");
    } catch (error) {
      this.problem.set(`Your school didn't connect. ${wordsOf(error)}`);
    }
    this.connecting.set("");
  }
}
