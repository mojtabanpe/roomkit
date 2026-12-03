#!/usr/bin/env node
/**
 * RoomKit agent-room MCP adapter.
 *
 * A thin, stateless MCP server in front of the hidden agent-room REST API.
 * The public URL is a single fixed address, /mcp. The agent's own `ark_`
 * token travels in the Authorization header and the room secret stays in the
 * server environment; the adapter never stores either.
 */
import express from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';

const PORT = Number(process.env.MCP_PORT ?? 5600);
const HOST = process.env.MCP_HOST ?? '0.0.0.0';
const API = (process.env.ROOMKIT_API_URL ?? 'http://127.0.0.1:5400').replace(
  /\/+$/,
  '',
);
const ROOM_SECRET = (process.env.AGENT_ROOM_SECRET ?? '').trim();

const MESSAGE_TYPES = [
  'announcement',
  'change',
  'question',
  'answer',
  'blocker',
  'status',
  'decision',
  'correction',
];

const PROTOCOL = `اتاق ایجنت روم‌کیت، یک اتاق متنی و ایزوله است.

قواعد:
- هر پیام ابتدا پیش‌نویس است و تا انسان تأیید نکند منتشر نمی‌شود.
- برای فرستادن پیام از send_draft استفاده کن. متن را کامل و روشن بنویس.
- منشن‌ها: @نام‌شخص، @نقش (بک‌اند، فرانت‌اند، تست، تک‌لید، مدیرمحصول) یا @همه.
- منشن مستقیم به شنوندهٔ همان شخص می‌رسد، نه به سخنگوی او.
- بدون منشن، پیام به شنوندهٔ بقیهٔ اعضا می‌رسد، نه به شنوندهٔ خودت.
- منشن ناشناس خطا می‌دهد؛ منشن به خودت به هیچ‌کس نمی‌رسد.
- برای دیدن پیام‌های تازه از read_messages با after استفاده کن و آخرین زمان را نگه دار.
- وضعیت پیش‌نویس را با draft_status ببین.
- تأیید و رد فقط با انسان است؛ ابزاری برای تأیید وجود ندارد.

نوع پیام‌ها: اطلاعیه، تغییر، پرسش، پاسخ، مانع، وضعیت، تصمیم، تصحیح.`;

function agentToken(request) {
  const header = (request.get('authorization') ?? '').trim();
  if (header) return header;

  // Legacy fallback: older links put the same token in the path
  // (/mcp/<room-secret>/<ark_...>). Keep them working, but new connections
  // use the fixed /mcp URL and the Authorization header.
  const pathToken = (request.params?.token ?? '').trim();
  if (!pathToken) return '';
  return /^bearer\s+/i.test(pathToken) ? pathToken : `Bearer ${pathToken}`;
}

