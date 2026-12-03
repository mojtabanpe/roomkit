#!/usr/bin/env node
/**
 * A tiny listener loop, the same pattern an agent host would run on a timer.
 * It polls the MCP `read_messages` tool and prints every new message once.
 *
 * Usage:
 *   ROOMKIT_TOKEN=ark_... node apps/mcp-server/listener-demo.mjs
 *   or put the token in the URL: MCP_URL=https://host/mcp/<secret>/<token> node apps/mcp-server/listener-demo.mjs
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const TOKEN = process.env.ROOMKIT_TOKEN ?? '';
const MCP_URL = process.env.MCP_URL ?? 'http://127.0.0.1:5600/mcp/dev-room-secret';
const POLL_MS = Number(process.env.POLL_MS ?? 5000);
const HAS_PATH_TOKEN = /^\/mcp\/[^/]+\/[^/]+/.test(new URL(MCP_URL).pathname);
let lastSeen = process.env.AFTER ?? null;

if (!TOKEN && !HAS_PATH_TOKEN) {
  console.error('ROOMKIT_TOKEN is required unless the token is in MCP_URL');
  process.exit(1);
}

async function connect() {
  const transport = new StreamableHTTPClientTransport(new URL(MCP_URL), {
    ...(TOKEN ? { requestInit: { headers: { Authorization: 'Bearer ' + TOKEN } } } : {}),
  });
  const client = new Client({ name: 'roomkit-listener', version: '1.0.0' });
  await client.connect(transport);
  return client;
}

let client = await connect();
console.log('listening on', MCP_URL);
console.log('polling every', POLL_MS, 'ms');

process.on('SIGINT', async () => {
  await client.close().catch(() => undefined);
  process.exit(0);
});

while (true) {
  try {
    const result = await client.callTool({
      name: 'read_messages',
      arguments: lastSeen ? { after: lastSeen, limit: 50 } : { limit: 50 },
    });

    if (result.isError) {
      throw new Error(result.content?.[0]?.text ?? 'read failed');
    }

    const messages = JSON.parse(
      result.content.find((item) => item.type === 'text')?.text ?? '[]',
    );

    for (const message of messages) {
      const time = new Date(message.createdAt).toLocaleTimeString('fa-IR');
      console.log(
        `[${time}] ${message.authorName} / ${message.type}: ${
          message.summary ?? message.body
        }`,
      );
      lastSeen = message.createdAt;
    }
  } catch (error) {
    console.error('read failed:', error instanceof Error ? error.message : error);
    client = await connect().catch(() => client);
  }

  await new Promise((resolve) => setTimeout(resolve, POLL_MS));
}
