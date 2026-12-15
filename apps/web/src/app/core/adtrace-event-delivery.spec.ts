import {
  adtracePayloadIncludesToken,
  waitForAdtraceEventPost,
} from './adtrace-event-delivery';

describe('adtracePayloadIncludesToken', () => {
  it('matches panel tokens in post bodies', () => {
    expect(
      adtracePayloadIncludesToken(
        'https://app.adtrace.io/event',
        'event_token=d0dv47&revenue=70000000',
        'd0dv47',
      ),
    ).toBe(true);
    expect(
      adtracePayloadIncludesToken(
        'https://app.adtrace.io/session',
        '',
        'd0dv47',
      ),
    ).toBe(false);
  });
});

describe('waitForAdtraceEventPost', () => {
  const token = 'd0dv47';

  function makeWin() {
    const win = globalThis as unknown as Window & {
      fetch?: typeof fetch;
    };
    const origFetch = win.fetch;
    const origOpen = XMLHttpRequest.prototype.open;
    const origSend = XMLHttpRequest.prototype.send;
    // Prevent jsdom from issuing real outbound HTTP calls during unit tests.
    XMLHttpRequest.prototype.open = function () {
      return undefined;
    } as typeof XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.send = function () {
      return undefined;
    } as typeof XMLHttpRequest.prototype.send;
    if (!win.fetch) {
      win.fetch = async () =>
        ({ ok: true, status: 200 }) as unknown as Response;
    }
    return {
      win,
      cleanup: () => {
        XMLHttpRequest.prototype.open = origOpen;
        XMLHttpRequest.prototype.send = origSend;
        if (origFetch === undefined) {
          delete win.fetch;
        } else {
          win.fetch = origFetch;
        }
      },
    };
  }

  it('ignores XHR 500 responses and network/abort errors', async () => {
    const { win, cleanup } = makeWin();
    const { whenSent, restore } = waitForAdtraceEventPost(win, token, 60);
    try {
      const xhr500 = new XMLHttpRequest();
      xhr500.open('POST', 'https://app.adtrace.io/event');
      Object.defineProperty(xhr500, 'status', { value: 500 });
      xhr500.send(`event_token=${token}`);
      xhr500.dispatchEvent(new Event('load'));
      xhr500.dispatchEvent(new Event('loadend'));

      const xhrErr = new XMLHttpRequest();
      xhrErr.open('POST', 'https://app.adtrace.io/event');
      Object.defineProperty(xhrErr, 'status', { value: 0 });
      xhrErr.send(`event_token=${token}`);
      xhrErr.dispatchEvent(new Event('error'));
      xhrErr.dispatchEvent(new Event('abort'));
      xhrErr.dispatchEvent(new Event('loadend'));

      await expect(whenSent).resolves.toBe(false);
    } finally {
      restore();
      cleanup();
    }
  });

  it('resolves true on XHR 2xx response including fallback Adtrace hosts', async () => {
    const { win, cleanup } = makeWin();
    const { whenSent, restore } = waitForAdtraceEventPost(win, token, 200);
    try {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', 'https://app.adtrace.world/event');
      Object.defineProperty(xhr, 'status', { value: 200 });
      xhr.send(`event_token=${token}`);
      xhr.dispatchEvent(new Event('load'));

      await expect(whenSent).resolves.toBe(true);
    } finally {
      restore();
      cleanup();
    }
  });

  it('ignores non-2xx fetch responses and resolves on 2xx fetch', async () => {
    const { win, cleanup } = makeWin();
    let statusToReturn = 500;
    win.fetch = async () =>
      ({
        ok: statusToReturn >= 200 && statusToReturn < 300,
        status: statusToReturn,
      }) as unknown as Response;

    const { whenSent, restore } = waitForAdtraceEventPost(win, token, 200);
    try {
      await win.fetch('https://app.adtrace.io/event', {
        method: 'POST',
        body: `event_token=${token}`,
      });
      const after500 = await Promise.race([
        whenSent,
        new Promise<string>((r) => setTimeout(() => r('pending'), 25)),
      ]);
      expect(after500).toBe('pending');

      statusToReturn = 200;
      await win.fetch('https://app.adtrace.io/event', {
        method: 'POST',
        body: `event_token=${token}`,
      });
      await expect(whenSent).resolves.toBe(true);
    } finally {
      restore();
      cleanup();
    }
  });
});