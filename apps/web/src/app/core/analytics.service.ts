import { HttpClient } from '@angular/common/http';
import { Injectable, PLATFORM_ID, inject } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';

/** Mirrors the api's closed list (`FUNNEL_EVENTS`); anything else is rejected there. */
export type FunnelEvent =
  | 'landing_view'
  | 'cta_create_room'
  | 'cta_guest_join'
  | 'register_view'
  | 'register_submit';

/**
 * Anonymous funnel counters. Sends the event name and nothing else — no user
 * id, no email, no room name, no cookie. Failures are swallowed: measuring
 * must never get in the way of the product.
 */
@Injectable({ providedIn: 'root' })
export class Analytics {
  private readonly http = inject(HttpClient);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));

  track(event: FunnelEvent): void {
    if (!this.browser) return;
    this.http.post('/api/events', { event }).subscribe({ error: () => void 0 });
  }
}
