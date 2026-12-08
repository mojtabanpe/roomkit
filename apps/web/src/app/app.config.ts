import { isPlatformBrowser, registerLocaleData } from '@angular/common';
import localeFa from '@angular/common/locales/fa';
import {
  provideHttpClient,
  withFetch,
  withInterceptors,
} from '@angular/common/http';
import {
  ApplicationConfig,
  LOCALE_ID,
  PLATFORM_ID,
  inject,
  isDevMode,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
  provideEnvironmentInitializer,
  provideZonelessChangeDetection,
} from '@angular/core';
import {
  provideClientHydration,
  withEventReplay,
} from '@angular/platform-browser';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { appRoutes } from './app.routes';
import { provideServiceWorker } from '@angular/service-worker';
import { AdtraceService } from './core/adtrace';
import { PwaUpdates, serviceWorkerEnabled } from './core/pwa-updates';
import { authInterceptor } from './core/auth.interceptor';
import { AuthService } from './core/auth.service';
import { SeoService } from './core/seo.service';

registerLocaleData(localeFa, 'fa');

export const appConfig: ApplicationConfig = {
  providers: [
    { provide: LOCALE_ID, useValue: 'fa' },
    provideBrowserGlobalErrorListeners(),
    provideZonelessChangeDetection(),
    provideClientHydration(withEventReplay()),
    provideHttpClient(withFetch(), withInterceptors([authInterceptor])),
    provideRouter(appRoutes, withComponentInputBinding()),
    provideEnvironmentInitializer(() => inject(SeoService).init()),
    // Fire-and-forget: browser-only, once per page load, lazy-loaded chunk.
    provideEnvironmentInitializer(() => void inject(AdtraceService).init()),
    // PWA: production builds only (ngsw.json is emitted only there), and never
    // inside the Roomkit Android app (its own offline page must show).
    // Registered once the app is stable so it never competes with hydration or
    // a call that is starting. Never caches /api; navigations stay network-first.
    provideServiceWorker('ngsw-worker.js', {
      enabled: serviceWorkerEnabled(
        isDevMode(),
        globalThis.navigator?.userAgent,
      ),
      registrationStrategy: 'registerWhenStable:30000',
    }),
    provideEnvironmentInitializer(() => inject(PwaUpdates).init()),
    // Resolve the stored session before the first render in the browser so the
    // header does not flash "sign in" at an already signed-in user.
    provideAppInitializer(() => {
      if (!isPlatformBrowser(inject(PLATFORM_ID))) return;
      return inject(AuthService).restore();
    }),
  ],
};
