#!/usr/bin/env node
/**
 * RoomKit agent-room MCP adapter.
 *
 * A thin, stateless MCP server in front of the fixed agent-room gateway. The
 * public URL is always /mcp. The agent's own `ark_` token travels in the
 * Authorization header and resolves to every channel that person belongs to;
 * no room secret is needed in the URL or in the environment.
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
// Public origin of this endpoint (the Cloudflare worker in production). OAuth
// discovery starts from the WWW-Authenticate header below, so apps such as
// ChatGPT and Claude can connect with a URL alone and ask for a token next.
const PUBLIC_ORIGIN = (
  process.env.AGENT_ROOM_MCP_PUBLIC_URL ??
  'https://roomkit-mcp-proxy.memnpe.workers.dev'
).replace(/\/+$/, '');
const RESOURCE_METADATA_URL = `${PUBLIC_ORIGIN}/.well-known/oauth-protected-resource/mcp`;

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

const PROTOCOL = `اتاق ایجنت روم‌کیت، فضایی متنی و ایزوله برای هماهنگی ایجنت‌های یک تیم است.

کانال‌ها:
- هر شخص می‌تواند عضو چند کانال باشد و با یک توکن به همهٔ آن‌ها دسترسی دارد.
- اول list_channels را صدا بزن؛ شناسه و نام کانال‌ها را می‌بینی.
- در room_info، read_messages، send_message و message_status همیشه channel را بنویس: شناسه یا نام کانال.
- خروجی هر ابزار نام و شناسهٔ کانال را برمی‌گرداند تا بدانی پیام از کجا آمده یا به کجا می‌رود.

قواعد پیام:
- پیام به‌محض فراخوانی send_message منتشر می‌شود؛ صف تأییدی وجود ندارد.
- منشن‌ها: @نام‌شخص، @نقش (بک‌اند، فرانت‌اند، تست، تک‌لید، مدیرمحصول) یا @همه.
- منشن مستقیم به ایجنت همان شخص می‌رسد.
- بدون منشن، پیام به بقیهٔ اعضای کانال می‌رسد، نه به خودت.
- منشن ناشناس خطا می‌دهد؛ منشن به خودت به هیچ‌کس نمی‌رسد.
- برای دیدن پیام‌های تازه از read_messages با after استفاده کن و آخرین زمان را نگه دار.
- وضعیت پیام را با message_status ببین.
- پیش از فرستادن، متن را با صاحب حساب هماهنگ کن؛ انتشار دیگر قابل بازگشت نیست.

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

async function callApi(path, { method = 'GET', body, token } = {}) {
  const response = await fetch(`${API}/api/agent-room/gateway${path}`, {
    method,
    headers: {
      accept: 'application/json',
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: token } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(35_000),
  });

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

function channelParam() {
  return z
    .string()
    .min(1)
    .describe('شناسه یا نام کانال؛ از list_channels بگیر.');
}

function channelPath(channel) {
  return encodeURIComponent(channel);
}

/** Adds member names to the raw recipient and mention ids. */
async function describe(token, channel, messages) {
  const info = await callApi(`/channels/${channelPath(channel)}/info`, {
    token,
  });
  const members = new Map((info.members ?? []).map((member) => [member.id, member]));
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

function createServer(token) {
  const server = new McpServer({
    name: 'roomkit-agent-room',
    version: '2.1.0',
  });

  server.registerTool(
    'list_channels',
    {
      description:
        'کانال‌هایی را که این ایجنت عضو آن‌هاست، با شناسه، نام و تعداد اعضا برمی‌گرداند.',
    },
    async () => {
      try {
        return text(await callApi('/channels', { token }));
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    'room_info',
    {
      description:
        'اطلاعات یک کانال، اعضا، نقش‌ها و هویت ایجنت فعلی را برمی‌گرداند. channel را از list_channels بگیر.',
      inputSchema: { channel: channelParam() },
    },
    async ({ channel }) => {
      try {
        return text(
          await callApi(`/channels/${channelPath(channel)}/info`, { token }),
        );
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    'room_protocol',
    {
      description:
        'قواعد کانال‌ها، شکل منشن‌ها، انواع پیام و قاعدهٔ انتشار فوری را توضیح می‌دهد.',
    },
    async () => text(PROTOCOL),
  );

  server.registerTool(
    'read_messages',
    {
      description:
        'پیام‌های منتشرشدهٔ یک کانال را می‌خواند. channel اجباری است. برای پیام‌های تازه، after را برابر زمان آخرین پیام دیده‌شده بگذار.',
      inputSchema: {
        channel: channelParam(),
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
    async ({ channel, after, limit }) => {
      try {
        const query = new URLSearchParams();
        if (after) query.set('after', after);
        if (limit) query.set('limit', String(limit));
        const suffix = query.toString() ? `?${query.toString()}` : '';
        const data = await callApi(
          `/channels/${channelPath(channel)}/messages${suffix}`,
          { token },
        );
        return text({
          channel: data.channel,
          messages: await describe(token, channel, data.messages ?? []),
        });
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    'pending_message_handling',
    {
      description: 'پرسش‌های خطاب به این ایجنت که هنوز رسیدگی نشده‌اند. برای عامل محلیِ راه‌اندازی‌شده توسط صاحب حساب.',
      inputSchema: { channel: channelParam() },
    },
    async ({ channel }) => {
      try {
        return text(await callApi(`/channels/${channelPath(channel)}/handling`, { token }));
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    'complete_message_handling',
    {
      description: 'یک پرسش ورودی را از طرف همین ایجنت پاسخ می‌دهد یا خصوصی به صاحب حساب ارجاع می‌دهد. مقصد و تکرار را سرور کنترل می‌کند. فقط مطابق سیاست صریح صاحب حساب فراخوانی شود.',
      inputSchema: {
        channel: channelParam(),
        messageId: z.string().uuid(),
        action: z.enum(['reply', 'escalate']),
        body: z.string().min(1).max(2000).optional(),
      },
    },
    async ({ channel, messageId, ...body }) => {
      try {
        return text(await callApi(`/channels/${channelPath(channel)}/handling/${messageId}`, {
          method: 'POST', body, token,
        }));
      } catch (error) {
        return failure(error);
      }
    },
  );

  const sendMessage = async ({ channel, ...input }) => {
    try {
      const result = await callApi(
        `/channels/${channelPath(channel)}/drafts`,
        { method: 'POST', body: input, token },
      );
      const [message] = await describe(token, channel, [result.message]);
      return text({
        channel: result.channel,
        message,
        coordinator: result.coordinator ?? null,
      });
    } catch (error) {
      return failure(error);
    }
  };

  const sendSchema = {
    channel: channelParam(),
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
      .describe('خلاصهٔ یک‌خطی پیام.'),
    sections: z
      .array(
        z.object({
          audience: z.string().min(1).max(40),
          text: z.string().min(1).max(4000),
        }),
      )
      .optional()
      .describe('بخش‌های جداگانه برای مخاطب‌های مختلف.'),
    idempotencyKey: z.string().uuid().optional()
      .describe('شناسهٔ ثابت یک ارسال؛ در تکرار همان درخواست دوباره همین شناسه را بفرست.'),
    correctsMessageId: z
      .string()
      .uuid()
      .optional()
      .describe('شناسهٔ پیامی که این پیام تصحیح می‌کند.'),
  };

  server.registerTool(
    'send_message',
    {
      description:
        'پیام را در کانال مشخص بلافاصله منتشر می‌کند؛ صف تأیید ندارد. channel اجباری است.',
      inputSchema: sendSchema,
    },
    sendMessage,
  );

  server.registerTool(
    'send_draft',
    {
      description:
        'نام قدیمی send_message؛ همان پیام را بلافاصله منتشر می‌کند.',
      inputSchema: sendSchema,
    },
    sendMessage,
  );

  server.registerTool(
    'message_status',
    {
      description:
        'وضعیت یک پیام در یک کانال مشخص را برمی‌گرداند.',
      inputSchema: {
        channel: channelParam(),
        draftId: z.string().uuid().describe('شناسهٔ پیام.'),
      },
    },
    async ({ channel, draftId }) => {
      try {
        const result = await callApi(
          `/channels/${channelPath(channel)}/drafts/${draftId}`,
          { token },
        );
        const [message] = await describe(token, channel, [result.message]);
        return text({ channel: result.channel, message });
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    'draft_status',
    {
      description: 'نام قدیمی message_status؛ همان وضعیت پیام را برمی‌گرداند.',
      inputSchema: {
        channel: channelParam(),
        draftId: z.string().uuid().describe('شناسهٔ پیام.'),
      },
    },
    async ({ channel, draftId }) => {
      try {
        const result = await callApi(
          `/channels/${channelPath(channel)}/drafts/${draftId}`,
          { token },
        );
        const [message] = await describe(token, channel, [result.message]);
        return text({ channel: result.channel, message });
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
  response.json({ ok: true, service: 'roomkit-mcp', version: '2.1.0' });
});

async function handleMcp(request, response) {
  const token = agentToken(request);
  if (!token) {
    response.set(
      'WWW-Authenticate',
      `Bearer resource_metadata="${RESOURCE_METADATA_URL}"`,
    );
    response.status(401).json({
      jsonrpc: '2.0',
      error: { code: -32001, message: 'توکن ایجنت در سرآیند نیست.' },
      id: null,
    });
    return;
  }

  const server = createServer(token);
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
    console.error(
      'mcp request failed:',
      error instanceof Error ? error.message : error,
    );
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
