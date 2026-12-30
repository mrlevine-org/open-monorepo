import { Component, computed, inject } from "@angular/core";
import { Router } from "@angular/router";
import { IonContent } from "@ionic/angular";
import type { Account } from "./api";
import { PhoneForm } from "./phone-form";
import { Store } from "./store";

// Signing in, and changing the number once signed in.
@Component({
  selector: "app-phone",
  imports: [IonContent, PhoneForm],
  template: `
    <ion-content>
      <div class="container">
        <h1 class="heading">{{ current() ? "My Phone Number" : "Log In" }}</h1>
        <app-phone-form (checked)="done($event)" />
      </div>
    </ion-content>
  `,
})
export class PhonePage {
  private readonly router = inject(Router);
  private readonly store = inject(Store);
  protected readonly current = computed(() => !!this.store.account());
  private readonly signingIn = !this.store.account();

  protected async done(account: Account): Promise<void> {
    if (!this.signingIn) return void (await this.router.navigateByUrl("/account/profile"));
    // Someone new picks a school first, then calendars.
    const isNew = !account.person.school && !account.calendars.length && !account.items.length;
    await this.router.navigateByUrl(isNew ? "/account/school" : "/home", { replaceUrl: true });
  }
}
