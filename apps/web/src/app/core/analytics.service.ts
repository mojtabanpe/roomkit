import { HttpClient } from '@angular/common/http';
import { Injectable, PLATFORM_ID, inject } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import type { AdtraceEventKey } from './adtrace-events';
import { AdtraceService } from './adtrace';

/** Mirrors the api's closed list (`FUNNEL_EVENTS`); anything else is rejected there. */
export type FunnelEvent =
  | 'landing_view'
  | 'cta_create_room'
  | 'cta_guest_join'
  | 'register_view'
  | 'register_submit';

const FUNNEL_TO_ADTRACE: Record<FunnelEvent, AdtraceEventKey> = {
  landing_view: 'landing_view',
  cta_create_room: 'cta_create_room',
  cta_guest_join: 'cta_guest_join',
  register_view: 'register_view',
  register_submit: 'register_submit',
};

/**
 * Anonymous funnel counters. Sends the event name and nothing else — no user
 * id, no email, no room name, no cookie. Failures are swallowed: measuring
 * must never get in the way of the product.
 */
@Injectable({ providedIn: 'root' })
export class Analytics {
  private readonly http = inject(HttpClient);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly adtrace = inject(AdtraceService);

  track(event: FunnelEvent): void {
    if (!this.browser) return;
    this.http.post('/api/events', { event }).subscribe({ error: () => void 0 });
    this.adtrace.track(FUNNEL_TO_ADTRACE[event]);
  }
}
