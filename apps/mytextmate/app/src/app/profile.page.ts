import { Component, computed, inject, signal } from "@angular/core";
import { Router, RouterLink } from "@angular/router";
import { AlertController, IonButton, IonContent, IonIcon, IonItem, IonRouterLink } from "@ionic/angular";
import { addIcons } from "ionicons";
import { arrowForwardOutline, logOutOutline, trashOutline } from "ionicons/icons";
import { Api } from "./api";
import { Loading, Problem } from "./parts";
import { Store } from "./store";
import { formatPhone } from "./time";

addIcons({ arrowForwardOutline, logOutOutline, trashOutline });

@Component({
  selector: "app-profile",
  imports: [IonButton, IonContent, IonIcon, IonItem, IonRouterLink, Loading, Problem, RouterLink],
  template: `
    <ion-content>
      <div class="container">
        @if (person(); as person) {
          <h1 class="heading">My Profile</h1>
          @if (problem(); as text) { <app-problem [text]="text" /> }
          <div>
            <h2 class="label">Phone Number:</h2>
            <ion-item button detail="true" detailIcon="arrow-forward-outline" routerLink="/account/phone">{{ formatPhone(person.phone) }}</ion-item>
            <h2 class="label">School:</h2>
            <ion-item button detail="true" detailIcon="arrow-forward-outline" routerLink="/account/school">{{ person.school?.name ?? "None" }}</ion-item>
          </div>
          <h2 class="label">Sign Out:</h2>
          <ion-button color="danger" (click)="ask('Are you sure you want to sign out?', 'Sign Out', signOut)"><ion-icon slot="start" aria-hidden="true" name="log-out-outline" />Sign Out</ion-button>
          <h2 class="label">Delete Account:</h2>
          <ion-button color="light" fill="outline" (click)="ask('Are you sure you want to delete your account? Your events and settings will be gone, and your texts will stop.', 'Delete Account', deleteAccount)"><ion-icon slot="start" aria-hidden="true" name="trash-outline" />Delete Account</ion-button>
        } @else {
          <app-loading />
        }
      </div>
    </ion-content>
  `,
})
export class ProfilePage {
  private readonly api = inject(Api);
  private readonly store = inject(Store);
  private readonly router = inject(Router);
  private readonly alerts = inject(AlertController);
  protected readonly person = computed(() => this.store.account()?.person);
  protected readonly problem = signal("");
  protected readonly formatPhone = formatPhone;

  protected readonly signOut = () => this.api.signOut();
  protected readonly deleteAccount = () => this.api.deleteAccount();

  protected async ask(header: string, yes: string, act: () => Promise<void>): Promise<void> {
    const alert = await this.alerts.create({ header, buttons: [{ text: "Cancel", role: "cancel" }, { text: yes, role: "yes" }] });
    await alert.present();
    if ((await alert.onDidDismiss()).role !== "yes") return;
    this.problem.set("");
    try {
      await act();
      this.store.forget();
      await this.router.navigateByUrl("/login", { replaceUrl: true });
    } catch {
      this.problem.set("That didn't work. Check your connection, then try again.");
    }
  }
}
