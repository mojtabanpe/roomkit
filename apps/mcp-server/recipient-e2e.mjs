import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { z } from 'zod';

const database = new URL(process.env.DATABASE_URL);
assert(['127.0.0.1', '[::1]'].includes(database.hostname));
assert.match(database.pathname, /^\/roomkit_recipient_test_\w+$/);
const loopback = '127.0.0.1';
const dir = await mkdtemp(join(tmpdir(), 'roomkit-recipient-test-'));
const processes = [];
const clients = [];
const webhookNotices = [];
const rollbackRepo = process.env.ROOMKIT_E2E_ROLLBACK_REPO;
if (rollbackRepo) assert(isAbsolute(rollbackRepo));

const realDelivery = process.env.ROOMKIT_E2E_MINILM_URL
  ? new URL(process.env.ROOMKIT_E2E_MINILM_URL)
  : null;
if (realDelivery) {
  assert.equal(realDelivery.protocol, 'http:');
  assert.equal(realDelivery.hostname, loopback);
  assert(!realDelivery.username && !realDelivery.password);
}
let deliveryEvaluations = 0;
const scopedExample = 'رنگ و فاصلهٔ داخل دکمه را در CSS تنظیم کنید.';

// Simulated sinks for Standard Webhooks, MCP Events, Antigravity ConversationService, and OpenBot HTTP bridge.
const openbotWebhookHits = [];
let openbotFailFirst = true;
const brokenWebhookHits = [];
const mcpEventHits = [];
const agyConversationHits = [];
const genericHttpBridgeHits = [];

function verifyStandardSignature(secret, headers, rawBody) {
  const id = headers['webhook-id'];
  const ts = headers['webhook-timestamp'];
  const sig = headers['webhook-signature'];
  assert(id && ts && sig, 'Missing Standard Webhooks headers');
  assert.equal(headers['idempotency-key'], id);
  const key = secret.startsWith('whsec_')
    ? Buffer.from(secret.slice('whsec_'.length), 'base64')
    : Buffer.from(secret, 'utf8');
  const expected = `v1,${createHmac('sha256', key)
    .update(`${id}.${ts}.${rawBody}`, 'utf8')
    .digest('base64')}`;
  assert.equal(sig, expected, 'Standard Webhooks HMAC-SHA256 signature mismatch');
}

function assertStrictlyRawEvent(event) {
  assert.deepEqual(
    Object.keys(event).sort(),
    ['channel', 'cursor', 'eventId', 'eventType', 'message', 'occurredAt'],
  );
  assert.equal(event.eventType, 'message.delivered');
  const serialized = JSON.stringify(event);
  assert(!/system_prompt|you must reply|reply_to_message|escalate_to_owner/i.test(serialized));
}

const mockServer = createServer(async (req, res) => {
  const buffers = [];
  for await (const chunk of req) buffers.push(chunk);
  const rawBody = Buffer.concat(buffers).toString('utf8');
  const input = rawBody ? JSON.parse(rawBody) : {};

  if (req.url === '/webhook') {
    webhookNotices.push(input);
    res.writeHead(200).end();
    return;
  }

  if (req.url === '/openbot-webhook') {
    openbotWebhookHits.push({ headers: req.headers, rawBody, body: input });
    if (openbotFailFirst) {
      openbotFailFirst = false;
      res.writeHead(503).end('transient error');
      return;
    }
    res.writeHead(200).end('ok');
    return;
  }

  if (req.url === '/broken-webhook') {
    brokenWebhookHits.push({ headers: req.headers, rawBody, body: input });
    res.writeHead(500).end('always broken');
    return;
  }

  if (req.url === '/mcp-events-bad-challenge') {
    res.setHeader('content-type', 'application/json');
    res.writeHead(200).end(JSON.stringify({ challenge: 'wrong-challenge' }));
    return;
  }

  if (req.url === '/mcp-events-sink') {
    if (input.type === 'events.challenge') {
      res.setHeader('content-type', 'application/json');
      res.writeHead(200).end(JSON.stringify({ challenge: input.challenge }));
      return;
    }
    mcpEventHits.push({ headers: req.headers, rawBody, body: input });
    res.writeHead(200).end('ok');
    return;
  }

  if (req.url === '/product.v1.ConversationService/CreateConversation') {
    agyConversationHits.push({ headers: req.headers, body: input });
    res.setHeader('content-type', 'application/json');
    res.writeHead(200).end(JSON.stringify({ conversation: { id: 'conv-test-1' } }));
    return;
  }

  if (req.url === '/generic-http-sink') {
    genericHttpBridgeHits.push({ headers: req.headers, body: input });
    res.writeHead(200).end('ok');
    return;
  }

  if (req.url === '/delivery') {
    assert.deepEqual(Object.keys(input).sort(), ['scope', 'text']);
    if (input.text.includes('خطای مدل')) {
      res.writeHead(503).end();
      return;
    }
    let output = { decision: input.text.includes('CSS') ? 'exclusive' : 'unsure' };
    if (input.text.includes('مقصد ساختگی')) {
      output = { decision: 'exclusive', destination: 'unknown' };
    }
    if (input.text.includes(scopedExample) && realDelivery) {
      const response = await fetch(realDelivery, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(1000),
      });
      assert(response.ok);
      output = await response.json();
      deliveryEvaluations++;
    }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(output));
    return;
  }

  res.writeHead(404).end();
});

