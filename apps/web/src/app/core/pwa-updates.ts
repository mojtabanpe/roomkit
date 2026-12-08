import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { Injectable, PLATFORM_ID, inject } from '@angular/core';
import { SwUpdate } from '@angular/service-worker';
import { isRoomkitApp } from './roomkit-app';

/**
 * Whether to register the Angular service worker. Off in dev builds, and off
 * inside the Roomkit Android app: a cached app shell there would hide the
 * app's own offline page (with its retry button) after the first visit.
 */
export function serviceWorkerEnabled(
  devMode: boolean,
  userAgent: string | null | undefined,
): boolean {
  return !devMode && !isRoomkitApp(userAgent);
}

/**
 * Service-worker housekeeping. A new version is picked up on the next page
 * load (never mid-session: a reload would drop a live call). The only forced
 * reload is when the worker reports a broken cache it cannot serve from.
 */
@Injectable({ providedIn: 'root' })
export class PwaUpdates {
  private readonly updates = inject(SwUpdate);
  private readonly doc = inject(DOCUMENT);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));

  init(): void {
    if (this.browser) void this.removeWorkerInsideApp();
    if (!this.updates.isEnabled) return;
    this.updates.unrecoverable.subscribe(() =>
      this.doc.defaultView?.location.reload(),
    );
  }

  /**
   * Inside the Android app, drop any worker a page registered earlier (for
   * example before this check shipped), so offline always reaches the app.
   */
  private async removeWorkerInsideApp(): Promise<void> {
    const nav = this.doc.defaultView?.navigator;
    if (!nav || !isRoomkitApp(nav.userAgent) || !nav.serviceWorker) return;
    try {
      const registrations = await nav.serviceWorker.getRegistrations();
      await Promise.all(registrations.map((r) => r.unregister()));
    } catch {
      // Best effort: never surface to the user.
    }
  }
}
