import { Component, inject, signal } from "@angular/core";
import { IonButton, IonCard, IonCardContent, IonCardHeader, IonCardSubtitle, IonCardTitle, IonLabel, IonSegment, IonSegmentButton } from "@ionic/angular";
import { Api, type Plan, Problem as Refused } from "./api";
import { Problem } from "./parts";
import { Store } from "./store";

// Opens the page to pay or cancel on, or shows what changed when it's done here. Gives the words for what went wrong, or "".
export async function openPayments(asked: Promise<string | null>, store: Store): Promise<string> {
  try {
    const page = await asked;
    if (page) {
      // Coming back with the Back button shows this screen as it was, so load what changed.
      addEventListener("pageshow", () => location.reload(), { once: true });
      location.href = page;
    } else await store.reload();
    return "";
  } catch (error) {
    return error instanceof Refused ? error.message : "That didn't go through, and you weren't charged. Please try again.";
  }
}

// The two prices, on the Subscription page and at the end of setup.
@Component({
  selector: "app-plans",
  imports: [IonButton, IonCard, IonCardContent, IonCardHeader, IonCardSubtitle, IonCardTitle, IonLabel, IonSegment, IonSegmentButton, Problem],
  template: `
    @if (problem(); as text) { <app-problem [text]="text" /> }
    <ion-segment aria-label="Plan" [value]="plan()" (ionChange)="plan.set($any($event.detail.value))">
      <ion-segment-button value="monthly"><ion-label>Monthly</ion-label></ion-segment-button>
      <ion-segment-button value="yearly"><ion-label>Yearly <span class="save">Save $4</span></ion-label></ion-segment-button>
    </ion-segment>
    <ion-card>
      <ion-card-header>
        <ion-card-title role="heading" aria-level="2">{{ plan() === "monthly" ? "$2/month" : "$20/year" }}</ion-card-title>
        <ion-card-subtitle>{{ plan() === "monthly" ? "Monthly" : "Yearly" }} Subscription</ion-card-subtitle>
      </ion-card-header>
      <ion-card-content>
        Renews every {{ plan() === "monthly" ? "month" : "year" }} until you cancel, which you can do in the app any time.
      </ion-card-content>
      <ion-button expand="block" class="ion-margin" [disabled]="busy()" (click)="subscribe()">Subscribe</ion-button>
      <p class="terms"><a href="https://www.mytextmate.com/legal/terms" target="_blank" rel="noopener">Terms of Use</a> and <a href="https://www.mytextmate.com/legal/privacy" target="_blank" rel="noopener">Privacy Policy</a></p>
    </ion-card>
  `,
  styles: `.save { margin-left: 4px; padding: 2px 8px; border-radius: 10px; background: var(--ion-color-success); color: var(--ion-color-success-contrast); font-size: 0.85em; } ion-card { margin: 16px 0; } .terms { text-align: center; margin: 0 16px 16px; }`,
})
export class Plans {
  private readonly api = inject(Api);
  private readonly store = inject(Store);
  protected readonly plan = signal<Plan>("yearly");
  protected readonly busy = signal(false);
  protected readonly problem = signal("");

  protected async subscribe(): Promise<void> {
    this.busy.set(true);
    this.problem.set(await openPayments(this.api.subscribe(this.plan()), this.store));
    this.busy.set(false);
  }
}
