#!/usr/bin/env node
/**
 * Browser checks: private room create/join passcodes (mock API).
 * Run from repo root after: npx nx run web:build
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, '../..');
const DIST = path.join(REPO, 'dist/apps/web/browser');

const require = createRequire(import.meta.url);
const { chromium } = require(path.join(REPO, 'node_modules/playwright'));

const PORT = 19931;
const ROOM = 'e2e-private';
const PASS = '4821';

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

function toLatinDigits(value) {
  return value
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
}

function passcodeMatches(guess, storedLatin) {
  if (guess === storedLatin) return true;
  const latin = toLatinDigits(guess);
  return latin !== guess && latin === storedLatin;
}

/** @type {Map<string, { visibility: string, passcodeLatin: string | null, owner: 'me' | 'other' }>} */
const rooms = new Map();

const tokenCalls = [];
let createPostCalls = [];
let mineBehavior = { delayMs: 0, fail: false, hang: false };

function handleApi(req, res, url) {
  const json = (status, body) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };

  if (url.pathname === '/api/auth/me') {
    return json(200, {
      id: 'u1',
      displayName: 'E2E Host',
      username: 'e2ehost',
      email: 'e2e@test.local',
    });
  }

  if (url.pathname === '/api/rooms/mine') {
    if (mineBehavior.hang) return;
    const respond = () => {
      if (mineBehavior.fail) return json(500, { message: 'mine failed' });
      const mine = [];
      for (const [slug, r] of rooms.entries()) {
        if (r.owner === 'me') {
          mine.push({ slug, name: slug, visibility: r.visibility });
        }
      }
      return json(200, mine);
    };
    if (mineBehavior.delayMs > 0) {
      setTimeout(respond, mineBehavior.delayMs);
      return;
    }
    return respond();
  }

  const roomGet = url.pathname.match(/^\/api\/rooms\/([^/]+)$/);
  if (roomGet && req.method === 'GET') {
    const slug = decodeURIComponent(roomGet[1]);
    const room = rooms.get(slug);
    if (!room) {
      return json(404, { message: 'not found' });
    }
    return json(200, {
      slug,
      name: slug,
      visibility: room.visibility,
    });
  }

  if (url.pathname === '/api/rooms' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      let parsed = {};
      try {
        parsed = JSON.parse(body);
      } catch {}
      createPostCalls.push(parsed);
      const slug = parsed.slug || ROOM;
      if (rooms.has(slug)) {
        return json(409, { message: 'already exists' });
      }
      const visibility = parsed.visibility || 'public';
      const passcodeLatin =
        visibility === 'private' ? String(parsed.passcode || '') : null;
      rooms.set(slug, { visibility, passcodeLatin, owner: 'me' });
      json(201, { slug, name: parsed.name || slug, visibility });
    });
    return;
  }

  if (url.pathname === '/api/livekit/token' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      let parsed = {};
      try {
        parsed = JSON.parse(body);
      } catch {}
      tokenCalls.push(parsed);
      const roomName = String(parsed.room || '');
      const slug = roomName.includes('~')
        ? roomName.split('~').pop()
        : roomName;
      const stored = rooms.get(slug);
      if (stored?.visibility === 'private') {
        const secret = String(parsed.passcode ?? '');
        if (!passcodeMatches(secret, stored.passcodeLatin)) {
          return json(403, { message: 'passcode' });
        }
      }
      json(200, {
        token: 'fake-jwt',
        serverUrl: 'wss://invalid.example',
        room: roomName,
        identity: parsed.identity,
      });
    });
    return;
  }

  json(404, { message: 'mock 404' });
}

function serveStatic(res, urlPath) {
  const safe = path.normalize(urlPath).replace(/^(\.\.[/\\])+/, '');
  let filePath = path.join(DIST, safe);
  if (urlPath.endsWith('/')) {
    filePath = path.join(DIST, 'index.csr.html');
  } else if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(DIST, 'index.csr.html');
  }
  const ext = path.extname(filePath);
  const data = fs.readFileSync(filePath);
  res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream' });
  res.end(data);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  if (url.pathname.startsWith('/api/')) {
    return handleApi(req, res, url);
  }
  serveStatic(res, url.pathname === '/' ? '/index.csr.html' : url.pathname);
});

if (!fs.existsSync(DIST)) {
  console.error('Missing web build at', DIST);
  process.exit(1);
}

await new Promise((r) => server.listen(PORT, '127.0.0.1', r));

