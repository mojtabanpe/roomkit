#!/usr/bin/env node
/**
 * Generic lightweight RoomKit SSE + Pull Inbox bridge.
 *
 * - Runs zero local ML/LLM models.
 * - Injects zero instructions or prompts into delivered payloads.
 * - Recovers every unacknowledged delivery (Pull Inbox, all pages), then
 *   streams live events over authenticated SSE with reconnect and dedup.
 * - Acknowledges a delivery ONLY after the downstream agent confirmed it:
 *   either `onEvent` resolved (synchronous delivery, e.g. an HTTP 2xx), or,
 *   when `onEvent` returns `{ deferAck: true }`, after `confirm(eventId)`.
 *   If delivery throws, nothing is acknowledged and the event stays in the
 *   RoomKit inbox; it is retried on the next reconnect.
 * - Each ack names exactly one event (eventId); it never acknowledges an
 *   earlier event that was not delivered.
 * - Delivery is at-least-once. If an ack is lost (crash, network), RoomKit
 *   sends the event again with the same `eventId`; the bridge skips events
 *   whose delivery was already CONFIRMED (in memory, and across restarts with
 *   `stateFile`) and re-sends the ack instead of delivering twice.
 * - An event that was handed to a session but never confirmed (deferred ack,
 *   no `confirm`) is not remembered across restarts: a new bridge process
 *   (e.g. a new Claude Code session) presents it again. Within one process it
 *   is presented once and then waits for `confirm`.
 */
