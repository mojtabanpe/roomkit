/**
 * Bridge state tests against a local fake inbox (synthetic data, no database).
 *
 *   node --test clients/bridge/roomkit-bridge.test.mjs
 *
 * The state file may only suppress events whose delivery was CONFIRMED (lost
 * ack). An event shown to an earlier session but never confirmed must be
 * presented again by a new process, for every bridge that uses the state file
 * (generic/OpenBot, Claude Code channel, Antigravity sidecar).
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createRoomkitBridge } from './roomkit-bridge.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const event = { eventId: 'evt_synthetic_1', cursor: 'c1', message: { id: 'm1', body: 'synthetic' } };

let server;
let apiUrl;
let sandbox;
const inbox = { acked: false, failAck: false, acks: [], reads: 0 };

before(async () => {
  sandbox = await mkdtemp(join(tmpdir(), 'roomkit-bridge-test-'));
  server = createServer(async (req, res) => {
    if (req.url.includes('/inbox/ack')) {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      inbox.acks.push(JSON.parse(Buffer.concat(chunks).toString()));
      if (inbox.failAck) return res.writeHead(503).end();
      inbox.acked = true;
      return res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
    }
    if (req.url.includes('/inbox')) {
      inbox.reads++;
      const items = inbox.acked ? [] : [event];
      res.setHeader('content-type', 'application/json');
      return res.end(JSON.stringify({ items, nextCursor: items.length ? event.cursor : null, hasMore: false }));
    }
    res.writeHead(404).end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  apiUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  await rm(sandbox, { recursive: true, force: true });
});

beforeEach(() => {
  Object.assign(inbox, { acked: false, failAck: false, acks: [], reads: 0 });
});

const stateIn = (name) => join(sandbox, `${name}-${Date.now()}-${Math.random()}.json`);

test('deferred, unconfirmed event is presented again by a new bridge with the same state file', async () => {
  const stateFile = stateIn('deferred');
  const shown = [];
  const first = createRoomkitBridge({ apiUrl, token: 't', stateFile, onEvent: async (e) => (shown.push(e.eventId), { deferAck: true }) });
  await first.start({ once: true });
  assert.deepEqual(first.pendingEventIds(), [event.eventId]);
  const second = createRoomkitBridge({ apiUrl, token: 't', stateFile, onEvent: async (e) => (shown.push(e.eventId), { deferAck: true }) });
  await second.start({ once: true });
  assert.deepEqual(shown, [event.eventId, event.eventId]);
  assert.deepEqual(inbox.acks, [], 'nothing acknowledged without confirmation');
  await second.confirm(event.eventId);
  assert.deepEqual(inbox.acks, [{ eventIds: [event.eventId] }]);
});

test('within one process a deferred event is shown once while it waits for confirm', async () => {
  let count = 0;
  const bridge = createRoomkitBridge({ apiUrl, token: 't', onEvent: async () => (count++, { deferAck: true }) });
  await bridge.drainInbox();
  await bridge.drainInbox();
  assert.equal(count, 1);
});

test('confirmed delivery with a lost ack: not delivered again after restart, ack re-sent', async () => {
  const stateFile = stateIn('lost');
  let count = 0;
  inbox.failAck = true;
  await assert.rejects(
    createRoomkitBridge({ apiUrl, token: 't', stateFile, onEvent: async () => void count++ }).start({ once: true }),
    /503/,
  );
  inbox.failAck = false;
  await createRoomkitBridge({ apiUrl, token: 't', stateFile, onEvent: async () => void count++ }).start({ once: true });
  assert.equal(count, 1);
  assert.equal(inbox.acks.length, 2);
  assert.equal(inbox.acked, true);
});

test('confirm() whose ack is lost: the next process re-acks without showing it again', async () => {
  const stateFile = stateIn('confirm-lost');
  let count = 0;
  const first = createRoomkitBridge({ apiUrl, token: 't', stateFile, onEvent: async () => (count++, { deferAck: true }) });
  await first.start({ once: true });
  inbox.failAck = true;
  await assert.rejects(first.confirm(event.eventId), /503/);
  inbox.failAck = false;
  await createRoomkitBridge({ apiUrl, token: 't', stateFile, onEvent: async () => (count++, { deferAck: true }) }).start({ once: true });
  assert.equal(count, 1);
  assert.equal(inbox.acked, true);
});

test('failed delivery (Antigravity/HTTP sink error) is retried by the next process', async () => {
  const stateFile = stateIn('failed');
  await assert.rejects(
    createRoomkitBridge({ apiUrl, token: 't', stateFile, onEvent: async () => { throw new Error('agent down'); } }).start({ once: true }),
    /agent down/,
  );
  let count = 0;
  await createRoomkitBridge({ apiUrl, token: 't', stateFile, onEvent: async () => void count++ }).start({ once: true });
  assert.equal(count, 1);
  assert.equal(inbox.acked, true);
});

test('a version 1 state file that lists the event as pending does not hide it', async () => {
  const stateFile = stateIn('v1');
  await writeFile(stateFile, JSON.stringify({ delivered: [event.eventId], pending: [event.eventId] }));
  let count = 0;
  await createRoomkitBridge({ apiUrl, token: 't', stateFile, onEvent: async () => void count++ }).start({ once: true });
  assert.equal(count, 1);
  const saved = JSON.parse(await readFile(stateFile, 'utf8'));
  assert.deepEqual(saved, { version: 2, confirmed: [event.eventId] });
});

test('Claude Code channel process: a new session with the same state file shows the unconfirmed event again', async () => {
  const stateFile = stateIn('claude');
  async function session({ ack }) {
    const child = spawn(process.execPath, [join(repo, 'clients/claude-code/channel/roomkit-channel.mjs'), '--once'], {
      env: { PATH: process.env.PATH, ROOMKIT_API_URL: apiUrl, ROOMKIT_TOKEN: 'synthetic', ROOMKIT_BRIDGE_STATE_FILE: stateFile, ROOMKIT_CHANNEL_ONCE_WAIT_MS: '3000' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    const exit = new Promise((r) => child.once('close', r));
    const write = (m) => child.stdin.write(JSON.stringify(m) + '\n');
    write({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    write({ jsonrpc: '2.0', method: 'notifications/initialized' });
    for (let i = 0; i < 100 && !out.includes(event.eventId); i++) await sleep(20);
    const seen = out.includes(event.eventId);
    if (ack) {
      write({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'roomkit_ack', arguments: { event_ids: [event.eventId] } } });
      for (let i = 0; i < 100 && !out.includes('"id":2'); i++) await sleep(20);
    }
    child.stdin.end();
    await exit;
    return seen;
  }
  assert.equal(await session({ ack: false }), true);
  assert.deepEqual(inbox.acks, []);
  assert.equal(await session({ ack: false }), true, 'second session sees the unconfirmed event');
  assert.equal(await session({ ack: true }), true);
  assert.deepEqual(inbox.acks, [{ eventIds: [event.eventId] }]);
  assert.equal(await session({ ack: false }), false, 'once confirmed and acked it is gone');
});