const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome-stable',
});
const context = await browser.newContext({ serviceWorkers: 'block' });
const page = await context.newPage();
const base = `http://127.0.0.1:${PORT}`;
await page.route('**/*', (route) => {
  if (route.request().url().startsWith(base)) return route.continue();
  return route.abort('blockedbyclient');
});

await page.addInitScript(() => {
  localStorage.setItem('roomkit.token', 'e2e-token');
});

let failed = false;
const assert = (cond, msg) => {
  if (!cond) {
    console.error('ASSERT FAIL:', msg);
    failed = true;
  }
};

try {
  const authReady = page.waitForResponse(
    (r) => r.url().includes('/api/auth/me') && r.status() === 200,
  );
  await page.goto(`${base}/join?mode=create`);
  await authReady;
  await page.locator('label.private-toggle input[type=checkbox]').waitFor();
  await page.locator('input[name=name]').fill('میزبان');
  await page.locator('input[name=room]').fill(ROOM);
  await page.locator('label.private-toggle input[type=checkbox]').check();
  const createPassInput = page.locator('input[name=createPasscode]');
  assert((await createPassInput.getAttribute('inputmode')) == null, 'create passcode inputmode');
  await createPassInput.fill(PASS);
  const ownerTokenWait = page.waitForResponse((r) =>
    r.url().includes('/api/livekit/token'),
  );
  await page.getByRole('button', { name: /ساخت و ورود/ }).click();
  await page.waitForURL(`**/room/${ROOM}**`, { timeout: 15_000 });
  await ownerTokenWait;
  const ownerToken = tokenCalls.find((c) => c.room === ROOM);
  assert(ownerToken?.passcode === PASS, 'owner token uses create passcode');
  assert(!page.url().includes('/join'), 'owner stayed in room after create');

  tokenCalls.length = 0;
  await page.goto(`${base}/join?room=${ROOM}`);
  await page.waitForResponse(
    (r) =>
      r.url().includes(`/api/rooms/${ROOM}`) && r.status() === 200,
  );
  await page.waitForSelector('input[name=passcode]');
  const joinPassInput = page.locator('input[name=passcode]');
  assert((await joinPassInput.getAttribute('inputmode')) == null, 'join passcode inputmode');
  await page.locator('input[name=name]').fill('مهمان');
  await joinPassInput.fill('0000');
  const wrongBounce = page.waitForURL('**/join**passcode=wrong**', {
    timeout: 15_000,
  });
  await page.getByRole('button', { name: 'ورود به اتاق' }).click();
  await wrongBounce;
  assert(page.url().includes('passcode=wrong'), 'wrong passcode bounced');

  tokenCalls.length = 0;
  await page.goto(`${base}/join?room=${ROOM}`);
  await page.waitForResponse(
    (r) =>
      r.url().includes(`/api/rooms/${ROOM}`) && r.status() === 200,
  );
  await page.locator('input[name=name]').fill('مهمان۲');
  await page.locator('input[name=passcode]').fill('۴۸۲۱');
  const guestTokenWait = page.waitForResponse((r) =>
    r.url().includes('/api/livekit/token'),
  );
  await page.getByRole('button', { name: 'ورود به اتاق' }).click();
  await page.waitForURL(`**/room/${ROOM}**`, { timeout: 15_000 });
  await guestTokenWait;
  const guestToken = tokenCalls.find((c) => c.room === ROOM);
  assert(guestToken?.passcode === '۴۸۲۱', 'guest sent Persian digits as typed');
  assert(
    guestToken && passcodeMatches(guestToken.passcode, PASS),
    'mock accepted Persian digits',
  );

  // Slow /api/rooms/mine (3s): owned room, private NOT ticked -> enters room
  rooms.set('owned-public', { visibility: 'public', passcodeLatin: null, owner: 'me' });
  rooms.set('other-room', { visibility: 'public', passcodeLatin: null, owner: 'other' });
  mineBehavior = { delayMs: 3000, fail: false, hang: false };
  createPostCalls = [];
  await page.goto(`${base}/join?mode=create`);
  await page.locator('input[name=room]').waitFor();
  await page.locator('input[name=room]').fill('owned-public');
  await page.locator('input[name=name]').fill('میزبان');
  const submitBtn = page.locator('button[type=submit]');
  await submitBtn.click();
  // Busy state shown immediately while waiting for slow /api/rooms/mine
  await page.waitForFunction(() => {
    const b = document.querySelector('button[type=submit]');
    return b && b.disabled && b.textContent?.includes('لطفاً صبر کنید');
  }, { timeout: 2000 });
  assert(await submitBtn.isDisabled(), 'button disabled during slow rooms/mine');
  assert(
    (await submitBtn.innerText()).includes('لطفاً صبر کنید'),
    'busy text shown during wait',
  );
  await page.waitForURL('**/room/owned-public**', { timeout: 10_000 });
  assert(createPostCalls.length === 0, 'slow owned public sent 0 POST /api/rooms');

  // Slow /api/rooms/mine (3s): owned room, private ticked -> profile message, no nav, room unchanged
  mineBehavior = { delayMs: 3000, fail: false, hang: false };
  createPostCalls = [];
  await page.goto(`${base}/join?mode=create`);
  await page.locator('label.private-toggle input[type=checkbox]').waitFor();
  await page.locator('input[name=room]').fill('owned-public');
  await page.locator('input[name=name]').fill('میزبان');
  await page.locator('label.private-toggle input[type=checkbox]').check();
  await page.locator('input[name=createPasscode]').fill('9876');
  await page.locator('button[type=submit]').click();
  const alertEl = page.locator('p.wrong[role=alert]');
  await alertEl.waitFor({ timeout: 10_000 });
  const slowPrivErr = await alertEl.innerText();
  assert(slowPrivErr.includes('از قبل در لیست شماست'), 'slow owned private shows profile message');
  assert(page.url().includes('/join'), 'slow owned private did not navigate');
  assert(createPostCalls.length === 0, 'slow owned private sent 0 POST /api/rooms');
  assert(rooms.get('owned-public')?.visibility === 'public', 'owned room stayed public');

  // Slow /api/rooms/mine (3s) + double submit for new room -> at most 1 POST /api/rooms
  mineBehavior = { delayMs: 3000, fail: false, hang: false };
  createPostCalls = [];
  await page.goto(`${base}/join?mode=create`);
  await page.locator('input[name=room]').waitFor();
  await page.locator('input[name=room]').fill('brand-new-slow');
  await page.locator('input[name=name]').fill('میزبان');
  const btnDouble = page.locator('button[type=submit]');
  await btnDouble.click();
  await btnDouble.click({ force: true }).catch(() => {});
  await page.waitForURL('**/room/brand-new-slow**', { timeout: 10_000 });
  const doubleSubmitPosts = createPostCalls.length;
  assert(doubleSubmitPosts === 1, 'double submit sent exactly 1 POST /api/rooms');

  // Name owned by someone else -> existing "already registered" message
  mineBehavior = { delayMs: 0, fail: false, hang: false };
  createPostCalls = [];
  await page.goto(`${base}/join?mode=create`);
  await page.locator('input[name=room]').waitFor();
  await page.locator('input[name=room]').fill('other-room');
  await page.locator('input[name=name]').fill('میزبان');
  await page.locator('button[type=submit]').click();
  await page.locator('p.wrong[role=alert]').waitFor({ timeout: 5000 });
  const otherErr = await page.locator('p.wrong[role=alert]').innerText();
  assert(otherErr.includes('قبلاً ثبت شده'), 'someone else room shows already registered');
  assert(page.url().includes('/join'), 'someone else room did not navigate');

  // Hanging /api/rooms/mine + 409 -> bounded wait, unconfirmed ownership message, never enters
  mineBehavior = { delayMs: 0, fail: false, hang: true };
  createPostCalls = [];
  const hangStart = Date.now();
  await page.goto(`${base}/join?mode=create`);
  await page.locator('input[name=room]').waitFor();
  await page.locator('input[name=room]').fill('owned-public');
  await page.locator('input[name=name]').fill('میزبان');
  await page.locator('button[type=submit]').click();
  await page.locator('p.wrong[role=alert]').waitFor({ timeout: 10_000 });
  const hangMs = Date.now() - hangStart;
  const hangErr = await page.locator('p.wrong[role=alert]').innerText();
  assert(hangErr.includes('بررسی مالکیت اتاق ممکن نشد'), 'hanging mine shows unconfirmed ownership');
  assert(page.url().includes('/join'), 'hanging mine never treated room as owned');
  assert(hangMs < 9500, 'hanging mine bounded wait finished promptly');

  // Hanging first list, server recovers, second submit without reload -> fresh GET + enter
  mineBehavior = { delayMs: 0, fail: false, hang: true };
  createPostCalls = [];
  rooms.set('recover-owned', {
    visibility: 'public',
    passcodeLatin: null,
    owner: 'me',
  });
  await page.goto(`${base}/join?mode=create`);
  await page.locator('input[name=room]').fill('recover-owned');
  await page.locator('input[name=name]').fill('میزبان');
  await page.locator('button[type=submit]').click();
  await page.locator('p.wrong[role=alert]').waitFor({ timeout: 10_000 });
  mineBehavior = { delayMs: 0, fail: false, hang: false };
  let mineGets = 0;
  page.on('request', (req) => {
    if (req.url().includes('/api/rooms/mine') && req.method() === 'GET') {
      mineGets += 1;
    }
  });
  const secondSubmitGets = page.waitForResponse(
    (r) => r.url().includes('/api/rooms/mine') && r.request().method() === 'GET',
  );
  await page.locator('button[type=submit]').click();
  await secondSubmitGets;
  await page.waitForURL('**/room/recover-owned**', { timeout: 10_000 });
  assert(mineGets >= 1, 'second submit sent fresh GET /api/rooms/mine');

  const tamperDuringWait = async ({
    roomSlug,
    privateChecked,
    passcode,
    tamper,
    expectSlug,
    expectPrivate,
    expectPasscode,
  }) => {
    mineBehavior = { delayMs: 3000, fail: false, hang: false };
    createPostCalls = [];
    await page.goto(`${base}/join?mode=create`);
    await page.locator('label.private-toggle input[type=checkbox]').waitFor();
    await page.locator('input[name=room]').fill(roomSlug);
    await page.locator('input[name=name]').fill('میزبان');
    if (privateChecked) {
      await page.locator('label.private-toggle input[type=checkbox]').check();
      await page.locator('input[name=createPasscode]').fill(passcode);
    }
    const click = page.locator('button[type=submit]').click();
    await page.waitForFunction(
      () => {
        const room = document.querySelector('input[name=room]');
        return room instanceof HTMLInputElement && room.disabled;
      },
      { timeout: 3000 },
    );
    await page.evaluate(tamper);
    await click;
    await page.waitForURL(`**/room/${expectSlug}**`, { timeout: 12_000 });
    const post = createPostCalls[createPostCalls.length - 1];
    if (expectPrivate) {
      assert(post?.visibility === 'private', `race tamper: private (${roomSlug})`);
      assert(
        post?.passcode === expectPasscode,
        `race tamper: passcode (${roomSlug})`,
      );
    } else {
      assert(
        !post?.visibility || post.visibility === 'public',
        `race tamper: public (${roomSlug})`,
      );
    }
    assert(page.url().includes(`/room/${expectSlug}`), `race tamper: url (${roomSlug})`);
  };

  await tamperDuringWait({
    roomSlug: 'race-untick',
    privateChecked: true,
    passcode: '4821',
    tamper: `() => {
      const cb = document.querySelector('label.private-toggle input[type=checkbox]');
      if (cb instanceof HTMLInputElement) { cb.checked = false; cb.dispatchEvent(new Event('change', { bubbles: true })); }
    }`,
    expectSlug: 'race-untick',
    expectPrivate: true,
    expectPasscode: '4821',
  });

  await tamperDuringWait({
    roomSlug: 'race-short-pass',
    privateChecked: true,
    passcode: '4821',
    tamper: `() => {
      const p = document.querySelector('input[name=createPasscode]');
      if (p instanceof HTMLInputElement) { p.value = '12'; p.dispatchEvent(new Event('input', { bubbles: true })); }
    }`,
    expectSlug: 'race-short-pass',
    expectPrivate: true,
    expectPasscode: '4821',
  });

  await tamperDuringWait({
    roomSlug: 'alpha-race',
    privateChecked: false,
    passcode: '',
    tamper: `() => {
      const r = document.querySelector('input[name=room]');
      if (r instanceof HTMLInputElement) { r.value = 'beta-race'; r.dispatchEvent(new Event('input', { bubbles: true })); }
    }`,
    expectSlug: 'alpha-race',
    expectPrivate: false,
    expectPasscode: undefined,
  });

  console.log(
    JSON.stringify({
      slowOwnedPublic: 'PASS',
      slowOwnedPrivate: slowPrivErr,
      doubleSubmitPosts,
      otherRoomErr: otherErr,
      hangingMineErr: hangErr,
      hangingMineMs: hangMs,
      mineRetryGets: mineGets,
      raceTamper: 'PASS',
    }),
  );
  console.log(
    failed ? 'LOBBY_PASSCODE_E2E: FAIL' : 'LOBBY_PASSCODE_E2E: PASS',
  );
} catch (err) {
  console.error('LOBBY_PASSCODE_E2E: ERROR', err);
  failed = true;
} finally {
  await browser.close();
  server.close();
}

process.exit(failed ? 1 : 0);