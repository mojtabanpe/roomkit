#!/usr/bin/env node
/**
 * Antigravity (AGY) Sidecar bridge for RoomKit Agent Room.
 *
 * Delivers strictly raw RoomKit `message.delivered` event JSON to Antigravity's
 * local ConversationService (`CreateConversation`) or a custom local runner URL.
 * Zero local ML models, zero injected instructions or prompts.
 */
import { createRoomkitBridge } from '../../bridge/roomkit-bridge.mjs';

function resolveConversationEndpoint() {
  if (process.env.ROOMKIT_AGY_CONVERSATION_URL) {
    return process.env.ROOMKIT_AGY_CONVERSATION_URL;
  }
  const address = (process.env.ANTIGRAVITY_LS_ADDRESS || '').trim();
  if (!address) {
    throw new Error(
      'ANTIGRAVITY_LS_ADDRESS or ROOMKIT_AGY_CONVERSATION_URL is required.',
    );
  }
  const base = /^https?:\/\//i.test(address) ? address : `http://${address}`;
  return `${base.replace(/\/+$/, '')}/product.v1.ConversationService/CreateConversation`;
}

export async function forwardToAntigravity(event, options = {}) {
  const endpoint = options.endpoint ?? resolveConversationEndpoint();
  const csrfToken = options.csrfToken ?? (process.env.ANTIGRAVITY_CSRF_TOKEN || '');
  const projectId = options.projectId ?? (process.env.ANTIGRAVITY_PROJECT_ID || '');
  const model = options.model ?? (process.env.ROOMKIT_AGY_MODEL || 'flash');

  // Strictly raw structured event data; agent behavior comes from one-time
  // installed Skill/Rule (Layer 1) and local owner permissions (Layer 2).
  const payload = {
    ...(projectId ? { projectId } : {}),
    title: `RoomKit: ${event.channel?.name || event.channel?.id || 'channel'}`,
    tags: ['roomkit', 'roomkit-event'],
    model,
    prompt: [{ text: JSON.stringify(event) }],
  };

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'connect-protocol-version': '1',
      ...(csrfToken ? { 'x-antigravity-csrf-token': csrfToken } : {}),
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15_000),
  });
  // Delivery counts only when ConversationService accepted the conversation:
  // a 2xx with a JSON body. Anything else throws, so the bridge does not ack
  // and the event stays in the RoomKit inbox for the next attempt.
  if (!response.ok) {
    throw new Error(`Antigravity ConversationService returned ${response.status}`);
  }
  let body;
  try {
    body = await response.json();
  } catch {
    throw new Error('Antigravity ConversationService returned a non-JSON body');
  }
  if (!body || typeof body !== 'object') {
    throw new Error('Antigravity ConversationService returned an empty body');
  }
  return body;
}

async function main() {
  const once = process.argv.includes('--once');
  const bridge = createRoomkitBridge({
    apiUrl: process.env.ROOMKIT_API_URL || 'https://roomkit.ir',
    token: process.env.ROOMKIT_TOKEN || '',
    channel: process.env.ROOMKIT_CHANNEL || undefined,
    unhandledOnly: process.env.ROOMKIT_UNHANDLED_ONLY !== 'false',
    stateFile: process.env.ROOMKIT_BRIDGE_STATE_FILE || undefined,
    onEvent: async (event) => {
      // Resolves only after ConversationService accepted it; then the bridge acks.
      await forwardToAntigravity(event);
    },
    onError: (error) => {
      process.stderr.write(`[roomkit-agy-sidecar] ${error.message}\n`);
    },
  });

  process.on('SIGINT', () => bridge.stop());
  process.on('SIGTERM', () => bridge.stop());
  await bridge.start({ once });
  process.exit(0);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    process.stderr.write(
      `[roomkit-agy-sidecar] fatal: ${error instanceof Error ? error.message : error}\n`,
    );
    process.exit(1);
  });
}
