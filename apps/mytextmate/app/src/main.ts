import { provideZonelessChangeDetection } from "@angular/core";
import { bootstrapApplication } from "@angular/platform-browser";
import { provideRouter, RouteReuseStrategy } from "@angular/router";
import { IonicRouteStrategy, provideIonicAngular } from "@ionic/angular";
import { Api } from "./app/api";
import { App } from "./app/app";
import { DemoApi } from "./app/demo";
import { routes } from "./app/routes";

bootstrapApplication(App, {
  providers: [
    provideZonelessChangeDetection(),
    provideIonicAngular({ animated: !matchMedia("(prefers-reduced-motion: reduce)").matches }),
    provideRouter(routes),
    { provide: RouteReuseStrategy, useClass: IonicRouteStrategy },
    // Made-up data until the app talks to MyTextMate on Cloudflare (#1335).
    { provide: Api, useClass: DemoApi },
  ],
}).catch(console.error);
