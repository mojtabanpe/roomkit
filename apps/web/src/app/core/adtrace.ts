import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { Injectable, InjectionToken, PLATFORM_ID, inject } from '@angular/core';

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

/**
 * User-agent marker of the Roomkit Android app (native/roomkit). The app runs
 * the native Adtrace SDK, so the web SDK stays off there to avoid counting the
 * same install twice.
 */
export const ROOMKIT_APP_UA_MARKER = 'RoomkitAndroid/';

export function isRoomkitApp(userAgent: string | null | undefined): boolean {
  return (userAgent ?? '').includes(ROOMKIT_APP_UA_MARKER);
}

/** Page-load-wide guard: survives a second Angular bootstrap / hydration. */
const INIT_FLAG = '__roomkitAdtraceInit';

@Injectable({ providedIn: 'root' })
export class AdtraceService {
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly doc = inject(DOCUMENT);
  private readonly load = inject(ADTRACE_LOADER);

  /**
   * Starts the SDK once per page load, in the browser only. Never throws and
   * never blocks rendering: measuring must not get in the way of the product.
   */
  init(): Promise<void> {
    if (!this.browser) return Promise.resolve();
    const win = this.doc.defaultView as
      | (Window & { [INIT_FLAG]?: boolean })
      | null;
    if (!win || win[INIT_FLAG]) return Promise.resolve();
    if (isRoomkitApp(win.navigator?.userAgent)) return Promise.resolve();

    const config = resolveAdtraceConfig(this.doc, win.location.hostname);
    if (!config) return Promise.resolve();
    win[INIT_FLAG] = true;

    return this.load()
      .then((sdk) =>
        sdk.initSdk({
          ...config,
          logLevel: config.environment === 'production' ? 'error' : 'warning',
        }),
      )
      .catch(() => {
        // Allow a retry on the next page load; never surface to the user.
        win[INIT_FLAG] = false;
      });
  }
}
