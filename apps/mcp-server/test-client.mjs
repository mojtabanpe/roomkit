#!/usr/bin/env node
/** End-to-end test for the RoomKit MCP adapter. */
import { readFile } from 'node:fs/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const MCP_URL = process.env.MCP_URL ?? 'http://127.0.0.1:5600/mcp/dev-room-secret';
const API = (process.env.ROOMKIT_API_URL ?? 'http://127.0.0.1:5400').replace(/\/+$/, '');
const SECRET = process.env.ROOMKIT_SECRET ?? 'dev-room-secret';
const MEMBERS_FILE = process.env.PILOT_MEMBERS ?? '/home/ubuntu/workspace/.pilot-members.json';

const saved = JSON.parse(await readFile(MEMBERS_FILE, 'utf8'));
const members = saved.members;
const jwt = saved.jwt;

function tokenFor(name) {
  const member = members[name];
  if (!member) throw new Error(`member not found: ${name}`);
  return member.token;
}

async function connect(token) {
  const transport = new StreamableHTTPClientTransport(new URL(MCP_URL), {
    requestInit: { headers: { Authorization: 'Bearer ' + token } },
  });
  const client = new Client({ name: 'roomkit-mcp-test', version: '1.0.0' });
  await client.connect(transport);
  return client;
}

function payload(result) {
  if (result.isError) {
    throw new Error(result.content?.[0]?.text ?? 'tool failed');
  }
  const text = result.content?.find((item) => item.type === 'text')?.text;
  return JSON.parse(text);
}

async function call(client, name, args = {}) {
  return payload(await client.callTool({ name, arguments: args }));
}

async function approve(id) {
  const response = await fetch(
    `${API}/api/agent-room/${SECRET}/drafts/${id}/approve`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer ' + jwt,
      },
      body: '{}',
    },
  );
  const data = await response.json();
  if (!response.ok) throw new Error(JSON.stringify(data));
  return data;
}

const sara = await connect(tokenFor('سارا/spokesperson'));
const tools = await sara.listTools();
console.log('tools:', tools.tools.map((tool) => tool.name).sort().join(', '));
if (tools.tools.length !== 5) throw new Error('expected five tools');

const info = await call(sara, 'room_info');
console.log('me:', info.me.personName, info.me.role);
if (info.me.personName !== 'سارا' || info.me.role !== 'spokesperson') {
  throw new Error('room_info returned the wrong identity');
}

const protocol = await sara.callTool({ name: 'room_protocol', arguments: {} });
const protocolText = protocol.content?.[0]?.text ?? '';
if (!protocolText.includes('منشن')) throw new Error('protocol text is missing');
console.log('protocol: ok');

const sent = await call(sara, 'send_draft', {
  body: 'سلام @رضا، این پیام از راه ام‌سی‌پی می‌آید.',
  type: 'change',
  summary: 'آزمایش ام‌سی‌پی',
});
console.log('draft:', sent.message.id, sent.message.status);
console.log('recipients:', sent.message.recipients.map((m) => m.personName + '/' + m.role).join(', '));
if (sent.message.status !== 'pending') throw new Error('draft is not pending');
if (sent.message.recipients.length !== 1 || sent.message.recipients[0].personName !== 'رضا') {
  throw new Error('draft went to the wrong recipients');
}

const status = await call(sara, 'draft_status', { draftId: sent.message.id });
if (status.status !== 'pending') throw new Error('draft_status is not pending');
console.log('draft_status: pending');

await approve(sent.message.id);
const approved = await call(sara, 'draft_status', { draftId: sent.message.id });
if (approved.status !== 'approved') throw new Error('draft was not approved');
console.log('approved: ok');

const reza = await connect(tokenFor('رضا/listener'));
const rezaMessages = await call(reza, 'read_messages', {});
if (!rezaMessages.some((message) => message.id === sent.message.id)) {
  throw new Error('Reza listener did not receive the message');
}
console.log('Reza listener sees it: ok');

const maryam = await connect(tokenFor('مریم/listener'));
const maryamMessages = await call(maryam, 'read_messages', {});
if (maryamMessages.some((message) => message.id === sent.message.id)) {
  throw new Error('Maryam listener should not see it');
}
console.log('Maryam listener does not see it: ok');

await sara.close();
await reza.close();
await maryam.close();
console.log('MCP TEST PASSED');
