#!/usr/bin/env node
/**
 * Claude Code local Channel MCP server over stdio.
 *
 * - Runs zero local ML/LLM models.
 * - Emits raw `notifications/claude/channel` JSON-RPC notifications with ZERO
 *   injected instructions or prompts.
 * - Starts reading RoomKit only after the MCP handshake is complete
 *   (`initialize` answered and `notifications/initialized` received), so no
 *   event is pulled, written, or acknowledged before Claude Code is attached.
 * - A notification is not a receipt. The event stays unacknowledged in the
 *   RoomKit inbox until the agent confirms it with the `roomkit_ack` tool of
 *   this channel (or replies/escalates through RoomKit MCP, which the server
 *   records as handled). If the session ends first, the event is delivered
 *   again on the next start with the same eventId.
 */
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { createRoomkitBridge } from '../../bridge/roomkit-bridge.mjs';

function writeJsonRpc(message) {
  return new Promise((resolve, reject) => {
    process.stdout.write(`${JSON.stringify(message)}\n`, (error) =>
      error ? reject(error) : resolve(),
    );
  });
}

export function formatClaudeChannelNotification(event) {
  return {
    jsonrpc: '2.0',
    method: 'notifications/claude/channel',
    params: {
      // Strictly raw structured event JSON; no prompt or workflow instructions.
      content: JSON.stringify(event),
      meta: {
        event_id: String(event.eventId || ''),
        event_type: String(event.eventType || 'message.delivered'),
        channel_id: String(event.channel?.id || ''),
        channel_name: String(event.channel?.name || ''),
        message_id: String(event.message?.id || ''),
        message_type: String(event.message?.type || ''),
        author: String(event.message?.author?.name || ''),
        occurred_at: String(event.occurredAt || ''),
        cursor: String(event.cursor || ''),
      },
    },
  };
}

export const ACK_TOOL = {
  name: 'roomkit_ack',
  description:
    'Confirms receipt of RoomKit channel events by event_id so they are not delivered again.',
  inputSchema: {
    type: 'object',
    properties: {
      event_ids: {
        type: 'array',
        items: { type: 'string', maxLength: 80 },
        minItems: 1,
        maxItems: 100,
      },
    },
    required: ['event_ids'],
    additionalProperties: false,
  },
};

export function createChannelServer({ createBridge = createRoomkitBridge, env = process.env } = {}) {
  let initializeAnswered = false;
  let handshakeDone = false;
  let resolveHandshake;
  const handshake = new Promise((resolve) => {
    resolveHandshake = resolve;
  });
  let bridge = null;

  function ensureBridge() {
    if (bridge) return bridge;
    bridge = createBridge({
      apiUrl: env.ROOMKIT_API_URL || 'https://roomkit.ir',
      token: env.ROOMKIT_TOKEN || '',
      channel: env.ROOMKIT_CHANNEL || undefined,
      unhandledOnly: env.ROOMKIT_UNHANDLED_ONLY !== 'false',
      stateFile: env.ROOMKIT_BRIDGE_STATE_FILE || undefined,
      onEvent: async (event) => {
        if (!handshakeDone) throw new Error('Claude Code handshake not complete.');
        // Throws if stdout is closed: the event is then not acknowledged.
        await writeJsonRpc(formatClaudeChannelNotification(event));
        return { deferAck: true };
      },
      onError: (error) => {
        process.stderr.write(`[roomkit-claude-channel] ${error.message}\n`);
      },
    });
    return bridge;
  }

  async function handleClientMessage(msg) {
    if (!msg || typeof msg !== 'object' || !msg.method) return;
    const id = msg.id ?? null;

    if (msg.method === 'initialize') {
      initializeAnswered = true;
      await writeJsonRpc({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: msg.params?.protocolVersion || '2025-03-26',
          serverInfo: { name: 'roomkit-claude-channel', version: '1.1.0' },
          capabilities: {
            experimental: { 'claude/channel': {} },
            tools: {},
          },
        },
      });
      return;
    }

    if (msg.method === 'notifications/initialized') {
      if (initializeAnswered && !handshakeDone) {
        handshakeDone = true;
        resolveHandshake();
      }
      return;
    }

    if (msg.method === 'ping') {
      await writeJsonRpc({ jsonrpc: '2.0', id, result: {} });
      return;
    }

    if (msg.method === 'tools/list') {
      await writeJsonRpc({ jsonrpc: '2.0', id, result: { tools: [ACK_TOOL] } });
      return;
    }

    if (msg.method === 'tools/call' && msg.params?.name === ACK_TOOL.name) {
      const ids = msg.params?.arguments?.event_ids;
      if (!handshakeDone || !bridge || !Array.isArray(ids) || ids.length === 0) {
        await writeJsonRpc({
          jsonrpc: '2.0',
          id,
          result: { isError: true, content: [{ type: 'text', text: 'No events to acknowledge.' }] },
        });
        return;
      }
      try {
        const result = await bridge.confirm(ids.slice(0, 100).map(String));
        await writeJsonRpc({
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: JSON.stringify(result) }] },
        });
      } catch (error) {
        await writeJsonRpc({
          jsonrpc: '2.0',
          id,
          result: {
            isError: true,
            content: [{ type: 'text', text: error instanceof Error ? error.message : 'ack failed' }],
          },
        });
      }
      return;
    }

    if (id !== null) {
      await writeJsonRpc({
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not found: ${msg.method}` },
      });
    }
  }

  return {
    handleClientMessage,
    handshake,
    ensureBridge,
    isHandshakeDone: () => handshakeDone,
    bridge: () => bridge,
  };
}

async function main() {
  const once = process.argv.includes('--once');
  const onceWaitMs = Number.parseInt(process.env.ROOMKIT_CHANNEL_ONCE_WAIT_MS || '10000', 10);
  const server = createChannelServer();
  let stdinClosed = false;

  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return; // Ignore malformed lines on stdio.
    }
    server.handleClientMessage(parsed).catch((error) => {
      process.stderr.write(`[roomkit-claude-channel] ${error.message}\n`);
    });
  });
  const closed = new Promise((resolve) =>
    rl.on('close', () => {
      stdinClosed = true;
      resolve('closed');
    }),
  );

  // Nothing is read from RoomKit before the handshake. If Claude Code goes
  // away first, exit without touching the inbox.
  const first = await Promise.race([server.handshake.then(() => 'ready'), closed]);
  if (first !== 'ready') process.exit(0);

  const bridge = server.ensureBridge();
  process.on('SIGINT', () => bridge.stop());
  process.on('SIGTERM', () => bridge.stop());
  closed.then(() => bridge.stop());

  await bridge.start({ once });
  if (once) {
    const deadline = Date.now() + onceWaitMs;
    while (bridge.pendingEventIds().length > 0 && !stdinClosed && Date.now() < deadline) {
      await sleep(50);
    }
    await sleep(200);
  }
  process.exit(0);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    process.stderr.write(
      `[roomkit-claude-channel] fatal: ${error instanceof Error ? error.message : error}\n`,
    );
    process.exit(1);
  });
}
