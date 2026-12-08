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
import { AdtraceService } from './core/adtrace';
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
    // Resolve the stored session before the first render in the browser so the
    // header does not flash "sign in" at an already signed-in user.
    provideAppInitializer(() => {
      if (!isPlatformBrowser(inject(PLATFORM_ID))) return;
      return inject(AuthService).restore();
    }),
  ],
};
