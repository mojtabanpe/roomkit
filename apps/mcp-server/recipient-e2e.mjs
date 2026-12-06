import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { z } from 'zod';
import pg from 'pg';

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
const realQwen = process.env.ROOMKIT_E2E_QWEN_URL ? new URL(process.env.ROOMKIT_E2E_QWEN_URL) : null;
if (realQwen) assert.equal(realQwen.hostname, loopback);
let qwenEvaluations = 0;
const qwenTimeoutMs = realQwen ? 12000 : 1500;
const qwenCalls = [];
const scopedExample = 'رنگ و فاصلهٔ داخل دکمه را در CSS تنظیم کنید.';

// Simulated sinks for Standard Webhooks, MCP Events, Antigravity ConversationService, and OpenBot HTTP bridge.
const openbotWebhookHits = [];
let openbotFailFirst = true;
const brokenWebhookHits = [];
const mcpEventHits = [];
const agyConversationHits = [];
const genericHttpBridgeHits = [];
const agyFailedHits = [];
const genericFailedHits = [];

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
    ['channel', 'cursor', 'delivery', 'eventId', 'eventType', 'message', 'occurredAt'],
  );
  assert.equal(event.eventType, 'message.delivered');
  assert.deepEqual(Object.keys(event.delivery), ['verification']);
  assert(['verified', 'unverified'].includes(event.delivery.verification));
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

  if (req.url === '/agy-fail/product.v1.ConversationService/CreateConversation') {
    agyFailedHits.push({ headers: req.headers, body: input });
    res.writeHead(503).end('unavailable');
    return;
  }

  if (req.url === '/agy-nonjson/product.v1.ConversationService/CreateConversation') {
    agyFailedHits.push({ headers: req.headers, body: input });
    res.writeHead(200).end('accepted?');
    return;
  }

  if (req.url === '/generic-http-fail') {
    genericFailedHits.push({ headers: req.headers, body: input });
    res.writeHead(500).end('down');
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
    let output = {
      decision: /CSS|PostgreSQL/.test(input.text) ? 'exclusive' : /هر دو تحویل|both deliver/.test(input.text) ? 'keep' : 'unsure',
    };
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

  if (req.url === '/qwen') {
    // Simulated local Qwen2.5 3B (OpenAI-compatible chat completion).
    assert.equal(input.response_format?.type, 'json_schema');
    const last = JSON.parse(input.messages[input.messages.length - 1].content);
    const perRole = Boolean(input.response_format.json_schema.schema.properties.decisions);
    const votedRoles = perRole ? input.response_format.json_schema.schema.properties.decisions.required : null;
    if (perRole) {
      assert.deepEqual(Object.keys(last).sort(), ['declaredScope', 'roles', 'text']);
      assert.deepEqual(Object.keys(last.roles), votedRoles, 'one structured call names every voted role');
    } else {
      assert.deepEqual(Object.keys(last).sort(), ['declaredScope', 'text']);
    }
    qwenCalls.push({ ...last, mode: perRole ? 'per-role' : 'single' });
    if (last.text.includes('کندی مدل دوم')) await sleep(qwenTimeoutMs + 1500);
    let decision = /CSS|PostgreSQL|خطای مدل|مقصد ساختگی|رأی مبهم/.test(last.text) ? 'withhold' : 'deliver';
    if (last.text.includes('نظر دوم')) decision = 'deliver';
    if (last.text.includes(scopedExample) && realQwen) {
      // A slow or cold real Qwen is a model error for the API (it has its own
      // time limit and then tags the delivery unverified); the harness must
      // not crash on it.
      // Counts calls made to the real model (a timeout still counts: the
      // API then tags the delivery unverified, which section 2 checks).
      qwenEvaluations++;
      try {
        const response = await fetch(realQwen, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(input),
          signal: AbortSignal.timeout(30000),
        });
        assert(response.ok);
        const payload = await response.json();
        if (!res.writableEnded && !res.destroyed) {
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify(payload));
        }
      } catch {
        if (!res.writableEnded && !res.destroyed) res.writeHead(503).end();
      }
      return;
    }
    res.setHeader('content-type', 'application/json');
    const content = perRole
      ? { decisions: Object.fromEntries(votedRoles.map((role) => [role, decision])) }
      : { decision: decision === 'withhold' ? 'exclusive' : 'shared' };
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }));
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
        AGENT_ROOM_DELIVERY_QWEN_URL: fixture + '/qwen',
        AGENT_ROOM_DELIVERY_QWEN_TIMEOUT_MS: String(qwenTimeoutMs),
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
  assert((await read(outsider)).some(({ id }) => id === irrelevant.id));
  const irrelevantForB = (await read(b)).find(({ id }) => id === irrelevant.id);
  if (irrelevantForB) {
    // Only possible with the real models (e.g. a cold Qwen that times out):
    // then the delivery must be tagged unverified for the out-of-scope
    // recipient, never verified, and its text must not reach the shared Teams
    // notice. A verified delivery here is a leak and fails the test.
    assert(realQwen || realDelivery, 'scoped message reached an out-of-scope recipient with model fixtures');
    const event = (await call(b, 'inbox_pull', { channel, limit: 100 })).items.find((e) => e.message.id === irrelevant.id);
    assert.equal(event?.delivery?.verification, 'unverified', 'scoped message delivered verified out of scope (leak)');
    assert.equal(irrelevantForB.unverifiedRecipients.length, 1);
    assert(!webhookNotices.some((n) => JSON.stringify(n).includes(scopedExample)));
    console.log('NOTE real models did not both withhold the scoped example; delivered tagged unverified (not a leak)');
  } else {
    assert(!(await panel(recipient)).messages.some(({ id }) => id === irrelevant.id));
    assert.equal(webhookNotices.length, 0);
  }
  // Later sections need a message that is withheld from the recipient on
  // every run; with real models the example above may be unverified instead.
  const withheldFromB = irrelevantForB
    ? await send('فقط فرانت‌اند: CSS حاشیهٔ کارت را دو پیکسل کم کنید.')
    : irrelevant;
  assert(!(await read(b)).some(({ id }) => id === withheldFromB.id), 'fixture-decided scoped message is withheld');

  const direct = await send('@بتا فقط فرانت‌اند: بلغور', { type: 'status' });
  assert((await read(b)).some(({ id }) => id === direct.id));

  // MiniLM error / invalid output / unsure -> delivered, tagged unverified.
  const unverifiedEarly = [];
  for (const phrase of ['خطای مدل', 'مقصد ساختگی', 'رأی مبهم']) {
    const m = await send('فقط فرانت‌اند: ' + phrase, { type: 'status' });
    const seen = (await read(b)).find(({ id }) => id === m.id);
    assert(seen, phrase);
    assert.equal(seen.unverifiedRecipients.length, 1, phrase);
    unverifiedEarly.push(m);
  }

  // 3. Method 2: Pull Inbox + Checkpoint + Offline Recovery (strictly raw payload)
  const initialInbox = await call(b, 'inbox_pull', { channel, limit: 50 });
  assert(initialInbox.items.length >= 4);
  for (const item of initialInbox.items) {
    assertStrictlyRawEvent(item);
    assert.notEqual(item.message.id, withheldFromB.id);
  }
  assert(initialInbox.nextCursor);
  // Acking only the LAST item must not acknowledge the earlier ones.
  const lastOnly = await call(b, 'inbox_ack', { channel, cursor: initialInbox.nextCursor });
  assert.equal(lastOnly.checkpoint, null);
  const stillThere = await call(b, 'inbox_pull', { channel, limit: 50 });
  assert.deepEqual(
    stillThere.items.map((item) => item.eventId),
    initialInbox.items.slice(0, -1).map((item) => item.eventId),
  );
  const acked = await call(b, 'inbox_ack', {
    channel,
    cursors: initialInbox.items.map((item) => item.cursor),
  });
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

  const gatewayInboxFor = async (key) => {
    const items = [];
    let cursor;
    for (;;) {
      const query = new URLSearchParams({ channel, limit: '100', ...(cursor ? { cursor } : {}) });
      const page = await rpc('/api/agent-room/gateway/inbox?' + query, { token: key });
      items.push(...page.items);
      if (!page.hasMore) return items;
      cursor = page.nextCursor;
    }
  };
  // 7b. Two-model delivery vote: unverified tag, server enforcement, auto-escalation.
  const disputed = await send('فقط فرانت‌اند: CSS دکمه را عوض کنید؛ نظر دوم', { type: 'question' });
  const recipientMemberId = unverifiedEarly[0].unverifiedRecipients?.[0]
    ?? (await read(b)).find(({ id }) => id === unverifiedEarly[0].id).unverifiedRecipients[0];
  const disputedForB = (await read(b)).find(({ id }) => id === disputed.id);
  assert(disputedForB, 'disagreement still delivers');
  assert.deepEqual(disputedForB.unverifiedRecipients, [recipientMemberId]);

  // Structured tag in the raw event (Pull and webhook); the body is unchanged.
  const disputedEvent = (await call(b, 'inbox_pull', { channel, limit: 100, unhandledOnly: true })).items
    .find((e) => e.message.id === disputed.id);
  assert(disputedEvent, 'automatic escalation does not hide it from unhandledOnly');
  assertStrictlyRawEvent(disputedEvent);
  assert.equal(disputedEvent.delivery.verification, 'unverified');
  assert.equal(disputedEvent.message.body, 'فقط فرانت‌اند: CSS دکمه را عوض کنید؛ نظر دوم');
  await waitFor(() => openbotWebhookHits.some((h) => h.body.message?.id === disputed.id));
  const disputedHook = openbotWebhookHits.find((h) => h.body.message?.id === disputed.id);
  assert.equal(disputedHook.body.delivery.verification, 'unverified');
  verifyStandardSignature(openbotHook.secret, disputedHook.headers, disputedHook.rawBody);

  // Shared Teams notice: never the text of a delivery that is unverified for
  // anyone; only a tagged card without text.
  await sleep(150);
  assert(!webhookNotices.some((n) => JSON.stringify(n).includes('CSS دکمه را عوض کنید')), 'no unverified text in Teams');
  assert(webhookNotices.some((n) => JSON.stringify(n).includes('تحویل تأییدنشده')), 'tagged Teams card without text');

  // Owner sees it in "needs my attention" at once, before the agent acts.
  const autoEsc = (await panel(recipient)).escalations.find((e) => e.id === disputed.id);
  assert(autoEsc, 'server escalates an unverified delivery automatically');
  assert.match(autoEsc.reason, /تأییدنشده/);
  assert.deepEqual((await panel(third)).escalations.filter((e) => e.id === disputed.id), []);
  assert.deepEqual((await panel(sender)).escalations.filter((e) => e.id === disputed.id), []);

  // Server refuses a direct answer, even with a body that tries to justify it.
  const refused = await b.callTool({
    name: 'reply_to_message',
    arguments: { channel, messageId: disputed.id, body: 'پاسخ مستقیم (باید رد شود)' },
  });
  assert.equal(refused.isError, true);
  assert.match(refused.content[0].text, /escalate_to_owner|تأییدنشده/);
  assert(!(await read(a)).some((m) => m.replyToMessageId === disputed.id), 'no reply was created');

  // Escalation is allowed; it completes the automatic one with a draft.
  const passOn = await call(b, 'escalate_to_owner', {
    channel,
    messageId: disputed.id,
    reason: 'تحویل تأییدنشده',
    draftReply: 'پیش‌نویس برای مالک',
  });
  assert.equal(passOn.outcome, 'escalated');
  assert.equal(passOn.idempotent, false);
  const completedEsc = (await panel(recipient)).escalations.filter((e) => e.id === disputed.id);
  assert.equal(completedEsc.length, 1);
  assert.equal(completedEsc[0].draftReply, 'پیش‌نویس برای مالک');
  assert(!(await call(b, 'inbox_pull', { channel, limit: 100, unhandledOnly: true })).items
    .some((e) => e.message.id === disputed.id), 'handled after the agent escalated');
  const again = await b.callTool({
    name: 'reply_to_message',
    arguments: { channel, messageId: disputed.id, body: 'still no' },
  });
  assert.equal(again.isError, true);

  // A new send_message cannot pass the unverified message on: reference by
  // replyToMessageId / quotedMessageIds / correctsMessageId / id in the text,
  // or a verbatim or substantial quote, is refused server-side.
  for (const [label, args] of [
    ['quote (QA case)', { body: '@آلفا پاسخ تازهٔ آزمایشی به این مورد: ' + disputed.body }],
    ['quote without mention', { body: 'نقل: ' + disputed.body }],
    ['replyToMessageId', { body: 'دربارهٔ آن پیام نظری ندارم.', replyToMessageId: disputed.id }],
    ['quotedMessageIds', { body: 'مورد بالا.', quotedMessageIds: [disputed.id] }],
    ['id in text', { body: 'دربارهٔ پیام ' + disputed.id }],
  ]) {
    const attempt = await b.callTool({ name: 'send_message', arguments: { channel, type: 'answer', ...args } });
    assert.equal(attempt.isError, true, label);
    assert.match(attempt.content[0].text, /تأییدنشده|escalate_to_owner/, label);
  }
  assert(!(await read(a)).some((m) => m.body.includes('CSS دکمه را عوض کنید') && m.id !== disputed.id), 'nothing reached the sender');
  const unrelated = await call(b, 'send_message', { channel, type: 'status', body: 'گزارش وضعیت مستقل: استقرار آزمایشی تمام شد.' });
  assert(unrelated.message.id, 'an unrelated message from the same agent is still allowed');
  const outsiderQuote = await call(outsider, 'send_message', { channel, type: 'status', body: 'نقل آزاد از پیام هم‌نقش: ' + disputed.body });
  assert(outsiderQuote.message.id, 'a person for whom it was verified is not restricted');

  // The sender can see that the delivery was unverified.
  const senderView = (await read(a)).find(({ id }) => id === disputed.id);
  assert.deepEqual(senderView.unverifiedRecipients, [recipientMemberId]);
  const senderCard = (await panel(sender)).messages.find(({ id }) => id === disputed.id);
  assert.deepEqual(senderCard.unverifiedRecipientNames, ['بتا']);

  // Qwen timeout -> unverified, and the send is bounded by the time limit.
  const slowStart = Date.now();
  const slow = await send('فقط فرانت‌اند: CSS حاشیه را کم کنید؛ کندی مدل دوم', { type: 'status' });
  const slowMs = Date.now() - slowStart;
  assert(slowMs < qwenTimeoutMs + 1300, `scoped send waited ${slowMs}ms`);
  assert.deepEqual((await read(b)).find(({ id }) => id === slow.id).unverifiedRecipients, [recipientMemberId]);

  // Mentions and messages without a scope never wait for or call the models.
  const callsBefore = qwenCalls.length;
  const mentionStart = Date.now();
  const mentioned = await send('@بتا فقط فرانت‌اند: CSS دکمه؛ کندی مدل دوم', { type: 'status' });
  const open = await send('یادآوری عمومی: جلسه ساعت ده است.', { type: 'status' });
  assert(Date.now() - mentionStart < 1500);
  assert.equal(qwenCalls.length, callsBefore);
  for (const m of [mentioned, open]) {
    assert.deepEqual((await read(b)).find(({ id }) => id === m.id).unverifiedRecipients, []);
  }

  // I24 and negation pairs: a negated broad phrase does not keep delivery.
  const teamsBefore = webhookNotices.length;
  const i24 = await send(
    'Backend only: add an index for the PostgreSQL query and shorten the write transaction; do not notify all teams.',
    { type: 'status' },
  );
  const i24fa = await send('فقط بک‌اند: جدول رخداد PostgreSQL را ایندکس کنید، این پیام را به همه ندهید.', { type: 'status' });
  for (const m of [i24, i24fa]) {
    assert((await read(b)).some(({ id }) => id === m.id), 'in-scope backend still receives');
    assert(!(await read(outsider)).some(({ id }) => id === m.id), 'frontend withheld (panel/MCP)');
    assert(!(await panel(third)).messages.some(({ id }) => id === m.id));
    assert(!(await gatewayInboxFor(thirdKey)).some((e) => e.message.id === m.id), 'frontend withheld (Pull)');
  }
  const i24broad = await send('Backend only: add a PostgreSQL index and notify all teams about it.', { type: 'status' });
  assert.deepEqual(
    (await read(outsider)).find(({ id }) => id === i24broad.id)?.unverifiedRecipients?.length,
    1,
    'the positive broad phrase blocks withholding (unverified, never withheld)',
  );
  await sleep(150);
  assert(!webhookNotices.slice(teamsBefore).some((n) => JSON.stringify(n).includes(i24.id)));
  console.log('PASS two-model vote: unverified tag, reply refused server-side, auto-escalation, sender view, timeout, I24/negation');

  // 7c. QA 4ac40e36 #1: an explicitly excluded role is voted on (never
  // skipped because another role is named) and withheld on every channel.
  const excludedTeams = webhookNotices.length;
  const excludedSse = await (async () => {
    const abort = new AbortController();
    const items = [];
    const response = await fetch(api + '/api/agent-room/gateway/events?' + new URLSearchParams({ channel }), {
      signal: abort.signal,
      headers: { authorization: 'Bearer ' + thirdKey },
    });
    const consume = (async () => {
      let buffer = '';
      try {
        for await (const part of response.body.pipeThrough(new TextDecoderStream())) {
          buffer += part;
          const frames = buffer.split('\n\n');
          buffer = frames.pop();
          for (const frame of frames) {
            const data = frame.split('\n').find((l) => l.startsWith('data:'));
            if (data) items.push(JSON.parse(data.slice(5)));
          }
        }
      } catch {
        // aborted
      }
    })();
    return { items, abort, consume };
  })();
  const qwenBefore = qwenCalls.length;
  const excludedCases = [
    'Backend only: index the PostgreSQL table; frontend must not receive this notice.',
    'فقط بک‌اند، فرانت‌اند نباید این را دریافت کند: جدول PostgreSQL را ایندکس کنید.',
    'Backend only, except frontend: shorten the PostgreSQL write transaction.',
    'فقط بک‌اند، نه فرانت‌اند: تراکنش PostgreSQL را کوتاه کنید.',
  ];
  const excludedSent = [];
  for (const body of excludedCases) excludedSent.push(await send(body, { type: 'status' }));
  assert.equal(qwenCalls.length - qwenBefore, excludedCases.length, 'every excluded-role message went to the vote');
  for (const m of qwenCalls.slice(qwenBefore)) {
    assert.equal(m.mode, 'per-role');
    assert.deepEqual(Object.keys(m.roles), ['frontend']);
  }
  await sleep(300);
  for (const m of excludedSent) {
    assert((await read(b)).some(({ id }) => id === m.id), 'in-scope backend receives');
    assert(!(await read(outsider)).some(({ id }) => id === m.id), 'excluded frontend: MCP');
    assert(!(await panel(third)).messages.some(({ id }) => id === m.id), 'excluded frontend: panel');
    assert(!(await gatewayInboxFor(thirdKey)).some((e) => e.message.id === m.id), 'excluded frontend: Pull');
    assert(!excludedSse.items.some((e) => e.message.id === m.id), 'excluded frontend: SSE');
    assert(!webhookNotices.slice(excludedTeams).some((n) => JSON.stringify(n).includes(m.body)), 'no Teams text');
  }
  // Same exclusion, but the second model disagrees: unverified, never verified.
  const excludedDisputed = await send('Backend only: tune PostgreSQL; frontend must not receive this; نظر دوم', { type: 'status' });
  await waitFor(() => excludedSse.items.some((e) => e.message.id === excludedDisputed.id));
  assert.equal(
    excludedSse.items.find((e) => e.message.id === excludedDisputed.id).delivery.verification,
    'unverified',
  );
  // QA f0e33a9f #2: both models say "deliver" for the explicitly excluded
  // role -> unverified (never verified), on SSE, Pull, MCP; no Teams text.
  const bothDeliverTeams = webhookNotices.length;
  const bothDeliver = [];
  for (const body of [
    'Backend only: rotate the cache keys; frontend must not receive this. both deliver',
    'فقط بک‌اند، فرانت‌اند نباید این را دریافت کند: کلید کش را بچرخانید. هر دو تحویل',
    'Backend only, except frontend: rotate the cache keys. both deliver',
  ]) {
    bothDeliver.push(await send(body, { type: 'status' }));
  }
  for (const m of bothDeliver) {
    await waitFor(() => excludedSse.items.some((e) => e.message.id === m.id));
    assert.equal(excludedSse.items.find((e) => e.message.id === m.id).delivery.verification, 'unverified', m.body);
    const pulled = (await gatewayInboxFor(thirdKey)).find((e) => e.message.id === m.id);
    assert.equal(pulled?.delivery.verification, 'unverified', m.body);
    assert.equal((await read(outsider)).find(({ id }) => id === m.id).unverifiedRecipients.length, 1);
  }
  await sleep(150);
  for (const m of bothDeliver) {
    assert(!webhookNotices.slice(bothDeliverTeams).some((n) => JSON.stringify(n).includes(m.body)), 'no Teams text');
  }
  excludedSse.abort.abort();
  await excludedSse.consume;
  console.log('PASS excluded named role is voted on: withheld on MCP, panel, Pull, SSE, Teams; disagreement or double deliver -> unverified');

  // 7d. Structured audience (Manager b2482103): roles outside `only` or in
  // `exclude` never receive the message on any path, with no model vote.
  const openAudienceSse = (key) => {
    const abort = new AbortController();
    const items = [];
    const consume = (async () => {
      const response = await fetch(api + '/api/agent-room/gateway/events?' + new URLSearchParams({ channel }), {
        signal: abort.signal,
        headers: { authorization: 'Bearer ' + key },
      });
      let buffer = '';
      try {
        for await (const part of response.body.pipeThrough(new TextDecoderStream())) {
          buffer += part;
          const frames = buffer.split('\n\n');
          buffer = frames.pop();
          for (const frame of frames) {
            const data = frame.split('\n').find((l) => l.startsWith('data:'));
            if (data) items.push(JSON.parse(data.slice(5)));
          }
        }
      } catch {
        // aborted
      }
    })();
    return { items, close: async () => { abort.abort(); await consume; } };
  };
  const backendSse = openAudienceSse(recipientKey);
  const frontendSse = openAudienceSse(thirdKey);
  const audienceSub = await b.request(
    { method: 'events/subscribe', params: { webhookUrl: fixture + '/mcp-events-sink', channel } },
    z.object({ subscriptionId: z.string().uuid(), secret: z.string(), status: z.string() }),
  );
  await sleep(300);
  const audienceTeams = webhookNotices.length;
  const audienceQwen = qwenCalls.length;
  const p06 = 'QA only, not for backend: rerun the two-step sign-in scenario on Safari.';
  const p05 = 'فقط تست، نه بک‌اند: سناریوی ورود دومرحله‌ای را روی مرورگر سافاری دوباره اجرا کنید.';
  const forbiddenForBackend = [];
  for (const [body, audience] of [
    [p06, { exclude: ['backend'] }],
    [p06, { only: ['frontend'] }],
    [p05, { exclude: ['بک‌اند'] }],
    // No scope in the text at all: only the field restricts it.
    ['یادآوری عمومی: نسخهٔ آزمایشی ساعت یازده منتشر می‌شود.', { exclude: ['backend'] }],
    // A broad text and two "deliver" votes cannot add the removed role back.
    ['Notify all teams about the staging freeze. both deliver', { only: ['frontend'] }],
  ]) {
    const m = await send(body, { type: 'status', audience });
    assert.deepEqual(m.audience, audience.only ? { only: audience.only } : { exclude: ['backend'] }, 'stored normalised');
    assert.equal(m.deliveryRestricted, true);
    forbiddenForBackend.push(m);
  }
  assert.equal(qwenCalls.length, audienceQwen, 'no model vote decides a removed role');
  await waitFor(() => forbiddenForBackend.every((m) => frontendSse.items.some((e) => e.message.id === m.id)));
  await sleep(400);
  const backendPull = await gatewayInboxFor(recipientKey);
  const frontendPull = await gatewayInboxFor(thirdKey);
  for (const m of forbiddenForBackend) {
    // Allowed role (frontend) receives it on every path, verified.
    assert((await read(outsider)).some(({ id }) => id === m.id), 'allowed role: MCP');
    assert((await panel(third)).messages.some(({ id }) => id === m.id), 'allowed role: panel');
    assert.equal(frontendPull.find((e) => e.message.id === m.id)?.delivery.verification, 'verified', 'allowed role: Pull');
    // Removed role (backend) gets nothing anywhere.
    assert(!(await read(b)).some(({ id }) => id === m.id), 'removed role: MCP read_messages');
    assert(!(await panel(recipient)).messages.some(({ id }) => id === m.id), 'removed role: panel');
    assert(!backendPull.some((e) => e.message.id === m.id), 'removed role: Pull');
    assert(!backendSse.items.some((e) => e.message.id === m.id), 'removed role: SSE');
    assert(!openbotWebhookHits.some((h) => h.body.message?.id === m.id), 'removed role: Standard Webhook');
    assert(!brokenWebhookHits.some((h) => h.body.message?.id === m.id), 'removed role: second webhook');
    assert(!mcpEventHits.some((h) => h.body.message?.id === m.id), 'removed role: MCP Events');
    const status = await b.callTool({ name: 'message_status', arguments: { channel, draftId: m.id } });
    assert.equal(status.isError, true, 'removed role: message_status');
    assert(!webhookNotices.slice(audienceTeams).some((n) => JSON.stringify(n).includes(m.body)), 'no Teams text');
  }
  // Positive control on the same paths: an audience that includes backend.
  const forBackend = await send('Backend only: rotate the staging database password tonight.', {
    type: 'status',
    audience: { only: ['backend'] },
  });
  await waitFor(() => backendSse.items.some((e) => e.message.id === forBackend.id));
  await waitFor(() => openbotWebhookHits.some((h) => h.body.message?.id === forBackend.id));
  await waitFor(() => mcpEventHits.some((h) => h.body.message?.id === forBackend.id));
  assert.equal(backendSse.items.find((e) => e.message.id === forBackend.id).delivery.verification, 'verified');
  assert(!frontendSse.items.some((e) => e.message.id === forBackend.id), 'frontend outside only');
  assert(!(await gatewayInboxFor(thirdKey)).some((e) => e.message.id === forBackend.id));
  assert(!(await read(outsider)).some(({ id }) => id === forBackend.id));

  // Contradiction between the text and the selection: the selected role is
  // still delivered, tagged unverified (never withheld, never verified).
  const contradictions = [];
  for (const body of [
    'Backend only: tune PostgreSQL; frontend must not receive this.',
    'فقط بک‌اند، فرانت‌اند نبیند: کلید کش را بچرخانید. هر دو تحویل',
    'Backend only: add the PostgreSQL index for the report query.',
  ]) {
    contradictions.push(await send(body, { type: 'status', audience: { only: ['backend', 'frontend'] } }));
  }
  for (const m of contradictions) {
    await waitFor(() => frontendSse.items.some((e) => e.message.id === m.id));
    assert.equal(frontendSse.items.find((e) => e.message.id === m.id).delivery.verification, 'unverified', m.body);
    assert.equal((await gatewayInboxFor(thirdKey)).find((e) => e.message.id === m.id)?.delivery.verification, 'unverified', m.body);
    const seen = (await read(outsider)).find(({ id }) => id === m.id);
    assert.equal(seen.unverifiedRecipients.length, 1, m.body);
    assert((await panel(third)).escalations.some((e) => e.id === m.id), 'auto-escalated to the owner of the role');
    await waitFor(() => backendSse.items.some((e) => e.message.id === m.id));
    assert.equal(backendSse.items.find((e) => e.message.id === m.id).delivery.verification, 'verified', m.body);
  }

  // A mention of a person or role that the audience removes: refused with a
  // clear error; nothing is created and nobody receives anything.
  for (const [body, audience] of [
    ['@گاما لطفاً دکمهٔ ورود را بررسی کن.', { exclude: ['frontend'] }],
    ['@فرانت‌اند لطفاً دکمهٔ ورود را بررسی کن.', { only: ['backend'] }],
    ['@بتا و @گاما لطفاً دکمهٔ ورود را بررسی کنید.', { only: ['backend'] }],
  ]) {
    const attempt = await a.callTool({ name: 'send_message', arguments: { channel, type: 'question', body, audience } });
    assert.equal(attempt.isError, true, body);
    assert.match(attempt.content[0].text, /audience/, body);
  }
  assert(!(await read(a)).some((m) => m.body.includes('لطفاً دکمهٔ ورود را بررسی')), 'nothing was created');
  // @all with an audience is narrowed to the allowed roles.
  const allNarrowed = await send('@همه جلسهٔ هماهنگی فردا ساعت نه است.', { type: 'status', audience: { exclude: ['backend'] } });
  assert(!(await read(b)).some(({ id }) => id === allNarrowed.id), '@all does not reach a removed role');
  assert((await read(outsider)).some(({ id }) => id === allNarrowed.id));
  const allowedMention = await send('@بتا لطفاً لاگ پایگاه داده را بررسی کن.', { type: 'question', audience: { only: ['backend'] } });
  assert((await read(b)).some(({ id }) => id === allowedMention.id), 'mention inside the audience is delivered');

  // QA 89bd7a1 #1: a message with an audience is restricted whatever its
  // mentions. The removed role (frontend) never sees body, summary, counter
  // or hub preview in the panel, and Teams never gets its text.
  const hubFor = async (acc) => (await rpc(roomPath + '/hub', { token: acc.token })).channels.find(({ id }) => id === channel);
  const thirdStatsBefore = (await panel(third)).stats.approved;
  const thirdHubBefore = (await hubFor(third)).lastMessageAt;
  const leakTeams = webhookNotices.length;
  const leakCases = [];
  for (const [label, body, extra] of [
    ['allowed mention', '@بتا پیکربندی پایگاه داده را بازبینی کن. رمز محرمانهٔ آزمایشی.', {}],
    ['several mentions', '@بتا @بک‌اند پیکربندی صف را بازبینی کنید. رمز محرمانهٔ آزمایشی دوم.', {}],
    ['@all', '@همه پیکربندی کش را بازبینی کنید. رمز محرمانهٔ آزمایشی سوم.', {}],
    ['reply field', 'پیکربندی گزارش را بازبینی کنید. رمز محرمانهٔ آزمایشی چهارم.', { replyToMessageId: preUpgrade?.id ?? allNarrowed.id }],
    ['quote field', 'پیکربندی ورود را بازبینی کنید. رمز محرمانهٔ آزمایشی پنجم.', { quotedMessageIds: [allNarrowed.id] }],
    ['no mention', 'پیکربندی ثبت رخداد را بازبینی کنید. رمز محرمانهٔ آزمایشی ششم.', {}],
  ]) {
    const m = await send(body, { type: 'status', summary: 'خلاصهٔ محرمانه ' + label, audience: { exclude: ['frontend'] }, ...extra });
    assert.equal(m.deliveryRestricted, true, label);
    assert((await read(b)).some(({ id }) => id === m.id), 'allowed backend receives: ' + label);
    leakCases.push({ label, m });
  }
  await sleep(400);
  const thirdPanel = await panel(third);
  const thirdPull = await gatewayInboxFor(thirdKey);
  for (const { label, m } of leakCases) {
    assert(!thirdPanel.messages.some(({ id }) => id === m.id), 'removed role: panel card: ' + label);
    assert(!JSON.stringify(thirdPanel).includes(m.body) && !JSON.stringify(thirdPanel).includes(m.summary), 'removed role: no body/summary anywhere in the panel: ' + label);
    assert(!(await read(outsider)).some(({ id }) => id === m.id), 'removed role: MCP: ' + label);
    assert(!thirdPull.some((e) => e.message.id === m.id), 'removed role: Pull: ' + label);
    assert(!frontendSse.items.some((e) => e.message.id === m.id), 'removed role: SSE: ' + label);
    const status = await outsider.callTool({ name: 'message_status', arguments: { channel, draftId: m.id } });
    assert.equal(status.isError, true, 'removed role: message_status: ' + label);
    assert(!webhookNotices.slice(leakTeams).some((n) => JSON.stringify(n).includes(m.body) || JSON.stringify(n).includes(m.summary) || JSON.stringify(n).includes(m.id)), 'no Teams card: ' + label);
  }
  assert.equal(thirdPanel.stats.approved, thirdStatsBefore, 'removed role: panel counter unchanged');
  assert.equal((await hubFor(third)).lastMessageAt, thirdHubBefore, 'removed role: hub preview time unchanged');
  assert(webhookNotices.length === leakTeams, 'no Teams card at all for audience messages');

  // QA 89bd7a1 #2: an explicit contradiction is checked with @all or a
  // mention too, by rule and without a model call.
  const contradictionQwen = qwenCalls.length;
  const mentionContradictions = [];
  for (const body of [
    '@همه فقط بک‌اند، فرانت‌اند نبیند: کلید کش صف را بچرخانید.',
    '@گاما فقط بک‌اند: ایندکس جدول گزارش را بسازید.',
    '@بتا @گاما Backend only, except frontend: rotate the queue keys.',
    // QA 70ddf85 #1 exact case: a mere mention of the role is not a request.
    '@همه Backend only: audit the synthetic checklist. Frontend was mentioned in the previous agenda.',
    'فقط بک‌اند: چک‌لیست مصنوعی را بازبینی کنید. فرانت‌اند در دستور جلسهٔ قبل ذکر شد.',
  ]) {
    mentionContradictions.push(await send(body, { type: 'status', audience: { only: ['backend', 'frontend'] } }));
  }
  assert.equal(qwenCalls.length, contradictionQwen, 'explicit contradiction is decided without a model');
  for (const m of mentionContradictions) {
    await waitFor(() => frontendSse.items.some((e) => e.message.id === m.id));
    assert.equal(frontendSse.items.find((e) => e.message.id === m.id).delivery.verification, 'unverified', m.body);
    assert.equal((await read(outsider)).find(({ id }) => id === m.id).unverifiedRecipients.length, 1, m.body);
  }
  // Always tag: even an explicit request for another role under a single-scope
  // heading ("Backend only" / «فقط بک‌اند») is tagged unverified, never verified.
  for (const body of [
    '@همه Backend only: audit the synthetic checklist. Frontend should update the checklist banner.',
    'فقط بک‌اند: چک‌لیست مصنوعی را بازبینی کنید. فرانت‌اند لطفاً بنر چک‌لیست را به‌روز کند.',
  ]) {
    const m = await send(body, { type: 'status', audience: { only: ['backend', 'frontend'] } });
    await waitFor(() => frontendSse.items.some((e) => e.message.id === m.id));
    assert.equal(frontendSse.items.find((e) => e.message.id === m.id).delivery.verification, 'unverified', body);
    assert.equal((await read(outsider)).find(({ id }) => id === m.id).unverifiedRecipients.length, 1, body);
    await waitFor(() => backendSse.items.some((e) => e.message.id === m.id));
    assert.equal(backendSse.items.find((e) => e.message.id === m.id).delivery.verification, 'verified', body);
  }

  // Invalid input -> 400 with a clear reason (MCP and REST), nothing stored.
  for (const [label, audience, reason] of [
    ['unknown role', { only: ['designer'] }, /designer/],
    ['empty only', { only: [] }, /خالی/],
    ['empty object', {}, /خالی/],
    ['only and exclude contradict', { only: ['backend', 'frontend'], exclude: ['frontend'] }, /متناقض/],
    ['no recipient left', { only: ['lead'] }, /گیرنده/],
  ]) {
    const attempt = await a.callTool({ name: 'send_message', arguments: { channel, type: 'status', body: 'پیام آزمایشی نامعتبر ' + label, audience } });
    assert.equal(attempt.isError, true, label);
    assert.match(attempt.content[0].text, reason, label);
    const rest = await fetch(api + '/api/agent-room/gateway/channels/' + channel + '/drafts', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + senderKey, 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'status', body: 'پیام آزمایشی نامعتبر ' + label, audience }),
    });
    assert.equal(rest.status, 400, label);
  }
  const badShape = await fetch(api + '/api/agent-room/gateway/channels/' + channel + '/drafts', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + senderKey, 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'status', body: 'شکل نادرست', audience: { only: 'backend' } }),
  });
  assert.equal(badShape.status, 400, 'only must be an array');
  assert(!(await read(a)).some((m) => /پیام آزمایشی نامعتبر|شکل نادرست/.test(m.body)), 'no invalid send was stored');

  // send_draft (legacy name) takes the same field.
  const viaDraft = (await call(a, 'send_draft', { channel, type: 'status', body: 'اطلاع: محیط آزمایشی بازنشانی شد.', audience: { exclude: ['backend'] } })).message;
  assert(!(await read(b)).some(({ id }) => id === viaDraft.id), 'send_draft enforces the audience');

  // Same idempotency key with another audience -> conflict, not a replay.
  const audienceKeyId = randomUUID();
  await send('اطلاع: پشتیبان‌گیری شبانه انجام شد.', { type: 'status', idempotencyKey: audienceKeyId, audience: { only: ['frontend'] } });
  const replayed = await send('اطلاع: پشتیبان‌گیری شبانه انجام شد.', { type: 'status', idempotencyKey: audienceKeyId, audience: { only: ['فرانت‌اند'] } });
  assert(replayed.id, 'same audience (alias) is the same send');
  const conflict = await a.callTool({ name: 'send_message', arguments: { channel, type: 'status', body: 'اطلاع: پشتیبان‌گیری شبانه انجام شد.', idempotencyKey: audienceKeyId, audience: { only: ['backend'] } } });
  assert.equal(conflict.isError, true, 'another audience with the same key');

  // Panel send form (JWT): the person sends as their own agent. Sender sees
  // the selected roles and each recipient's status; the channel owner (آلفا,
  // lead, outside the audience) sees it in the panel only, labelled; their
  // agent gets no delivery.
  const panelSend = await rpc(roomPath + '/channels/' + channel + '/messages', {
    token: recipient.token,
    data: { type: 'status', body: 'فقط فرانت‌اند: آیکون منوی موبایل را بزرگ‌تر کنید.', audience: { only: ['frontend'] } },
    status: 201,
  });
  assert.deepEqual(panelSend.message.audience, { only: ['frontend'] });
  const authorCard = (await panel(recipient)).messages.find(({ id }) => id === panelSend.message.id);
  assert.deepEqual(authorCard.audience, { only: ['frontend'] });
  assert.deepEqual(authorCard.recipientStatuses.map(({ name, teamRole, status }) => [name, teamRole, status]), [['گاما', 'frontend', 'delivered']]);
  const ownerCard = (await panel(sender)).messages.find(({ id }) => id === panelSend.message.id);
  assert(ownerCard, 'channel owner always sees an audience message in the panel');
  assert.equal(ownerCard.ownerView, true);
  assert.equal(ownerCard.recipientStatuses, undefined, 'statuses are for the sender only');
  assert(!(await read(a)).some(({ id }) => id === panelSend.message.id), 'owner agent outside the audience: no delivery');
  assert((await panel(third)).messages.some(({ id }) => id === panelSend.message.id));
  const panelInvalid = await fetch(api + roomPath + '/channels/' + channel + '/messages', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + recipient.token, 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'status', body: 'x', audience: { only: ['designer'] } }),
  });
  assert.equal(panelInvalid.status, 400);
  // The reply is shown as the recipient's status on the sender's card.
  await call(outsider, 'reply_to_message', { channel, messageId: panelSend.message.id, body: 'آیکون بزرگ‌تر شد.' });
  const answered = (await panel(recipient)).messages.find(({ id }) => id === panelSend.message.id);
  assert.deepEqual(answered.recipientStatuses.map(({ status }) => status), ['replied']);
  const contradictionCard = (await panel(sender)).messages.find(({ id }) => id === contradictions[0].id);
  assert.deepEqual(
    contradictionCard.recipientStatuses.map(({ name, status }) => [name, status]).sort(),
    [['بتا', 'delivered'], ['گاما', 'unverified']],
  );
  // Panel HTML has the role selector.
  const html = await (await fetch(api + roomPath + '/channels/' + channel + '/panel')).text();
  assert(html.includes('فقط این نقش‌ها') && html.includes('به‌جز این نقش‌ها') && html.includes('compose-send'));

  await b.request(
    { method: 'events/unsubscribe', params: { subscriptionId: audienceSub.subscriptionId } },
    z.object({ unsubscribed: z.boolean(), subscriptionId: z.string() }),
  );
  await backendSse.close();

  // Rollback safety for rows stored by 89bd7a1: an audience row without the
  // restricted flag is hidden by the new build at once, and the backfill
  // migration sets the flag the rollback build reads.
  const audienceDb = new pg.Client({ connectionString: database.href });
  await audienceDb.connect();
  const legacyRow = leakCases[0].m;
  await audienceDb.query('UPDATE agent_messages SET "deliveryRestricted" = false WHERE id = $1', [legacyRow.id]);
  await audienceDb.query(`DELETE FROM migrations WHERE name LIKE 'AgentAudienceRestricted%'`);
  assert(!(await panel(third)).messages.some(({ id }) => id === legacyRow.id), 'unflagged audience row still hidden by the new build');
  await stopServices();
  services = await startServices();
  [a, b, outsider] = await Promise.all([senderKey, recipientKey, thirdKey].map((key) => connect(mcp, key)));
  const flagged = await audienceDb.query('SELECT "deliveryRestricted" FROM agent_messages WHERE id = $1', [legacyRow.id]);
  assert.equal(flagged.rows[0].deliveryRestricted, true, 'backfill migration restricted the old row');
  await audienceDb.end();
  await frontendSse.close();
  console.log('PASS structured audience: only/exclude (P06/P05) on MCP, panel, Pull, SSE, webhooks, MCP Events, Teams; contradiction -> unverified; forbidden mention and invalid input refused; panel form, owner view, recipient status');
  console.log('PASS QA 89bd7a1: audience + allowed mention / several mentions / @all / reply / quote / none: no body, summary, counter, hub preview or Teams card for the removed role; explicit contradiction with mentions -> unverified by rule; backfill of unflagged rows');

  // QA 89bd7a1 #3: a person with several roles in one channel. Legacy
  // setups store a second member row for the same person; it is inserted
  // directly here (synthetic test database only).
  const { id: multiChannel } = await rpc(roomPath + '/channels', { token: sender.token, data: { name: 'کانال چندنقشی مصنوعی' }, status: 201 });
  for (const [member, teamRole] of [[recipient, 'backend'], [third, 'frontend']]) {
    await rpc(roomPath + '/channels/' + multiChannel + '/members', { token: sender.token, data: { email: member.email, teamRole }, status: 201 });
  }
  const multiDb = new pg.Client({ connectionString: database.href });
  await multiDb.connect();
  await multiDb.query(
    `INSERT INTO agent_members ("roomId", "personName", "teamRole", role, "personUserId", "tokenHash")
     SELECT "roomId", "personName", 'qa', 'listener', "personUserId", md5(random()::text) || md5(random()::text)
     FROM agent_members WHERE "roomId" = $1 AND "teamRole" = 'backend'`,
    [multiChannel],
  );
  await multiDb.end();
  const multiSend = async (body, audience) =>
    (await call(a, 'send_message', { channel: multiChannel, type: 'status', body, audience })).message;
  const multiRead = async (client) => (await call(client, 'read_messages', { channel: multiChannel, limit: 100 })).messages;
  const multiPull = async (key) => (await rpc('/api/agent-room/gateway/inbox?' + new URLSearchParams({ channel: multiChannel, limit: '100' }), { token: key })).items;
  const multiCases = [
    ['exclude one of the roles', { exclude: ['qa'] }, false, true],
    ['only one of the roles', { only: ['qa'] }, true, false],
    ['only the other role', { only: ['backend'] }, true, false],
    ['only a role the person lacks', { only: ['frontend'] }, false, true],
    ['only one role, exclude the other', { only: ['qa', 'frontend'], exclude: ['backend'] }, false, true],
  ];
  for (const [label, audience, multiGets, frontendGets] of multiCases) {
    const m = await multiSend('پیام آزمایشی چندنقشی: ' + label, audience);
    await sleep(200);
    assert.equal((await multiRead(b)).some(({ id }) => id === m.id), multiGets, 'multi-role MCP: ' + label);
    assert.equal((await multiPull(recipientKey)).some((e) => e.message.id === m.id), multiGets, 'multi-role Pull: ' + label);
    assert.equal(
      (await rpc(roomPath + '/channels/' + multiChannel + '/dashboard', { token: recipient.token })).messages.some(({ id }) => id === m.id),
      multiGets,
      'multi-role panel: ' + label,
    );
    assert.equal((await multiRead(outsider)).some(({ id }) => id === m.id), frontendGets, 'frontend: ' + label);
  }
  const multiMention = await a.callTool({ name: 'send_message', arguments: { channel: multiChannel, type: 'status', body: '@بتا پیام آزمایشی', audience: { exclude: ['qa'] } } });
  assert.equal(multiMention.isError, true, 'mention of a person removed through one of their roles');
  console.log('PASS multi-role person: any excluded role removes them; with only, one listed role is enough (MCP, Pull, panel, mention)');

  // QA 70ddf85 #2: a recipient may pass on an audience message only with the
  // same audience or a narrower one (server-side, like the unverified guard).
  const restrictedSource = await send(
    'Backend notice: the staging vault key rotates at 22:00 and the old key stays valid for ten minutes.',
    { type: 'status', summary: 'Vault key rotation window', audience: { exclude: ['frontend'] } },
  );
  assert((await read(b)).some(({ id }) => id === restrictedSource.id), 'backend received it verified');
  const repostRefused = [
    ['QA case: exact text, no audience', { body: restrictedSource.body }],
    ['quoted text inside a new message', { body: 'FYI team: ' + restrictedSource.body.slice(0, 80) }],
    ['summary repeated', { body: 'Heads-up.', summary: 'Vault key rotation window' }],
    ['quotedMessageIds', { body: 'See the message above.', quotedMessageIds: [restrictedSource.id] }],
    ['replyToMessageId', { body: 'Re: that one.', replyToMessageId: restrictedSource.id }],
    ['id in the text', { body: 'Look at ' + restrictedSource.id }],
    ['broader audience (includes the removed role)', { body: restrictedSource.body, audience: { only: ['frontend', 'lead'] } }],
    ['broader audience (exclude another role)', { body: restrictedSource.body, audience: { exclude: ['lead'] } }],
  ];
  for (const [label, args] of repostRefused) {
    const attempt = await b.callTool({ name: 'send_message', arguments: { channel, type: 'status', ...args } });
    assert.equal(attempt.isError, true, label);
    assert.match(attempt.content[0].text, /audience/, label);
    assert.match(attempt.content[0].text, /همان audience یا محدودتر/, label);
  }
  const restRepost = await fetch(api + '/api/agent-room/gateway/channels/' + channel + '/drafts', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + recipientKey, 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'status', body: restrictedSource.body }),
  });
  assert.equal(restRepost.status, 403, 'REST re-share without audience -> 403');
  const panelRepost = await fetch(api + roomPath + '/channels/' + channel + '/messages', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + recipient.token, 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'status', body: restrictedSource.body }),
  });
  assert.equal(panelRepost.status, 403, 'panel re-share without audience -> 403');
  assert(!(await read(outsider)).some((m) => m.body.includes('staging vault key')), 'removed role never got the text');
  // The original author decides about their own message (not a re-share).
  // (Run before others re-share it: then the author has received it too.)
  const ownRepost = await send('Update: ' + restrictedSource.body, { type: 'status' });
  assert(ownRepost.id, 'the author may widen their own message');
  // Same audience, or a narrower one, is allowed.
  const sameAudience = (await call(b, 'send_message', { channel, type: 'status', body: 'Reminder: ' + restrictedSource.body, audience: { exclude: ['frontend'] } })).message;
  const narrower = (await call(b, 'send_message', { channel, type: 'status', body: 'Reminder for lead: ' + restrictedSource.body, audience: { only: ['lead'] } })).message;
  for (const m of [sameAudience, narrower]) {
    assert(!(await read(outsider)).some(({ id }) => id === m.id), 'allowed re-share still excludes frontend');
  }
  console.log('PASS re-share guard: exact text, quote, summary, ids and broader audience refused (MCP, REST, panel); same or narrower audience allowed');

  // QA 778b29a: (1) another channel, (2) several short pieces.
  const pieceSource = await send('کاوش‌گر گزارش نمونه را امروز کنار بایگانی کاغذی برای تمرین گروه ثبت کرد.', {
    type: 'status', summary: 'خلاصه تمرین ساختگی ارغوان', audience: { exclude: ['frontend'] },
  });
  const words = pieceSource.body.split(' ');
  const qaSelections = words.slice(0, 4).join(' ') + ' … ' + words.slice(-4).join(' ');
  const piecesRefused = await b.callTool({ name: 'send_message', arguments: { channel, type: 'status', body: qaSelections } });
  assert.equal(piecesRefused.isError, true, 'QA selections case (first and last words) refused');
  assert.match(piecesRefused.content[0].text, /همان audience یا محدودتر/);
  // Pieces in consecutive messages: the first passes alone, the one that
  // brings the total over the threshold is refused.
  const piece1 = await call(b, 'send_message', { channel, type: 'status', body: 'یادداشت: امروز کنار بایگانی کاغذی جلسه بود.' });
  assert(piece1.message.id, 'one short piece alone is below the threshold');
  const piece2 = await b.callTool({ name: 'send_message', arguments: { channel, type: 'status', body: 'و کاوش‌گر گزارش نمونه هم آماده است.' } });
  assert.equal(piece2.isError, true, 'second piece completes the restricted text -> refused');
  // A piece sent to the same audience does not count towards a broader send.
  const pieceSource2 = await send('Synthetic drill: the orchard sensor dashboard migrates to the new cluster on Thursday evening after the backup.', {
    type: 'status', audience: { exclude: ['frontend'] },
  });
  await call(b, 'send_message', { channel, type: 'status', body: 'Note: the orchard sensor dashboard migrates soon.', audience: { exclude: ['frontend'] } });
  const afterSamePiece = await call(b, 'send_message', { channel, type: 'status', body: 'Also: new cluster, Thursday evening.' });
  assert(afterSamePiece.message.id, 'pieces sent to the same audience are not added up');
  void pieceSource2;

  // Another channel: roles are not comparable; refused unless the target has
  // an audience and reaches only people who could receive the original.
  const otherWithFrontend = (await rpc(roomPath + '/channels', { token: recipient.token, data: { name: 'کانال مصنوعی دیگر ۱' }, status: 201 })).id;
  await rpc(roomPath + '/channels/' + otherWithFrontend + '/members', { token: recipient.token, data: { email: third.email, teamRole: 'frontend' }, status: 201 });
  const otherWithLead = (await rpc(roomPath + '/channels', { token: recipient.token, data: { name: 'کانال مصنوعی دیگر ۲' }, status: 201 })).id;
  await rpc(roomPath + '/channels/' + otherWithLead + '/members', { token: recipient.token, data: { email: sender.email, teamRole: 'lead' }, status: 201 });
  const crossSource = await send('Synthetic drill two: the lighthouse ledger export moves to the archive bucket on Monday morning before standup.', {
    type: 'status', audience: { exclude: ['frontend'] },
  });
  for (const [label, target, extra] of [
    ['QA case: exact text, other channel, no audience', otherWithFrontend, {}],
    ['other channel, audience reaches a removed person', otherWithFrontend, { audience: { only: ['frontend'] } }],
    ['other channel, no audience even if only allowed people are there', otherWithLead, {}],
    ['other channel, reference by id', otherWithFrontend, { body: 'See ' + crossSource.id, audience: { only: ['frontend'] } }],
  ]) {
    const attempt = await b.callTool({ name: 'send_message', arguments: { channel: target, type: 'status', body: crossSource.body, ...extra } });
    assert.equal(attempt.isError, true, label);
    assert.match(attempt.content[0].text, /کانال دیگر/, label);
  }
  // Only people who received or could receive the original: allowed.
  const crossAllowed = await call(b, 'send_message', { channel: otherWithLead, type: 'status', body: 'FYI: ' + crossSource.body, audience: { only: ['lead'] } });
  assert(crossAllowed.message.id, 'other channel with an audience of allowed people only');
  // Pieces across channels add up too.
  const crossPiece1 = await call(b, 'send_message', { channel: otherWithFrontend, type: 'status', body: 'Heads-up: the lighthouse ledger export is moving.' });
  assert(crossPiece1.message.id);
  const crossPiece2 = await b.callTool({ name: 'send_message', arguments: { channel, type: 'status', body: 'It goes to archive bucket, Monday morning before standup.' } });
  assert.equal(crossPiece2.isError, true, 'pieces in two channels are added up');
  assert(!(await call(outsider, 'read_messages', { channel: otherWithFrontend, limit: 100 })).messages.some((m) => m.body === crossSource.body), 'frontend never got the full text in the other channel');
  console.log('PASS re-share guard (QA 778b29a): another channel refused unless audience reaches only allowed people; selections and pieces across messages and channels added up');

  // QA c9fce7b: what the original reached is fixed when it is sent. A later
  // role, membership or owner change, or an unverified delivery, never makes
  // a re-share "narrower".
  const histDb = new pg.Client({ connectionString: database.href });
  await histDb.connect();
  try {
    const [delta, epsilon, late] = await Promise.all([account('دلتا'), account('اپسیلون'), account('عضو تازه')]);
    const [deltaMcp, epsilonMcp, lateMcp] = await Promise.all(
      [delta, epsilon, late].map(async (acc) => connect(mcp, await connection(acc))),
    );
    const seen = async (client, target, id) =>
      (await call(client, 'read_messages', { channel: target, limit: 100 })).messages.some((m) => m.id === id);
    const reshare = (target, body, audience) =>
      b.callTool({ name: 'send_message', arguments: { channel: target, type: 'status', body, ...(audience ? { audience } : {}) } });
    const refused = async (label, target, body, audience) => {
      const attempt = await reshare(target, body, audience);
      assert.equal(attempt.isError, true, label);
      assert.match(attempt.content[0].text, /هنگام ارسال/, label);
    };
    const allowed = async (label, target, body, audience) => {
      const attempt = await reshare(target, body, audience);
      assert.notEqual(attempt.isError, true, label + ': ' + (attempt.content?.[0]?.text ?? ''));
      return JSON.parse(attempt.content[0].text).message;
    };
    const userId = async (acc) =>
      (await histDb.query('SELECT id FROM users WHERE email = $1', [acc.email])).rows[0].id;
    const invite = (target, owner, acc, teamRole) =>
      rpc(roomPath + '/channels/' + target + '/members', { token: owner.token, data: { email: acc.email, teamRole }, status: 201 });
    const setRole = (target, acc, teamRole) => histDb.query(
      'UPDATE agent_members SET "teamRole" = $3 WHERE "roomId" = $1 AND "personUserId" = (SELECT id FROM users WHERE email = $2)',
      [target, acc.email, teamRole],
    );

    // 1. QA case: a member who joins the origin later with an allowed role
    //    (the original stays hidden from them) does not widen the target.
    const marker = 'Synthetic QA amber calendar exhibit uses silver lanterns by the east gallery every October evening.';
    const qaSource = await send(marker, { type: 'status', audience: { only: ['backend'] } });
    const safe = (await rpc(roomPath + '/channels', { token: recipient.token, data: { name: 'کانال مصنوعی امن' }, status: 201 })).id;
    await invite(safe, recipient, sender, 'lead');
    await allowed('safe transfer before any change', safe, marker, { only: ['lead'] });
    await invite(safe, recipient, late, 'lead');
    await invite(channel, sender, late, 'backend');
    assert(!(await seen(lateMcp, channel, qaSource.id)), 'late origin member does not see the original');
    await refused('QA c9fce7b: late matching member in the origin', safe, marker, { only: ['lead'] });

    // History channel (owner آلفا): بتا and دلتا backend, اپسیلون frontend.
    const history = (await rpc(roomPath + '/channels', { token: sender.token, data: { name: 'کانال مصنوعی تاریخچه' }, status: 201 })).id;
    await invite(history, sender, recipient, 'backend');
    await invite(history, sender, delta, 'backend');
    await invite(history, sender, epsilon, 'frontend');
    const histSource = (await call(a, 'send_message', {
      channel: history, type: 'status', audience: { only: ['backend'] },
      body: 'Synthetic history note: the copper greenhouse sensors recalibrate after the quarterly orchard audit closes.',
    })).message;
    await allowed('same audience before any change', history, 'Reminder: ' + histSource.body, { only: ['backend'] });

    // 2. Role upgrade after the send, same channel.
    await setRole(history, epsilon, 'backend');
    await refused('role upgraded after the send (same channel)', history, 'Again: ' + histSource.body, { only: ['backend'] });
    assert(!(await seen(epsilonMcp, history, histSource.id)), 'upgraded member still does not see the original');
    await setRole(history, epsilon, 'frontend');

    // 3. Role downgrade after the send: a person who received it may still
    //    get it (narrower audience that reaches only them).
    await setRole(history, delta, 'qa');
    const toDowngraded = await allowed('role downgraded after the send', history, 'For qa: ' + histSource.body, { only: ['qa'] });
    assert(await seen(deltaMcp, history, toDowngraded.id), 'downgraded recipient gets the narrower re-share');
    assert(await seen(deltaMcp, history, histSource.id), 'downgraded recipient still has the original');

    // 4. Owner change after the send: the new owner is not allowed, the owner
    //    of that time still is (also from another channel).
    const ownerSource = (await call(deltaMcp, 'send_message', {
      channel: history, type: 'status', audience: { only: ['backend'] },
      body: 'Synthetic owner drill: the walnut ledger mirror rotates its archive keys after every Friday rehearsal.',
    })).message;
    await histDb.query('UPDATE agent_rooms SET "ownerUserId" = $2 WHERE id = $1', [history, await userId(epsilon)]);
    await refused('origin owner changed after the send', history, 'Note: ' + ownerSource.body, { only: ['qa'] });
    await allowed('owner at send time, other channel', otherWithLead, 'FYI: ' + ownerSource.body, { only: ['lead'] });
    await histDb.query('UPDATE agent_rooms SET "ownerUserId" = $2 WHERE id = $1', [history, await userId(sender)]);

    // 5. Unverified delivery: that person does not count as reached.
    await setRole(history, delta, 'qa');
    const tagged = (await call(a, 'send_message', {
      channel: history, type: 'status', audience: { only: ['backend', 'qa'] },
      body: 'Backend only: the synthetic marble queue drains into the cold storage tier during the night window.',
    })).message;
    const taggedRow = (await histDb.query('SELECT "unverifiedRecipients" FROM agent_messages WHERE id = $1', [tagged.id])).rows[0];
    assert.equal(taggedRow.unverifiedRecipients.length, 1, 'qa delivery is unverified (rule)');
    await refused('unverified recipient does not count', history, 'Repeat: ' + tagged.body, { only: ['backend', 'qa'] });

    // 6. Leave and rejoin (no API for leaving: simulated in the test
    //    database): the new member row never received it in this channel.
    await histDb.query(
      'DELETE FROM agent_members WHERE "roomId" = $1 AND "personUserId" = (SELECT id FROM users WHERE email = $2)',
      [history, delta.email],
    );
    await invite(history, sender, delta, 'qa');
    assert(!(await seen(deltaMcp, history, histSource.id)), 'rejoined member does not see the original');
    await refused('left and rejoined (same channel)', history, 'Once more: ' + histSource.body, { only: ['qa'] });
    // In another channel the person did receive it: allowed.
    await invite(otherWithLead, recipient, delta, 'lead');
    await allowed('rejoined person, other channel', otherWithLead, 'Copy: ' + histSource.body, { only: ['lead'] });

    // The internal guard fields are never in tool or panel output.
    const plainSend = JSON.stringify(await call(a, 'send_message', { channel: history, type: 'status', body: 'Plain status check after the drills.' }));
    const readOut = JSON.stringify(await call(b, 'read_messages', { channel: history, limit: 100 }));
    const dashOut = JSON.stringify(await rpc(roomPath + '/channels/' + history + '/dashboard', { token: sender.token }));
    for (const field of ['audienceReach', 'authorIdentity', 'reachUnresolved', 'wordPairs']) {
      assert(!plainSend.includes(field), 'send output: ' + field);
      assert(!readOut.includes(field), 'read output: ' + field);
      assert(!dashOut.includes(field), 'panel output: ' + field);
    }
    // Backfill for audience rows stored before the column existed.
    const stored = (await histDb.query('SELECT "audienceReach" FROM agent_messages WHERE id = $1', [ownerSource.id])).rows[0].audienceReach;
    assert.deepEqual(stored.members, [(await histDb.query(
      'SELECT id FROM agent_members WHERE "roomId" = $1 AND "personUserId" = $2', [history, await userId(recipient)])).rows[0].id]);
    assert.equal(stored.owner, await userId(sender), 'owner of that time');
    await histDb.query('UPDATE agent_messages SET "audienceReach" = NULL WHERE id = $1', [ownerSource.id]);
    await histDb.query(`DELETE FROM migrations WHERE name LIKE 'AgentAudienceReach%'`);
    await stopServices();
    services = await startServices();
    [a, b, outsider] = await Promise.all([senderKey, recipientKey, thirdKey].map((key) => connect(mcp, key)));
    const backfilled = (await histDb.query('SELECT "audienceReach" FROM agent_messages WHERE id = $1', [ownerSource.id])).rows[0].audienceReach;
    assert.deepEqual(backfilled.members, stored.members, 'backfill: verified recipients');
    assert.deepEqual(backfilled.people, stored.people, 'backfill: person keys');
    assert.equal(backfilled.owner, stored.owner, 'backfill: owner (unchanged since)');

    // QA 1b1b183: the re-sharer itself (a verified recipient) leaves the
    // origin and rejoins with a new member row: what it received with the
    // old row is still a source (by account), in the origin and elsewhere.
    const recipientRow = async (target) => (await histDb.query(
      'SELECT id FROM agent_members WHERE "roomId" = $1 AND "personUserId" = $2', [target, await userId(recipient)])).rows[0]?.id;
    const oldRow = await recipientRow(history);
    await histDb.query('DELETE FROM agent_members WHERE id = $1', [oldRow]);
    await invite(history, sender, recipient, 'backend');
    assert.notEqual(await recipientRow(history), oldRow, 'rejoined with a new member row');
    assert(!(await seen(b, history, histSource.id)), 'rejoined re-sharer no longer sees the original');
    for (const [label, target] of [['origin', history], ['other channel', otherWithLead]]) {
      const attempt = await reshare(target, histSource.body);
      assert.equal(attempt.isError, true, 'QA 1b1b183: rejoined re-sharer, no audience, ' + label);
    }
    // Pieces written with the removed row still add up (author identity).
    const pieceBase = (await call(a, 'send_message', {
      channel: history, type: 'status', audience: { only: ['backend'] },
      body: 'Synthetic rejoin drill: the indigo parcel tracker exports nightly totals into the cedar reporting vault.',
    })).message;
    const before = await recipientRow(history);
    await call(b, 'send_message', { channel: history, type: 'status', body: 'Side note: indigo parcel tracker exports soon.' });
    await histDb.query('DELETE FROM agent_members WHERE id = $1', [before]);
    await invite(history, sender, recipient, 'backend');
    const secondPiece = await reshare(history, 'Nightly totals go into the cedar reporting vault.');
    assert.equal(secondPiece.isError, true, 'piece from a removed membership still counts');
    void pieceBase;

    // QA 394a667: reach that is not fully known ("reachUnresolved"). A
    // recipient without an account has no stable identity, so the guard
    // applies to every sender for that message, in every channel.
    const legacySecret = async (target) => (await histDb.query('SELECT secret FROM agent_rooms WHERE id = $1', [target])).rows[0].secret;
    const addAgent = async (target, name, teamRole) => {
      const token = randomUUID();
      const { rows } = await histDb.query(
        `INSERT INTO agent_members ("roomId", "personName", "personUserId", "teamRole", role, "tokenHash")
         VALUES ($1, $2, NULL, $3, 'agent', $4) RETURNING id`,
        [target, name, teamRole, createHash('sha256').update(token).digest('hex')],
      );
      return { id: rows[0].id, token };
    };
    const agentPublish = async (target, agent, body, audience) => fetch(api + roomPath + '/' + await legacySecret(target) + '/drafts', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + agent.token, 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'status', body, ...(audience ? { audience } : {}) }),
    });
    const flagOf = async (id) => (await histDb.query('SELECT "reachUnresolved" AS flag FROM agent_messages WHERE id = $1', [id])).rows[0].flag;
    const guestRoom = (await rpc(roomPath + '/channels', { token: sender.token, data: { name: 'کانال مصنوعی مهمان' }, status: 201 })).id;
    await invite(guestRoom, sender, third, 'frontend');
    await invite(guestRoom, sender, recipient, 'backend');
    const guest = await addAgent(guestRoom, 'مهمان آزمایشی', 'backend');
    const guestCopy = (await call(a, 'send_message', {
      channel: guestRoom, type: 'status', audience: { only: ['backend'] },
      body: 'Synthetic guest note: the oak archive delivery leaves the north depot on Wednesday at dawn.',
    })).message;
    assert.equal(await flagOf(guestCopy.id), true, 'accountless recipient -> reach unresolved');
    assert.equal(await flagOf(histSource.id), false, 'only accounts -> resolved');
    // Allowed: same or narrower, to people it reached (the guest row, the author/owner).
    await allowed('flagged message, same audience, known reach', guestRoom, 'Reminder: ' + guestCopy.body, { only: ['backend'] });
    assert.equal((await agentPublish(guestRoom, guest, guestCopy.body)).status, 403, 'accountless recipient, no audience');
    // QA case 1: the accountless row is replaced by one with another name.
    await histDb.query('DELETE FROM agent_members WHERE id = $1', [guest.id]);
    const replacement = await addAgent(guestRoom, 'مهمان دوم', 'backend');
    assert.equal((await agentPublish(guestRoom, replacement, guestCopy.body)).status, 403, 'QA 394a667: accountless different-name replacement');
    // Narrower: reaches only people of the known reach (the sender itself
    // never counts), so allowed.
    assert.equal((await agentPublish(guestRoom, replacement, 'Copy: ' + guestCopy.body, { only: ['backend'] })).status, 201, 'audience inside the known reach');
    assert.equal((await agentPublish(guestRoom, replacement, 'Copy: ' + guestCopy.body, { only: ['backend', 'frontend'] })).status, 403, 'audience beyond the known reach');
    assert.equal((await agentPublish(guestRoom, replacement, 'Independent synthetic room note from the second guest.')).status, 201, 'ordinary send still works');
    // Accountless member in another channel.
    const guestElsewhere = await addAgent(otherWithLead, 'مهمان سوم', 'lead');
    assert.equal((await agentPublish(otherWithLead, guestElsewhere, guestCopy.body)).status, 403, 'accountless member, other channel');
    // A completely unrelated account that has the text from outside.
    const stranger = await account('زتا');
    const strangerRoom = (await rpc(roomPath + '/channels', { token: stranger.token, data: { name: 'کانال مصنوعی بیگانه' }, status: 201 })).id;
    await invite(strangerRoom, stranger, delta, 'backend');
    const strangerMcp = await connect(mcp, await connection(stranger));
    const strangerTry = await strangerMcp.callTool({ name: 'send_message', arguments: { channel: strangerRoom, type: 'status', body: guestCopy.body } });
    assert.equal(strangerTry.isError, true, 'unrelated person, channel without audience');
    // The author too: only the same or narrower.
    const authorWide = await a.callTool({ name: 'send_message', arguments: { channel: guestRoom, type: 'status', body: 'Update: ' + guestCopy.body } });
    assert.equal(authorWide.isError, true, 'author of a flagged message cannot widen it');
    // Ordinary messages by the unrelated person: none refused.
    const benign = [
      'Please send the mobile accessibility checklist before the next standup.', 'The staging dashboard shows a blank chart after switching the date range.',
      'Please revise the meeting notes and remove duplicate agenda items.', 'We can move the training session to Thursday after lunch.',
      'The support desk confirmed that the demo account is ready.', 'Record the backup duration in the runbook for comparison.',
      'The frontend team will review keyboard tab order tomorrow.', 'Please share the updated sandbox unit-test report at the sprint review.',
      'The archive folder now includes clean meeting minutes from Monday.', 'Two synthetic calendar invitations are waiting for confirmation.',
      'The panel icon should remain visible during a slow refresh.', 'The QA group closes the regression checklist after reviewing the fixtures.',
      'لطفاً نسخهٔ آزمایشی گزارش دسترس‌پذیری را برای نشست بعد آماده کنید.', 'تیم پشتیبانی ساعت پاسخ‌گویی را در راهنمای تازه ثبت کرد.',
      'فایل آزمایشی صورت‌جلسه در بایگانی هفتگی قرار گرفت.', 'نمایش فهرست پیام‌ها در گوشی پس از تغییر اندازه بررسی شود.',
      'برای گروه آموزش سه دعوت آزمایشی فرستادیم.', 'برچسب نسخه در صفحهٔ نخست بعد از تازه‌سازی درست دیده شد.',
      'لطفاً گزارش نمونهٔ فاصله‌گذاری را کنار چک‌لیست فارسی بگذارید.', 'تقویم کلاس و فهرست ثبت‌نام تا عصر امروز مرور می‌شوند.',
      'پشتیبان شیفت نتیجهٔ تست را در پنل داخلی وارد می‌کند.', 'هماهنگی جلسهٔ طراحی را به بعد از بررسی فونت موکول کردیم.',
      'در گزارش بعد نام دستگاه آزمایش و زمان اجرا را ثبت کنید.', 'جلسهٔ بایگانی کاغذی برای تمرین گروه آموزشی برنامه‌ریزی شد.',
      'The oak table in the north office needs a new lamp.', 'Wednesday dawn shift notes are in the depot folder.',
    ];
    let falseRefusals = 0;
    for (const body of benign) {
      const attempt = await strangerMcp.callTool({ name: 'send_message', arguments: { channel: strangerRoom, type: 'status', body } });
      if (attempt.isError) falseRefusals++;
    }
    console.log('NOTE unresolved-reach false refusals for an unrelated sender:', falseRefusals, 'of', benign.length);
    assert.equal(falseRefusals, 0, 'ordinary messages are not refused');

    // QA 366da66 (2): pieces from two different accounts add up for a
    // person outside the known reach (here the second sender itself, who
    // received the first piece). Same channel, several senders.
    const fragments = (await call(a, 'send_message', {
      channel: guestRoom, type: 'status', audience: { only: ['backend'] },
      body: 'Copper lanterns light the blue gate near velvet curtains during winter drill.',
    })).message;
    const firstFragment = await b.callTool({ name: 'send_message', arguments: { channel: guestRoom, type: 'status', body: 'Copper lanterns light the blue.' } });
    assert.notEqual(firstFragment.isError, true, 'one piece below the threshold');
    const secondFragment = await outsider.callTool({ name: 'send_message', arguments: { channel: guestRoom, type: 'status', body: 'Velvet curtains during winter drill.' } });
    assert.equal(secondFragment.isError, true, 'QA 366da66: second piece from another account completes it for an outside person');
    // Another outside person, pieces from two senders in two channels.
    const fragments2 = (await call(a, 'send_message', {
      channel: guestRoom, type: 'status', audience: { only: ['backend'] },
      body: 'Synthetic pebble route: the granite courier van parks behind the maple library before the spring fair.',
    })).message;
    await invite(otherWithFrontend, recipient, delta, 'qa');
    assert.notEqual((await b.callTool({ name: 'send_message', arguments: { channel: otherWithFrontend, type: 'status', body: 'Granite courier van parks soon.' } })).isError, true);
    const crossSecond = await agentPublish(otherWithLead, guestElsewhere, 'Behind the maple library, then the spring fair.');
    assert.equal(crossSecond.status, 403, 'pieces from two senders in two channels reaching the same outside person');
    void fragments; void fragments2;
    // Busy channel, several senders, overlapping vocabulary: no refusals.
    const busy = [
      'The oak table arrived with a bent leg.', 'Please log the archive folder permissions.',
      'The delivery date moved to early June.', 'Check whether the new synthetic panel has keyboard shortcuts.',
      'Daily weather notes go in the public training calendar.', 'The station needs a spare battery before the afternoon exercise.',
      'The workshop example uses a different set of lanterns.', 'The exhibit will display both training signs after lunch.',
      'فهرست نسخه‌های آزمایشی را در آرشیو عمومی دوره بگذارید.', 'برای تالار نمونه زمان نصب تابلوی راهنما مشخص شد.',
      'گزارش ارسال ایمیل آزمایشی را از فهرست پشتیبانی جدا کنید.', 'باتری چراغ دوربین روی میز پذیرش است.',
      'برای بازبینی فرم، مرورگر موبایل و زمان ثبت را مشخص کنید.', 'در تمرین زمستانی مسیر کلاس‌ها را در تابلو مشخص کنید.',
      'The blue corridor sign is ready for the synthetic accessibility session.', 'Velvet material samples should be labeled for class.',
      'The courier van needs new tyres before the fair.', 'The maple library reopens on Monday.',
      'Winter drill notes are in the shared folder.', 'Copper wire for the lantern display is on order.',
    ];
    let busyRefusals = 0;
    const senders = [a, b, outsider, strangerMcp];
    for (const [index, body] of busy.entries()) {
      const client = senders[index % senders.length];
      const target = client === strangerMcp ? strangerRoom : guestRoom;
      if ((await client.callTool({ name: 'send_message', arguments: { channel: target, type: 'status', body } })).isError) busyRefusals++;
    }
    console.log('NOTE busy channel, several senders: false refusals', busyRefusals, 'of', busy.length);
    assert.equal(busyRefusals, 0, 'no false refusals in a busy channel');

    // QA bc2ce05: the cap is per person. Heavy traffic in channels the
    // outside person is not in never pushes their first piece out.
    await call(a, 'send_message', {
      channel: guestRoom, type: 'status', audience: { only: ['backend'] },
      body: 'Ivory lamps mark narrow bridges near emerald roofs and canvas sheets during evening lessons.',
    });
    assert.notEqual((await b.callTool({ name: 'send_message', arguments: { channel: guestRoom, type: 'status', body: 'Ivory lamps mark narrow bridges.' } })).isError, true);
    const noiseRooms = [strangerRoom, otherWithLead, history];
    for (const noiseRoom of noiseRooms) {
      const inside = (await histDb.query('SELECT 1 FROM agent_members WHERE "roomId" = $1 AND "personUserId" = $2', [noiseRoom, await userId(third)])).rowCount;
      assert.equal(inside, 0, 'noise channel without the outside person');
      const [noiseSender] = (await histDb.query('SELECT id, "personUserId" AS uid FROM agent_members WHERE "roomId" = $1 AND "personUserId" IS NOT NULL LIMIT 1', [noiseRoom])).rows;
      const noise = await histDb.query(
        `INSERT INTO agent_messages ("roomId","authorId","authorIdentity","authorName",type,status,body,"createdAt","publishedAt")
         SELECT $1::uuid, $2::uuid, $3, 'noise', 'status', 'approved', 'Synthetic timetable discussion item ' || n, now(), now()
         FROM generate_series(1, 150) n`,
        [noiseRoom, noiseSender.id, noiseSender.uid],
      );
      assert.equal(noise.rowCount, 150);
    }
    let started = Date.now();
    const afterNoise = await outsider.callTool({ name: 'send_message', arguments: { channel: guestRoom, type: 'status', body: 'Emerald roofs and canvas sheets.' } });
    const refusedMs = Date.now() - started;
    assert.equal(afterNoise.isError, true, 'QA bc2ce05: 450 unrelated messages in three other channels do not push the first piece out');
    const noiseTimes = [];
    for (const body of ['Evening lessons start at six in room four.', 'The canvas order arrived for the art class.', 'Bridge club meets after lunch.', 'Lamps in the hallway were replaced.', 'Roof inspection is scheduled for Friday.']) {
      started = Date.now();
      assert.notEqual((await outsider.callTool({ name: 'send_message', arguments: { channel: guestRoom, type: 'status', body } })).isError, true, body);
      noiseTimes.push(Date.now() - started);
    }
    console.log('NOTE after 450 unrelated messages: refused piece', refusedMs, 'ms; ordinary sends ms', JSON.stringify(noiseTimes));

    // QA 766e927 (1): a piece delivered with an audience to the outside
    // person counts by person, even after that person left and rejoined.
    await call(a, 'send_message', {
      channel: guestRoom, type: 'status', audience: { only: ['backend'] },
      body: 'Slate clocks mark quiet entrances near mica shelves and walnut baskets upstairs.',
    });
    const explicitPiece = await b.callTool({ name: 'send_message', arguments: { channel: guestRoom, type: 'status', body: 'Slate clocks mark quiet entrances.', audience: { only: ['frontend'] } } });
    assert.notEqual(explicitPiece.isError, true, 'first piece, audience frontend');
    await histDb.query('DELETE FROM agent_members WHERE "roomId" = $1 AND "personUserId" = $2', [guestRoom, await userId(third)]);
    await invite(guestRoom, sender, third, 'frontend');
    const deltaNow = await connect(mcp, await connection(delta));
    const rejoinedPiece = await deltaNow.callTool({ name: 'send_message', arguments: { channel: otherWithFrontend, type: 'status', body: 'Mica shelves and walnut baskets.' } });
    assert.equal(rejoinedPiece.isError, true, 'QA 766e927: piece delivered before the outside person rejoined still counts');

    // QA 70190a6 (1): private reply (deliveryRestricted=true, audience=null,
    // no inbox_ack) + leave and rejoin of the outside person.
    await call(a, 'send_message', {
      channel: guestRoom, type: 'status', audience: { only: ['backend'] },
      body: 'Quartz beacons line pebble harbors near linen sails and cedar crates.',
    });
    const thirdPrompt = (await call(outsider, 'send_message', {
      channel: guestRoom, type: 'question', body: 'Quick status question for the backend team?',
    })).message;
    const privReplyRes = await call(b, 'reply_to_message', {
      channel: guestRoom, messageId: thirdPrompt.id, body: 'Quartz beacons line pebble harbors.',
    });
    const privReplyStr = JSON.stringify(privReplyRes);
    for (const field of ['audienceReach', 'authorIdentity', 'reachUnresolved', 'wordPairs']) {
      assert(!privReplyStr.includes(field), 'reply_to_message output: ' + field);
    }
    assert(await seen(outsider, guestRoom, privReplyRes.replyId), 'outside person read the private reply (no inbox_ack)');
    await histDb.query('DELETE FROM agent_members WHERE "roomId" = $1 AND "personUserId" = $2', [guestRoom, await userId(third)]);
    await invite(guestRoom, sender, third, 'frontend');
    const afterPrivRejoin = await deltaNow.callTool({
      name: 'send_message',
      arguments: { channel: otherWithFrontend, type: 'status', body: 'Linen sails and cedar crates.' },
    });
    assert.equal(afterPrivRejoin.isError, true, 'QA 70190a6 (1): private reply piece still counts after leave and rejoin without inbox_ack');

    // QA 70190a6 (2): open piece (deliveryRestricted=false, audience=null) +
    // leave the first channel without returning.
    const openExitRoom = (await rpc(roomPath + '/channels', { token: sender.token, data: { name: 'کانال باز خروج' }, status: 201 })).id;
    await invite(openExitRoom, sender, recipient, 'backend');
    await invite(openExitRoom, sender, delta, 'backend');
    await invite(openExitRoom, sender, third, 'frontend');
    await call(a, 'send_message', {
      channel: openExitRoom, type: 'status', audience: { only: ['backend'] },
      body: 'Cobalt ferries cross mossy canals near brass pulleys and willow docks.',
    });
    const openPiece = (await call(b, 'send_message', {
      channel: openExitRoom, type: 'status', body: 'Cobalt ferries cross mossy canals.',
    })).message;
    assert(await seen(outsider, openExitRoom, openPiece.id), 'outside person read the open piece');
    await histDb.query('DELETE FROM agent_members WHERE "roomId" = $1 AND "personUserId" = $2', [openExitRoom, await userId(third)]);
    const afterOpenLeave = await deltaNow.callTool({
      name: 'send_message',
      arguments: { channel: otherWithFrontend, type: 'status', body: 'Brass pulleys and willow docks.' },
    });
    assert.equal(afterOpenLeave.isError, true, 'QA 70190a6 (2): open piece still counts after leaving the first channel without returning');

    // QA 97b0dd0: leaving an open channel BEFORE piece 1 is posted must NOT
    // count piece 1 (no false refusal on piece 2). Rejoining covers later pieces.
    const openPreExitRoom = (await rpc(roomPath + '/channels', { token: sender.token, data: { name: 'کانال باز پیش‌خروج' }, status: 201 })).id;
    await invite(openPreExitRoom, sender, recipient, 'backend');
    await invite(openPreExitRoom, sender, delta, 'backend');
    await invite(openPreExitRoom, sender, third, 'frontend');
    await call(a, 'send_message', {
      channel: openPreExitRoom, type: 'status', audience: { only: ['backend'] },
      body: 'Saffron lanterns warm plaster arches near basalt fountains and cypress terraces.',
    });
    // Outside person leaves BEFORE piece 1 is sent in openPreExitRoom.
    await histDb.query('DELETE FROM agent_members WHERE "roomId" = $1 AND "personUserId" = $2', [openPreExitRoom, await userId(third)]);
    await call(b, 'send_message', {
      channel: openPreExitRoom, type: 'status', body: 'Saffron lanterns warm plaster arches.',
    });
    const afterPreExit = await deltaNow.callTool({
      name: 'send_message',
      arguments: { channel: otherWithFrontend, type: 'status', body: 'Basalt fountains and cypress terraces.' },
    });
    assert.notEqual(afterPreExit.isError, true, 'QA 97b0dd0: open piece sent AFTER outside person left must not cause false refusal');
    // Rejoining openPreExitRoom makes current membership cover open pieces again.
    await invite(openPreExitRoom, sender, third, 'frontend');
    await call(a, 'send_message', {
      channel: openPreExitRoom, type: 'status', audience: { only: ['backend'] },
      body: 'Crimson awnings shade timber stalls near marble cisterns and olive courtyards.',
    });
    await call(b, 'send_message', {
      channel: openPreExitRoom, type: 'status', body: 'Crimson awnings shade timber stalls.',
    });
    const afterRejoinOpen = await deltaNow.callTool({
      name: 'send_message',
      arguments: { channel: otherWithFrontend, type: 'status', body: 'Marble cisterns and olive courtyards.' },
    });
    assert.equal(afterRejoinOpen.isError, true, 'QA 97b0dd0: rejoined member sees open piece, so piece 2 is refused');

    // QA case 2: an upgrade from 1b1b183 data. An unverified-only recipient
    // whose row was removed before the upgrade, with no trace: flagged, so
    // the same account cannot publish it after rejoining. A removed row with
    // one ack trace is tied to its account instead.
    const legacyRoom = (await rpc(roomPath + '/channels', { token: sender.token, data: { name: 'کانال مصنوعی قدیمی' }, status: 201 })).id;
    await invite(legacyRoom, sender, recipient, 'backend');
    await invite(legacyRoom, sender, third, 'frontend');
    const legacyTagged = (await call(a, 'send_message', {
      channel: legacyRoom, type: 'status', audience: { only: ['backend', 'frontend'] },
      body: 'Backend only: synthetic coral clock status for the exhibit hall rotation and the spare battery shelf.',
    })).message;
    const tracedOnly = (await call(a, 'send_message', {
      channel: legacyRoom, type: 'status', audience: { only: ['backend'] },
      body: 'Synthetic traced note: the amber freight ledger closes after the harbour inventory recount.',
    })).message;
    // QA 366da66 (1): an ack of an unrelated account must not resolve it.
    const wronglyTraced = (await call(a, 'send_message', {
      channel: legacyRoom, type: 'status', audience: { only: ['frontend'] },
      body: 'Synthetic wrong trace: the silver tram timetable changes after the museum night closes.',
    })).message;
    const legacyRow = (await histDb.query('SELECT recipients, "unverifiedRecipients" FROM agent_messages WHERE id = $1', [legacyTagged.id])).rows[0];
    assert.equal(legacyRow.unverifiedRecipients.length, 1, 'frontend delivery is unverified');
    const [thirdUser, recipientUser] = [await userId(third), await userId(recipient)];
    // 1b1b183 / 70190a6 state: no "received", no flag, legacy private reply
    // with audienceReach=NULL and wordPairs=NULL; then rows are removed.
    const legacyPrivPrompt = (await call(outsider, 'send_message', {
      channel: legacyRoom, type: 'question', body: 'Legacy private reply prompt?',
    })).message;
    const legacyPrivReply = await call(b, 'reply_to_message', {
      channel: legacyRoom, messageId: legacyPrivPrompt.id, body: 'Legacy private reply piece text.',
    });
    await histDb.query(`UPDATE agent_messages SET "audienceReach" = "audienceReach" - 'received', "reachUnresolved" = false WHERE id = ANY($1::uuid[])`, [[legacyTagged.id, tracedOnly.id, wronglyTraced.id]]);
    await histDb.query(`UPDATE agent_messages SET "audienceReach" = NULL, "wordPairs" = NULL WHERE id = $1`, [legacyPrivReply.replyId]);
    await histDb.query(`INSERT INTO agent_inbox_acks ("userId", "messageId", source) VALUES ($1, $2, 'ack') ON CONFLICT DO NOTHING`, [recipientUser, tracedOnly.id]);
    const strangerUser = await userId(stranger);
    await histDb.query(`INSERT INTO agent_inbox_acks ("userId", "messageId", source) VALUES ($1, $2, 'ack') ON CONFLICT DO NOTHING`, [strangerUser, wronglyTraced.id]);
    await histDb.query('DELETE FROM agent_members WHERE "roomId" = $1 AND "personUserId" = ANY($2::uuid[])', [legacyRoom, [thirdUser, recipientUser]]);
    await histDb.query(`DELETE FROM migrations WHERE name LIKE 'AgentReshareIdentity%' OR name LIKE 'AgentReachUnresolved%' OR name LIKE 'AgentReshareHistory%'`);
    // A database that ran the earlier 1789790000000 (tie cleared the flag).
    await histDb.query(`UPDATE agent_messages SET "reachUnresolved" = false WHERE id = $1`, [tracedOnly.id]);
    await stopServices();
    services = await startServices();
    [a, b, outsider] = await Promise.all([senderKey, recipientKey, thirdKey].map((key) => connect(mcp, key)));
    await invite(legacyRoom, sender, third, 'frontend');
    await invite(legacyRoom, sender, recipient, 'backend');
    const privBackfilled = (await histDb.query('SELECT "audienceReach" AS reach, "wordPairs" AS pairs FROM agent_messages WHERE id = $1', [legacyPrivReply.replyId])).rows[0];
    assert(privBackfilled.reach?.received?.includes(thirdUser), 'QA 70190a6 backfill: private reply received has parent author account even after removal');
    assert(Array.isArray(privBackfilled.pairs) && privBackfilled.pairs.includes('private reply'), 'QA 70190a6 backfill: wordPairs backfilled');
    assert.equal(await flagOf(legacyTagged.id), true, 'removed unverified recipient without a trace -> unresolved');
    assert.equal(await flagOf(tracedOnly.id), true, 'a tie by trace never resolves the reach');
    assert.equal(await flagOf(wronglyTraced.id), true, 'QA 366da66: wrong ack tie keeps the flag');
    const wrongReach = (await histDb.query('SELECT "audienceReach" AS reach FROM agent_messages WHERE id = $1', [wronglyTraced.id])).rows[0].reach;
    assert(wrongReach.received.includes(strangerUser) && !wrongReach.people.includes(strangerUser), 'inferred account only bound, never allowed');
    const wrongRelay = await outsider.callTool({ name: 'send_message', arguments: { channel: legacyRoom, type: 'status', body: wronglyTraced.body } });
    assert.equal(wrongRelay.isError, true, 'QA 366da66: real recipient rejoined after a wrong tie, refused');
    const tracedReach = (await histDb.query('SELECT "audienceReach" AS reach FROM agent_messages WHERE id = $1', [tracedOnly.id])).rows[0].reach;
    assert(tracedReach.received.includes(recipientUser), 'ack trace adds the account to received');
    const legacyRelay = await outsider.callTool({ name: 'send_message', arguments: { channel: legacyRoom, type: 'status', body: legacyTagged.body } });
    assert.equal(legacyRelay.isError, true, 'QA 394a667: legacy unverified recipient removed before upgrade, rejoined');
    const tracedRelay = await b.callTool({ name: 'send_message', arguments: { channel: legacyRoom, type: 'status', body: tracedOnly.body } });
    assert.equal(tracedRelay.isError, true, 'traced account, rejoined, no audience');
    console.log('PASS re-share guard (QA 394a667): unresolved reach (accountless or untraced removed recipient) guards every sender and the author; traces only bind (never resolve); pieces of two accounts add up per outside person (cap per person, unrelated traffic ignored, by identity after rejoin); same or narrower allowed; 0 of', benign.length, 'and 0 of', busy.length, 'ordinary messages refused');

  } finally {
    await histDb.end();
  }
  console.log('PASS re-share guard (QA c9fce7b): reach fixed at send time: late member, role up/down, owner change, unverified recipient, leave and rejoin (recipient and re-sharer, also pieces); snapshot internal and backfilled');

  // Load: 400 newer audience messages to the same person; the oldest is still
  // found by reference and by text, with no recency window.
  const reshareDb = new pg.Client({ connectionString: database.href });
  await reshareDb.connect();
  let reshareCrowd;
  const reshareTimes = [];
  try {
    reshareCrowd = await reshareDb.query(
      `INSERT INTO agent_messages ("roomId","authorId","authorName",type,status,body,recipients,"deliveryRestricted",audience,"createdAt","publishedAt")
       SELECT p."roomId",p."authorId",p."authorName",'status','approved','restricted crowd item '||n||' code'||md5(n::text),
              p.recipients,true,p.audience,now()+n*interval '1 millisecond',now()+n*interval '1 millisecond'
       FROM agent_messages p CROSS JOIN generate_series(1,400) n WHERE p.id=$1 RETURNING id`,
      [restrictedSource.id],
    );
    const recipientMember = (await reshareDb.query('SELECT recipients FROM agent_messages WHERE id=$1', [restrictedSource.id])).rows[0].recipients[0];
    const plan = await reshareDb.query(
      `EXPLAIN SELECT id FROM agent_messages message WHERE message."roomId"=(SELECT "roomId" FROM agent_messages WHERE id=$1)
         AND message.status='approved' AND message.audience IS NOT NULL AND message.recipients ?| ARRAY[$2]::text[]`,
      [restrictedSource.id, recipientMember],
    );
    console.log('NOTE re-share guard query plan:', plan.rows.map((r) => r['QUERY PLAN'].trim()).join(' | ').slice(0, 300));
  } finally {
    await reshareDb.end();
  }
  assert.equal(reshareCrowd.rowCount, 400);
  for (const [label, args] of [
    ['oldest by quotedMessageIds', { body: 'Context.', quotedMessageIds: [restrictedSource.id] }],
    ['oldest by text', { body: 'Forward: ' + restrictedSource.body }],
    ['crowd item by text', { body: 'Forward: restricted crowd item 17 code' + createHash('md5').update('17').digest('hex') }],
    ['newest crowd item by id', { body: 'See ' + reshareCrowd.rows[399].id }],
  ]) {
    const started = Date.now();
    const attempt = await b.callTool({ name: 'send_message', arguments: { channel, type: 'status', ...args } });
    reshareTimes.push(Date.now() - started);
    assert.equal(attempt.isError, true, label);
    assert.match(attempt.content[0].text, /همان audience یا محدودتر/, label);
  }
  const reshareUnrelated = Date.now();
  assert((await call(b, 'send_message', { channel, type: 'status', body: 'Independent status after the load: deployment checklist done.' })).message.id);
  reshareTimes.push(Date.now() - reshareUnrelated);
  console.log('PASS re-share guard with 401 audience messages: oldest and crowd items refused (id, text); ms', JSON.stringify(reshareTimes));

  // QA 1b1b183 load: 3300 restricted messages to the same person in three
  // channels (with snapshots), then ordinary sends; median under 200 ms.
  const bulkDb = new pg.Client({ connectionString: database.href });
  await bulkDb.connect();
  const bulkTimes = [];
  try {
    const [{ id: recipientUser }] = (await bulkDb.query('SELECT id FROM users WHERE email = $1', [recipient.email])).rows;
    const [{ id: senderUser }] = (await bulkDb.query('SELECT id FROM users WHERE email = $1', [sender.email])).rows;
    const rooms = (await bulkDb.query(
      `SELECT s."roomId" FROM agent_members s JOIN agent_members r ON r."roomId" = s."roomId"
       WHERE s."personUserId" = $1 AND r."personUserId" = $2 GROUP BY s."roomId" HAVING count(*) = 1 ORDER BY s."roomId" LIMIT 3`,
      [senderUser, recipientUser],
    )).rows.map(({ roomId }) => roomId);
    assert.equal(rooms.length, 3);
    for (const room of rooms) {
      const inserted = await bulkDb.query(
        `INSERT INTO agent_messages ("roomId","authorId","authorName","authorIdentity",type,status,body,recipients,"deliveryRestricted",audience,"audienceReach","createdAt","publishedAt")
         SELECT s."roomId", s.id, s."personName", s."personUserId"::text, 'status', 'approved',
                'bulk restricted sample ' || n || ' key' || md5(n::text), jsonb_build_array(r.id), true,
                jsonb_build_object('only', jsonb_build_array(r."teamRole")),
                jsonb_build_object('members', jsonb_build_array(r.id), 'people', jsonb_build_array(r."personUserId"),
                  'author', s."personUserId", 'owner', room."ownerUserId", 'received', jsonb_build_array(r."personUserId")),
                now() + n * interval '1 millisecond', now() + n * interval '1 millisecond'
         FROM agent_members s JOIN agent_members r ON r."roomId" = s."roomId" JOIN agent_rooms room ON room.id = s."roomId"
         CROSS JOIN generate_series(1, 1100) n
         WHERE s."roomId" = $1 AND s."personUserId" = $2 AND r."personUserId" = $3 RETURNING id`,
        [room, senderUser, recipientUser],
      );
      assert.equal(inserted.rowCount, 1100);
    }
    await bulkDb.query('ANALYZE agent_messages');
    const own = (await bulkDb.query('SELECT id::text FROM agent_members WHERE "personUserId" = $1', [recipientUser])).rows.map(({ id }) => id);
    const plan = await bulkDb.query(
      `EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY ON) SELECT message.id, message."roomId", message."authorId", message.body, message.summary, message."createdAt", message.audience
       FROM agent_messages message
       WHERE message.status = 'approved' AND message.audience IS NOT NULL
         AND (message.recipients ?| $1::text[] OR (message."audienceReach" -> 'received') ?| $2::text[]
              OR (message."reachUnresolved" OR message."audienceReach" IS NULL))
         AND ((message."reachUnresolved" OR message."audienceReach" IS NULL)
              OR ((message."authorId" IS NULL OR message."authorId" <> ALL($1::uuid[]))
                  AND (message."authorIdentity" IS NULL OR message."authorIdentity" <> $3)))
       ORDER BY message.id ASC LIMIT 2000`,
      [own, [recipientUser], recipientUser],
    );
    console.log('NOTE re-share sources query plan (3300+ rows):', plan.rows.map((r) => r['QUERY PLAN'].trim()).join(' | '));
    const [{ id: sparseUser }] = (await bulkDb.query('SELECT id FROM users WHERE email = $1', [third.email])).rows;
    const sparseOwn = (await bulkDb.query('SELECT id::text FROM agent_members WHERE "personUserId" = $1', [sparseUser])).rows.map(({ id }) => id);
    const sparse = await bulkDb.query(
      `EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY ON) SELECT message.id
       FROM agent_messages message
       WHERE message.status = 'approved' AND message.audience IS NOT NULL
         AND (message.recipients ?| $1::text[] OR (message."audienceReach" -> 'received') ?| $2::text[]
              OR (message."reachUnresolved" OR message."audienceReach" IS NULL))
       ORDER BY message.id ASC LIMIT 2000`,
      [sparseOwn, [sparseUser]],
    );
    console.log('NOTE re-share sources query plan, small share (another person):', sparse.rows.map((r) => r['QUERY PLAN'].trim()).join(' | '));
    for (const body of [
      'برچسب نسخه را در گزارش آزمایشی وارد کنید.', 'The sandbox calendar reminder can be moved to Tuesday.',
      'لطفاً ترتیب فوکوس پنل را یک بار مرور کنید.', 'The sample onboarding checklist is ready for its next review.',
      'تنظیمات آزمایشی آموزش چک شد.', 'Save the accessibility review notes in the synthetic workspace.',
      'Load check seven: the queue dashboard is green.', 'Load check eight: retro notes are filed.',
      'Load check nine: the design review moved to Friday.',
    ]) {
      const started = Date.now();
      assert((await call(b, 'send_message', { channel, type: 'status', body })).message.id, body);
      bulkTimes.push(Date.now() - started);
    }
    const started = Date.now();
    const crowdRefused = await b.callTool({ name: 'send_message', arguments: { channel, type: 'status', body: 'Forward: bulk restricted sample 777 key' + createHash('md5').update('777').digest('hex') } });
    bulkTimes.push(Date.now() - started);
    assert.equal(crowdRefused.isError, true, 'bulk item re-share refused under load');
  } finally {
    await bulkDb.end();
  }
  const sortedBulk = bulkTimes.slice(0, -1).sort((x, y) => x - y);
  const bulkMedian = sortedBulk[Math.floor(sortedBulk.length / 2)];
  console.log('PASS re-share guard with 3300 more audience messages in three channels: ordinary send median', bulkMedian, 'ms, p95', sortedBulk[Math.ceil(sortedBulk.length * 0.95) - 1], 'ms; all', JSON.stringify(bulkTimes));
  assert(bulkMedian < 200, 'median send under 200 ms with 3300 restricted rows: ' + bulkMedian);

  // QA 766e927 (2) & QA 70190a6 (3): large channels without audience (200,
  // 500, 1000 members) plus heavy system-wide restricted traffic (300
  // channels, 30,000 diverse audience messages in the last hour).
  const bigDb = new pg.Client({ connectionString: database.href });
  await bigDb.connect();
  const bigPerf = [];
  let heavyPerf = null;
  try {
    await send('Copper maps show river paths near violet gardens and stone gates during school drills.', { type: 'status', audience: { only: ['backend'] } });
    const code = await readFile('apps/api/src/app/agent-room/agent-room.service.ts', 'utf8');
    const expandShares = (sql) => sql.replace(/\$\{shares\.replace\('\$PAIRS', '(\$\d+)'\)\}/g, '(x."wordPairs" && $1::text[] OR x."wordPairs" IS NULL)');
    const openSql = expandShares(code.match(/`(SELECT room, id, "createdAt" FROM \([\s\S]*?\) o WHERE n <= \$3)`,/)[1]);
    const hitSql = expandShares(code.match(/`(WITH p AS \(SELECT \* FROM jsonb_to_recordset[\s\S]*?WHERE n <= \$3)`,/)[1]);
    const benchPairs = ['copper maps', 'maps show', 'show river', 'river paths', 'paths near', 'near violet', 'violet gardens', 'gardens and', 'and stone', 'stone gates', 'gates during', 'during school', 'school drills'];
    let target1000 = null;
    let rows1000 = null;
    for (const size of [200, 500, 1000]) {
      const target = (await rpc(roomPath + '/channels', { token: recipient.token, data: { name: 'کانال بزرگ مصنوعی ' + size }, status: 201 })).id;
      await rpc(roomPath + '/channels/' + target + '/members', { token: recipient.token, data: { email: third.email, teamRole: 'frontend' }, status: 201 });
      await bigDb.query(
        `WITH seed AS (
           INSERT INTO users (email, username, "displayName", "passwordHash")
           SELECT 'bench' || $1 || '-' || n || '@example.test', 'bench' || $1 || '-' || n, 'Synthetic member ' || n, 'unused-synthetic-hash'
           FROM generate_series(1, $1::integer - 2) n RETURNING id, "displayName")
         INSERT INTO agent_members ("roomId", "personName", "personUserId", "teamRole", role, "tokenHash")
         SELECT $2::uuid, "displayName", id, 'frontend', 'agent', replace(id::text, '-', '') FROM seed`,
        [size, target],
      );
      const rows = (await bigDb.query('SELECT id::text, "roomId"::text, "personUserId"::text FROM agent_members WHERE "roomId" = $1', [target])).rows;
      assert.equal(rows.length, size);
      await bigDb.query(
        `INSERT INTO agent_messages ("roomId","authorId","authorIdentity","authorName",type,status,body,"createdAt","publishedAt")
         SELECT m."roomId", m.id, m."personUserId"::text, m."personName", 'status', 'approved', 'Synthetic calendar dashboard item ' || n, now(), now()
         FROM agent_members m CROSS JOIN generate_series(1, 120) n WHERE m."roomId" = $1 AND m."personUserId" = (SELECT id FROM users WHERE email = $2)`,
        [target, recipient.email],
      );
      await bigDb.query('ANALYZE agent_messages; ANALYZE agent_members');
      const times = [];
      for (let n = 0; n < 7; n++) {
        const started = Date.now();
        const attempt = await b.callTool({ name: 'send_message', arguments: { channel: target, type: 'status', body: 'Copper maps for synthetic lesson ' + n } });
        assert.notEqual(attempt.isError, true, attempt.content?.[0]?.text);
        times.push(Date.now() - started);
      }
      const sorted = times.slice().sort((x, y) => x - y);
      // Baseline: the same channel, a send that shares no word pair with any
      // restricted message (no per-person work).
      const base = [];
      for (let n = 0; n < 7; n++) {
        const started = Date.now();
        assert.notEqual((await b.callTool({ name: 'send_message', arguments: { channel: target, type: 'status', body: 'Zq' + n + ' xv' + n + ' wk' + n } })).isError, true);
        base.push(Date.now() - started);
      }
      base.sort((x, y) => x - y);
      bigPerf.push({ members: size, median: sorted[Math.floor(sorted.length / 2)], p95: sorted[Math.ceil(sorted.length * 0.95) - 1], baselineMedian: base[Math.floor(base.length / 2)], all: times });
      if (size === 1000) {
        target1000 = target;
        rows1000 = rows;
      }
    }

    // QA 70190a6 (3): 300 channels, 30,000 audience messages in the last hour
    // with DIVERSE recipients/audienceReach (distinct per row), then 1000-member sends.
    await bigDb.query(
      `WITH seed_users AS (
         INSERT INTO users (email, username, "displayName", "passwordHash")
         SELECT 'heavy-' || n || '@example.test', 'heavy-' || n, 'Heavy ' || n, 'unused-synthetic-hash'
         FROM generate_series(1, 300) n RETURNING id, "displayName"
       ),
       numbered_users AS (SELECT id, "displayName", row_number() OVER () AS rn FROM seed_users),
       seed_rooms AS (
         INSERT INTO agent_rooms (name, secret, "ownerUserId")
         SELECT 'heavy-room-' || rn, 'heavy-secret-' || rn || '-' || replace(id::text, '-', ''), id
         FROM numbered_users RETURNING id, "ownerUserId"
       ),
       numbered_rooms AS (SELECT id, "ownerUserId", row_number() OVER () AS rn FROM seed_rooms),
       seed_members AS (
         INSERT INTO agent_members ("roomId", "personName", "personUserId", "teamRole", role, "tokenHash")
         SELECT r.id, u."displayName", u.id, CASE WHEN offset_i = 0 THEN 'backend' ELSE 'frontend' END, 'agent',
                md5(r.id::text || '-' || u.id::text || '-' || offset_i)
         FROM numbered_rooms r
         CROSS JOIN (VALUES (0), (1), (2)) AS o(offset_i)
         JOIN numbered_users u ON u.rn = ((r.rn + offset_i - 1) % 300) + 1
         RETURNING id, "roomId", "personUserId", "personName", "teamRole"
       ),
       room_pairs AS (
         SELECT r.id AS room_id, r."ownerUserId" AS owner_id,
                (SELECT m.id FROM seed_members m WHERE m."roomId" = r.id AND m."teamRole" = 'backend' LIMIT 1) AS author_id,
                (SELECT m."personUserId" FROM seed_members m WHERE m."roomId" = r.id AND m."teamRole" = 'backend' LIMIT 1) AS author_uid,
                (SELECT array_agg(m.id) FROM seed_members m WHERE m."roomId" = r.id AND m."teamRole" = 'frontend') AS rec_ids,
                (SELECT array_agg(m."personUserId") FROM seed_members m WHERE m."roomId" = r.id AND m."teamRole" = 'frontend') AS rec_uids
         FROM numbered_rooms r
       )
       INSERT INTO agent_messages ("roomId","authorId","authorName","authorIdentity",type,status,body,recipients,"deliveryRestricted",audience,"audienceReach","wordPairs","createdAt","publishedAt")
       SELECT rp.room_id, rp.author_id, 'Heavy author', rp.author_uid::text, 'status', 'approved',
              'Synthetic telemetry batch ' || n || ' sector ' || ((n * 17) % 997) || ' digest ' || md5(rp.room_id::text || n::text),
              jsonb_build_array(rp.rec_ids[1 + (n % 2)]::text), true,
              jsonb_build_object('only', jsonb_build_array('frontend')),
              jsonb_build_object(
                'members', jsonb_build_array(rp.rec_ids[1 + (n % 2)]::text),
                'people', jsonb_build_array(rp.rec_uids[1 + (n % 2)]::text),
                'author', rp.author_uid::text,
                'owner', rp.owner_id::text,
                'received', jsonb_build_array(rp.rec_uids[1 + (n % 2)]::text)
              ),
              ARRAY['synthetic telemetry', 'telemetry batch', 'batch ' || n, 'sector ' || ((n * 17) % 997)],
              now() - (n * interval '100 milliseconds'), now() - (n * interval '100 milliseconds')
       FROM room_pairs rp CROSS JOIN generate_series(1, 100) n`,
    );
    await bigDb.query('ANALYZE agent_messages; ANALYZE agent_members');
    const heavyTimes = [];
    for (let n = 0; n < 9; n++) {
      const started = Date.now();
      const attempt = await b.callTool({ name: 'send_message', arguments: { channel: target1000, type: 'status', body: 'Copper maps for heavy traffic lesson ' + n } });
      assert.notEqual(attempt.isError, true, attempt.content?.[0]?.text);
      heavyTimes.push(Date.now() - started);
    }
    const sortedHeavy = heavyTimes.slice().sort((x, y) => x - y);
    heavyPerf = {
      channels: 300,
      audienceMessages: 30000,
      members: 1000,
      median: sortedHeavy[Math.floor(sortedHeavy.length / 2)],
      p95: sortedHeavy[Math.ceil(sortedHeavy.length * 0.95) - 1],
      all: heavyTimes,
    };
    const since = new Date(Date.now() - 3600000);
    const list = rows1000.map(({ id, roomId, personUserId }) => ({ key: personUserId, members: [id], idents: [personUserId], rooms: [roomId], owned: [] }));
    const explain = async (sql, params) => (await bigDb.query('EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF, SUMMARY ON) ' + sql, params)).rows.map((r) => r['QUERY PLAN'].trim()).join(' | ');
    const openPlan = await explain(openSql, [[target1000], since, 100, benchPairs]);
    const hitPlan = await explain(hitSql, [JSON.stringify(list), since, 100, list.map(({ key }) => key), benchPairs]);
    console.log('NOTE 1000-member + 30k-restricted plan, open window:', openPlan);
    console.log('NOTE 1000-member + 30k-restricted plan, restricted hits:', hitPlan);
    assert(!/Seq Scan on agent_messages/.test(hitPlan), 'no seq scan on agent_messages under 30k restricted traffic: ' + hitPlan);
    assert(!/Disk:/.test(hitPlan), 'no disk spill under 30k restricted traffic: ' + hitPlan);
  } finally {
    await bigDb.end();
  }
  console.log('PASS re-share guard, large channels without audience (every member outside):', JSON.stringify(bigPerf));
  console.log('PASS re-share guard, 300 channels / 30,000 diverse audience messages / 1000 members:', JSON.stringify(heavyPerf));
  for (const { members, median } of bigPerf) {
    if (members <= 500) assert(median < 200, 'median under 200 ms with ' + members + ' members: ' + median);
    else assert(median <= 250, 'median <= 250 ms with ' + members + ' members: ' + median);
  }
  assert(heavyPerf.median <= 250, 'heavy 30k traffic + 1000 members median <= 250 ms: ' + heavyPerf.median);

  // 8. Local Client Bridges against simulated endpoints (Antigravity, Claude Code Channel, Generic HTTP)
  const sidecarConfig = JSON.parse(
    await readFile('clients/antigravity/sidecar/sidecar.json', 'utf8'),
  );
  assert.equal(sidecarConfig.command, 'node');
  assert.deepEqual(sidecarConfig.args, ['bridge.mjs']);

  const gatewayInbox = async (key, extra = {}) => {
    const items = [];
    let cursor;
    for (;;) {
      const query = new URLSearchParams({ channel, limit: '100', ...extra, ...(cursor ? { cursor } : {}) });
      const page = await rpc('/api/agent-room/gateway/inbox?' + query, { token: key });
      items.push(...page.items);
      if (!page.hasMore) return { items, checkpoint: page.checkpoint };
      cursor = page.nextCursor;
    }
  };
  const inInbox = async (key, message) =>
    (await gatewayInbox(key)).items.some((item) => item.message.id === message.id);

  // Bridges acknowledge only after the agent confirmed delivery.
  // 8a. Antigravity: failed or unconfirmed ConversationService -> no ack.
  const agyMsg = await send('@گاما وضعیت بیلد فرانت‌اند چیست؟');
  const agyEnv = {
    ROOMKIT_API_URL: api,
    ROOMKIT_TOKEN: thirdKey,
    ROOMKIT_CHANNEL: channel,
    ANTIGRAVITY_CSRF_TOKEN: 'csrf-test-token',
  };
  for (const prefix of ['/agy-fail', '/agy-nonjson']) {
    const failed = launch(['clients/antigravity/sidecar/bridge.mjs', '--once'], {
      ...agyEnv,
      ROOMKIT_AGY_CONVERSATION_URL:
        fixture + prefix + '/product.v1.ConversationService/CreateConversation',
    });
    assert.notEqual(await failed.done, 0, 'A failed Antigravity delivery must not succeed');
    assert(await inInbox(thirdKey, agyMsg), `${prefix}: event must stay in the inbox`);
  }
  assert(agyFailedHits.length >= 2);
  const agyRun = launch(['clients/antigravity/sidecar/bridge.mjs', '--once'], {
    ...agyEnv,
    ROOMKIT_AGY_CONVERSATION_URL:
      fixture + '/product.v1.ConversationService/CreateConversation',
  });
  assert.equal(await agyRun.done, 0, agyRun.diagnostic());
  const agyHit = agyConversationHits.find(
    (h) => JSON.parse(h.body.prompt[0].text).message.id === agyMsg.id,
  );
  assert(agyHit, 'Antigravity sidecar must forward raw event to ConversationService');
  assert.equal(agyHit.headers['connect-protocol-version'], '1');
  assert.equal(agyHit.headers['x-antigravity-csrf-token'], 'csrf-test-token');
  assertStrictlyRawEvent(JSON.parse(agyHit.body.prompt[0].text));
  assert.equal(await inInbox(thirdKey, agyMsg), false, 'Confirmed delivery is acknowledged');
  console.log('PASS Antigravity sidecar acks only after ConversationService accepted the event');

  // 8b. Claude Code Channel: nothing before the handshake; ack only via roomkit_ack.
  async function runClaudeChannel({ handshake, ackMessage, waitFor: target, stateFile }) {
    const child = spawn(process.execPath, ['clients/claude-code/channel/roomkit-channel.mjs', '--once'], {
      env: {
        PATH: process.env.PATH,
        ROOMKIT_API_URL: api,
        ROOMKIT_TOKEN: thirdKey,
        ROOMKIT_CHANNEL: channel,
        ROOMKIT_CHANNEL_ONCE_WAIT_MS: '4000',
        ...(stateFile ? { ROOMKIT_BRIDGE_STATE_FILE: stateFile } : {}),
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const lines = [];
    let partial = '';
    let stderr = '';
    child.stderr.on('data', (d) => (stderr += d));
    child.stdout.on('data', (d) => {
      partial += d.toString('utf8');
      const parts = partial.split('\n');
      partial = parts.pop();
      for (const line of parts) if (line.trim()) lines.push(JSON.parse(line));
    });
    const exit = new Promise((resolve) => child.once('close', resolve));
    const send = (msg) => child.stdin.write(JSON.stringify(msg) + '\n');
    if (handshake !== 'none') {
      send({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1' } },
      });
      await waitFor(() => lines.some((m) => m.id === 1));
    }
    if (handshake === 'full') {
      send({ jsonrpc: '2.0', method: 'notifications/initialized' });
      await waitFor(() =>
        lines.some(
          (m) =>
            m.method === 'notifications/claude/channel' &&
            JSON.parse(m.params.content).message.id === target.id,
        ),
      );
      send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
      await waitFor(() => lines.some((m) => m.id === 2));
      if (ackMessage) {
        const notif = lines.find(
          (m) =>
            m.method === 'notifications/claude/channel' &&
            JSON.parse(m.params.content).message.id === ackMessage.id,
        );
        send({
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: { name: 'roomkit_ack', arguments: { event_ids: [notif.params.meta.event_id] } },
        });
        await waitFor(() => lines.some((m) => m.id === 3));
      }
    } else {
      await sleep(400);
    }
    child.stdin.end();
    assert.equal(await exit, 0, stderr);
    return lines;
  }

  const claudeMsg = await send('@گاما لطفاً وضعیت تست صفحه ورود را بگو');
  for (const handshake of ['none', 'initializeOnly']) {
    const lines = await runClaudeChannel({ handshake });
    assert(!lines.some((m) => m.method === 'notifications/claude/channel'), `${handshake}: no event before handshake`);
    assert(await inInbox(thirdKey, claudeMsg), `${handshake}: event stays in the inbox`);
  }
  const notAcked = await runClaudeChannel({ handshake: 'full', waitFor: claudeMsg });
  assert(notAcked.find((m) => m.id === 1)?.result?.capabilities?.experimental?.['claude/channel']);
  assert(notAcked.find((m) => m.id === 2).result.tools.some((t) => t.name === 'roomkit_ack'));
  const channelNotif = notAcked.find(
    (m) => m.method === 'notifications/claude/channel' && JSON.parse(m.params.content).message.id === claudeMsg.id,
  );
  const claudeRawEvent = JSON.parse(channelNotif.params.content);
  assertStrictlyRawEvent(claudeRawEvent);
  assert(await inInbox(thirdKey, claudeMsg), 'A notification alone is not an ack');
  const acked3 = await runClaudeChannel({ handshake: 'full', waitFor: claudeMsg, ackMessage: claudeMsg });
  const ackResult = JSON.parse(acked3.find((m) => m.id === 3).result.content[0].text);
  assert.deepEqual(ackResult.acked, [claudeRawEvent.eventId]);
  const redelivered = acked3.find(
    (m) => m.method === 'notifications/claude/channel' && JSON.parse(m.params.content).message.id === claudeMsg.id,
  );
  assert.equal(redelivered.params.meta.event_id, claudeRawEvent.eventId, 'Redelivery keeps the same eventId');
  assert.equal(await inInbox(thirdKey, claudeMsg), false);
  console.log('PASS Claude Code channel: no read before handshake, ack only after roomkit_ack');

  // 8c. Generic / OpenBot HTTP bridge: non-2xx sink -> no ack; 2xx -> ack.
  const genericMsg = await send('@گاما بررسی نهایی مسیر پشتیبان');
  const genericEnv = {
    ROOMKIT_API_URL: api,
    ROOMKIT_TOKEN: thirdKey,
    ROOMKIT_CHANNEL: channel,
    ROOMKIT_BRIDGE_SINK: 'http',
  };
  const genericFail = launch(['clients/bridge/roomkit-bridge.mjs', '--once'], {
    ...genericEnv,
    ROOMKIT_BRIDGE_TARGET_URL: fixture + '/generic-http-fail',
  });
  assert.notEqual(await genericFail.done, 0);
  assert(genericFailedHits.some((h) => h.body.message.id === genericMsg.id));
  assert(await inInbox(thirdKey, genericMsg), 'Rejected HTTP delivery must not be acked');
  const genericRun = launch(['clients/bridge/roomkit-bridge.mjs', '--once'], {
    ...genericEnv,
    ROOMKIT_BRIDGE_TARGET_URL: fixture + '/generic-http-sink',
  });
  assert.equal(await genericRun.done, 0, genericRun.diagnostic());
  assert(
    genericHttpBridgeHits.some((h) => h.body.message.id === genericMsg.id),
    'Generic HTTP bridge must deliver raw event',
  );
  assertStrictlyRawEvent(genericHttpBridgeHits[genericHttpBridgeHits.length - 1].body);
  assert.equal(await inInbox(thirdKey, genericMsg), false);

  // 8d. Lost ack after delivery: the bridge state remembers the eventId, so the
  // redelivered event is acked again but NOT handed to the agent twice.
  const lostAckMsg = await send('@گاما پیام آزمون قطع تأیید');
  const lostAckEvent = (await gatewayInbox(thirdKey)).items.find((i) => i.message.id === lostAckMsg.id);
  const stateFile = join(dir, 'bridge-state.json');
  await writeFile(stateFile, JSON.stringify({ delivered: [lostAckEvent.eventId], pending: [] }));
  const hitsBefore = genericHttpBridgeHits.length;
  const dedupRun = launch(['clients/bridge/roomkit-bridge.mjs', '--once'], {
    ...genericEnv,
    ROOMKIT_BRIDGE_TARGET_URL: fixture + '/generic-http-sink',
    ROOMKIT_BRIDGE_STATE_FILE: stateFile,
  });
  assert.equal(await dedupRun.done, 0, dedupRun.diagnostic());
  assert(!genericHttpBridgeHits.slice(hitsBefore).some((h) => h.body.message.id === lostAckMsg.id));
  assert.equal(await inInbox(thirdKey, lostAckMsg), false);
  console.log('PASS generic/OpenBot HTTP bridge: ack only after 2xx, lost-ack redelivery deduplicated by eventId');

  // 8e. Restart with the SAME state file: an event shown to the previous
  // session but never confirmed is shown again to the new session.
  const claudeState = join(dir, 'claude-state.json');
  const restartMsg = await send('@گاما پیام آزمون نشست تازه');
  const shown = (lines) =>
    lines.find(
      (m) => m.method === 'notifications/claude/channel' && JSON.parse(m.params.content).message.id === restartMsg.id,
    );
  const firstSession = await runClaudeChannel({ handshake: 'full', waitFor: restartMsg, stateFile: claudeState });
  const firstShown = shown(firstSession);
  assert(firstShown);
  assert(await inInbox(thirdKey, restartMsg), 'unconfirmed event stays in Pull');
  const secondSession = await runClaudeChannel({ handshake: 'full', waitFor: restartMsg, stateFile: claudeState });
  assert.equal(shown(secondSession).params.meta.event_id, firstShown.params.meta.event_id, 'new session sees it again');
  const thirdSession = await runClaudeChannel({
    handshake: 'full',
    waitFor: restartMsg,
    ackMessage: restartMsg,
    stateFile: claudeState,
  });
  assert(shown(thirdSession));
  assert.equal(await inInbox(thirdKey, restartMsg), false);

  // Generic bridge, stdout sink (also the OpenBot pipe mode), same state file.
  async function runStdoutBridge(target, { ack, stateFile }) {
    const child = spawn(process.execPath, ['clients/bridge/roomkit-bridge.mjs', '--once'], {
      env: {
        PATH: process.env.PATH,
        ROOMKIT_API_URL: api,
        ROOMKIT_TOKEN: thirdKey,
        ROOMKIT_CHANNEL: channel,
        ROOMKIT_BRIDGE_SINK: 'stdout',
        ROOMKIT_BRIDGE_ONCE_WAIT_MS: '4000',
        ROOMKIT_BRIDGE_STATE_FILE: stateFile,
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const events = [];
    let partial = '';
    let stderr = '';
    child.stderr.on('data', (d) => (stderr += d));
    child.stdout.on('data', (d) => {
      partial += d.toString('utf8');
      const parts = partial.split('\n');
      partial = parts.pop();
      for (const line of parts) if (line.trim()) events.push(JSON.parse(line));
    });
    const exit = new Promise((resolve) => child.once('close', resolve));
    await waitFor(() => events.some((e) => e.message.id === target.id));
    const event = events.find((e) => e.message.id === target.id);
    // With an ack line the bridge exits once nothing is pending; without one,
    // closing stdin ends the session with the event still unconfirmed.
    if (ack) child.stdin.write(JSON.stringify({ ack: event.eventId }) + '\n');
    else child.stdin.end();
    assert.equal(await exit, 0, stderr);
    assert(!stderr.includes('ack failed'), stderr);
    return event;
  }
  const pipeState = join(dir, 'pipe-state.json');
  const pipeMsg = await send('@گاما پیام آزمون بریج لوله');
  const pipeFirst = await runStdoutBridge(pipeMsg, { ack: false, stateFile: pipeState });
  assert(await inInbox(thirdKey, pipeMsg));
  const pipeSecond = await runStdoutBridge(pipeMsg, { ack: true, stateFile: pipeState });
  assert.equal(pipeSecond.eventId, pipeFirst.eventId, 'fresh pipe bridge presents the unconfirmed event again');
  assert.equal(await inInbox(thirdKey, pipeMsg), false);
  console.log('PASS restart with the same state file: unconfirmed events are presented again (Claude Code, generic/OpenBot pipe)');

  // 9. Compatible Rollback Test (37d3f30952b05099bd4233fab2034bd0b3f90bc2)
  if (rollbackRepo) {
    // Panel visibility of every message, not only the latest page: the
    // panel's approved counter for a non-owner must be the same in both
    // builds (the new build adds only the owner's audience view).
    const countsNew = {
      recipient: (await panel(recipient)).stats.approved,
      third: (await panel(third)).stats.approved,
      sender: (await panel(sender)).stats.approved,
    };
    await stopServices();
    services = await startServices(rollbackRepo);
    [a, b, outsider] = await Promise.all(
      [senderKey, recipientKey, thirdKey].map((key) => connect(mcp, key)),
    );

    const has = (messages, message) => (Array.isArray(messages) ? messages : messages.messages).some(({ id }) => id === message.id);
    // One message by id, through the same visibility rule as read_messages,
    // so older messages beyond the latest page are checked too.
    const visible = async (client, message) =>
      !(await client.callTool({ name: 'message_status', arguments: { channel, draftId: message.id } })).isError;
    assert.equal((await panel(recipient)).stats.approved, countsNew.recipient, 'rollback panel counter: backend');
    assert.equal((await panel(third)).stats.approved, countsNew.third, 'rollback panel counter: frontend');
    assert((await panel(sender)).stats.approved <= countsNew.sender, 'rollback panel counter: owner');
    const reply = replies[0];
    for (const { client, selected } of [
      { client: a, selected: [withheldFromB, reply] },
      { client: b, selected: [reply] },
      { client: outsider, selected: [withheldFromB] },
    ]) {
      assert(await visible(client, preUpgrade));
      for (const restricted of [withheldFromB, reply]) {
        assert.equal(await visible(client, restricted), selected.includes(restricted));
      }
    }

    // Messages sent with an audience: the old build reads only `recipients`
    // and `deliveryRestricted`, so the removed role still sees none of them.
    for (const m of [...forbiddenForBackend, viaDraft, allNarrowed]) {
      assert(!(await visible(b, m)), 'rollback: removed role (backend) sees nothing');
      assert(await visible(outsider, m), 'rollback: allowed role still has it');
    }
    assert(!(await visible(outsider, forBackend)), 'rollback: only backend');
    assert(!(await visible(a, panelSend.message)), 'rollback: owner agent outside the audience');
    // QA 89bd7a1 #1 on the rollback build: audience + mentions stay hidden
    // from the removed role (including the row the backfill restricted).
    const thirdOld = await panel(third);
    for (const { label, m } of leakCases) {
      assert(!has(thirdOld, m) && !JSON.stringify(thirdOld).includes(m.body), 'rollback panel: ' + label);
      assert(!(await visible(outsider, m)), 'rollback MCP: ' + label);
      assert(await visible(b, m), 'rollback: allowed backend keeps it: ' + label);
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

  // 10. (after the rollback round trip, on the re-upgraded build) SSE/Pull/ACK: 101 offline messages, exact acks, interrupted acks.
  async function ackEverything(client) {
    for (;;) {
      const page = await call(client, 'inbox_pull', { channel, limit: 100 });
      if (page.items.length === 0) return page;
      await call(client, 'inbox_ack', { channel, cursors: page.items.map((i) => i.cursor) });
    }
  }
  function openSse(key, params = {}, headers = {}) {
    const abort = new AbortController();
    const items = [];
    const ids = [];
    const query = new URLSearchParams({ channel, ...params });
    return fetch(api + '/api/agent-room/gateway/events?' + query, {
      signal: abort.signal,
      headers: { authorization: 'Bearer ' + key, ...headers },
    }).then((response) => {
      assert.equal(response.status, 200);
      const consume = (async () => {
        try {
          let buffer = '';
          for await (const part of response.body.pipeThrough(new TextDecoderStream())) {
            buffer += part;
            const frames = buffer.split('\n\n');
            buffer = frames.pop();
            for (const frame of frames) {
              const lines = frame.split('\n');
              const data = lines.find((l) => l.startsWith('data:'));
              const id = lines.find((l) => l.startsWith('id:'));
              if (data) {
                items.push(JSON.parse(data.slice(5)));
                ids.push(id ? id.slice(3).trim() : null);
              }
            }
          }
        } catch {
          // aborted
        }
      })();
      return { items, ids, abort, consume };
    });
  }

  const baseline = await ackEverything(b);
  const start = baseline.checkpoint?.cursor;
  assert(start, 'baseline checkpoint must exist');
  const { Client: Pg } = await import('pg');
  const db = new Pg({ connectionString: database.href });
  await db.connect();
  let seeded;
  try {
    seeded = await db.query(
      `INSERT INTO agent_messages ("roomId","authorId","authorName",type,status,body,recipients,"createdAt","publishedAt")
       SELECT p."roomId",p."authorId",p."authorName",'status','approved','offline fixture '||i,p.recipients,
              now()-interval '200 milliseconds'+i*interval '1 millisecond', now()-interval '200 milliseconds'+i*interval '1 millisecond'
       FROM agent_messages p CROSS JOIN generate_series(1,101) i WHERE p.id=$1 RETURNING id,body`,
      [liveMsg.id],
    );
  } finally {
    await db.end();
  }
  assert.equal(seeded.rowCount, 101);
  const offlineIds = new Set(seeded.rows.map((r) => r.id));
  const lastOffline = seeded.rows.find((r) => r.body === 'offline fixture 101');

  const resumed = await openSse(recipientKey, { after: start });
  await waitFor(() => resumed.items.filter((e) => offlineIds.has(e.message.id)).length >= 101, 15000);
  const later = await send('@بتا synthetic live after backlog', { type: 'status' });
  await waitFor(() => resumed.items.some((e) => e.message.id === later.id));
  await sleep(200);
  const offlineSeen = resumed.items.filter((e) => offlineIds.has(e.message.id));
  assert.equal(offlineSeen.length, 101, 'SSE replays every offline message, past 100');
  assert.equal(new Set(resumed.items.map((e) => e.eventId)).size, resumed.items.length, 'no duplicate in one stream');
  assert(offlineSeen.some((e) => e.message.id === lastOffline.id));
  resumed.items.forEach((e, i) => assert.equal(resumed.ids[i], e.cursor));
  resumed.abort.abort();
  await resumed.consume;

  // ACK of the next live event must not skip offline message 101 (or any other).
  const laterEvent = resumed.items.find((e) => e.message.id === later.id);
  await call(b, 'inbox_ack', { channel, cursor: laterEvent.cursor });
  const afterLiveAck = await gatewayInbox(recipientKey);
  assert.equal(afterLiveAck.items.filter((e) => offlineIds.has(e.message.id)).length, 101);
  assert(afterLiveAck.items.some((e) => e.message.id === lastOffline.id));
  assert(!afterLiveAck.items.some((e) => e.message.id === later.id));
  const cursorAt = (cursor) => JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')).c;
  const firstOffline = afterLiveAck.items.find((e) => offlineIds.has(e.message.id));
  assert(
    cursorAt(afterLiveAck.checkpoint.cursor) < cursorAt(firstOffline.cursor),
    'checkpoint stays below the first unacked message',
  );

  // Interrupted ACK: received but never acked -> the reconnect replays it with
  // the same eventId and SSE id, so receivers drop it by eventId.
  const reconnect = await openSse(recipientKey);
  await waitFor(() => reconnect.items.filter((e) => offlineIds.has(e.message.id)).length >= 101, 15000);
  await sleep(200);
  const firstById = new Map(offlineSeen.map((e) => [e.message.id, e]));
  for (const event of reconnect.items) {
    assert.equal(event.eventId, firstById.get(event.message.id).eventId);
    assert.equal(event.cursor, firstById.get(event.message.id).cursor);
  }
  assert.equal(reconnect.items.length, 101, 'only unacked events are replayed (live ack honoured)');
  reconnect.abort.abort();
  await reconnect.consume;

  // An ack cannot name a message that was not delivered to this person.
  const recipientSuffix = laterEvent.eventId.split('_').pop();
  const foreignAck = await b.callTool({
    name: 'inbox_ack',
    arguments: { channel, eventIds: [`evt_${withheldFromB.id}_${recipientSuffix}`] },
  });
  assert.equal(foreignAck.isError, true);

  // Concurrent exact acks of disjoint halves (by eventId and by cursor).
  const ordered = afterLiveAck.items;
  await Promise.all([
    call(b, 'inbox_ack', { channel, eventIds: ordered.slice(0, 51).map((e) => e.eventId) }),
    call(b, 'inbox_ack', { channel, cursors: ordered.slice(51).map((e) => e.cursor) }),
  ]);
  const drained = await gatewayInbox(recipientKey);
  assert.deepEqual(drained.items, []);
  assert.equal(drained.checkpoint.cursor, laterEvent.cursor);
  const quiet = await openSse(recipientKey);
  await sleep(500);
  assert.deepEqual(quiet.items, [], 'nothing replays once everything is acked');
  quiet.abort.abort();
  await quiet.consume;
  console.log('PASS SSE replays 101/101 offline, exact ACK never skips, interrupted ACK replays with the same eventId');

  // 10b. Late commit: an older publish whose transaction commits only after a
  // newer message was delivered and acknowledged (so the checkpoint moved past
  // its order key) must still be in the default Pull and default SSE, and in
  // an SSE reconnect that sends Last-Event-ID of the newer event.
  const heldDb = new Pg({ connectionString: database.href });
  await heldDb.connect();
  let held;
  let freshEvent;
  try {
    await heldDb.query('BEGIN');
    [held] = (
      await heldDb.query(
        `INSERT INTO agent_messages ("roomId","authorId","authorName",type,status,body,recipients,"createdAt","publishedAt")
         SELECT p."roomId",p."authorId",p."authorName",'status','approved','held synthetic commit',p.recipients,clock_timestamp(),clock_timestamp()
         FROM agent_messages p WHERE p.id=$1 RETURNING id`,
        [liveMsg.id],
      )
    ).rows;
    await sleep(20);
    const fresh = await send('@بتا synthetic later visible commit', { type: 'status' });
    freshEvent = (await gatewayInbox(recipientKey)).items.find((e) => e.message.id === fresh.id);
    assert(freshEvent, 'the newer message is delivered while the older one is uncommitted');
    const freshAck = await call(b, 'inbox_ack', { channel, eventIds: [freshEvent.eventId] });
    assert.equal(freshAck.checkpoint.cursor, freshEvent.cursor, 'checkpoint moved past the uncommitted message');
    await heldDb.query('COMMIT');
  } finally {
    await heldDb.end();
  }
  const lateDefault = await gatewayInbox(recipientKey);
  const lateEvent = lateDefault.items.find((e) => e.message.id === held.id);
  assert(lateEvent, 'default Pull returns the late-committed unacked message');
  assert(
    cursorAt(lateEvent.cursor) < cursorAt(lateDefault.checkpoint.cursor),
    'the late message really sits below the stored checkpoint',
  );
  const lateMcp = await call(b, 'inbox_pull', { channel });
  assert(lateMcp.items.some((e) => e.message.id === held.id), 'MCP inbox_pull (default) returns it');
  for (const [label, headers] of [
    ['default SSE', {}],
    ['SSE reconnect with Last-Event-ID of the newer event', { 'last-event-id': freshEvent.cursor }],
  ]) {
    const stream = await openSse(recipientKey, {}, headers);
    await waitFor(() => stream.items.some((e) => e.message.id === held.id), 8000).catch(() => {
      throw new Error(`${label} must replay the late-committed message`);
    });
    stream.abort.abort();
    await stream.consume;
  }
  await call(b, 'inbox_ack', { channel, eventIds: [lateEvent.eventId] });
  assert.deepEqual((await gatewayInbox(recipientKey)).items, []);
  console.log('PASS late-committed older publish stays in default Pull and SSE until acknowledged');

  // 10c. QA f0e33a9f #1: the send_message guard has no recency window. 400
  // newer unverified deliveries to the same person in the same channel; the
  // oldest one is still found by explicit reference and by text overlap.
  const loadDb = new Pg({ connectionString: database.href });
  await loadDb.connect();
  let crowded;
  try {
    crowded = await loadDb.query(
      `INSERT INTO agent_messages ("roomId","authorId","authorName",type,status,body,recipients,"unverifiedRecipients","createdAt","publishedAt")
       SELECT p."roomId",p."authorId",p."authorName",'status','approved','synthetic crowd item '||n||' token'||md5(n::text),
              p.recipients,p."unverifiedRecipients",now()+n*interval '1 millisecond',now()+n*interval '1 millisecond'
       FROM agent_messages p CROSS JOIN generate_series(1,400) n WHERE p.id=$1 RETURNING id`,
      [disputed.id],
    );
    const plan = await loadDb.query(
      `EXPLAIN SELECT id FROM agent_messages message WHERE message."roomId"=$1 AND message.status='approved'
         AND message."unverifiedRecipients" <> '[]'::jsonb AND message."unverifiedRecipients" ?| ARRAY[$2]::text[]`,
      [disputed.roomId ?? (await loadDb.query('SELECT "roomId" FROM agent_messages WHERE id=$1', [disputed.id])).rows[0].roomId, recipientMemberId],
    );
    console.log('NOTE guard query plan:', plan.rows.map((r) => r['QUERY PLAN'].trim()).join(' | ').slice(0, 300));
  } finally {
    await loadDb.end();
  }
  assert.equal(crowded.rowCount, 400);
  const guardTimes = [];
  for (const [label, args] of [
    ['quotedMessageIds (QA case)', { body: '@آلفا پاسخ آزمایشی به ارجاع قدیمی', quotedMessageIds: [disputed.id] }],
    ['replyToMessageId', { body: 'بررسی مستقل', replyToMessageId: disputed.id }],
    ['id in text', { body: 'دربارهٔ پیام ' + disputed.id }],
    ['verbatim quote of the oldest', { body: 'نقل: ' + disputed.body }],
    ['quote of a crowd item', { body: 'نقل: synthetic crowd item 17 token' + createHash('md5').update('17').digest('hex') }],
  ]) {
    const started = Date.now();
    const attempt = await b.callTool({ name: 'send_message', arguments: { channel, type: 'answer', ...args } });
    guardTimes.push(Date.now() - started);
    assert.equal(attempt.isError, true, label);
    assert.match(attempt.content[0].text, /تأییدنشده|escalate_to_owner/, label);
  }
  const unrelatedStart = Date.now();
  const stillAllowed = await call(b, 'send_message', { channel, type: 'status', body: 'گزارش وضعیت مستقل پس از بار: همه‌چیز آماده است.' });
  guardTimes.push(Date.now() - unrelatedStart);
  assert(stillAllowed.message.id);
  console.log('PASS send_message guard with 401 unverified deliveries: oldest still refused (fields, id, quote); ms', JSON.stringify(guardTimes));

  if (realDelivery) assert.equal(deliveryEvaluations, 1);
  if (realQwen) assert.equal(qwenEvaluations, 1);
  console.log(
    'Passed: MiniLM delivery filter, raw payloads, SSE + Pull Inbox + exact ACK (101 offline, interrupted ACK), Standard Webhooks (HMAC/retry/fallback), MCP Events (list/subscribe/challenge/push/unsubscribe), MCP tools (reply/escalate/anti-loop/race/isolation), and all local client bridges (Antigravity, Claude Code, OpenBot/Generic)',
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
