import { Component, computed, inject, signal } from "@angular/core";
import { IonButton, IonContent } from "@ionic/angular";
import { Api } from "./api";
import { Loading, Problem } from "./parts";
import { openPayments, Plans } from "./plans";
import { Store } from "./store";

@Component({
  selector: "app-subscription",
  imports: [IonButton, IonContent, Loading, Plans, Problem],
  template: `
    <ion-content>
      <div class="container">
        @if (subscription(); as subscription) {
          @if (subscription.status === "none") {
            <h1 class="heading">Subscribe</h1>
            <p>Your list, texted to you every day. Cancel any time.</p>
            <app-plans />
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
            @if (problem(); as text) { <app-problem [text]="text" /> }
            @if (subscription.status !== "free" && !subscription.paidBy) {
              <ion-button expand="block" [disabled]="busy()" (click)="manage()">Change or Cancel</ion-button>
            }
          }
        } @else {
          <app-loading />
        }
      </div>
    </ion-content>
  `,
})
export class SubscriptionPage {
  private readonly api = inject(Api);
  private readonly store = inject(Store);
  protected readonly subscription = computed(() => this.store.account()?.person.subscription);
  protected readonly busy = signal(false);
  protected readonly problem = signal("");

  protected async manage(): Promise<void> {
    this.busy.set(true);
    this.problem.set(await openPayments(this.api.manageSubscription(), this.store));
    this.busy.set(false);
  }
}