import { readFileSync } from 'node:fs';
import { rename, writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';

function normalizeBase(url) {
  return String(url || 'http://127.0.0.1:5400').replace(/\/+$/, '');
}

function authHeader(token) {
  const clean = String(token || '').trim();
  if (!clean) throw new Error('ROOMKIT_TOKEN is required.');
  return /^bearer\s+/i.test(clean) ? clean : `Bearer ${clean}`;
}

const MAX_REMEMBERED = 5000;

/**
 * Creates a reusable SSE + Pull Inbox bridge instance.
 *
 * @param {object} options
 * @param {string} options.apiUrl - RoomKit API base URL
 * @param {string} options.token - Personal agent connection token (`ark_...`)
 * @param {string} [options.channel] - Optional channel ID or name filter
 * @param {boolean} [options.unhandledOnly=true] - Skip messages already replied to / escalated
 * @param {string} [options.stateFile] - Optional JSON file remembering CONFIRMED eventIds across restarts
 * @param {number} [options.reconnectBaseMs=1000]
 * @param {number} [options.reconnectMaxMs=15000]
 * @param {(event: object) => Promise<void | { deferAck: true }>} options.onEvent
 * @param {(error: Error) => void} [options.onError]
 */
export function createRoomkitBridge(options) {
  const base = normalizeBase(options.apiUrl);
  const authorization = authHeader(options.token);
  const channel = options.channel || undefined;
  const unhandledOnly = options.unhandledOnly ?? true;
  const reconnectBaseMs = options.reconnectBaseMs ?? 1000;
  const reconnectMaxMs = options.reconnectMaxMs ?? 15_000;
  const onEvent = options.onEvent;
  const onError = options.onError ?? (() => {});
  const stateFile = options.stateFile || null;

  if (typeof onEvent !== 'function') {
    throw new Error('onEvent callback is required.');
  }

  let stopped = false;
  let controller = null;
  /**
   * eventIds whose delivery the agent CONFIRMED (synchronous success or
   * `confirm`); value: whether the server ack succeeded. Only these are
   * persisted, so a lost ack never causes a second delivery.
   */
  const delivered = new Map();
  /**
   * eventIds handed to the agent in THIS process with a deferred ack, waiting
   * for `confirm`. Never persisted: a new process presents them again.
   */
  const pending = new Set();

  if (stateFile) {
    try {
      const saved = JSON.parse(readFileSync(stateFile, 'utf8'));
      // Version 1 files also listed unconfirmed events in `delivered` and
      // `pending`; those must be presented again, so they are dropped here.
      const unconfirmed = new Set((saved.pending ?? []).map(String));
      const confirmed = saved.version === 2 ? saved.confirmed : saved.delivered;
      for (const id of confirmed ?? []) {
        if (!unconfirmed.has(String(id))) delivered.set(String(id), false);
      }
    } catch {
      // No state yet.
    }
  }

  let persistChain = Promise.resolve();
  function persist() {
    if (!stateFile) return Promise.resolve();
    const snapshot = JSON.stringify({
      version: 2,
      confirmed: [...delivered.keys()].slice(-MAX_REMEMBERED),
    });
    persistChain = persistChain
      .then(async () => {
        const tmp = `${stateFile}.tmp`;
        await writeFile(tmp, snapshot, { mode: 0o600 });
        await rename(tmp, stateFile);
      })
      .catch((error) => onError(error));
    return persistChain;
  }

  function remember(eventId, acked) {
    delivered.delete(eventId);
    delivered.set(eventId, acked);
    while (delivered.size > MAX_REMEMBERED) {
      const oldest = delivered.keys().next().value;
      if (oldest === undefined) break;
      delivered.delete(oldest);
    }
  }

  async function ackEvents(eventIds) {
    if (eventIds.length === 0) return null;
    const response = await fetch(`${base}/api/agent-room/gateway/inbox/ack`, {
      method: 'POST',
      headers: {
        authorization,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({ eventIds, ...(channel ? { channel } : {}) }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      throw new Error(`RoomKit inbox/ack failed (${response.status})`);
    }
    for (const id of eventIds) remember(id, true);
    await persist();
    return response.json().catch(() => null);
  }

  /** The agent confirmed these deferred deliveries; acknowledge them now. */
  async function confirm(eventIds) {
    const ids = [...new Set((Array.isArray(eventIds) ? eventIds : [eventIds]).map(String))];
    const known = ids.filter((id) => pending.has(id));
    const unknown = ids.filter((id) => !pending.has(id));
    if (known.length > 0) {
      // Confirmed first and persisted, so if the ack below is lost the event
      // is only re-acknowledged later, never delivered again.
      for (const id of known) {
        pending.delete(id);
        remember(id, false);
      }
      await persist();
      await ackEvents(known);
    }
    return { acked: known, unknown };
  }

  async function handleRawEvent(event) {
    if (!event || typeof event !== 'object' || !event.eventId) return;
    const eventId = String(event.eventId);
    if (pending.has(eventId)) return; // Presented in this process, awaiting confirm.
    if (delivered.has(eventId)) {
      // Delivery was confirmed; only the ack was lost. Re-send the ack, never
      // the event.
      await ackEvents([eventId]);
      return;
    }
    // Throws when delivery failed: nothing is acknowledged, the event stays.
    const outcome = await onEvent(event);
    if (outcome && outcome.deferAck) {
      pending.add(eventId);
      return;
    }
    remember(eventId, false);
    await persist();
    await ackEvents([eventId]);
  }

  /** Delivers every unacknowledged message from Pull Inbox, all pages. */
  async function drainInbox() {
    let cursor = null;
    let drained = 0;
    while (!stopped) {
      const query = new URLSearchParams();
      if (channel) query.set('channel', channel);
      if (cursor) query.set('cursor', cursor);
      if (unhandledOnly) query.set('unhandledOnly', 'true');
      query.set('limit', '100');

      const response = await fetch(
        `${base}/api/agent-room/gateway/inbox?${query.toString()}`,
        {
          headers: { authorization, accept: 'application/json' },
          signal: AbortSignal.timeout(15_000),
        },
      );
      if (!response.ok) {
        throw new Error(`RoomKit inbox pull failed (${response.status})`);
      }
      const page = await response.json();
      const items = Array.isArray(page.items) ? page.items : [];
      for (const item of items) {
        await handleRawEvent(item);
        drained++;
      }
      if (!page.hasMore || items.length === 0 || !page.nextCursor) break;
      cursor = page.nextCursor;
    }
    return drained;
  }

  async function consumeSseOnce() {
    controller = new AbortController();
    const query = new URLSearchParams();
    if (channel) query.set('channel', channel);
    if (unhandledOnly) query.set('unhandledOnly', 'true');
    const suffix = query.toString() ? `?${query.toString()}` : '';

    // No `after` cursor: the server replays every unacknowledged delivery from
    // its checkpoint, so nothing that failed or was never acked is skipped.
    const response = await fetch(`${base}/api/agent-room/gateway/events${suffix}`, {
      headers: { authorization, accept: 'text/event-stream' },
      signal: controller.signal,
    });

    if (!response.ok || !response.body) {
      throw new Error(`RoomKit SSE failed (${response.status})`);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let dataLines = [];

    const flushFrame = async () => {
      if (dataLines.length === 0) return;
      const raw = dataLines.join('\n').trim();
      dataLines = [];
      if (!raw) return;
      await handleRawEvent(JSON.parse(raw));
    };

    try {
      while (!stopped) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let newlineIndex;
        while ((newlineIndex = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, newlineIndex).replace(/\r$/, '');
          buffer = buffer.slice(newlineIndex + 1);
          if (line === '') {
            await flushFrame();
          } else if (line.startsWith('data:')) {
            dataLines.push(line.slice(5).trimStart());
          }
        }
      }
    } finally {
      controller.abort();
      reader.releaseLock();
    }
  }

  async function start({ once = false } = {}) {
    stopped = false;
    let attempt = 0;

    while (!stopped) {
      try {
        await drainInbox();
        if (once) return;
        attempt = 0;
        await consumeSseOnce();
      } catch (error) {
        if (stopped) break;
        onError(error instanceof Error ? error : new Error(String(error)));
        if (once) throw error;
      }

      if (stopped) break;
      const delay = Math.min(reconnectBaseMs * 2 ** attempt, reconnectMaxMs);
      attempt++;
      await sleep(delay);
    }
  }

  function stop() {
    stopped = true;
    controller?.abort();
  }

  return {
    start,
    stop,
    drainInbox,
    confirm,
    pendingEventIds: () => [...pending],
  };
}

/** Reads `{"ack": "<eventId>" | ["<eventId>", ...]}` lines from a stream. */
export function readAckLines(input, onAck) {
  const rl = createInterface({ input, crlfDelay: Infinity });
  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && parsed.ack) onAck(parsed.ack);
    } catch {
      // Ignore lines that are not ack messages.
    }
  });
  return rl;
}

