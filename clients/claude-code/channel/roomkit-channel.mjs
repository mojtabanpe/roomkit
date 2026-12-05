#!/usr/bin/env node
/**
 * Claude Code local Channel MCP server over stdio.
 *
 * - Runs zero local ML/LLM models.
 * - Connects to RoomKit SSE + Pull Inbox and emits raw `notifications/claude/channel`
 *   JSON-RPC notifications over stdio with ZERO injected instructions or prompts.
 * - Agent policy lives solely in the user's one-time CLAUDE.md / SKILL.md and
 *   local permission settings.
 */
import { createInterface } from 'node:readline';
import { createRoomkitBridge } from '../../bridge/roomkit-bridge.mjs';

function writeJsonRpc(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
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

function handleClientRequest(msg) {
  if (!msg || typeof msg !== 'object' || !msg.method) return;
  const id = msg.id ?? null;

  if (msg.method === 'initialize') {
    writeJsonRpc({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: msg.params?.protocolVersion || '2025-03-26',
        serverInfo: {
          name: 'roomkit-claude-channel',
          version: '1.0.0',
        },
        capabilities: {
          experimental: {
            'claude/channel': {},
          },
          tools: {},
        },
      },
    });
    return;
  }

  if (msg.method === 'ping') {
    writeJsonRpc({ jsonrpc: '2.0', id, result: {} });
    return;
  }

  if (msg.method === 'tools/list') {
    writeJsonRpc({ jsonrpc: '2.0', id, result: { tools: [] } });
    return;
  }

  if (msg.method === 'notifications/initialized') {
    return;
  }

  if (id !== null) {
    writeJsonRpc({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${msg.method}` },
    });
  }
}

async function main() {
  const once = process.argv.includes('--once');
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      handleClientRequest(JSON.parse(trimmed));
    } catch {
      // Ignore malformed lines on stdio.
    }
  });

  const bridge = createRoomkitBridge({
    apiUrl: process.env.ROOMKIT_API_URL || 'https://roomkit.ir',
    token: process.env.ROOMKIT_TOKEN || '',
    channel: process.env.ROOMKIT_CHANNEL || undefined,
    unhandledOnly: process.env.ROOMKIT_UNHANDLED_ONLY !== 'false',
    onEvent: async (event) => {
      writeJsonRpc(formatClaudeChannelNotification(event));
    },
    onError: (error) => {
      process.stderr.write(`[roomkit-claude-channel] ${error.message}\n`);
    },
  });

  rl.on('close', () => {
    if (!once) bridge.stop();
  });
  process.on('SIGINT', () => bridge.stop());
  process.on('SIGTERM', () => bridge.stop());
  await bridge.start({ once });
  rl.close();
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    process.stderr.write(
      `[roomkit-claude-channel] fatal: ${error instanceof Error ? error.message : error}\n`,
    );
    process.exit(1);
  });
}
