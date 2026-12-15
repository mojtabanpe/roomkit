const ADTRACE_HOST = 'adtrace.io';

/** True when the body or URL carries the panel event token we are waiting for. */
export function adtracePayloadIncludesToken(
  url: string,
  body: string | null | undefined,
  eventToken: string,
): boolean {
  const blob = `${url}\n${body ?? ''}`;
  return blob.includes(eventToken);
}

type Restore = () => void;

/**
 * Resolves when an Adtrace `/event` HTTP request for `eventToken` finishes, or
 * when `deadlineMs` elapses. `trackEvent` can resolve earlier when the SDK only
 * enqueues the request in IndexedDB.
 */
export function waitForAdtraceEventPost(
  win: Window,
  eventToken: string,
  deadlineMs: number,
): { whenSent: Promise<boolean>; restore: Restore } {
  let done = false;
  let resolveDone!: (sent: boolean) => void;
  const whenSent = new Promise<boolean>((resolve) => {
    resolveDone = (sent) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(sent);
    };
  });
  const timer = setTimeout(() => resolveDone(false), deadlineMs);

  const onHit = (url: string, body?: string | null) => {
    if (!url.includes(ADTRACE_HOST) || !adtracePayloadIncludesToken(url, body, eventToken)) {
      return false;
    }
    resolveDone(true);
    return true;
  };

  const origFetch = win.fetch.bind(win);
  win.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    const body =
      typeof init?.body === 'string'
        ? init.body
        : init?.body == null
          ? null
          : null;
    const response = await origFetch(input, init);
    onHit(url, body);
    return response;
  };

  const XHR = globalThis.XMLHttpRequest;
  if (!XHR) {
    return {
      whenSent,
      restore: () => {
        win.fetch = origFetch;
      },
    };
  }
  const origOpen = XHR.prototype.open;
  const origSend = XHR.prototype.send;
  XHR.prototype.open = function (
    method: string,
    url: string | URL,
    async?: boolean,
    username?: string | null,
    password?: string | null,
  ) {
    (this as XMLHttpRequest & { __rkUrl?: string }).__rkUrl = String(url);
    return origOpen.call(this, method, url, async ?? true, username, password);
  };
  XHR.prototype.send = function (body?: Document | XMLHttpRequestBodyInit | null) {
    const xhr = this as XMLHttpRequest & { __rkUrl?: string };
    const url = xhr.__rkUrl ?? '';
    const text = typeof body === 'string' ? body : null;
    this.addEventListener('loadend', () => onHit(url, text));
    return origSend.call(this, body);
  };

  const restore = () => {
    win.fetch = origFetch;
    XHR.prototype.open = origOpen;
    XHR.prototype.send = origSend;
  };

  return { whenSent, restore };
}