async function runCli() {
  const args = new Set(process.argv.slice(2));
  const once = args.has('--once');
  const sink = process.env.ROOMKIT_BRIDGE_SINK || 'stdout';
  const targetUrl = process.env.ROOMKIT_BRIDGE_TARGET_URL || '';
  const onceWaitMs = Number.parseInt(process.env.ROOMKIT_BRIDGE_ONCE_WAIT_MS || '10000', 10);

  const bridge = createRoomkitBridge({
    apiUrl: process.env.ROOMKIT_API_URL || 'http://127.0.0.1:5400',
    token: process.env.ROOMKIT_TOKEN || '',
    channel: process.env.ROOMKIT_CHANNEL || undefined,
    unhandledOnly: process.env.ROOMKIT_UNHANDLED_ONLY !== 'false',
    stateFile: process.env.ROOMKIT_BRIDGE_STATE_FILE || undefined,
    onEvent: async (event) => {
      if (sink === 'http') {
        if (!targetUrl) throw new Error('ROOMKIT_BRIDGE_TARGET_URL is required for http sink.');
        const response = await fetch(targetUrl, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'idempotency-key': event.eventId,
          },
          body: JSON.stringify(event),
          signal: AbortSignal.timeout(15_000),
        });
        // A 2xx from the local agent endpoint is the delivery confirmation.
        if (!response.ok) {
          throw new Error(`HTTP sink rejected event (${response.status})`);
        }
        return undefined;
      }
      // stdout: writing to a pipe is not proof that the agent took the event.
      // The reader confirms with a `{"ack":"<eventId>"}` line on stdin.
      await new Promise((resolve, reject) =>
        process.stdout.write(`${JSON.stringify(event)}\n`, (error) =>
          error ? reject(error) : resolve(),
        ),
      );
      return { deferAck: true };
    },
    onError: (error) => {
      process.stderr.write(`[roomkit-bridge] ${error.message}\n`);
    },
  });

  let stdinClosed = false;
  if (sink !== 'http') {
    const rl = readAckLines(process.stdin, (ack) => {
      bridge.confirm(ack).catch((error) => {
        process.stderr.write(`[roomkit-bridge] ack failed: ${error.message}\n`);
      });
    });
    rl.on('close', () => {
      stdinClosed = true;
    });
  }

  process.on('SIGINT', () => bridge.stop());
  process.on('SIGTERM', () => bridge.stop());
  await bridge.start({ once });
  if (once && sink !== 'http') {
    const deadline = Date.now() + onceWaitMs;
    while (bridge.pendingEventIds().length > 0 && !stdinClosed && Date.now() < deadline) {
      await sleep(50);
    }
    await sleep(200);
  }
  process.exit(0);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runCli().catch((error) => {
    process.stderr.write(`[roomkit-bridge] fatal: ${error instanceof Error ? error.message : error}\n`);
    process.exit(1);
  });
}
