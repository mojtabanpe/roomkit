import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { Injectable, PLATFORM_ID, inject, signal } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { isRoomkitApp } from './roomkit-app';

/**
 * App Mode: the page runs as an app (the installed PWA or the Roomkit Android
 * WebView), not as the website. The app shows only what the product needs
 * (join, rooms, account); marketing pages stay on the website.
 *
 * The server never renders App Mode, so prerendered pages and SEO are exactly
 * the website's.
 */
export type AppModeKind = 'android' | 'pwa' | null;

/** Where the app starts and where marketing routes send App Mode users. */
export const APP_HOME = '/join';

type AppWindow = Pick<Window, 'matchMedia'> & {
  navigator?: Navigator & { standalone?: boolean };
};

export function detectAppMode(win: AppWindow | null | undefined): AppModeKind {
  if (!win) return null;
  if (isRoomkitApp(win.navigator?.userAgent)) return 'android';
  const standalone =
    win.navigator?.standalone === true ||
    (typeof win.matchMedia === 'function' &&
      (win.matchMedia('(display-mode: standalone)').matches ||
        win.matchMedia('(display-mode: fullscreen)').matches));
  return standalone ? 'pwa' : null;
}

@Injectable({ providedIn: 'root' })
export class AppMode {
  private readonly win = isPlatformBrowser(inject(PLATFORM_ID))
    ? (inject(DOCUMENT).defaultView as AppWindow | null)
    : null;

  /** Known at startup, so route guards can act on the first navigation. */
  readonly kind: AppModeKind = detectAppMode(this.win);
  readonly enabled = this.kind !== null;

  /**
   * For templates. Set only after the first render so hydration sees the
   * same DOM the server sent (the server never renders App Mode).
   */
  readonly shown = signal(false);

  /**
   * A full navigation out of the single-page app. Inside the Android app the
   * native shell opens a website page in the external browser and stays put.
   */
  leave(url: string): void {
    const win = this.win as Window | null;
    win?.location.assign(new URL(url, win.location.origin).href);
  }

  reveal(): void {
    if (!this.enabled) return;
    this.shown.set(true);
    (this.win as Window | null)?.document?.documentElement.classList.add(
      'app-mode',
    );
  }
}

/**
 * On marketing routes (and the landing page): the website as usual, but in
 * App Mode the user goes to the app home. Inside the Android app a link
 * followed from an app page becomes a full navigation, which the native shell
 * opens in the external browser.
 */
export const websiteOnlyGuard: CanActivateFn = (_route, state) => {
  const mode = inject(AppMode);
  if (!mode.enabled) return true;
  const router = inject(Router);
  const path = state.url.split(/[?#]/)[0];
  if (mode.kind === 'android' && router.navigated && path !== '/') {
    mode.leave(state.url);
    return false;
  }
  return router.createUrlTree([APP_HOME]);
};
