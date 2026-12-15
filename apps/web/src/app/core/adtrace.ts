import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { Injectable, InjectionToken, PLATFORM_ID, inject } from '@angular/core';
import {
  type AdtraceEventKey,
  type AdtraceRevenue,
  resolveAdtraceEventTokens,
} from './adtrace-events';
import { waitForAdtraceEventPost } from './adtrace-event-delivery';
import { isRoomkitApp } from './roomkit-app';

export { ROOMKIT_APP_UA_MARKER, isRoomkitApp } from './roomkit-app';
export type { AdtraceEventKey } from './adtrace-events';

/**
 * Adtrace Web SDK (install + session attribution for roomkit.ir).
 *
 * The app token is a public client identifier (it ships in every browser
 * bundle), not a secret — the same way the Android SDK embeds it.
 *
 * Environment:
 *  - `production` only on the real site (roomkit.ir / www.roomkit.ir).
 *  - `sandbox` everywhere else (localhost, QA, previews), so test traffic
 *    never lands in the production numbers.
 *  - Any deployment can override in `index.html` (or via nginx sub_filter):
 *      <meta name="roomkit-adtrace-env" content="sandbox|production|off">
 *      <meta name="roomkit-adtrace-token" content="<token>">   ("" = off)
 */
export const ADTRACE_DEFAULT_APP_TOKEN = '64x06ishtz5w';
export const ADTRACE_PRODUCTION_HOSTS = ['roomkit.ir', 'www.roomkit.ir'];

export type AdtraceEnvironment = 'production' | 'sandbox';

export interface AdtraceConfig {
  appToken: string;
  environment: AdtraceEnvironment;
}

/** Minimal surface of `web-adtrace` we depend on. */
export interface AdtraceSdk {
  initSdk(options: {
    appToken: string;
    environment: AdtraceEnvironment;
    logLevel?: 'none' | 'error' | 'warning' | 'info' | 'verbose';
  }): void;
  trackEvent(options: {
    eventToken: string;
    revenue?: number;
    currency?: string;
  }): Promise<void>;
}

/**
 * Loads the SDK lazily. It must never be imported statically: its UMD wrapper
 * touches `self` at module evaluation, which would crash SSR/prerender, and a
 * lazy chunk keeps ~90 KB out of the initial bundle.
 */
export const ADTRACE_LOADER = new InjectionToken<() => Promise<AdtraceSdk>>(
  'ADTRACE_LOADER',
  {
    providedIn: 'root',
    factory: () => () =>
      import('web-adtrace').then(
        (m) => ((m as { default?: AdtraceSdk }).default ?? m) as AdtraceSdk,
      ),
  },
);

function meta(doc: Document, name: string): string | null {
  const el = doc.querySelector(`meta[name="${name}"]`);
  return el ? (el.getAttribute('content') ?? '').trim() : null;
}

/** Returns null when tracking is disabled for this page. */
export function resolveAdtraceConfig(
  doc: Document,
  hostname: string,
): AdtraceConfig | null {
  const tokenOverride = meta(doc, 'roomkit-adtrace-token');
  const appToken = tokenOverride ?? ADTRACE_DEFAULT_APP_TOKEN;
  if (!/^[a-z0-9]{6,32}$/i.test(appToken)) return null;

  const envOverride = meta(doc, 'roomkit-adtrace-env')?.toLowerCase();
  if (envOverride === 'off') return null;
  const environment: AdtraceEnvironment =
    envOverride === 'production' || envOverride === 'sandbox'
      ? envOverride
      : ADTRACE_PRODUCTION_HOSTS.includes(hostname.toLowerCase())
        ? 'production'
        : 'sandbox';

  return { appToken, environment };
}

/** Page-load-wide guard: survives a second Angular bootstrap / hydration. */
const INIT_FLAG = '__roomkitAdtraceInit';

type AdtraceWindow = Window & {
  [INIT_FLAG]?: boolean;
  RoomkitAdtrace?: { postMessage: (message: string) => void };
};

@Injectable({ providedIn: 'root' })
export class AdtraceService {
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly doc = inject(DOCUMENT);
  private readonly load = inject(ADTRACE_LOADER);
  private sdk: AdtraceSdk | null = null;
  private initPromise: Promise<void> | null = null;

  /**
   * Starts the SDK once per page load, in the browser only. Never throws and
   * never blocks rendering: measuring must not get in the way of the product.
   */
  init(): Promise<void> {
    if (!this.browser) return Promise.resolve();
    if (this.initPromise) return this.initPromise;
    const win = this.doc.defaultView as AdtraceWindow | null;
    if (!win) return Promise.resolve();
    if (isRoomkitApp(win.navigator?.userAgent)) {
      this.initPromise = Promise.resolve();
      return this.initPromise;
    }
    if (win[INIT_FLAG]) {
      this.initPromise = Promise.resolve();
      return this.initPromise;
    }

    const config = resolveAdtraceConfig(this.doc, win.location.hostname);
    if (!config) {
      this.initPromise = Promise.resolve();
      return this.initPromise;
    }
    win[INIT_FLAG] = true;

    this.initPromise = this.load()
      .then((sdk) => {
        this.sdk = sdk;
        sdk.initSdk({
          ...config,
          logLevel: config.environment === 'production' ? 'error' : 'warning',
        });
      })
      .catch(() => {
        win[INIT_FLAG] = false;
        this.initPromise = null;
      });
    return this.initPromise;
  }