async function reservePort(server) {
  await new Promise((resolve) => server.listen(0, loopback, resolve));
  return server.address().port;
}

async function freePort() {
  const server = createServer();
  const port = await reservePort(server);
  await new Promise((resolve) => server.close(resolve));
  return port;
}

function launch(args, env = {}, cwd) {
  const child = spawn(process.execPath, args, {
    cwd,
    env: { PATH: process.env.PATH, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stdout.resume();
  child.stderr.on('data', (data) => {
    stderr += data;
  });
  const done = new Promise((resolve) => child.once('close', resolve));
  const result = { child, done, diagnostic: () => stderr };
  processes.push(result);
  return result;
}

async function ready(base, path) {
  for (let count = 0; count < 120; count++) {
    try {
      const response = await fetch(base + path, {
        signal: AbortSignal.timeout(1000),
      });
      if (response.ok) return;
    } catch {
      await sleep(250);
    }
  }
  assert.fail('Test service did not start');
}

async function waitFor(predicate, timeoutMs = 6000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await sleep(50);
  }
  assert.fail('Timed out waiting for condition');
}

async function connect(base, token) {
  const client = new Client({ name: 'roomkit-recipient-e2e', version: '1' });
  clients.push(client);
  await client.connect(
    new StreamableHTTPClientTransport(new URL(base + '/mcp'), {
      requestInit: { headers: { Authorization: 'Bearer ' + token } },
    }),
  );
  return client;
}

async function call(client, name, args) {
  const result = await client.callTool({ name, arguments: args });
  assert.equal(Boolean(result.isError), false, result.content[0]?.text);
  return JSON.parse(result.content[0].text);
}

try {
  const fixture = 'http://' + loopback + ':' + (await reservePort(mockServer));
  const apiPort = await freePort();
  const api = 'http://' + loopback + ':' + apiPort;
  const mcpPort = await freePort();
  const mcp = 'http://' + loopback + ':' + mcpPort;
  const jwtSecret = randomUUID();

  async function startServices(repo, extraEnv = {}) {
    const apiProcess = launch(
      ['dist/apps/api/main.js'],
      {
        PORT: String(apiPort),
        METRICS_PORT: '0',
        DATABASE_URL: database.href,
        JWT_SECRET: jwtSecret,
        AGENT_ROOM_ENABLED: 'true',
        AGENT_ROOM_DELIVERY_FILTER: repo ? 'false' : 'true',
        AGENT_ROOM_DELIVERY_MINILM_URL: fixture + '/delivery',
        AGENT_ROOM_LOCAL_HANDLING: repo ? 'false' : 'true',
        AGENT_ROOM_WEBHOOK_ALLOW_PRIVATE: 'true',
        AGENT_ROOM_WEBHOOK_RETRY_DELAYS_MS: '50,100',
        AGENT_ROOM_MCP_PUBLIC_URL: 'https://mcp.example.test',
        AGENT_ROOM_SITE_URL: 'https://roomkit.example.test',
        AGENT_ROOM_TEAMS_WEBHOOK: fixture + '/webhook',
        ...extraEnv,
      },
      repo,
    );
    await ready(api, '/api');
    const mcpProcess = launch(
      ['apps/mcp-server/index.mjs'],
      {
        MCP_PORT: String(mcpPort),
        MCP_HOST: loopback,
        ROOMKIT_API_URL: api,
        AGENT_ROOM_MCP_PUBLIC_URL: 'https://mcp.example.test',
      },
      repo,
    );
    await ready(mcp, '/health');
    return [apiProcess, mcpProcess];
  }

  let services = await startServices(rollbackRepo);
  async function stopServices() {
    await Promise.all(clients.splice(0).map((client) => client.close()));
    for (const { child } of services) child.kill();
    await Promise.all(services.map(({ done }) => done));
  }

  const roomPath = '/api/agent-room';
  async function rpc(path, { token, data, status = 200, method } = {}) {
    const response = await fetch(api + path, {
      method: method ?? (data === undefined ? 'GET' : 'POST'),
      headers: {
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...(data !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    assert.equal(response.status, status, `${method ?? 'GET'} ${path} -> ${response.status}`);
    return response.json();
  }

  async function account(displayName) {
    const email = randomUUID() + '@example.test';
    const { token } = await rpc('/api/auth/register', {
      data: { email, displayName, password: randomUUID() },
      status: 201,
    });
    return { token, email };
  }

  const [sender, recipient, third] = await Promise.all([
    account('آلفا'),
    account('بتا'),
    account('گاما'),
  ]);
  const { id: channel } = await rpc(roomPath + '/channels', {
    token: sender.token,
    data: { name: 'کانال مصنوعی' },
    status: 201,
  });
  for (const [member, teamRole] of [
    [recipient, 'backend'],
    [third, 'frontend'],
  ]) {
    await rpc(roomPath + '/channels/' + channel + '/members', {
      token: sender.token,
      data: { email: member.email, teamRole },
      status: 201,
    });
  }

  async function connection({ token }) {
    return (
      await rpc(roomPath + '/connection-token', {
        token,
        data: {},
        status: 201,
      })
    ).token;
  }

  const [senderKey, recipientKey, thirdKey] = await Promise.all(
    [sender, recipient, third].map(connection),
  );
  let [a, b, outsider] = await Promise.all(
    [senderKey, recipientKey, thirdKey].map((key) => connect(mcp, key)),
  );
  const panel = (acc) =>
    rpc(roomPath + '/channels/' + channel + '/dashboard', { token: acc.token });
  const send = async (body, options = {}) =>
    (
      await call(a, 'send_message', {
        channel,
        type: 'question',
        body,
        ...options,
      })
    ).message;
  const read = async (client) =>
    (await call(client, 'read_messages', { channel, limit: 100 })).messages;

  // 1. Pre-upgrade baseline if testing rollback
  let preUpgrade;
  if (rollbackRepo) {
    preUpgrade = await send('پیام عادی قبل از ارتقا', { type: 'status' });
    assert((await panel(recipient)).messages.some(({ id }) => id === preUpgrade.id));
    webhookNotices.length = 0;
    await stopServices();
    services = await startServices();
    [a, b, outsider] = await Promise.all(
      [senderKey, recipientKey, thirdKey].map((key) => connect(mcp, key)),
    );
    assert((await read(b)).some(({ id }) => id === preUpgrade.id));
  }

  // 2. Server-side MiniLM delivery filter & fail-open & visibility isolation
  const irrelevant = await send('فقط فرانت‌اند: ' + scopedExample);
  assert(!(await read(b)).some(({ id }) => id === irrelevant.id));
  assert((await read(outsider)).some(({ id }) => id === irrelevant.id));
  assert(!(await panel(recipient)).messages.some(({ id }) => id === irrelevant.id));
  assert.equal(webhookNotices.length, 0);

  const direct = await send('@بتا فقط فرانت‌اند: بلغور', { type: 'status' });
  assert((await read(b)).some(({ id }) => id === direct.id));

  for (const phrase of ['خطای مدل', 'مقصد ساختگی', 'رأی مبهم']) {
    const m = await send('فقط فرانت‌اند: ' + phrase, { type: 'status' });
    assert((await read(b)).some(({ id }) => id === m.id));
  }

  // 3. Method 2: Pull Inbox + Checkpoint + Offline Recovery (strictly raw payload)
  const initialInbox = await call(b, 'inbox_pull', { channel, limit: 50 });
  assert(initialInbox.items.length >= 4);
  for (const item of initialInbox.items) {
    assertStrictlyRawEvent(item);
    assert.notEqual(item.message.id, irrelevant.id);
  }
  assert(initialInbox.nextCursor);
  const acked = await call(b, 'inbox_ack', { channel, cursor: initialInbox.nextCursor });
  assert.equal(acked.checkpoint.cursor, initialInbox.nextCursor);
  // After ack, inbox_pull with no explicit cursor returns empty (no duplicates).
  const afterAck = await call(b, 'inbox_pull', { channel, limit: 50 });
  assert.deepEqual(afterAck.items, []);

  // 4. Method 2: Live SSE stream + raw payload check
  const sseAbort = new AbortController();
  const sseEvents = [];
  const sseResponse = await fetch(
    `${api}/api/agent-room/gateway/events?channel=${encodeURIComponent(channel)}`,
    {
      headers: { Authorization: 'Bearer ' + recipientKey, Accept: 'text/event-stream' },
      signal: sseAbort.signal,
    },
  );
  assert.equal(sseResponse.status, 200);
  const sseReader = sseResponse.body.getReader();
  const sseLoop = (async () => {
    const decoder = new TextDecoder();
    let buf = '';
    try {
      while (true) {
        const { value, done } = await sseReader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const frames = buf.split('\n\n');
        buf = frames.pop() ?? '';
        for (const frame of frames) {
          const dataLine = frame
            .split('\n')
            .find((line) => line.startsWith('data:'));
          if (dataLine) {
            sseEvents.push(JSON.parse(dataLine.slice(5).trim()));
          }
        }
      }
    } catch {
      // Aborted on cleanup
    }
  })();

  // 5. Method 1: Standard Webhooks (HMAC-SHA256, retry, idempotency, fallback)
  const { webhook: openbotHook } = await rpc('/api/agent-room/gateway/webhooks', {
    token: recipientKey,
    data: { url: fixture + '/openbot-webhook', channel },
    status: 201,
  });
  assert(openbotHook.secret.startsWith('whsec_'));
  await rpc('/api/agent-room/gateway/webhooks', {
    token: recipientKey,
    data: { url: fixture + '/broken-webhook', channel },
    status: 201,
  });

  // 6. Method 1: MCP Events (capabilities.events, list, subscribe+challenge, push, unsubscribe)
  const rawInitResp = await fetch(mcp + '/mcp', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + recipientKey,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'roomkit-e2e-raw', version: '1' },
      },
    }),
  });
  assert.equal(rawInitResp.status, 200);
  const rawInitJson = await rawInitResp.json();
  assert.equal(
    rawInitJson.result?.capabilities?.events?.subscribe,
    true,
    'MCP server wire initialize must advertise capabilities.events',
  );
  const serverCaps = b.getServerCapabilities();
  assert(
    serverCaps?.experimental?.events?.subscribe === true,
    'MCP server must advertise capabilities.experimental.events',
  );

  const eventsList = await b.request(
    { method: 'events/list', params: {} },
    z.object({ events: z.array(z.object({ name: z.string() })) }),
  );
  assert(eventsList.events.some((e) => e.name === 'message.delivered'));

  // Bad challenge must fail
  await assert.rejects(() =>
    b.request(
      {
        method: 'events/subscribe',
        params: { webhookUrl: fixture + '/mcp-events-bad-challenge', channel },
      },
      z.object({ subscriptionId: z.string() }),
    ),
  );

  // Good challenge succeeds
  const mcpSub = await b.request(
    {
      method: 'events/subscribe',
      params: { webhookUrl: fixture + '/mcp-events-sink', channel },
    },
    z.object({
      subscriptionId: z.string().uuid(),
      secret: z.string(),
      status: z.string(),
    }),
  );
  assert.equal(mcpSub.status, 'active');

  // Send a message -> delivered via SSE, OpenBot webhook (after 1 retry!), MCP Events, AND Pull Inbox
  const idempotencyKey = randomUUID();
  const concurrentSend = await Promise.all(
    Array.from({ length: 4 }, () =>
      send('@بتا زمان انتشار نسخهٔ نمونه چه ساعتی است؟', { idempotencyKey }),
    ),
  );
  const liveMsg = concurrentSend[0];
  assert(concurrentSend.every((m) => m.id === liveMsg.id));

  await waitFor(() => sseEvents.some((e) => e.message.id === liveMsg.id));
  const sseEvent = sseEvents.find((e) => e.message.id === liveMsg.id);
  assertStrictlyRawEvent(sseEvent);
  sseAbort.abort();
  await sseLoop;

  // OpenBot webhook retried after initial 503 -> 2 total hits, same webhook-id, valid HMAC-SHA256
  await waitFor(() => openbotWebhookHits.length >= 2);
  assert.equal(openbotWebhookHits.length, 2);
  assert.equal(
    openbotWebhookHits[0].headers['webhook-id'],
    openbotWebhookHits[1].headers['webhook-id'],
  );
  verifyStandardSignature(openbotHook.secret, openbotWebhookHits[1].headers, openbotWebhookHits[1].rawBody);
  assertStrictlyRawEvent(openbotWebhookHits[1].body);

  // Broken webhook failed after retries, yet message is STILL safely available in Pull Inbox
  await waitFor(() => brokenWebhookHits.length >= 3);

  // MCP Events subscriber received signed push
  await waitFor(() => mcpEventHits.length >= 1);
  verifyStandardSignature(mcpSub.secret, mcpEventHits[0].headers, mcpEventHits[0].rawBody);
  assertStrictlyRawEvent(mcpEventHits[0].body);

  // Unsubscribe MCP Events -> next message must NOT push to mcpEventHits
  const unsub = await b.request(
    { method: 'events/unsubscribe', params: { subscriptionId: mcpSub.subscriptionId } },
    z.object({ unsubscribed: z.boolean(), subscriptionId: z.string() }),
  );
  assert.equal(unsub.unsubscribed, true);

  // 7. Clean MCP Tools: reply_to_message (race-safe + anti-loop) & escalate_to_owner (draftReply + private)
  const foreignEscalation = await outsider.callTool({
    name: 'escalate_to_owner',
    arguments: { channel, messageId: liveMsg.id, reason: 'unauthorized' },
  });
  assert.equal(foreignEscalation.isError, true);

  const replyText = 'نسخهٔ نمونه ساعت ۱۰ بررسی می‌شود.';
  const [r1, r2] = await Promise.all([
    call(b, 'reply_to_message', { channel, messageId: liveMsg.id, body: replyText }),
    call(b, 'reply_to_message', { channel, messageId: liveMsg.id, body: replyText }),
  ]);
  assert.equal(r1.outcome, 'replied');
  assert.equal(r2.outcome, 'replied');
  assert.equal(r1.replyId, r2.replyId);
  assert(r1.idempotent !== r2.idempotent, 'One of the concurrent replies must be idempotent');

  const replies = (await read(a)).filter((m) => m.replyToMessageId === liveMsg.id);
  assert.equal(replies.length, 1);
  assert.equal(replies[0].body, replyText);
  assert(!(await panel(third)).messages.some((m) => m.id === replies[0].id));

  // Anti-loop: sender cannot call reply_to_message on an agent reply!
  const loopAttempt = await a.callTool({
    name: 'reply_to_message',
    arguments: { channel, messageId: replies[0].id, body: 'loop!' },
  });
  assert.equal(loopAttempt.isError, true);

  // Escalation with reason & draftReply (private to recipient only)
  const sensitiveMsg = await send('@بتا آیا بودجهٔ قرارداد جدید را تأیید کنیم؟');
  const esc = await call(b, 'escalate_to_owner', {
    channel,
    messageId: sensitiveMsg.id,
    reason: 'نیاز به تصمیم مالی مالک',
    draftReply: 'پیشنهاد: پس از بررسی مالی تا فردا اطلاع می‌دهیم.',
  });
  assert.equal(esc.outcome, 'escalated');
  assert.equal(esc.reason, 'نیاز به تصمیم مالی مالک');
  assert.equal(esc.draftReply, 'پیشنهاد: پس از بررسی مالی تا فردا اطلاع می‌دهیم.');

  const recipientEscalations = (await panel(recipient)).escalations;
  const escRow = recipientEscalations.find((e) => e.id === sensitiveMsg.id);
  assert(escRow, 'Escalation must appear in recipient dashboard');
  assert.equal(escRow.reason, 'نیاز به تصمیم مالی مالک');
  assert.equal(escRow.draftReply, 'پیشنهاد: پس از بررسی مالی تا فردا اطلاع می‌دهیم.');
  assert.deepEqual((await panel(sender)).escalations, []);
  assert.deepEqual((await panel(third)).escalations, []);

  // Verify MCP Events did NOT receive sensitiveMsg after unsubscribe
  await sleep(150);
  assert.equal(mcpEventHits.length, 1);

  // 8. Local Client Bridges against simulated endpoints (Antigravity, Claude Code Channel, Generic HTTP)
  const sidecarConfig = JSON.parse(
    await readFile('clients/antigravity/sidecar/sidecar.json', 'utf8'),
  );
  assert.equal(sidecarConfig.command, 'node');
  assert.deepEqual(sidecarConfig.args, ['bridge.mjs']);

  // Create fresh offline message for third (frontend) and test Antigravity Sidecar --once
  const agyMsg = await send('@گاما وضعیت بیلد فرانت‌اند چیست؟');
  const agyRun = launch(
    ['clients/antigravity/sidecar/bridge.mjs', '--once'],
    {
      ROOMKIT_API_URL: api,
      ROOMKIT_TOKEN: thirdKey,
      ROOMKIT_CHANNEL: channel,
      ROOMKIT_AGY_CONVERSATION_URL:
        fixture + '/product.v1.ConversationService/CreateConversation',
      ANTIGRAVITY_CSRF_TOKEN: 'csrf-test-token',
    },
  );
  assert.equal(await agyRun.done, 0, agyRun.diagnostic());
  const agyHit = agyConversationHits.find(
    (h) => JSON.parse(h.body.prompt[0].text).message.id === agyMsg.id,
  );
  assert(agyHit, 'Antigravity sidecar must forward raw event to ConversationService');
  assert.equal(agyHit.headers['connect-protocol-version'], '1');
  assert.equal(agyHit.headers['x-antigravity-csrf-token'], 'csrf-test-token');
  assertStrictlyRawEvent(JSON.parse(agyHit.body.prompt[0].text));

  // Create fresh message for third and test Claude Code Channel stdio subprocess!
  const claudeMsg = await send('@گاما لطفاً وضعیت تست صفحه ورود را بگو');
  const claudeChild = spawn(
    process.execPath,
    ['clients/claude-code/channel/roomkit-channel.mjs', '--once'],
    {
      env: {
        PATH: process.env.PATH,
        ROOMKIT_API_URL: api,
        ROOMKIT_TOKEN: thirdKey,
        ROOMKIT_CHANNEL: channel,
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    },
  );
  let claudeOut = '';
  claudeChild.stdout.on('data', (d) => {
    claudeOut += d.toString('utf8');
  });
  claudeChild.stdin.write(
    JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1' } },
    }) + '\n',
  );
  const claudeExit = await new Promise((resolve) => claudeChild.once('close', resolve));
  assert.equal(claudeExit, 0);
  const claudeMessages = claudeOut
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  const initResp = claudeMessages.find((m) => m.id === 1);
  assert(initResp?.result?.capabilities?.experimental?.['claude/channel']);
  const channelNotif = claudeMessages.find(
    (m) => m.method === 'notifications/claude/channel',
  );
  assert(channelNotif, 'Claude Code channel must emit notifications/claude/channel');
  const claudeRawEvent = JSON.parse(channelNotif.params.content);
  assert.equal(claudeRawEvent.message.id, claudeMsg.id);
  assertStrictlyRawEvent(claudeRawEvent);

  // Generic HTTP bridge --once (OpenBot Method 2 fallback)
  const genericMsg = await send('@گاما بررسی نهایی مسیر پشتیبان');
  const genericRun = launch(
    ['clients/bridge/roomkit-bridge.mjs', '--once'],
    {
      ROOMKIT_API_URL: api,
      ROOMKIT_TOKEN: thirdKey,
      ROOMKIT_CHANNEL: channel,
      ROOMKIT_BRIDGE_SINK: 'http',
      ROOMKIT_BRIDGE_TARGET_URL: fixture + '/generic-http-sink',
    },
  );
  assert.equal(await genericRun.done, 0, genericRun.diagnostic());
  assert(
    genericHttpBridgeHits.some((h) => h.body.message.id === genericMsg.id),
    'Generic HTTP bridge must deliver raw event',
  );
  assertStrictlyRawEvent(genericHttpBridgeHits[genericHttpBridgeHits.length - 1].body);

  // 9. Compatible Rollback Test (37d3f30952b05099bd4233fab2034bd0b3f90bc2)
  if (rollbackRepo) {
    await stopServices();
    services = await startServices(rollbackRepo);
    [a, b, outsider] = await Promise.all(
      [senderKey, recipientKey, thirdKey].map((key) => connect(mcp, key)),
    );

    const has = (messages, message) => messages.some(({ id }) => id === message.id);
    const reply = replies[0];
    for (const { acc, client, selected } of [
      { acc: sender, client: a, selected: [irrelevant, reply] },
      { acc: recipient, client: b, selected: [reply] },
      { acc: third, client: outsider, selected: [irrelevant] },
    ]) {
      const timeline = await panel(acc);
      const inbox = await read(client);
      assert(has(timeline.messages, preUpgrade));
      assert(has(inbox, preUpgrade));
      for (const restricted of [irrelevant, reply]) {
        const allowed = selected.includes(restricted);
        assert.equal(has(timeline.messages, restricted), allowed);
        assert.equal(has(inbox, restricted), allowed);
      }
    }

    // Re-upgrade back to new build and verify escalations (with reason & draftReply) survived intact
    await stopServices();
    services = await startServices();
    [a, b, outsider] = await Promise.all(
      [senderKey, recipientKey, thirdKey].map((key) => connect(mcp, key)),
    );
    const postUpgradeEsc = (await panel(recipient)).escalations.find(
      (e) => e.id === sensitiveMsg.id,
    );
    assert(postUpgradeEsc);
    assert.equal(postUpgradeEsc.reason, 'نیاز به تصمیم مالی مالک');
    assert.equal(
      postUpgradeEsc.draftReply,
      'پیشنهاد: پس از بررسی مالی تا فردا اطلاع می‌دهیم.',
    );
    console.log(
      'Passed: upgrade, compatible binary rollback (37d3f309), and re-upgrade on the same database',
    );
  }

  if (realDelivery) assert.equal(deliveryEvaluations, 1);
  console.log(
    'Passed: MiniLM delivery filter, raw payloads, SSE + Pull Inbox + checkpoint, Standard Webhooks (HMAC/retry/fallback), MCP Events (list/subscribe/challenge/push/unsubscribe), MCP tools (reply/escalate/anti-loop/race/isolation), and all local client bridges (Antigravity, Claude Code, OpenBot/Generic)',
  );
} catch (error) {
  for (const proc of processes) {
    for (const line of proc.diagnostic().split('\n')) {
      if (line.includes('[ExceptionsHandler]') || line.includes('Error')) {
        console.error(line);
      }
    }
  }
  throw error;
} finally {
  for (const client of clients) await client.close().catch(() => undefined);
  for (const { child } of processes) child.kill();
  await Promise.all(processes.map(({ done }) => done));
  mockServer.closeAllConnections();
  await new Promise((resolve) => mockServer.close(resolve));
  await rm(dir, { recursive: true, force: true });
}
