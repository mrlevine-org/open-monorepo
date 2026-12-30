// What only the phone app does (#1339). In a browser none of this runs.
import { inject } from "@angular/core";
import { Router } from "@angular/router";
import { App } from "@capacitor/app";
import { Browser } from "@capacitor/browser";
import { Capacitor, SystemBars, SystemBarsStyle } from "@capacitor/core";

export const onPhone = Capacitor.isNativePlatform();
export const TOKEN = "token"; // where signing in is kept

export function startPhone(): void {
  if (!onPhone) return;
  const router = inject(Router);
  void SystemBars.setStyle({ style: SystemBarsStyle.Dark }); // white time and battery, over our blue
  // A settings link in a text. Someone already signed in here stays signed in as themselves.
  void App.addListener("appUrlOpen", ({ url }) => {
    const { pathname } = new URL(url);
    if (pathname.startsWith("/open/")) void router.navigateByUrl(localStorage.getItem(TOKEN) ? "/home?tab=preferences" : pathname);
  });
}

// Shows a web page over the app, until they close it.
export async function showPage(url: string): Promise<void> {
  let closed = () => {};
  const done = new Promise<void>((resolve) => (closed = resolve));
  const listening = await Browser.addListener("browserFinished", closed);
  await Browser.open({ url });
  await done;
  await listening.remove();
}
