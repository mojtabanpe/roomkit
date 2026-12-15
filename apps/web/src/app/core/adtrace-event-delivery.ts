const ADTRACE_HOST_RE = /(?:^|\.)adtrace\.(io|net\.in|world)$/i;

function isAdtraceUrl(url: string, base?: string): boolean {
  try {
    const parsed = base ? new URL(url, base) : new URL(url);
    return ADTRACE_HOST_RE.test(parsed.hostname);
  } catch {
    return url.includes('adtrace.io');
  }
}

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
 * Resolves when an Adtrace `/event` HTTP request for `eventToken` succeeds
 * (2xx), or when `deadlineMs` elapses. `trackEvent` can resolve earlier when
 * the SDK only enqueues the request in IndexedDB.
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
  const timer = setTimeout(() => resolveDone(false), Math.max(0, deadlineMs));
  const baseHref = win.location?.href;

  const onHit = (url: string, body?: string | null, httpOk = false) => {
    if (
      !httpOk ||
      !isAdtraceUrl(url, baseHref) ||
      !adtracePayloadIncludesToken(url, body, eventToken)
    ) {
      return false;
    }
    resolveDone(true);
    return true;
  };

  const origFetch = typeof win.fetch === 'function' ? win.fetch.bind(win) : null;
  if (origFetch) {
    win.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      const body = typeof init?.body === 'string' ? init.body : null;
      const response = await origFetch(input, init);
      const ok = response.status >= 200 && response.status < 300;
      onHit(url, body, ok);
      return response;
    };
  }

  const XHR =
    (win as Window & typeof globalThis).XMLHttpRequest ??
    globalThis.XMLHttpRequest;
  if (!XHR) {
    return {
      whenSent,
      restore: () => {
        clearTimeout(timer);
        if (origFetch) win.fetch = origFetch;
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
    this.addEventListener('load', () => {
      const ok = this.status >= 200 && this.status < 300;
      onHit(url, text, ok);
    });
    return origSend.call(this, body);
  };

  const restore = () => {
    clearTimeout(timer);
    if (origFetch) win.fetch = origFetch;
    XHR.prototype.open = origOpen;
    XHR.prototype.send = origSend;
  };

  return { whenSent, restore };
}