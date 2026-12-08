import { DOCUMENT } from '@angular/common';
import { Injectable, inject } from '@angular/core';
import { SwUpdate } from '@angular/service-worker';

/**
 * Service-worker housekeeping. A new version is picked up on the next page
 * load (never mid-session: a reload would drop a live call). The only forced
 * reload is when the worker reports a broken cache it cannot serve from.
 */
@Injectable({ providedIn: 'root' })
export class PwaUpdates {
  private readonly updates = inject(SwUpdate);
  private readonly doc = inject(DOCUMENT);

  init(): void {
    if (!this.updates.isEnabled) return;
    this.updates.unrecoverable.subscribe(() =>
      this.doc.defaultView?.location.reload(),
    );
  }
}
