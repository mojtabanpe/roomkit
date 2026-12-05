#!/usr/bin/env node
/**
 * Generic lightweight RoomKit SSE + Pull Inbox bridge.
 *
 * - Runs zero local ML/LLM models.
 * - Injects zero instructions or prompts into delivered payloads.
 * - Recovers offline messages via Pull Inbox + server checkpoint, then streams
 *   live events over authenticated SSE with automatic reconnect and dedup.
 * - Acknowledges the checkpoint only after the downstream sink confirms receipt.
 */
import { setTimeout as sleep } from 'node:timers/promises';

function normalizeBase(url) {
  return String(url || 'http://127.0.0.1:5400').replace(/\/+$/, '');
}

function authHeader(token) {
  const clean = String(token || '').trim();
  if (!clean) throw new Error('ROOMKIT_TOKEN is required.');
  return /^bearer\s+/i.test(clean) ? clean : `Bearer ${clean}`;
}

/**
 * Creates a reusable SSE + Pull Inbox bridge instance.
 *
 * @param {object} options
 * @param {string} options.apiUrl - RoomKit API base URL (e.g. https://roomkit.ir or http://127.0.0.1:5400)
 * @param {string} options.token - Personal agent connection token (`ark_...`)
 * @param {string} [options.channel] - Optional channel ID or name filter
 * @param {boolean} [options.unhandledOnly=true] - Pull only unhandled messages on inbox drain
 * @param {number} [options.reconnectBaseMs=1000]
 * @param {number} [options.reconnectMaxMs=15000]
 * @param {(event: object) => Promise<void> | void} options.onEvent - Downstream raw event handler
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

  if (typeof onEvent !== 'function') {
    throw new Error('onEvent callback is required.');
  }

  let stopped = false;
  let controller = null;
  let lastCursor = options.cursor || null;
  const seen = new Set();

  function rememberSeen(eventId) {
    seen.add(eventId);
    if (seen.size > 2000) {
      const oldest = seen.values().next().value;
      if (oldest) seen.delete(oldest);
    }
  }

  async function ack(cursor) {
    if (!cursor) return;
    const response = await fetch(`${base}/api/agent-room/gateway/inbox/ack`, {
      method: 'POST',
      headers: {
        authorization,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({ cursor, ...(channel ? { channel } : {}) }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      throw new Error(`RoomKit inbox/ack failed (${response.status})`);
    }
    lastCursor = cursor;
  }

  async function handleRawEvent(event) {
    if (!event || typeof event !== 'object' || !event.eventId) return;
    if (seen.has(event.eventId)) return;
    await onEvent(event);
    rememberSeen(event.eventId);
    if (event.cursor) {
      await ack(event.cursor);
    }
  }

  /** Drains all missed messages from Pull Inbox until caught up. */
  async function drainInbox() {
    let cursor = lastCursor;
    let drained = 0;
    while (!stopped) {
      const query = new URLSearchParams();
      if (channel) query.set('channel', channel);
      if (cursor) query.set('cursor', cursor);
      if (unhandledOnly) query.set('unhandledOnly', 'true');
      query.set('limit', '50');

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
      if (page.nextCursor) {
        cursor = page.nextCursor;
        lastCursor = page.nextCursor;
      }
      if (!page.hasMore || items.length === 0) break;
    }
    return drained;
  }

  async function consumeSseOnce() {
    controller = new AbortController();
    const query = new URLSearchParams();
    if (channel) query.set('channel', channel);
    if (lastCursor) query.set('after', lastCursor);
    const suffix = query.toString() ? `?${query.toString()}` : '';

    const response = await fetch(`${base}/api/agent-room/gateway/events${suffix}`, {
      headers: {
        authorization,
        accept: 'text/event-stream',
        ...(lastCursor ? { 'last-event-id': lastCursor } : {}),
      },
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
      const parsed = JSON.parse(raw);
      await handleRawEvent(parsed);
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

  return { start, stop, drainInbox };
}

async function runCli() {
  const args = new Set(process.argv.slice(2));
  const once = args.has('--once');
  const sink = process.env.ROOMKIT_BRIDGE_SINK || 'stdout';
  const targetUrl = process.env.ROOMKIT_BRIDGE_TARGET_URL || '';

  const bridge = createRoomkitBridge({
    apiUrl: process.env.ROOMKIT_API_URL || 'http://127.0.0.1:5400',
    token: process.env.ROOMKIT_TOKEN || '',
    channel: process.env.ROOMKIT_CHANNEL || undefined,
    unhandledOnly: process.env.ROOMKIT_UNHANDLED_ONLY !== 'false',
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
        if (!response.ok) {
          throw new Error(`HTTP sink rejected event (${response.status})`);
        }
        return;
      }
      process.stdout.write(`${JSON.stringify(event)}\n`);
    },
    onError: (error) => {
      process.stderr.write(`[roomkit-bridge] ${error.message}\n`);
    },
  });

  process.on('SIGINT', () => bridge.stop());
  process.on('SIGTERM', () => bridge.stop());
  await bridge.start({ once });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runCli().catch((error) => {
    process.stderr.write(`[roomkit-bridge] fatal: ${error instanceof Error ? error.message : error}\n`);
    process.exit(1);
  });
}
