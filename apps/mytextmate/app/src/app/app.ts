import { Component, computed, inject } from "@angular/core";
import { IonApp, IonButton, IonHeader, IonRouterLink, IonRouterOutlet, IonToolbar } from "@ionic/angular";
import { RouterLink } from "@angular/router";
import { Problem } from "./parts";
import { Store } from "./store";
import { formatDay } from "./time";

@Component({
  selector: "app-root",
  imports: [IonApp, IonButton, IonHeader, IonRouterLink, IonRouterOutlet, IonToolbar, Problem, RouterLink],
  template: `
    <ion-app>
      <ion-header>
        <ion-toolbar class="nav">
          <img class="logo" src="images/logo.webp" alt="MyTextMate" width="225" height="36">
          @if (offer(); as offer) {
            <ion-button class="offer" expand="block" routerLink="/account/subscription">{{ offer }}</ion-button>
          }
        </ion-toolbar>
      </ion-header>
      <div class="pages"><ion-router-outlet /></div>
      @if (store.trouble(); as text) {
        <main class="container">
          <app-problem [text]="text" />
          <ion-button (click)="reload()">Try again</ion-button>
        </main>
      }
    </ion-app>
  `,
  styles: `
    .nav { --background: var(--ion-color-medium); --padding-start: 16px; --padding-end: 16px; --padding-top: 8px; --padding-bottom: 8px; }
    .logo { display: block; width: 225px; height: auto; max-width: 900px; }
    .offer { max-width: 900px; margin: 10px auto 0; font-size: 1.1rem; }
    .pages { position: relative; flex: 1; }
  `,
})
export class App {
  protected readonly store = inject(Store);
  protected readonly reload = () => location.reload();
  protected readonly offer = computed(() => {
    const subscription = this.store.account()?.person.subscription;
    switch (subscription?.status) {
      case "trial":
        return `Free until ${formatDay(subscription.trialEnds!)}. Subscribe ➩`;
      case "ended":
        return "Subscribe to MyTextMate ➩";
      case "pastDue":
        return "Resolve My Failed Payment ➩";
      case "paused":
        return "Resume My Subscription ➩";
      default:
        return "";
    }
  });
}