  /**
   * Sends a named conversion/funnel event when its panel token is configured.
   * In the Android app, forwards to the native SDK via `RoomkitAdtrace`.
   */
  /** Fire-and-forget conversion (default). */
  track(key: AdtraceEventKey, revenue?: AdtraceRevenue): void {
    void this.trackAwait(key, revenue).catch(() => void 0);
  }

  /** Awaits the SDK so events survive an immediate page unload (e.g. Zibal redirect). */
  /**
   * Waits until the Adtrace HTTP request for `key` succeeds (2xx) or
   * `deadlineMs` elapses. Calls `onQueued` as soon as `sdk.trackEvent()`
   * resolves (even if the event is only in the SDK queue), and bounds the
   * entire call — including `init()` and `trackEvent()` — to `deadlineMs`.
   */
  trackAwaitDelivered(
    key: AdtraceEventKey,
    revenue: AdtraceRevenue | undefined,
    deadlineMs: number,
    onQueued?: () => void,
  ): Promise<{ eventQueued: boolean; delivered: boolean }> {
    if (!this.browser) {
      return Promise.resolve({ eventQueued: false, delivered: false });
    }
    const win = this.doc.defaultView;
    if (!win) {
      return Promise.resolve({ eventQueued: false, delivered: false });
    }

    if (isRoomkitApp(win.navigator?.userAgent)) {
      void this.trackAwait(key, revenue);
      onQueued?.();
      return Promise.resolve({ eventQueued: true, delivered: true });
    }

    const token = resolveAdtraceEventTokens(this.doc)[key];
    if (!token) {
      return Promise.resolve({ eventQueued: false, delivered: false });
    }

    const capMs = Math.max(0, deadlineMs);
    const { whenSent, restore } = waitForAdtraceEventPost(win, token, capMs);
    let eventQueued = false;
    let timedOut = false;
    let deadlineTimer: ReturnType<typeof setTimeout> | undefined;

    const timeout = new Promise<{ eventQueued: boolean; delivered: boolean }>(
      (resolve) => {
        deadlineTimer = setTimeout(() => {
          timedOut = true;
          resolve({ eventQueued, delivered: false });
        }, capMs);
      },
    );

    const work = this.init()
      .then(async () => {
        if (timedOut || !this.sdk) {
          return { eventQueued: false, delivered: false };
        }
        const params: {
          eventToken: string;
          revenue?: number;
          currency?: string;
        } = { eventToken: token };
        if (revenue) {
          params.revenue = revenue.revenue;
          params.currency = revenue.currency;
        }
        await this.sdk.trackEvent(params);
        if (timedOut) {
          return { eventQueued: false, delivered: false };
        }
        eventQueued = true;
        onQueued?.();
        const delivered = await whenSent;
        return { eventQueued: true, delivered };
      })
      .catch(() => ({ eventQueued, delivered: false }));

    return Promise.race([work, timeout]).finally(() => {
      if (deadlineTimer !== undefined) {
        clearTimeout(deadlineTimer);
        deadlineTimer = undefined;
      }
      restore();
    });
  }

  /**
   * Waits for an already-queued event for `key` to be flushed by the SDK
   * (without calling `trackEvent` again) up to `deadlineMs`.
   */
  waitForQueuedDelivery(
    key: AdtraceEventKey,
    deadlineMs: number,
  ): Promise<boolean> {
    if (!this.browser) return Promise.resolve(false);
    const win = this.doc.defaultView;
    if (!win) return Promise.resolve(false);
    if (isRoomkitApp(win.navigator?.userAgent)) return Promise.resolve(true);

    const token = resolveAdtraceEventTokens(this.doc)[key];
    if (!token) return Promise.resolve(false);

    const capMs = Math.max(0, deadlineMs);
    const { whenSent, restore } = waitForAdtraceEventPost(win, token, capMs);
    void this.init().catch(() => void 0);
    return whenSent.finally(restore);
  }

  trackAwait(key: AdtraceEventKey, revenue?: AdtraceRevenue): Promise<void> {
    if (!this.browser) return Promise.resolve();
    const win = this.doc.defaultView as AdtraceWindow | null;
    if (!win) return Promise.resolve();

    if (isRoomkitApp(win.navigator?.userAgent)) {
      const payload = revenue ? JSON.stringify({ key, ...revenue }) : key;
      win.RoomkitAdtrace?.postMessage(payload);
      return Promise.resolve();
    }

    const token = resolveAdtraceEventTokens(this.doc)[key];
    if (!token) return Promise.resolve();

    return this.init()
      .then(() => {
        if (!this.sdk) return;
        const params: {
          eventToken: string;
          revenue?: number;
          currency?: string;
        } = { eventToken: token };
        if (revenue) {
          params.revenue = revenue.revenue;
          params.currency = revenue.currency;
        }
        return this.sdk.trackEvent(params);
      })
      .catch(() => void 0);
  }
}
