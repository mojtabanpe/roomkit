#!/usr/bin/env node
/**
 * Browser checks for Adtrace purchase (local mock API + intercepted Adtrace).
 * Run from repo root after: npx nx run web:build
 * Blocks service workers and aborts all non-local traffic so zero requests ever
 * leave the machine.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, '../..');
const DIST = path.join(REPO, 'dist/apps/web/browser');
const PURCHASE_TOKEN = 'd0dv47';
const PURCHASE_STARTED = 'rxueu2';
const ADTRACE_HOST_RE = /(?:^|\.)adtrace\.(io|net\.in|world)$/i;

const require = createRequire(import.meta.url);
const { chromium } = require(path.join(REPO, 'node_modules/playwright'));

const PORT = 19922;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
};

function findWebAdtraceChunk() {
  for (const name of fs.readdirSync(DIST)) {
    if (!name.endsWith('.js')) continue;
    const text = fs.readFileSync(path.join(DIST, name), 'utf8');
    if (text.includes('adtrace-sdk') && text.includes('initSdk')) {
      return name;
    }
  }
  throw new Error('Could not locate lazy web-adtrace chunk in ' + DIST);
}

function isAdtraceUrl(rawUrl) {
  try {
    return ADTRACE_HOST_RE.test(new URL(rawUrl).hostname);
  } catch {
    return false;
  }
}

const receiptModes = new Map();
const receiptCalls = [];

function handleApi(req, res, url) {
  if (url.pathname === '/api/payments/adtrace-receipt') {
    const id = url.searchParams.get('orderId') || '';
    receiptCalls.push(id);
    const mode = receiptModes.get(id) || 'ok';
    if (mode === 'hang') return;
    if (mode === '500') {
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ message: 'simulated' }));
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ orderId: id, amountRial: 70_000_000 }));
    return;
  }
  if (
    url.pathname === '/api/tenant-onboarding/register' &&
    req.method === 'POST'
  ) {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      let parsed = {};
      try {
        parsed = JSON.parse(body);
      } catch {}
      const plan = parsed.plan || 'free';
      res.writeHead(201, { 'content-type': 'application/json' });
      if (plan === 'free') {
        res.end(
          JSON.stringify({
            tenant: { id: 't1', name: 'T', key: 't' },
            subscription: { plan: 'free' },
            paymentUrl: null,
          }),
        );
      } else {
        res.end(
          JSON.stringify({
            tenant: { id: 't2', name: 'T', key: 't' },
            subscription: { plan },
            paymentUrl: 'https://gateway.zibal.ir/start/99887766',
          }),
        );
      }
    });
    return;
  }
  res.writeHead(404, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ message: 'mock 404' }));
}

function serveStatic(res, urlPath) {
  const safe = path.normalize(urlPath).replace(/^(\.\.[/\\])+/, '');
  let filePath = path.join(DIST, safe);
  if (
    !fs.existsSync(filePath) ||
    fs.statSync(filePath).isDirectory() ||
    urlPath.startsWith('/payment/return') ||
    urlPath.startsWith('/tenant/register')
  ) {
    filePath = path.join(DIST, 'index.csr.html');
  }
  const ext = path.extname(filePath);
  const data = fs.readFileSync(filePath);
  res.writeHead(200, {
    'content-type': MIME[ext] || 'application/octet-stream',
  });
  res.end(data);
}

function parseAdtrace(url, postData, method, status = null, atMs = null) {
  const u = new URL(url);
  const params = new URLSearchParams(postData || u.search);
  return {
    method,
    host: u.hostname,
    path: u.pathname,
    event_token: params.get('event_token'),
    revenue: params.get('revenue'),
    status,
    atMs,
  };
}

function purchaseAttempts(calls) {
  return calls.filter(
    (c) => c.path === '/event' && c.event_token === PURCHASE_TOKEN,
  );
}

function acceptedPurchasePosts(calls) {
  return purchaseAttempts(calls).filter(
    (c) => typeof c.status === 'number' && c.status >= 200 && c.status < 300,
  );
}

if (!fs.existsSync(DIST)) {
  console.error('Missing web build at', DIST);
  process.exit(1);
}

const ADTRACE_CHUNK = findWebAdtraceChunk();

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  if (url.pathname.startsWith('/api/')) {
    return handleApi(req, res, url);
  }
  serveStatic(res, url.pathname === '/' ? '/index.csr.html' : url.pathname);
});

await new Promise((r) => server.listen(PORT, '127.0.0.1', r));

const results = { adtraceChunk: ADTRACE_CHUNK, scenarios: [], assertions: {} };

try {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome-stable',
  });
  const baseUrl = `http://127.0.0.1:${PORT}`;

  async function runReturn({
    name,
    urlPath,
    receiptMode,
    hangAdtrace = false,
    hangSdkClick = false,
    hangEvent = false,
    hangAdtraceScript = false,
    eventFailOnceDelayMs = 0,
    busySdk = false,
    blockStorage = null,
    redirectTimeout = 10_500,
    clickPortalEarly = false,
    context: ctxIn,
  }) {
    const ctx =
      ctxIn ?? (await browser.newContext({ serviceWorkers: 'block' }));
    const ownsContext = !ctxIn;
    const page = await ctx.newPage();
    const pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(String(e)));

    if (blockStorage === 'getter') {
      await page.addInitScript(() => {
        Object.defineProperty(window, 'localStorage', {
          configurable: true,
          get() {
            throw new DOMException('blocked', 'SecurityError');
          },
        });
      });
    }

    const adtraceCalls = [];
    let portalNavUrl = null;
    let portalNavAtMs = null;
    let sessionPending = busySdk;
    let eventFailOncePending = eventFailOnceDelayMs > 0;
    let first500AtMs = null;
    let retry200AtMs = null;
    const start = Date.now();

    const routeHandler = async (route) => {
      const req = route.request();
      const url = req.url();

      if (url.startsWith('https://tenant.roomkit.ir/')) {
        portalNavUrl = url;
        portalNavAtMs = Date.now() - start;
        await route.fulfill({
          status: 200,
          contentType: 'text/html',
          body: '<html><body>PORTAL</body></html>',
        });
        return;
      }

      if (hangAdtraceScript && url.endsWith(`/${ADTRACE_CHUNK}`)) {
        // Leave pending forever so dynamic import('web-adtrace') never resolves.
        return;
      }

      if (isAdtraceUrl(url)) {
        const entry = parseAdtrace(
          url,
          req.postData() ?? undefined,
          req.method(),
          null,
          Date.now() - start,
        );
        adtraceCalls.push(entry);

        if (hangAdtrace) {
          return;
        }
        if (hangSdkClick && entry.path === '/sdk_click') {
          return;
        }
        if (hangEvent && entry.path === '/event') {
          return;
        }
        if (sessionPending && entry.path === '/session') {
          sessionPending = false;
          await new Promise((r) => setTimeout(r, 2500));
        }
        if (eventFailOncePending && entry.path === '/event') {
          eventFailOncePending = false;
          entry.status = 500;
          first500AtMs = Date.now() - start;
          await route.fulfill({
            status: 500,
            contentType: 'text/plain',
            headers: { 'access-control-allow-origin': '*' },
            body: 'Internal Server Error',
          });
          return;
        }
        if (
          eventFailOnceDelayMs > 0 &&
          first500AtMs !== null &&
          entry.path === '/event'
        ) {
          await new Promise((r) => setTimeout(r, eventFailOnceDelayMs));
          retry200AtMs = Date.now() - start;
        }
        entry.status = 200;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: { 'access-control-allow-origin': '*' },
          body: JSON.stringify({ status: 'ok', adid: 'e2e' }),
        });
        return;
      }

      if (url.startsWith(baseUrl)) {
        await route.continue();
        return;
      }

      // Hard safety net: never let any unexpected external traffic leave.
      await route.abort('blockedbyclient');
    };

    await page.route('**/*', routeHandler);

    const oid = new URL(`${baseUrl}${urlPath}`).searchParams.get('orderId');
    if (oid && receiptMode) receiptModes.set(oid, receiptMode);

    let successVisible = false;
    let neutralVisible = false;

    const resp = await page.goto(`${baseUrl}${urlPath}`, {
      waitUntil: 'domcontentloaded',
    });

    if (clickPortalEarly) {
      const link = page.getByRole('link', { name: 'رفتن به پنل سازمان' });
      await link.waitFor({ state: 'visible', timeout: 3000 });
      await link.click();
    } else if (urlPath.includes('payment=paid')) {
      // Sample copy once receipt has had a moment, without slowing down fast redirects.
      const checkCopy = async () => {
        if (
          await page
            .getByText('پرداخت با موفقیت انجام شد', { exact: false })
            .isVisible()
            .catch(() => false)
        ) {
          successVisible = true;
        }
        if (
          await page
            .getByText('در حال بازگشت به پنل سازمان', { exact: false })
            .isVisible()
            .catch(() => false)
        ) {
          neutralVisible = true;
        }
      };
      // Poll briefly while still on return page (up to 1500ms or until redirected)
      const pollUntil = Date.now() + 1500;
      while (Date.now() < pollUntil && !portalNavUrl) {
        await checkCopy();
        if (successVisible) break;
        await new Promise((r) => setTimeout(r, 80));
      }
    }

    try {
      await page.waitForURL(
        (u) => u.href.startsWith('https://tenant.roomkit.ir/'),
        { timeout: redirectTimeout },
      );
    } catch {}

    const elapsedMs = portalNavAtMs ?? Date.now() - start;
    const bodyText = await page
      .evaluate(() => document.body.innerText)
      .catch(() => '');

    // Read localStorage on origin via Playwright storageState (no extra navigation)
    let recordedValue = null;
    if (oid && blockStorage !== 'getter') {
      try {
        const state = await ctx.storageState();
        const originEntry = state.origins.find((o) => o.origin === baseUrl);
        const item = originEntry?.localStorage.find(
          (kv) => kv.name === `roomkit.adtrace.purchase.v1.${oid}`,
        );
        recordedValue = item ? item.value : null;
      } catch {}
    }

    const row = {
      name,
      httpStatus: resp?.status(),
      portalNavUrl,
      elapsedMs,
      purchaseAttempts: purchaseAttempts(adtraceCalls).length,
      purchasePosts: acceptedPurchasePosts(adtraceCalls).length,
      first500AtMs,
      retry200AtMs,
      recordedValue,
      adtraceCalls,
      pageErrors,
      bodySnippet: bodyText.slice(0, 120),
      successVisible,
      neutralVisible,
    };
    results.scenarios.push(row);

    await page.unroute('**/*', routeHandler).catch(() => {});
    await page.close();
    if (ownsContext) await ctx.close();
    return row;
  }

  // 1. Existing baseline: paid_first + paid_second_tab
  const sharedCtx = await browser.newContext({ serviceWorkers: 'block' });
  const paid1 = await runReturn({
    name: 'paid_first',
    urlPath:
      '/payment/return?payment=paid&orderId=22222222-2222-4222-8222-222222222222',
    receiptMode: 'ok',
    context: sharedCtx,
  });
  const paid2 = await runReturn({
    name: 'paid_second_tab',
    urlPath:
      '/payment/return?payment=paid&orderId=22222222-2222-4222-8222-222222222222',
    receiptMode: 'ok',
    context: sharedCtx,
  });
  await sharedCtx.close();

  // 2. failed & pending redirect at once
  const failed = await runReturn({
    name: 'failed',
    urlPath: '/payment/return?payment=failed',
    redirectTimeout: 2500,
  });
  const pending = await runReturn({
    name: 'pending',
    urlPath:
      '/payment/return?payment=pending&orderId=33333333-3333-4333-8333-333333333333',
    redirectTimeout: 2500,
  });

  // 3. busy SDK still delivers purchase before redirect
  const busy = await runReturn({
    name: 'busy_sdk',
    urlPath:
      '/payment/return?payment=paid&orderId=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    receiptMode: 'ok',
    busySdk: true,
  });

  // 4. Manager case 1: receipt request hangs -> redirect ~8s, neutral text, 0 events
  const receiptHang = await runReturn({
    name: 'receipt_hang',
    urlPath:
      '/payment/return?payment=paid&orderId=45555555-5555-4555-8555-555555555555',
    receiptMode: 'hang',
  });

  // 5. Manager case 2a: Adtrace network hangs -> redirect ~8s, 0 accepted events
  const adtraceHang = await runReturn({
    name: 'adtrace_hang',
    urlPath:
      '/payment/return?payment=paid&orderId=44444444-4444-4444-8444-444444444444',
    receiptMode: 'ok',
    hangAdtrace: true,
  });

  // 6. Manager case 2b: Adtrace script chunk itself never loads -> redirect ~8s, 0 events, not marked
  const adtraceScriptHang = await runReturn({
    name: 'adtrace_script_never_loads',
    urlPath:
      '/payment/return?payment=paid&orderId=77777777-7777-4777-8777-777777777777',
    receiptMode: 'ok',
    hangAdtraceScript: true,
  });

  // 7. Manager case 3: event only queued (/session succeeds so init finishes, then
  // /sdk_click or /event hangs so purchase stays in IndexedDB queue), page left at 8s,
  // link reopened with Adtrace working -> exactly 1 accepted event total
  const queueCtx = await browser.newContext({ serviceWorkers: 'block' });
  const queueOrder =
    '/payment/return?payment=paid&orderId=aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const queuedFirst = await runReturn({
    name: 'queued_first_visit',
    urlPath: queueOrder,
    receiptMode: 'ok',
    hangEvent: true,
    context: queueCtx,
  });
  const queuedSecond = await runReturn({
    name: 'queued_reopen',
    urlPath: queueOrder,
    receiptMode: 'ok',
    context: queueCtx,
  });
  const queuedThird = await runReturn({
    name: 'queued_reopen_third',
    urlPath: queueOrder,
    receiptMode: 'ok',
    context: queueCtx,
  });
  await queueCtx.close();
  const queuedTotalAccepted =
    queuedFirst.purchasePosts +
    queuedSecond.purchasePosts +
    queuedThird.purchasePosts;

  // 8. Manager case 4: customer clicks portal button immediately (even while Adtrace hangs)
  const earlyClick = await runReturn({
    name: 'portal_click_immediate',
    urlPath:
      '/payment/return?payment=paid&orderId=88888888-8888-4888-8888-888888888888',
    receiptMode: 'ok',
    hangAdtrace: true,
    clickPortalEarly: true,
    redirectTimeout: 3000,
  });

  // 9. Manager case 5: Adtrace answers 500 first -> no early redirect (waits ~8s, does not
  // treat 500 as delivered); reopening with Adtrace working flushes the 1 queued event -> 200;
  // third open sends 0 events (no double count afterwards).
  const err500Ctx = await browser.newContext({ serviceWorkers: 'block' });
  const err500Url =
    '/payment/return?payment=paid&orderId=99999999-9999-4999-8999-999999999999';
  const event500First = await runReturn({
    name: 'event_500_first',
    urlPath: err500Url,
    receiptMode: 'ok',
    eventFailOnceDelayMs: 1,
    context: err500Ctx,
  });
  const event500Reopen = await runReturn({
    name: 'event_500_reopen',
    urlPath: err500Url,
    receiptMode: 'ok',
    context: err500Ctx,
  });
  const event500Third = await runReturn({
    name: 'event_500_reopen_third',
    urlPath: err500Url,
    receiptMode: 'ok',
    context: err500Ctx,
  });
  await err500Ctx.close();

  // 10. Storage blocked -> no page errors, still works
  const blocked = await runReturn({
    name: 'storage_blocked',
    urlPath:
      '/payment/return?payment=paid&orderId=66666666-6666-4666-8666-666666666666',
    receiptMode: 'ok',
    blockStorage: 'getter',
  });

  // 11. Signup flows: free sends no purchase; pro redirects to Zibal
  async function runSignup({ name, plan, hangAdtrace = false }) {
    const sctx = await browser.newContext({ serviceWorkers: 'block' });
    const page = await sctx.newPage();
    const adtraceCalls = [];
    let zibalNavUrl = null;

    await page.route('**/*', async (route) => {
      const req = route.request();
      const url = req.url();
      if (url.startsWith('https://gateway.zibal.ir/')) {
        zibalNavUrl = url;
        await route.fulfill({
          status: 200,
          contentType: 'text/html',
          body: '<html><body>ZIBAL</body></html>',
        });
        return;
      }
      if (isAdtraceUrl(url)) {
        const entry = parseAdtrace(
          url,
          req.postData() ?? undefined,
          req.method(),
          null,
          0,
        );
        adtraceCalls.push(entry);
        if (hangAdtrace) return;
        entry.status = 200;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: { 'access-control-allow-origin': '*' },
          body: JSON.stringify({ status: 'ok', adid: 'e2e' }),
        });
        return;
      }
      if (url.startsWith(baseUrl)) {
        await route.continue();
        return;
      }
      await route.abort('blockedbyclient');
    });

    await page.goto(`${baseUrl}/tenant/register?plan=${plan}`, {
      waitUntil: 'networkidle',
    });
    await page.locator('input[name="tenantName"]').fill('مدرسه تست');
    await page.locator('input[name="tenantKey"]').fill('qaschool');
    await page.locator('input[name="email"]').fill('qa@example.com');
    await page.locator('input[name="password"]').fill('Secret1234!');
    const t0 = Date.now();
    await page.locator('button[type="submit"]').click();
    if (plan === 'free') {
      await page.waitForTimeout(800);
    } else {
      try {
        await page.waitForURL(
          (u) => u.href.startsWith('https://gateway.zibal.ir/'),
          { timeout: 3500 },
        );
      } catch {}
    }
    const row = {
      name,
      plan,
      zibalNavUrl,
      elapsedMs: Date.now() - t0,
      purchasePosts: acceptedPurchasePosts(adtraceCalls).length,
      purchaseStartedPosts: adtraceCalls.filter(
        (c) => c.event_token === PURCHASE_STARTED,
      ).length,
    };
    results.signupScenarios = results.signupScenarios || [];
    results.signupScenarios.push(row);
    await sctx.close();
    return row;
  }

  const freeSignup = await runSignup({ name: 'free_signup', plan: 'free' });
  const proSignup = await runSignup({ name: 'pro_signup', plan: 'pro' });

  await browser.close();

  results.receiptCalls = [...receiptCalls];
  results.managerCases = [
    {
      case: 'receipt hangs',
      redirectMs: receiptHang.elapsedMs,
      purchaseEventAttempts: receiptHang.purchaseAttempts,
      purchaseEventAccepted: receiptHang.purchasePosts,
      notes: receiptHang.successVisible ? 'success' : 'neutral',
    },
    {
      case: 'Adtrace network hangs',
      redirectMs: adtraceHang.elapsedMs,
      purchaseEventAttempts: adtraceHang.purchaseAttempts,
      purchaseEventAccepted: adtraceHang.purchasePosts,
      notes: adtraceHang.successVisible ? 'success' : 'neutral',
    },
    {
      case: 'Adtrace script never loads',
      redirectMs: adtraceScriptHang.elapsedMs,
      purchaseEventAttempts: adtraceScriptHang.purchaseAttempts,
      purchaseEventAccepted: adtraceScriptHang.purchasePosts,
      notes: `recorded=${adtraceScriptHang.recordedValue ?? 'null'}`,
    },
    {
      case: 'queued (visit 1) -> reopen (visit 2) -> reopen (visit 3)',
      redirectMs: `${queuedFirst.elapsedMs} / ${queuedSecond.elapsedMs} / ${queuedThird.elapsedMs}`,
      purchaseEventAttempts:
        queuedFirst.purchaseAttempts +
        queuedSecond.purchaseAttempts +
        queuedThird.purchaseAttempts,
      purchaseEventAccepted: queuedTotalAccepted,
      notes: `v1=${queuedFirst.purchasePosts} (${queuedFirst.recordedValue}), v2=${queuedSecond.purchasePosts} (${queuedSecond.recordedValue}), v3=${queuedThird.purchasePosts}`,
    },
    {
      case: 'user clicks portal button at once',
      redirectMs: earlyClick.elapsedMs,
      purchaseEventAttempts: earlyClick.purchaseAttempts,
      purchaseEventAccepted: earlyClick.purchasePosts,
      notes: earlyClick.portalNavUrl ? 'portal immediately' : 'no portal',
    },
    {
      case: 'Adtrace 500 first -> reopen (flushes queued 200) -> reopen 3rd',
      redirectMs: `${event500First.elapsedMs} (500@${event500First.first500AtMs}) / ${event500Reopen.elapsedMs} / ${event500Third.elapsedMs}`,
      purchaseEventAttempts:
        event500First.purchaseAttempts +
        event500Reopen.purchaseAttempts +
        event500Third.purchaseAttempts,
      purchaseEventAccepted:
        event500First.purchasePosts +
        event500Reopen.purchasePosts +
        event500Third.purchasePosts,
      notes: `noEarlyRedirect=${event500First.first500AtMs !== null && event500First.elapsedMs >= 7500}; v1=${event500First.purchasePosts} (${event500First.recordedValue}), v2=${event500Reopen.purchasePosts} (${event500Reopen.recordedValue}), v3=${event500Third.purchasePosts}`,
    },
  ];

  const event500TotalAccepted =
    event500First.purchasePosts +
    event500Reopen.purchasePosts +
    event500Third.purchasePosts;
  const noEarlyRedirectOn500 =
    event500First.first500AtMs !== null &&
    event500First.elapsedMs >= 7500 &&
    event500First.elapsedMs <= 10_500;

  results.assertions = {
    paid_first_ok: paid1.purchasePosts === 1 && paid1.successVisible === true,
    paid_second_skipped: paid2.purchasePosts === 0 && paid2.elapsedMs < 2000,
    failed_instant: failed.purchasePosts === 0 && failed.elapsedMs < 2000,
    pending_instant: pending.purchasePosts === 0 && pending.elapsedMs < 2000,
    busy_sdk_delivered: busy.purchasePosts === 1,
    storage_blocked_ok:
      blocked.pageErrors.length === 0 &&
      blocked.httpStatus === 200 &&
      blocked.purchasePosts === 1,
    free_signup_no_purchase: freeSignup.purchasePosts === 0,
    pro_signup_zibal:
      proSignup.zibalNavUrl === 'https://gateway.zibal.ir/start/99887766' &&
      proSignup.purchasePosts === 0,
    receipt_hang_ok:
      receiptHang.elapsedMs >= 7500 &&
      receiptHang.elapsedMs <= 10_500 &&
      receiptHang.purchasePosts === 0 &&
      receiptHang.successVisible === false &&
      receiptHang.neutralVisible === true,
    adtrace_hang_ok:
      adtraceHang.elapsedMs >= 7500 &&
      adtraceHang.elapsedMs <= 10_500 &&
      adtraceHang.purchasePosts === 0 &&
      adtraceHang.portalNavUrl !== null,
    adtrace_script_never_loads_ok:
      adtraceScriptHang.elapsedMs >= 7500 &&
      adtraceScriptHang.elapsedMs <= 10_500 &&
      adtraceScriptHang.purchaseAttempts === 0 &&
      adtraceScriptHang.purchasePosts === 0 &&
      adtraceScriptHang.recordedValue === null &&
      adtraceScriptHang.portalNavUrl !== null,
    queued_then_reopen_ok:
      queuedFirst.elapsedMs >= 7500 &&
      queuedFirst.elapsedMs <= 10_500 &&
      queuedFirst.purchasePosts === 0 &&
      queuedFirst.recordedValue === 'queued' &&
      queuedSecond.purchasePosts === 1 &&
      queuedSecond.recordedValue === 'sent' &&
      queuedThird.purchasePosts === 0 &&
      queuedThird.elapsedMs < 2000 &&
      queuedTotalAccepted === 1,
    early_click_ok:
      earlyClick.elapsedMs < 2000 &&
      earlyClick.portalNavUrl !== null &&
      earlyClick.purchasePosts === 0,
    event_500_ok:
      noEarlyRedirectOn500 &&
      event500First.purchaseAttempts === 1 &&
      event500First.purchasePosts === 0 &&
      event500First.recordedValue === 'queued' &&
      event500Reopen.purchasePosts === 1 &&
      event500Reopen.recordedValue === 'sent' &&
      event500Third.purchasePosts === 0 &&
      event500Third.elapsedMs < 2000 &&
      event500TotalAccepted === 1,
  };
  results.assertions.pass = Object.values(results.assertions).every(
    (v) => v === true,
  );

  console.log(JSON.stringify(results, null, 2));
  process.exit(results.assertions.pass ? 0 : 1);
} finally {
  server.close();
}
