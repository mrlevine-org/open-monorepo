import { Component } from "@angular/core";
import { IonIcon, IonLabel, IonTabBar, IonTabButton, IonTabs } from "@ionic/angular";
import { addIcons } from "ionicons";
import { calendar, card, home, person, personCircle, phonePortrait, school } from "ionicons/icons";

addIcons({ calendar, card, home, person, personCircle, phonePortrait, school });
const imports = [IonIcon, IonLabel, IonTabBar, IonTabButton, IonTabs];

@Component({
  selector: "app-main-tabs",
  imports,
  template: `
    <ion-tabs>
      <ion-tab-bar slot="bottom">
        <ion-tab-button tab="home"><ion-icon aria-hidden="true" name="home" /><ion-label>Home</ion-label></ion-tab-button>
        <ion-tab-button tab="account"><ion-icon aria-hidden="true" name="person" /><ion-label>Account</ion-label></ion-tab-button>
      </ion-tab-bar>
    </ion-tabs>
  `,
})
export class MainTabs {}

@Component({
  selector: "app-account-tabs",
  imports,
  template: `
    <ion-tabs>
      <ion-tab-bar slot="top">
        <ion-tab-button tab="profile"><ion-icon aria-hidden="true" name="person-circle" /><ion-label>Profile</ion-label></ion-tab-button>
        <ion-tab-button tab="school"><ion-icon aria-hidden="true" name="school" /><ion-label>School</ion-label></ion-tab-button>
        <ion-tab-button tab="calendars"><ion-icon aria-hidden="true" name="calendar" /><ion-label>Calendars</ion-label></ion-tab-button>
        <ion-tab-button tab="subscription"><ion-icon aria-hidden="true" name="card" /><ion-label>Subscription</ion-label></ion-tab-button>
        <ion-tab-button tab="phone"><ion-icon aria-hidden="true" name="phone-portrait" /><ion-label>Phone</ion-label></ion-tab-button>
      </ion-tab-bar>
    </ion-tabs>
  `,
})
export class AccountTabs {}
