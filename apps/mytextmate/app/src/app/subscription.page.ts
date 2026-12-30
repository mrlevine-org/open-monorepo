import { Component, computed, inject, signal } from "@angular/core";
import { IonButton, IonCard, IonCardContent, IonCardHeader, IonCardSubtitle, IonCardTitle, IonContent, IonLabel, IonSegment, IonSegmentButton } from "@ionic/angular";
import { Api, type Plan } from "./api";
import { Loading, Problem } from "./parts";
import { Store } from "./store";
import { formatDay } from "./time";

@Component({
  selector: "app-subscription",
  imports: [IonButton, IonCard, IonCardContent, IonCardHeader, IonCardSubtitle, IonCardTitle, IonContent, IonLabel, IonSegment, IonSegmentButton, Loading, Problem],
  template: `
    <ion-content>
      <div class="container">
        @if (subscription(); as subscription) {
          @if (subscription.status === "trial" || subscription.status === "ended") {
            <h1 class="heading">Subscribe</h1>
            <p>{{ subscription.trialEnds && subscription.status === "trial" ? "MyTextMate is free for you until " + formatDay(subscription.trialEnds) + "." : "Your free 30 days are over." }}</p>
            @if (problem(); as text) { <app-problem [text]="text" /> }
            <ion-segment aria-label="Plan" [value]="plan()" (ionChange)="plan.set($any($event.detail.value))">
              <ion-segment-button value="monthly"><ion-label>Monthly</ion-label></ion-segment-button>
              <ion-segment-button value="yearly"><ion-label>Yearly</ion-label></ion-segment-button>
            </ion-segment>
            <ion-card>
              <ion-card-header>
                <ion-card-title role="heading" aria-level="2">{{ plan() === "monthly" ? "$2/month" : "$20/year" }}</ion-card-title>
                <ion-card-subtitle>{{ plan() === "monthly" ? "Monthly" : "Yearly" }} Subscription</ion-card-subtitle>
              </ion-card-header>
              @if (plan() === "yearly") { <ion-card-content>Two months free, next to paying monthly.</ion-card-content> }
              <ion-button expand="block" class="ion-margin" [disabled]="busy()" (click)="subscribe()">Subscribe</ion-button>
              <p class="terms"><a href="https://www.mytextmate.com/legal/terms" target="_blank" rel="noopener">Terms of Use</a> and <a href="https://www.mytextmate.com/legal/privacy" target="_blank" rel="noopener">Privacy Policy</a></p>
            </ion-card>
          } @else {
            <h1 class="heading">My Subscription</h1>
            <p>
              @switch (subscription.status) {
                @case ("free") { MyTextMate is free for you. }
                @case ("active") { Your subscription is active. @if (subscription.paidBy) { Paid for by {{ subscription.paidBy }}. } }
                @case ("paused") { Your subscription is paused. }
                @case ("pastDue") { Your last payment failed. Make sure your payment method is up to date to keep receiving texts. }
              }
            </p>
          }
        } @else {
          <app-loading />
        }
      </div>
    </ion-content>
  `,
  styles: `ion-card { margin: 16px 0; } .terms { text-align: center; margin: 0 16px 16px; }`,
})
export class SubscriptionPage {
  private readonly api = inject(Api);
  private readonly store = inject(Store);
  protected readonly subscription = computed(() => this.store.account()?.person.subscription);
  protected readonly plan = signal<Plan>("yearly");
  protected readonly busy = signal(false);
  protected readonly problem = signal("");
  protected readonly formatDay = formatDay;

  protected async subscribe(): Promise<void> {
    this.problem.set("");
    this.busy.set(true);
    try {
      await this.api.subscribe(this.plan());
      await this.store.reload();
    } catch {
      this.problem.set("That didn't go through, and you weren't charged. Please try again.");
    }
    this.busy.set(false);
  }
}
