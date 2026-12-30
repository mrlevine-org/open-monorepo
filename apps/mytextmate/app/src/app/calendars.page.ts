import { Component, computed, inject, signal } from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";
import { ActivatedRoute, RouterLink } from "@angular/router";
import { IonAccordion, IonAccordionGroup, IonButton, IonContent, IonIcon, IonInput, IonItem, IonLabel, IonRouterLink } from "@ionic/angular";
import { addIcons } from "ionicons";
import { addOutline, trashOutline } from "ionicons/icons";
import { Loading, Saved } from "./parts";
import { newId, Store } from "./store";

addIcons({ addOutline, trashOutline });

@Component({
  selector: "app-calendars",
  imports: [IonAccordion, IonAccordionGroup, IonButton, IonContent, IonIcon, IonInput, IonItem, IonLabel, IonRouterLink, Loading, RouterLink, Saved],
  template: `
    <ion-content>
      <div class="container">
        <div class="heading-row">
          <h1 class="heading">My Calendars</h1>
          <ion-button (click)="add()"><ion-icon slot="start" aria-hidden="true" name="add-outline" />Add<span class="wide">&nbsp;Calendar</span></ion-button>
          @if (isNew()) { <ion-button class="skip" routerLink="/home">Skip ➝</ion-button> }
        </div>
        @if (canvasHelp()) {
          <p>Your Canvas calendar works here, at any school:</p>
          <ol>
            <li>Open Canvas in a browser, then tap Calendar.</li>
            <li>Tap Calendar Feed, then copy the link.</li>
            <li>Tap Add here, then paste it as the URL.</li>
          </ol>
        } @else if (!calendars()?.length) {
          <p>Connect a calendar by pasting its .ics link. Google, Apple, Outlook and Canvas calendars each have one.</p>
        }
        @if (calendars(); as calendars) {
          <div>
            <ion-accordion-group [value]="open()" (ionChange)="opened($event)">
              @for (calendar of calendars; track calendar.id) {
                <ion-accordion [value]="calendar.id" [class.new-event]="store.added.has(calendar.id)">
                  <ion-item slot="header" class="event">
                    <img slot="start" class="source" src="images/calendar.webp" alt="">
                    <ion-label>{{ calendar.name || "(unnamed calendar)" }}@if (calendar.broken) {<p>This link stopped working. Delete it, then add its new link.</p>}</ion-label>
                  </ion-item>
                  <div slot="content" class="editor">
                    <ion-item><ion-input label="Name:" labelPlacement="stacked" placeholder="(unnamed calendar)" [value]="calendar.name" (ionInput)="store.saveCalendar({ ...calendar, name: $event.detail.value ?? '' }, true)" /></ion-item>
                    @if (calendar.site) { <p>From {{ calendar.site }}. Its link is saved, and kept private.</p> }
                    @else { <ion-item><ion-input type="url" label="URL:" labelPlacement="stacked" placeholder="https://example.com/calendar.ics" [value]="calendar.url" (ionInput)="store.saveCalendar({ ...calendar, url: $event.detail.value ?? '' }, true)" /></ion-item> }
                    <ion-button class="delete" color="danger" (click)="store.deleteCalendar(calendar.id)"><ion-icon slot="start" aria-hidden="true" name="trash-outline" />Delete</ion-button>
                  </div>
                </ion-accordion>
              }
            </ion-accordion-group>
          </div>
        } @else {
          <app-loading />
        }
      </div>
    </ion-content>
    <app-saved />
  `,
  styles: `.skip { margin-left: auto; } li { margin: 8px 0; }`,
})
export class CalendarsPage {
  protected readonly store = inject(Store);
  private readonly params = toSignal(inject(ActivatedRoute).queryParamMap);
  protected readonly canvasHelp = computed(() => this.params()?.get("help") === "canvas");
  protected readonly calendars = computed(() => this.store.account()?.calendars);
  protected readonly isNew = computed(() => !this.calendars()?.length && !this.store.account()?.items.some((item) => item.source === "text"));
  protected readonly open = signal<string | undefined>(undefined);

  // Fields inside an open calendar send their own ionChange up here too.
  protected opened(event: Event): void {
    if (event.target === event.currentTarget) this.open.set((event as CustomEvent).detail.value);
  }

  protected add(): void {
    const id = newId();
    this.store.added.add(id);
    this.store.saveCalendar({ id, name: "", url: "" });
    setTimeout(() => this.open.set(id)); // once it's on the page
  }
}
