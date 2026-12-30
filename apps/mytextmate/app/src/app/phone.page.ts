import { Component, computed, inject, signal } from "@angular/core";
import { Router } from "@angular/router";
import { IonButton, IonContent, IonIcon, IonInput, IonInputOtp, IonItem, IonSpinner } from "@ionic/angular";
import { addIcons } from "ionicons";
import { shieldCheckmarkOutline } from "ionicons/icons";
import { Api, Problem as ProblemWords } from "./api";
import { Loading, Problem } from "./parts";
import { Store } from "./store";
import { formatPhone, phoneDigits } from "./time";

addIcons({ shieldCheckmarkOutline });

// Signing in, and changing the number once signed in: the same two steps, a number and the code texted to it.
@Component({
  selector: "app-phone",
  imports: [IonButton, IonContent, IonIcon, IonInput, IonInputOtp, IonItem, IonSpinner, Loading, Problem],
  template: `
    <ion-content>
      <div class="container">
        <h1 class="heading">{{ current() ? "My Phone Number" : "Log In" }}</h1>
        @if (checking()) {
          <app-loading />
        } @else if (!sent()) {
          @if (current(); as phone) { <p>Current: {{ phone }}</p> }
          <form (submit)="$event.preventDefault(); send()">
            <div>
              <p class="label">Enter your {{ current() ? "new " : "" }}phone number:</p>
              <div class="row">
                <ion-item><span>🇺🇸 +1</span></ion-item>
                <ion-item class="grow">
                  <ion-input #phoneInput type="tel" autocomplete="tel-national" aria-label="Phone number" placeholder="(555) 555-0100" [value]="shown()" (ionInput)="type($event.detail.value ?? '', phoneInput)" />
                </ion-item>
              </div>
            </div>
            @if (problem(); as text) { <app-problem [text]="text" /> }
            <ion-button class="verify" type="submit" [disabled]="sending()">
              @if (sending()) { <ion-spinner name="crescent" aria-label="Sending" /> } @else { <ion-icon slot="start" aria-hidden="true" name="shield-checkmark-outline" /> Verify }
            </ion-button>
          </form>
          @if (current()) {
            <p>By tapping Verify, you agree to get a code by text. Msg & data rates may apply.</p>
          } @else {
            <p>By tapping Verify, you agree to get a code and then your list by text each day. Msg & data rates may apply. Reply STOP to opt out, HELP for help.</p>
            <p><a href="https://www.mytextmate.com/legal/terms" target="_blank" rel="noopener">Terms of Use</a> and <a href="https://www.mytextmate.com/legal/privacy" target="_blank" rel="noopener">Privacy Policy</a></p>
          }
        } @else {
          <p class="label" id="code-label">Enter the 6-digit code sent to you at {{ shown() }}:</p>
          <ion-input-otp [length]="6" aria-labelledby="code-label" (ionComplete)="check($event.detail.value ?? '')" />
          @if (problem(); as text) { <app-problem [text]="text" /> }
          <p>No code? If you ever replied STOP to MyTextMate, text START to <a href="sms:+18446255299">(844) 625-5299</a>, then try again.</p>
          <div class="center"><ion-button fill="clear" (click)="cancel()">Cancel</ion-button></div>
        }
      </div>
    </ion-content>
  `,
  styles: `.verify { margin-top: 16px; } .center { text-align: center; }`,
})
export class PhonePage {
  private readonly api = inject(Api);
  private readonly store = inject(Store);
  private readonly router = inject(Router);

  protected readonly current = computed(() => {
    const phone = this.store.account()?.person.phone;
    return phone ? formatPhone(phone) : "";
  });
  protected readonly digits = signal("");
  protected readonly shown = computed(() => formatPhone(this.digits()));
  protected readonly sending = signal(false);
  protected readonly sent = signal(false);
  protected readonly checking = signal(false);
  protected readonly problem = signal("");

  protected type(typed: string, input: IonInput): void {
    this.digits.set(phoneDigits(typed));
    if (input.value !== this.shown()) input.value = this.shown();
  }

  protected async send(): Promise<void> {
    if (this.digits().length !== 10) return this.problem.set("Please enter a valid phone number.");
    this.problem.set("");
    this.sending.set(true);
    try {
      await this.api.sendCode(this.digits());
      this.sent.set(true);
    } catch (error) {
      this.problem.set(wordsFor(error));
    }
    this.sending.set(false);
  }

  protected async check(code: string | number): Promise<void> {
    this.problem.set("");
    this.checking.set(true);
    try {
      await this.api.checkCode(this.digits(), String(code));
      const signingIn = !this.current();
      const account = await this.store.reload();
      this.cancel();
      // Someone new picks a school first, then calendars.
      const isNew = !account!.person.school && !account!.calendars.length && !account!.items.length;
      if (signingIn) await this.router.navigateByUrl(isNew ? "/account/school" : "/home", { replaceUrl: true });
      else await this.router.navigateByUrl("/account/profile");
    } catch (error) {
      this.problem.set(wordsFor(error));
    } finally {
      this.checking.set(false);
    }
  }

  protected cancel(): void {
    this.sent.set(false);
    this.digits.set("");
    this.problem.set("");
  }
}

function wordsFor(error: unknown): string {
  return error instanceof ProblemWords ? error.message : "That didn't work. Check your connection, then try again.";
}
