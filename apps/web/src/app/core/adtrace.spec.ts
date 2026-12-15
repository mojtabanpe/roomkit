import { PLATFORM_ID } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  ADTRACE_DEFAULT_APP_TOKEN,
  ADTRACE_LOADER,
  isRoomkitApp,
  AdtraceSdk,
  AdtraceService,
  resolveAdtraceConfig,
} from './adtrace';

function setMeta(name: string, content: string): void {
  const el = document.createElement('meta');
  el.setAttribute('name', name);
  el.setAttribute('content', content);
  document.head.appendChild(el);
}

afterEach(() => {
  document.head
    .querySelectorAll('meta[name^="roomkit-adtrace"]')
    .forEach((el) => el.remove());
  delete (window as unknown as Record<string, unknown>)['__roomkitAdtraceInit'];
});

describe('resolveAdtraceConfig', () => {
  it.each(['roomkit.ir', 'www.roomkit.ir', 'RoomKit.ir'])(
    'uses production on %s',
    (host) =>
      expect(resolveAdtraceConfig(document, host)).toEqual({
        appToken: ADTRACE_DEFAULT_APP_TOKEN,
        environment: 'production',
      }),
  );

  it.each(['localhost', '127.0.0.1', 'qa.roomkit.ir', 'tenant.roomkit.ir'])(
    'uses sandbox on %s',
    (host) =>
      expect(resolveAdtraceConfig(document, host)?.environment).toBe('sandbox'),
  );

  it('honours an environment override', () => {
    setMeta('roomkit-adtrace-env', 'production');
    expect(resolveAdtraceConfig(document, 'localhost')?.environment).toBe(
      'production',
    );
  });

  it('honours a token override', () => {
    setMeta('roomkit-adtrace-token', 'abc123def456');
    expect(resolveAdtraceConfig(document, 'roomkit.ir')?.appToken).toBe(
      'abc123def456',
    );
  });

  it('is disabled by env=off', () => {
    setMeta('roomkit-adtrace-env', 'off');
    expect(resolveAdtraceConfig(document, 'roomkit.ir')).toBeNull();
  });

  it.each(['', '   ', 'bad token!'])('is disabled by token %p', (t) => {
    setMeta('roomkit-adtrace-token', t);
    expect(resolveAdtraceConfig(document, 'roomkit.ir')).toBeNull();
  });
});

