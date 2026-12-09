import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { TestBed } from '@angular/core/testing';
import { SwUpdate } from '@angular/service-worker';
import { Subject } from 'rxjs';
import { PLATFORM_ID } from '@angular/core';
import { PwaUpdates, serviceWorkerEnabled } from './core/pwa-updates';

const webRoot = resolve(__dirname, '../..');
const read = (p: string) => readFileSync(resolve(webRoot, p), 'utf8');

interface Manifest {
  name: string;
  short_name: string;
  lang: string;
  dir: string;
  display: string;
  start_url: string;
  scope: string;
  theme_color: string;
  background_color: string;
  icons: { src: string; sizes: string; purpose: string }[];
  shortcuts: { name: string; url: string }[];
}

interface NgswConfig {
  index: string;
  navigationRequestStrategy: string;
  navigationUrls: string[];
  assetGroups: { resources: { files: string[] } }[];
  dataGroups?: unknown[];
}

describe('PWA manifest', () => {
  const manifest = JSON.parse(read('public/manifest.webmanifest')) as Manifest;

  it('is Persian, RTL and standalone', () => {
    expect(manifest.short_name).toBe('روم‌کیت');
    expect(manifest.name).toContain('روم‌کیت');
    expect(manifest).toMatchObject({
      lang: 'fa',
      dir: 'rtl',
      display: 'standalone',
      start_url: '/join',
      scope: '/',
    });
    expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(manifest.background_color).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it('opens the app, not the website (start_url and shortcuts)', () => {
    expect(manifest.shortcuts.map((s) => [s.name, s.url])).toEqual([
      ['ورود به جلسه', '/join'],
      ['حساب کاربری', '/profile'],
    ]);
  });

  it('ships every icon it lists, with installable sizes', () => {
    for (const icon of manifest.icons) {
      expect(existsSync(resolve(webRoot, 'public', icon.src))).toBe(true);
    }
    const sizes = (purpose: string) =>
      manifest.icons.filter((i) => i.purpose === purpose).map((i) => i.sizes);
    expect(sizes('any')).toEqual(
      expect.arrayContaining(['192x192', '512x512']),
    );
    expect(sizes('maskable')).toEqual(
      expect.arrayContaining(['192x192', '512x512']),
    );
  });

  it('is linked from index.html', () => {
    const html = read('src/index.html');
    expect(html).toContain(
      '<link rel="manifest" href="manifest.webmanifest" />',
    );
    expect(html).toContain('icons/apple-touch-icon.png');
  });
});

describe('service worker config', () => {
  const config = JSON.parse(read('ngsw-config.json')) as NgswConfig;

  it('never caches API responses', () => {
    expect(config.dataGroups ?? []).toEqual([]);
  });

  it('keeps navigations network-first so prerendered HTML stays fresh', () => {
    expect(config.navigationRequestStrategy).toBe('freshness');
    expect(config.index).toBe('/index.csr.html');
  });

  it.each([
    '!/api/**',
    '!/mcp/**',
    '!/mcp-oauth/**',
    '!/.well-known/**',
    '!/authorize',
    '!/token',
    '!/agent-room/**',
  ])('leaves %s to the server', (rule) =>
    expect(config.navigationUrls).toContain(rule),
  );

  it('never caches its own worker script', () => {
    const files = config.assetGroups.flatMap((g) => g.resources.files);
    expect(files).toContain('!/ngsw-worker.js');
  });

  it('is enabled for production builds', () => {
    const project = JSON.parse(read('project.json'));
    expect(project.targets.build.configurations.production.serviceWorker).toBe(
      'apps/web/ngsw-config.json',
    );
  });
});

const APP_UA =
  'Mozilla/5.0 (Linux; Android 14; wv) Chrome/131.0 Mobile Safari/537.36 RoomkitAndroid/1.0.0 (direct)';
const BROWSER_UA =
  'Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile Safari/537.36';

describe('serviceWorkerEnabled', () => {
  it('registers in production browsers', () => {
    expect(serviceWorkerEnabled(false, BROWSER_UA)).toBe(true);
  });

  it('stays off inside the Roomkit Android app', () => {
    expect(serviceWorkerEnabled(false, APP_UA)).toBe(false);
  });

  it('stays off in dev builds', () => {
    expect(serviceWorkerEnabled(true, BROWSER_UA)).toBe(false);
  });

  it('copes with a missing user agent (server render)', () => {
    expect(serviceWorkerEnabled(false, undefined)).toBe(true);
  });
});

describe('PwaUpdates', () => {
  function setup(
    isEnabled: boolean,
    userAgent = BROWSER_UA,
    platform: 'browser' | 'server' = 'browser',
  ) {
    const unrecoverable = new Subject<unknown>();
    const reload = jest.fn();
    const unregister = jest.fn(() => Promise.resolve(true));
    const getRegistrations = jest.fn(() => Promise.resolve([{ unregister }]));
    TestBed.configureTestingModule({
      providers: [
        { provide: SwUpdate, useValue: { isEnabled, unrecoverable } },
        { provide: PLATFORM_ID, useValue: platform },
      ],
    });
    const service = TestBed.inject(PwaUpdates);
    Object.defineProperty(document, 'defaultView', {
      configurable: true,
      value: {
        location: { reload },
        navigator: { userAgent, serviceWorker: { getRegistrations } },
      },
    });
    return { service, unrecoverable, reload, unregister, getRegistrations };
  }

  const flush = () => new Promise((r) => setTimeout(r, 0));

  afterEach(() => {
    delete (document as unknown as Record<string, unknown>)['defaultView'];
  });

  it('reloads only when the worker cache is unrecoverable', () => {
    const { service, unrecoverable, reload } = setup(true);
    service.init();
    expect(reload).not.toHaveBeenCalled();
    unrecoverable.next({ reason: 'broken' });
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does nothing when the worker is disabled', () => {
    const { service, unrecoverable, reload } = setup(false);
    service.init();
    unrecoverable.next({});
    expect(reload).not.toHaveBeenCalled();
  });

  it('removes an earlier worker inside the Android app', async () => {
    const { service, unregister } = setup(false, APP_UA);
    service.init();
    await flush();
    expect(unregister).toHaveBeenCalledTimes(1);
  });

  it('keeps the worker in a normal browser', async () => {
    const { service, getRegistrations } = setup(true, BROWSER_UA);
    service.init();
    await flush();
    expect(getRegistrations).not.toHaveBeenCalled();
  });

  it('never touches workers on the server', async () => {
    const { service, getRegistrations } = setup(false, APP_UA, 'server');
    service.init();
    await flush();
    expect(getRegistrations).not.toHaveBeenCalled();
  });
});
