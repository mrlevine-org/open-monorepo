import { Component, computed, inject } from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";
import { IonApp, IonButton, IonHeader, IonRouterLink, IonRouterOutlet, IonToolbar } from "@ionic/angular";
import { NavigationEnd, Router, RouterLink } from "@angular/router";
import { filter, map } from "rxjs";
import { Problem } from "./parts";
import { Store } from "./store";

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
  private readonly at = toSignal(inject(Router).events.pipe(filter((event) => event instanceof NavigationEnd), map((event) => event.urlAfterRedirects)));
  protected readonly offer = computed(() => {
    if (this.at()?.startsWith("/start")) return ""; // setup ends with it
    const subscription = this.store.account()?.person.subscription;
    switch (subscription?.status) {
      case "none":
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