describe('AdtraceService', () => {
  function setup(platform: 'browser' | 'server', loader?: jest.Mock) {
    const initSdk = jest.fn();
    const load =
      loader ?? jest.fn(() => Promise.resolve({ initSdk } as AdtraceSdk));
    TestBed.configureTestingModule({
      providers: [
        { provide: PLATFORM_ID, useValue: platform },
        { provide: ADTRACE_LOADER, useValue: load },
      ],
    });
    return { service: TestBed.inject(AdtraceService), initSdk, load };
  }

  it('initialises once in the browser with sandbox off-production', async () => {
    const { service, initSdk } = setup('browser');
    await service.init();
    await service.init();
    expect(initSdk).toHaveBeenCalledTimes(1);
    expect(initSdk).toHaveBeenCalledWith({
      appToken: ADTRACE_DEFAULT_APP_TOKEN,
      environment: 'sandbox', // jsdom runs on localhost
      logLevel: 'warning',
    });
  });

  it('survives a second bootstrap in the same page', async () => {
    const first = setup('browser');
    await first.service.init();
    TestBed.resetTestingModule();
    const second = setup('browser');
    await second.service.init();
    expect(first.initSdk).toHaveBeenCalledTimes(1);
    expect(second.load).not.toHaveBeenCalled();
  });

  it('never loads the SDK on the server', async () => {
    const { service, load } = setup('server');
    await service.init();
    expect(load).not.toHaveBeenCalled();
  });

  it('does nothing when disabled', async () => {
    setMeta('roomkit-adtrace-env', 'off');
    const { service, load } = setup('browser');
    await service.init();
    expect(load).not.toHaveBeenCalled();
  });

  it('stays off inside the Roomkit Android app (native SDK counts it)', async () => {
    const ua = jest
      .spyOn(window.navigator, 'userAgent', 'get')
      .mockReturnValue(
        'Mozilla/5.0 (Linux; Android 14; wv) Chrome/131.0 Mobile Safari/537.36 RoomkitAndroid/1.0.0 (bazaar)',
      );
    try {
      const { service, load } = setup('browser');
      await service.init();
      expect(load).not.toHaveBeenCalled();
    } finally {
      ua.mockRestore();
    }
  });

  it('recognises only the app marker', () => {
    expect(isRoomkitApp('Mozilla/5.0 RoomkitAndroid/1.0.0 (direct)')).toBe(
      true,
    );
    expect(isRoomkitApp('Mozilla/5.0 (Linux; Android 14) Chrome/131.0')).toBe(
      false,
    );
    expect(isRoomkitApp(undefined)).toBe(false);
  });

  it('swallows a failed load and allows a later retry', async () => {
    const failing = jest.fn(() => Promise.reject(new Error('blocked')));
    const { service } = setup('browser', failing);
    await expect(service.init()).resolves.toBeUndefined();
    await service.init();
    expect(failing).toHaveBeenCalledTimes(2);
  });

  it('forwards events to the Android JS channel without loading web-adtrace', async () => {
    const postMessage = jest.fn();
    (window as unknown as { RoomkitAdtrace?: { postMessage: (m: string) => void } }).RoomkitAdtrace =
      { postMessage };
    const ua = jest
      .spyOn(window.navigator, 'userAgent', 'get')
      .mockReturnValue('RoomkitAndroid/1.0.0 (direct)');
    try {
      const { service, load } = setup('browser');
      service.track('sign_up');
      expect(postMessage).toHaveBeenCalledWith('sign_up');
      expect(load).not.toHaveBeenCalled();
    } finally {
      ua.mockRestore();
      delete (window as unknown as { RoomkitAdtrace?: unknown }).RoomkitAdtrace;
    }
  });

  it('calls web-adtrace trackEvent when a token is configured', async () => {
    setMeta(
      'roomkit-adtrace-events',
      JSON.stringify({ sign_up: 'evt001' }),
    );
    const trackEvent = jest.fn(() => Promise.resolve());
    const initSdk = jest.fn();
    const { service } = setup(
      'browser',
      jest.fn(() => Promise.resolve({ initSdk, trackEvent } as AdtraceSdk)),
    );
    service.track('sign_up');
    await service.init();
    await Promise.resolve();
    expect(trackEvent).toHaveBeenCalledWith({ eventToken: 'evt001' });
  });

  it('caps trackAwaitDelivered at deadlineMs when loader hangs and never calls onQueued', async () => {
    const neverLoad = jest.fn(() => new Promise<AdtraceSdk>(() => void 0));
    const { service } = setup('browser', neverLoad);
    const onQueued = jest.fn();

    const started = Date.now();
    const res = await service.trackAwaitDelivered(
      'purchase',
      { revenue: 1000, currency: 'IRR' },
      60,
      onQueued,
    );
    expect(Date.now() - started).toBeLessThan(300);
    expect(res).toEqual({ eventQueued: false, delivered: false });
    expect(onQueued).not.toHaveBeenCalled();
  });

  it('caps trackAwaitDelivered at deadlineMs when trackEvent hangs and never calls onQueued', async () => {
    const initSdk = jest.fn();
    const trackEvent = jest.fn(() => new Promise<void>(() => void 0));
    const { service } = setup(
      'browser',
      jest.fn(() => Promise.resolve({ initSdk, trackEvent } as AdtraceSdk)),
    );
    const onQueued = jest.fn();

    const res = await service.trackAwaitDelivered(
      'purchase',
      { revenue: 1000, currency: 'IRR' },
      60,
      onQueued,
    );
    expect(res).toEqual({ eventQueued: false, delivered: false });
    expect(onQueued).not.toHaveBeenCalled();
  });

  it('invokes onQueued immediately after trackEvent resolves even while HTTP delivery waits', async () => {
    const initSdk = jest.fn();
    const trackEvent = jest.fn(() => Promise.resolve());
    const { service } = setup(
      'browser',
      jest.fn(() => Promise.resolve({ initSdk, trackEvent } as AdtraceSdk)),
    );
    let queuedAt = 0;
    const onQueued = jest.fn(() => {
      queuedAt = Date.now();
    });

    const started = Date.now();
    const res = await service.trackAwaitDelivered(
      'purchase',
      { revenue: 1000, currency: 'IRR' },
      80,
      onQueued,
    );
    const finished = Date.now();
    expect(onQueued).toHaveBeenCalledTimes(1);
    expect(queuedAt - started).toBeLessThan(50);
    expect(finished - queuedAt).toBeGreaterThanOrEqual(40);
    expect(res).toEqual({ eventQueued: true, delivered: false });
  });
});
