import { inject } from "@angular/core";
import { type CanActivateFn, Router, type Routes } from "@angular/router";
import { Api } from "./api";
import { Store } from "./store";

// Undefined when the account didn't load: no screen opens, and app.ts says why.
const load = () => inject(Store).load().catch(() => undefined);
const signedIn: CanActivateFn = async () => {
  const router = inject(Router);
  const account = await load();
  if (account === undefined) return false;
  return !!account?.person.phone || router.parseUrl(account ? "/start?step=2" : "/login");
};
// Setup is for someone new, with or without their number yet, and its last step for once they've paid.
const settingUp: CanActivateFn = async (route) => {
  const router = inject(Router);
  const account = await load();
  if (account === undefined) return false;
  return !account?.person.phone || account.person.subscription.status === "none" || route.queryParams["step"] === "7" || router.parseUrl("/home");
};
const signedOut: CanActivateFn = async () => {
  const router = inject(Router);
  const account = await load();
  return account === undefined ? false : !account?.person.phone || router.parseUrl("/home");
};

const openLink: CanActivateFn = (route) => {
  inject(Store).forget();
  inject(Api).openLink(route.params["token"]);
  return inject(Router).parseUrl("/home?tab=preferences");
};
// The link to setup in a text, for someone whose number is already known: "?step=7" goes straight to the price.
const openSetup: CanActivateFn = (route) => {
  inject(Store).forget();
  inject(Api).openLink(route.params["token"]);
  return inject(Router).createUrlTree(["/start"], { queryParams: route.queryParams });
};

export const routes: Routes = [
  { path: "open/:token", canActivate: [openLink], children: [] },
  { path: "login", title: "Log In | MyTextMate", canActivate: [signedOut], loadComponent: () => import("./phone.page").then((m) => m.PhonePage) },
  { path: "start/:token", canActivate: [openSetup], children: [] },
  { path: "start", title: "Get Started | MyTextMate", canActivate: [settingUp], loadComponent: () => import("./start.page").then((m) => m.StartPage) },
  {
    path: "",
    canActivate: [signedIn],
    loadComponent: () => import("./tabs").then((m) => m.MainTabs),
    children: [
      { path: "home", title: "Home | MyTextMate", loadComponent: () => import("./home.page").then((m) => m.HomePage) },
      {
        path: "account",
        loadComponent: () => import("./tabs").then((m) => m.AccountTabs),
        children: [
          { path: "profile", title: "Profile | MyTextMate", loadComponent: () => import("./profile.page").then((m) => m.ProfilePage) },
          { path: "school", title: "School | MyTextMate", loadComponent: () => import("./school.page").then((m) => m.SchoolPage) },
          { path: "calendars", title: "Calendars | MyTextMate", loadComponent: () => import("./calendars.page").then((m) => m.CalendarsPage) },
          { path: "subscription", title: "Subscription | MyTextMate", loadComponent: () => import("./subscription.page").then((m) => m.SubscriptionPage) },
          { path: "phone", title: "Phone | MyTextMate", loadComponent: () => import("./phone.page").then((m) => m.PhonePage) },
          { path: "", redirectTo: "profile", pathMatch: "full" },
        ],
      },
      { path: "", redirectTo: "home", pathMatch: "full" },
    ],
  },
  { path: "**", redirectTo: "" },
];