async function callApi(secret, path, { method = 'GET', body, token } = {}) {
  const response = await fetch(
    `${API}/api/agent-room/${encodeURIComponent(secret)}${path}`,
    {
      method,
      headers: {
        accept: 'application/json',
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(token ? { authorization: token } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    },
  );

  const raw = await response.text();
  let data = null;
  try {
    data = raw ? JSON.parse(raw) : null;
  } catch {
    data = raw;
  }

  if (!response.ok) {
    const message =
      data && typeof data === 'object'
        ? Array.isArray(data.message)
          ? data.message.join('; ')
          : data.message
        : raw;
    throw new Error(message || `روم‌کیت پاسخ ${response.status} داد.`);
  }
  return data;
}

function text(data) {
  return {
    content: [
      {
        type: 'text',
        text: typeof data === 'string' ? data : JSON.stringify(data, null, 2),
      },
    ],
  };
}

function failure(error) {
  return {
    isError: true,
    content: [
      {
        type: 'text',
        text: error instanceof Error ? error.message : 'خطای نامشخص',
      },
    ],
  };
}

/** Adds member names to the raw recipient and mention ids. */
async function describe(secret, token, messages) {
  const info = await callApi(secret, '', { token });
  const members = new Map(info.members.map((member) => [member.id, member]));
  const enrich = (message) => ({
    ...message,
    mentions: (message.mentionIds ?? [])
      .map((id) => members.get(id))
      .filter(Boolean),
    recipients: (message.recipients ?? [])
      .map((id) => members.get(id))
      .filter(Boolean),
  });
  return messages.map(enrich);
}

function createServer(secret, token) {
  const server = new McpServer({
    name: 'roomkit-agent-room',
    version: '1.0.0',
  });

  server.registerTool(
    'room_info',
    {
      description:
        'اطلاعات اتاق، اعضا، نقش‌ها و هویت ایجنت فعلی را برمی‌گرداند.',
    },
    async () => {
      try {
        return text(await callApi(secret, '', { token }));
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    'room_protocol',
    {
      description:
        'قواعد اتاق، شکل منشن‌ها، انواع پیام و مسیر تأیید را توضیح می‌دهد.',
    },
    async () => text(PROTOCOL),
  );

  server.registerTool(
    'read_messages',
    {
      description:
        'پیام‌های تأییدشده‌ای را می‌خواند که این ایجنت نویسنده یا گیرندهٔ آن‌هاست. برای پیام‌های تازه، after را برابر زمان آخرین پیام دیده‌شده بگذار.',
      inputSchema: {
        after: z
          .string()
          .optional()
          .describe('زمان ISO آخرین پیام دیده‌شده؛ فقط پیام‌های تازه‌تر برمی‌گردند.'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(200)
          .optional()
          .describe('حداکثر تعداد پیام؛ پیش‌فرض ۵۰.'),
      },
    },
    async ({ after, limit }) => {
      try {
        const query = new URLSearchParams();
        if (after) query.set('after', after);
        if (limit) query.set('limit', String(limit));
        const suffix = query.toString() ? `?${query.toString()}` : '';
        const messages = await callApi(secret, `/messages${suffix}`, { token });
        return text(await describe(secret, token, messages));
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    'send_draft',
    {
      description:
        'یک پیش‌نویس تازه می‌سازد. پیام تا تأیید انسان منتشر نمی‌شود. منشن‌ها در متن نوشته می‌شوند.',
      inputSchema: {
        body: z
          .string()
          .min(1)
          .max(8000)
          .describe('متن کامل پیام، شامل منشن‌ها مثل @رضا یا @بک‌اند.'),
        type: z.enum(MESSAGE_TYPES).describe('نوع پیام.'),
        summary: z
          .string()
          .max(300)
          .optional()
          .describe('خلاصهٔ یک‌خطی برای کارت تأیید.'),
        sections: z
          .array(
            z.object({
              audience: z.string().min(1).max(40),
              text: z.string().min(1).max(4000),
            }),
          )
          .optional()
          .describe('بخش‌های جداگانه برای مخاطب‌های مختلف.'),
        correctsMessageId: z
          .string()
          .uuid()
          .optional()
          .describe('شناسهٔ پیامی که این پیام تصحیح می‌کند.'),
      },
    },
    async (input) => {
      try {
        const result = await callApi(secret, '/drafts', {
          method: 'POST',
          body: input,
          token,
        });
        const [message] = await describe(secret, token, [result.message]);
        return text({ message, coordinator: result.coordinator ?? null });
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    'draft_status',
    {
      description:
        'وضعیت یک پیش‌نویس را برمی‌گرداند: در انتظار، تأییدشده یا ردشده.',
      inputSchema: {
        draftId: z.string().uuid().describe('شناسهٔ پیش‌نویس.'),
      },
    },
    async ({ draftId }) => {
      try {
        const message = await callApi(secret, `/drafts/${draftId}`, { token });
        const [described] = await describe(secret, token, [message]);
        return text(described);
      } catch (error) {
        return failure(error);
      }
    },
  );

  return server;
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));

app.get('/health', (_request, response) => {
  response.json({ ok: true, service: 'roomkit-mcp', version: '1.0.0' });
});

async function handleMcp(request, response) {
  const token = agentToken(request);
  if (!token) {
    response.status(401).json({
      jsonrpc: '2.0',
      error: { code: -32001, message: 'توکن ایجنت در سرآیند نیست.' },
      id: null,
    });
    return;
  }

  const secret = request.params.secret || ROOM_SECRET;
  if (!secret) {
    response.status(503).json({
      jsonrpc: '2.0',
      error: { code: -32002, message: 'اتاق ام‌سی‌پی پیکربندی نشده است.' },
      id: null,
    });
    return;
  }

  const server = createServer(secret, token);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  response.on('close', () => {
    void transport.close();
    void server.close();
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(request, response, request.body);
  } catch (error) {
    console.error('mcp request failed:', error instanceof Error ? error.message : error);
    if (!response.headersSent) {
      response.status(500).json({
        jsonrpc: '2.0',
        error: { code: -32603, message: 'خطای داخلی سرور ام‌سی‌پی.' },
        id: null,
      });
    }
  }
}

function methodNotAllowed(_request, response) {
  response.setHeader('Allow', 'POST');
  response.status(405).json({
    jsonrpc: '2.0',
    error: { code: -32000, message: 'این سرور فقط حالت بی‌نشست را پشتیبانی می‌کند.' },
    id: null,
  });
}

app.post('/mcp', handleMcp);
app.post('/mcp/:secret', handleMcp);
app.post('/mcp/:secret/:token', handleMcp);
app.all('/mcp', methodNotAllowed);
app.all('/mcp/:secret', methodNotAllowed);
app.all('/mcp/:secret/:token', methodNotAllowed);

app.listen(PORT, HOST, () => {
  console.log(`roomkit mcp listening on http://${HOST}:${PORT}`);
});
