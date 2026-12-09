import { PLATFORM_ID } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { Component } from '@angular/core';
import { APP_HOME, AppMode, detectAppMode, websiteOnlyGuard } from './app-mode';
import { appRoutes } from '../app.routes';
import { App, hidesAppNav } from '../app';
import { PublicShell } from '../shared/public-shell';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';

const ANDROID_APP_UA =
  'Mozilla/5.0 (Linux; Android 14; wv) Chrome/131.0 Mobile Safari/537.36 RoomkitAndroid/1.0.0 (direct)';
const BROWSER_UA =
  'Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile Safari/537.36';

function fakeWindow(opts: {
  ua?: string;
  standalone?: boolean;
  displayMode?: string;
}) {
  return {
    navigator: {
      userAgent: opts.ua ?? BROWSER_UA,
      standalone: opts.standalone,
    } as Navigator & {
      standalone?: boolean;
    },
    matchMedia: (q: string) =>
      ({
        matches: q === `(display-mode: ${opts.displayMode ?? 'browser'})`,
      }) as MediaQueryList,
  };
}

describe('detectAppMode', () => {
  it('is off in a normal browser tab', () => {
    expect(detectAppMode(fakeWindow({}))).toBeNull();
    expect(detectAppMode(null)).toBeNull();
  });

  it('detects the Android app by its user agent', () => {
    expect(detectAppMode(fakeWindow({ ua: ANDROID_APP_UA }))).toBe('android');
  });

  it.each(['standalone', 'fullscreen'])(
    'detects the installed PWA (display-mode: %s)',
    (displayMode) => {
      expect(detectAppMode(fakeWindow({ displayMode }))).toBe('pwa');
    },
  );

  it('detects an iOS home-screen app (navigator.standalone)', () => {
    expect(detectAppMode(fakeWindow({ standalone: true }))).toBe('pwa');
  });
});

describe('App Mode routing', () => {
  const MARKETING = [
    '',
    'pricing',
    'online-class',
    'online-class-schools',
    'webinar',
    'alternatives',
    'faq',
    'contact',
    'tenant/register',
  ];
  const APP = [
    'join',
    'room/:room',
    't/:tenantKey/:room',
    't/:tenantKey/:room/call',
    'login',
    'register',
    'profile',
    'checkout/:plan',
    'agent-rooms',
    'agent-rooms/channels/:id',
    'agent-rooms/:secret',
    'admin',
    'privacy',
  ];

  it('guards exactly the website pages', () => {
    const guarded = appRoutes
      .filter((r) => r.canActivate?.includes(websiteOnlyGuard))
      .map((r) => r.path);
    expect(guarded.sort()).toEqual([...MARKETING].sort());
    for (const path of APP) {
      const route = appRoutes.find((r) => r.path === path);
      expect(route).toBeDefined();
      expect(route?.canActivate).toBeUndefined();
    }
  });

  @Component({ template: 'page' })
  class Page {}

  async function setup(kind: 'android' | 'pwa' | null) {
    TestBed.configureTestingModule({
      providers: [
        { provide: PLATFORM_ID, useValue: 'browser' },
        provideRouter([
          { path: '', canActivate: [websiteOnlyGuard], component: Page },
          { path: 'pricing', canActivate: [websiteOnlyGuard], component: Page },
          { path: 'join', component: Page },
          { path: 'profile', component: Page },
        ]),
      ],
    });
    const mode = TestBed.inject(AppMode);
    Object.assign(mode, { kind, enabled: kind !== null });
    const leave = jest.spyOn(mode, 'leave').mockImplementation(() => undefined);
    const harness = await RouterTestingHarness.create();
    return { harness, router: TestBed.inject(Router), assign: leave };
  }

  afterEach(() => jest.restoreAllMocks());

  it('keeps the website for normal browsers', async () => {
    const { harness, router } = await setup(null);
    await harness.navigateByUrl('/');
    expect(router.url).toBe('/');
    await harness.navigateByUrl('/pricing');
    expect(router.url).toBe('/pricing');
  });

  it('sends the PWA from the landing page and website pages to the app home', async () => {
    const { harness, router } = await setup('pwa');
    await harness.navigateByUrl('/');
    expect(router.url).toBe(APP_HOME);
    await harness.navigateByUrl('/pricing');
    expect(router.url).toBe(APP_HOME);
  });

  it('in the Android app, opens a website page from an app page outside the app', async () => {
    const { harness, router, assign } = await setup('android');
    await harness.navigateByUrl('/profile');
    await harness.navigateByUrl('/pricing');
    expect(router.url).toBe('/profile');
    expect(assign).toHaveBeenCalledWith('/pricing');
  });

  it('in the Android app, the logo (/) goes to the app home', async () => {
    const { harness, router, assign } = await setup('android');
    await harness.navigateByUrl('/profile');
    await harness.navigateByUrl('/');
    expect(router.url).toBe(APP_HOME);
    expect(assign).not.toHaveBeenCalled();
  });

  it('never renders App Mode on the server', () => {
    TestBed.configureTestingModule({
      providers: [{ provide: PLATFORM_ID, useValue: 'server' }],
    });
    expect(TestBed.inject(AppMode).enabled).toBe(false);
  });
});

describe('hidesAppNav', () => {
  it.each([
    '/room/abc',
    '/t/acme/standup/call',
    '/agent-rooms/s3cret',
    '/agent-rooms/channels/7',
  ])('hides the app nav on full-screen %s', (url) =>
    expect(hidesAppNav(url)).toBe(true),
  );

  it.each([
    '/join',
    '/join?mode=guest',
    '/profile',
    '/login',
    '/agent-rooms',
    '/t/acme/standup',
    '/admin',
  ])('shows the app nav on %s', (url) => expect(hidesAppNav(url)).toBe(false));
});

describe('App Mode layout', () => {
  async function render<T>(
    component: new (...args: never[]) => T,
    kind: 'android' | 'pwa' | null,
  ) {
    TestBed.configureTestingModule({
      imports: [component as never],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
    const mode = TestBed.inject(AppMode);
    Object.assign(mode, { kind, enabled: kind !== null });
    const fixture = TestBed.createComponent(component);
    fixture.detectChanges();
    mode.reveal();
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  afterEach(() => document.documentElement.classList.remove('app-mode'));

  it('keeps the website menu and footer in a normal browser', async () => {
    const el = await render(PublicShell, null);
    expect(el.querySelector('nav.links a[href="/pricing"]')).not.toBeNull();
    expect(el.querySelector('footer')).not.toBeNull();
    expect(document.documentElement.classList).not.toContain('app-mode');
  });

  it('hides the website menu and footer in App Mode', async () => {
    const el = await render(PublicShell, 'pwa');
    expect(el.querySelector('nav.links')).toBeNull();
    expect(el.querySelector('details.menu')).toBeNull();
    expect(el.querySelector('footer')).toBeNull();
    expect(document.documentElement.classList).toContain('app-mode');
  });

  it('shows the app navigation with only the app features', async () => {
    const el = await render(App, 'android');
    const links = [...el.querySelectorAll('app-app-nav a')].map((a) =>
      a.getAttribute('href'),
    );
    expect(links).toEqual(['/join', '/agent-rooms', '/login']);
  });

  it('shows no app navigation in a normal browser', async () => {
    const el = await render(App, null);
    expect(el.querySelector('app-app-nav')).toBeNull();
  });
});
