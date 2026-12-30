import { Component, inject, input } from "@angular/core";
import { IonButton, IonIcon, IonSpinner } from "@ionic/angular";
import { addIcons } from "ionicons";
import { checkmarkOutline } from "ionicons/icons";
import { Store } from "./store";

addIcons({ checkmarkOutline });

@Component({
  selector: "app-loading",
  imports: [IonSpinner],
  template: `<ion-spinner name="crescent" color="primary" aria-hidden="true" /><span class="sr-only" role="status">Loading</span>`,
})
export class Loading {}

@Component({
  selector: "app-problem",
  template: `<p role="alert">{{ text() }}</p>`,
  styles: `p { background: var(--ion-color-danger); color: var(--ion-color-danger-contrast); padding: 10px; border-radius: 4px; }`,
})
export class Problem {
  readonly text = input.required<string>();
}

// Where the old Save button was: says when a change is saved, since they save by themselves.
@Component({
  selector: "app-saved",
  imports: [IonButton, IonIcon],
  template: `
    <span role="status">
      @switch (store.status()) {
        @case ("saving") { <span class="pill">Saving…</span> }
        @case ("saved") { <span class="pill done"><ion-icon aria-hidden="true" name="checkmark-outline" /> Saved</span> }
        @case ("refused") { <span class="pill failed">{{ store.refused() }}</span> }
        @case ("failed") { <span class="pill failed">Not saved. Check your connection.</span> }
      }
    </span>
    @if (store.status() === "failed") { <ion-button color="light" (click)="store.retry()">Try again</ion-button> }
  `,
  styles: `
    :host { position: absolute; z-index: 1; bottom: 10px; left: 0; right: 0; display: flex; justify-content: center; align-items: center; gap: 8px; pointer-events: none; }
    ion-button { pointer-events: auto; }
    .pill { display: inline-flex; align-items: center; gap: 5px; margin: 0 10px; padding: 8px 16px; border-radius: 18px; background: var(--ion-color-medium); }
    .done { background: var(--ion-color-success); color: var(--ion-color-success-contrast); }
    .failed { background: var(--ion-color-danger); color: var(--ion-color-danger-contrast); }
  `,
})
export class Saved {
  protected readonly store = inject(Store);
}
