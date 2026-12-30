import { provideAppInitializer, provideZonelessChangeDetection } from "@angular/core";
import { bootstrapApplication } from "@angular/platform-browser";
import { provideRouter, RouteReuseStrategy } from "@angular/router";
import { IonicRouteStrategy, provideIonicAngular } from "@ionic/angular";
import { Api } from "./app/api";
import { App } from "./app/app";
import { startPhone } from "./app/phone";
import { routes } from "./app/routes";
import { Source } from "./app/source";

bootstrapApplication(App, {
  providers: [
    provideZonelessChangeDetection(),
    provideIonicAngular({ animated: !matchMedia("(prefers-reduced-motion: reduce)").matches }),
    provideRouter(routes),
    { provide: RouteReuseStrategy, useClass: IonicRouteStrategy },
    { provide: Api, useClass: Source },
    provideAppInitializer(startPhone),
  ],
}).catch(console.error);
