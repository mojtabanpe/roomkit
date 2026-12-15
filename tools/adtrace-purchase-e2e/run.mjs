#!/usr/bin/env node
/**
 * Browser checks for Adtrace purchase (local mock API + intercepted Adtrace).
 * Run from repo root after: npx nx run web:build
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, '../..');
const DIST = path.join(REPO, 'dist/apps/web/browser');
const PURCHASE_TOKEN = 'd0dv47';
const PURCHASE_STARTED = 'rxueu2';

const require = createRequire(import.meta.url);
const { chromium } = require(path.join(REPO, 'node_modules/playwright'));

const NGINX = process.env.NGINX_BIN || '/tmp/nginx-root/usr/sbin/nginx';
const TMP = `/tmp/adtrace-purchase-e2e-${process.pid}`;
const MOCK_PORT = 19921;
const NGINX_PORT = 19922;

const receiptModes = new Map();
const receiptCalls = [];

const mockApi = http.createServer((req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${MOCK_PORT}`);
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
  if (url.pathname === '/api/tenant-onboarding/register' && req.method === 'POST') {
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
});

function purchasePosts(calls) {
  return calls.filter((c) => c.event_token === PURCHASE_TOKEN);
}

function parseAdtrace(url, postData, method) {
  const u = new URL(url);
  const params = new URLSearchParams(postData || u.search);
  return {
    method,
    path: u.pathname,
    event_token: params.get('event_token'),
    revenue: params.get('revenue'),
  };
}

if (!fs.existsSync(DIST)) {
  console.error('Missing web build at', DIST);
  process.exit(1);
}

await new Promise((r) => mockApi.listen(MOCK_PORT, '127.0.0.1', r));

const serverBlock = `
  server {
    listen 127.0.0.1:${NGINX_PORT};
    root ${DIST};
    location /api/ {
      proxy_pass http://127.0.0.1:${MOCK_PORT}/api/;
      proxy_set_header Host $host;
    }
    location ~ ^/(payment/return|tenant/register) {
      add_header X-Robots-Tag "noindex, nofollow" always;
      try_files $uri /index.csr.html;
    }
    location / {
      try_files $uri $uri/ /index.csr.html;
    }
  }`;

fs.mkdirSync(`${TMP}/logs`, { recursive: true });
fs.mkdirSync(`${TMP}/run`, { recursive: true });
fs.mkdirSync(`${TMP}/tmp`, { recursive: true });
fs.mkdirSync(`${TMP}/conf`, { recursive: true });
if (fs.existsSync('/tmp/nginx-root/etc/nginx/mime.types')) {
  fs.copyFileSync('/tmp/nginx-root/etc/nginx/mime.types', `${TMP}/conf/mime.types`);
}
fs.writeFileSync(
  `${TMP}/nginx.conf`,
  `
worker_processes 1;
error_log logs/error.log warn;
pid run/nginx.pid;
events { worker_connections 128; }
http {
  include conf/mime.types;
  default_type application/octet-stream;
  client_body_temp_path tmp/client_temp;
  proxy_temp_path tmp/proxy_temp;
  fastcgi_temp_path tmp/fastcgi_temp;
  uwsgi_temp_path tmp/uwsgi_temp;
  scgi_temp_path tmp/scgi_temp;
  access_log logs/access.log;
${serverBlock}
}
`,
);

let nginxPid = null;
function cleanup() {
  if (nginxPid) {
    try {
      process.kill(nginxPid);
    } catch {}
  }
  try {
    mockApi.close();
  } catch {}
  try {
    fs.rmSync(TMP, { recursive: true, force: true });
  } catch {}
}
process.on('exit', cleanup);

const results = { scenarios: [], assertions: {} };

try {
  execFileSync(NGINX, ['-p', TMP, '-c', 'nginx.conf'], {
    stdio: ['ignore', 'ignore', 'ignore'],
  });
  nginxPid = Number(fs.readFileSync(`${TMP}/run/nginx.pid`, 'utf8').trim());
  await new Promise((r) => setTimeout(r, 250));

  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome-stable',
  });
  const baseUrl = `http://127.0.0.1:${NGINX_PORT}`;

  async function runReturn({
    name,
    urlPath,
    receiptMode,
    hangAdtrace = false,
    busySdk = false,
    blockStorage = null,
    redirectTimeout = 9000,
    context: ctxIn,
    page: pageIn,
  }) {
    const ctx = ctxIn ?? (await browser.newContext());
    const page = pageIn ?? (await ctx.newPage());
    const ownsContext = !ctxIn;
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
    let sessionPending = busySdk;

    page.on('request', (req) => {
      const url = req.url();
      if (!url.includes('adtrace.io')) return;
      adtraceCalls.push(
        parseAdtrace(url, req.postData() ?? undefined, req.method()),
      );
    });

    await page.route('**/*', async (route) => {
      const req = route.request();
      const url = req.url();
      if (url.startsWith('https://tenant.roomkit.ir/')) {
        portalNavUrl = url;
        await route.fulfill({
          status: 200,
          contentType: 'text/html',
          body: '<html><body>PORTAL</body></html>',
        });
        return;
      }
      if (url.includes('adtrace.io')) {
        if (hangAdtrace) return;
        if (sessionPending && url.includes('/session')) {
          sessionPending = false;
          await new Promise((r) => setTimeout(r, 2500));
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: { 'access-control-allow-origin': '*' },
          body: JSON.stringify({ status: 'ok', adid: 'e2e' }),
        });
        return;
      }
      await route.continue();
    });

    const oid = new URL(`${baseUrl}${urlPath}`).searchParams.get('orderId');
    if (oid && receiptMode) receiptModes.set(oid, receiptMode);

    const start = Date.now();
    const resp = await page.goto(`${baseUrl}${urlPath}`, { waitUntil: 'domcontentloaded' });
    const sawSuccess = await page
      .getByText('پرداخت با موفقیت انجام شد', { exact: false })
      .isVisible()
      .catch(() => false);
    let successVisible = sawSuccess;
    if (!successVisible && urlPath.includes('payment=paid')) {
      try {
        await page.getByText('پرداخت با موفقیت انجام شد').waitFor({
          timeout: 4000,
        });
        successVisible = true;
      } catch {}
    }
    try {
      await page.waitForURL((u) => u.href.startsWith('https://tenant.roomkit.ir/'), {
        timeout: redirectTimeout,
      });
    } catch {}
    const bodyText = await page.evaluate(() => document.body.innerText).catch(() => '');
    const row = {
      name,
      httpStatus: resp?.status(),
      portalNavUrl,
      elapsedMs: Date.now() - start,
      purchasePosts: purchasePosts(adtraceCalls).length,
      adtraceCalls,
      pageErrors,
      bodySnippet: bodyText.slice(0, 120),
      successVisible,
    };
    results.scenarios.push(row);
    if (!pageIn) await page.close();
    if (ownsContext) await ctx.close();
    return row;
  }

  const sharedCtx = await browser.newContext();
  async function runReturnShared(opts) {
    const page = await sharedCtx.newPage();
    return runReturn({ ...opts, context: sharedCtx, page });
  }
  const paid1 = await runReturnShared({
    name: 'paid_first',
    urlPath: '/payment/return?payment=paid&orderId=22222222-2222-4222-8222-222222222222',
    receiptMode: 'ok',
  });
  const paid2 = await runReturnShared({
    name: 'paid_second_tab',
    urlPath: '/payment/return?payment=paid&orderId=22222222-2222-4222-8222-222222222222',
    receiptMode: 'ok',
  });
  await sharedCtx.close();
  const failed = await runReturn({
    name: 'failed',
    urlPath: '/payment/return?payment=failed',
    redirectTimeout: 2000,
  });
  const pending = await runReturn({
    name: 'pending',
    urlPath: '/payment/return?payment=pending&orderId=33333333-3333-4333-8333-333333333333',
    redirectTimeout: 2000,
  });
  const busy = await runReturn({
    name: 'busy_sdk',
    urlPath: '/payment/return?payment=paid&orderId=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    receiptMode: 'ok',
    busySdk: true,
  });
  const hang = await runReturn({
    name: 'adtrace_hang',
    urlPath: '/payment/return?payment=paid&orderId=44444444-4444-4444-8444-444444444444',
    receiptMode: 'ok',
    hangAdtrace: true,
  });
  const receiptHang = await runReturn({
    name: 'receipt_hang',
    urlPath: '/payment/return?payment=paid&orderId=45555555-5555-4555-8555-555555555555',
    receiptMode: 'hang',
  });
  const blocked = await runReturn({
    name: 'storage_blocked',
    urlPath: '/payment/return?payment=paid&orderId=66666666-6666-4666-8666-666666666666',
    receiptMode: 'ok',
    blockStorage: 'getter',
  });

  async function runSignup({ name, plan, hangAdtrace = false }) {
    const sctx = await browser.newContext();
    const page = await sctx.newPage();
    const adtraceCalls = [];
    let zibalNavUrl = null;
    page.on('request', (req) => {
      const url = req.url();
      if (!url.includes('adtrace.io')) return;
      adtraceCalls.push(
        parseAdtrace(url, req.postData() ?? undefined, req.method()),
      );
    });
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
      if (url.includes('adtrace.io')) {
        if (hangAdtrace) return;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: { 'access-control-allow-origin': '*' },
          body: JSON.stringify({ status: 'ok', adid: 'e2e' }),
        });
        return;
      }
      await route.continue();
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
        await page.waitForURL((u) => u.href.startsWith('https://gateway.zibal.ir/'), {
          timeout: 3500,
        });
      } catch {}
    }
    const row = {
      name,
      plan,
      zibalNavUrl,
      elapsedMs: Date.now() - t0,
      purchasePosts: purchasePosts(adtraceCalls).length,
      purchaseStartedPosts: adtraceCalls.filter(
        (c) => c.event_token === PURCHASE_STARTED,
      ).length,
    };
    results.signupScenarios = results.signupScenarios || [];
    results.signupScenarios.push(row);
    await sctx.close();
    return row;
  }

  await runSignup({ name: 'free_signup', plan: 'free' });
  await runSignup({ name: 'pro_signup', plan: 'pro' });

  await browser.close();

  results.receiptCalls = [...receiptCalls];
  results.assertions = {
    paid_first_purchase_posts: paid1.purchasePosts,
    paid_second_purchase_posts: paid2.purchasePosts,
    failed_purchase_posts: failed.purchasePosts,
    pending_purchase_posts: pending.purchasePosts,
    busy_sdk_purchase_posts: busy.purchasePosts,
    paid_first_shows_success: paid1.successVisible === true,
    storage_blocked_no_pageerror:
      blocked.pageErrors.length === 0 && blocked.httpStatus === 200,
    pass:
      paid1.purchasePosts === 1 &&
      paid2.purchasePosts === 0 &&
      failed.purchasePosts === 0 &&
      pending.purchasePosts === 0 &&
      busy.purchasePosts === 1 &&
      paid1.successVisible === true,
  };

  console.log(JSON.stringify(results, null, 2));
  process.exit(results.assertions.pass ? 0 : 1);
} finally {
  cleanup();
}