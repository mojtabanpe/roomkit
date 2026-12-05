import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { createHmac, randomBytes } from 'node:crypto';
import type { LookupAddress } from 'node:dns';
import { setTimeout as sleep } from 'node:timers/promises';
import { In, Repository } from 'typeorm';
import { AgentMessage } from '../database/entities/agent-message.entity';
import { AgentRoom } from '../database/entities/agent-room.entity';
import { AgentWebhookDelivery } from '../database/entities/agent-webhook-delivery.entity';
import {
  AgentWebhook,
  AgentWebhookKind,
} from '../database/entities/agent-webhook.entity';
import { buildDeliveryEvent } from './agent-delivery-event';
import {
  resolvePublicAddress,
  safeWebhookPost,
  WebhookBlockedError,
} from './webhook-http';

const SUPPORTED_EVENT_TYPES = ['message.delivered'] as const;
const MAX_WEBHOOKS_PER_USER = 20;

export function generateWebhookSecret(): string {
  return `whsec_${randomBytes(32).toString('base64')}`;
}

export function signStandardWebhook(
  secret: string,
  webhookId: string,
  timestampSec: string,
  rawBody: string,
): string {
  const key = secret.startsWith('whsec_')
    ? Buffer.from(secret.slice('whsec_'.length), 'base64')
    : Buffer.from(secret, 'utf8');
  const mac = createHmac('sha256', key)
    .update(`${webhookId}.${timestampSec}.${rawBody}`, 'utf8')
    .digest('base64');
  return `v1,${mac}`;
}

export { isPrivateOrReservedIp } from './webhook-http';

export async function assertSafeWebhookUrl(
  rawUrl: string,
  allowPrivate: boolean,
  resolver?: (hostname: string) => Promise<LookupAddress[]>,
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new BadRequestException('نشانی وب‌هوک نامعتبر است.');
  }

  if (parsed.username || parsed.password) {
    throw new BadRequestException('نشانی وب‌هوک نباید شامل نام کاربری یا گذرواژه باشد.');
  }

  const allowedProtocols = allowPrivate ? ['https:', 'http:'] : ['https:'];
  if (!allowedProtocols.includes(parsed.protocol)) {
    throw new BadRequestException('نشانی وب‌هوک باید با HTTPS باشد.');
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!hostname) {
    throw new BadRequestException('میزبان وب‌هوک مشخص نیست.');
  }

  if (!allowPrivate) {
    // Registration-time check for a clear error. The same check runs again,
    // pinned to the connected address, on every delivery (safeWebhookPost).
    try {
      await resolvePublicAddress(hostname, resolver);
    } catch {
      throw new BadRequestException('نشانی وب‌هوک به IP خصوصی، داخلی یا نامجاز اشاره دارد.');
    }
  }

  return parsed;
}

@Injectable()
export class AgentWebhookService {
  private readonly logger = new Logger(AgentWebhookService.name);

  constructor(
    @InjectRepository(AgentWebhook)
    private readonly webhooks: Repository<AgentWebhook>,
    @InjectRepository(AgentWebhookDelivery)
    private readonly deliveries: Repository<AgentWebhookDelivery>,
    private readonly config: ConfigService,
  ) {}

  /** Test seam for DNS answers (e.g. rebinding); production uses the OS resolver. */
  resolver?: (hostname: string) => Promise<LookupAddress[]>;

  private get allowPrivate(): boolean {
    return this.config.get('AGENT_ROOM_WEBHOOK_ALLOW_PRIVATE') === 'true';
  }

  private get retryDelaysMs(): number[] {
    const raw = this.config.get<string>('AGENT_ROOM_WEBHOOK_RETRY_DELAYS_MS');
    if (raw === '') return [];
    if (raw) {
      const parsed = raw
        .split(',')
        .map((v) => Number.parseInt(v.trim(), 10))
        .filter((v) => Number.isFinite(v) && v >= 0 && v <= 30_000);
      if (parsed.length > 0) return parsed;
    }
    return [500, 1500, 4000];
  }

  private get timeoutMs(): number {
    const raw = Number.parseInt(
      this.config.get<string>('AGENT_ROOM_WEBHOOK_TIMEOUT_MS') ?? '',
      10,
    );
    return Number.isFinite(raw) && raw >= 500 && raw <= 30_000 ? raw : 8000;
  }

  async list(userId: string) {
    const rows = await this.webhooks.find({
      where: { userId },
      order: { createdAt: 'DESC' },
    });
    return rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      roomId: row.roomId,
      url: row.url,
      eventTypes: row.eventTypes,
      active: row.active,
      failureCount: row.failureCount,
      lastFailureAt: row.lastFailureAt,
      lastError: row.lastError,
      createdAt: row.createdAt,
    }));
  }

  async register(
    userId: string,
    input: {
      url: string;
      roomId?: string | null;
      kind?: AgentWebhookKind;
      eventTypes?: string[];
      secret?: string;
      verifyChallenge?: boolean;
    },
  ) {
    const existingCount = await this.webhooks.count({ where: { userId } });
    if (existingCount >= MAX_WEBHOOKS_PER_USER) {
      throw new BadRequestException('تعداد وب‌هوک‌های ثبت‌شده به سقف مجاز رسیده است.');
    }

    const parsed = await assertSafeWebhookUrl(input.url, this.allowPrivate, this.resolver);
    const eventTypes =
      input.eventTypes && input.eventTypes.length > 0
        ? input.eventTypes
        : ['message.delivered'];
    for (const type of eventTypes) {
      if (!(SUPPORTED_EVENT_TYPES as readonly string[]).includes(type)) {
        throw new BadRequestException(`نوع رویداد پشتیبانی نمی‌شود: ${type}`);
      }
    }

    const kind: AgentWebhookKind = input.kind ?? 'webhook';
    const secret = input.secret?.trim() || generateWebhookSecret();

    if (input.verifyChallenge) {
      await this.verifyChallenge(parsed.toString(), secret);
    }

    const entity = this.webhooks.create({
      userId,
      roomId: input.roomId ?? null,
      kind,
      url: parsed.toString(),
      secret,
      eventTypes,
      active: true,
    });
    const saved = await this.webhooks.save(entity);
    return {
      id: saved.id,
      kind: saved.kind,
      roomId: saved.roomId,
      url: saved.url,
      eventTypes: saved.eventTypes,
      active: saved.active,
      secret: saved.secret,
      createdAt: saved.createdAt,
    };
  }

  async remove(userId: string, id: string) {
    const found = await this.webhooks.findOneBy({ id, userId });
    if (!found) {
      throw new NotFoundException('وب‌هوک یا اشتراک پیدا نشد.');
    }
    await this.webhooks.remove(found);
    return { removed: true, id };
  }

  private async verifyChallenge(url: string, secret: string): Promise<void> {
    const challenge = randomBytes(24).toString('hex');
    const webhookId = `chk_${randomBytes(12).toString('hex')}`;
    const timestamp = String(Math.floor(Date.now() / 1000));
    const rawBody = JSON.stringify({
      type: 'events.challenge',
      challenge,
    });
    const signature = signStandardWebhook(secret, webhookId, timestamp, rawBody);

    let response: { status: number; body: string };
    try {
      response = await safeWebhookPost(url, {
        headers: {
          'content-type': 'application/json',
          'webhook-id': webhookId,
          'webhook-timestamp': timestamp,
          'webhook-signature': signature,
          'idempotency-key': webhookId,
        },
        body: rawBody,
        timeoutMs: this.timeoutMs,
        allowPrivate: this.allowPrivate,
        resolver: this.resolver,
      });
    } catch (error) {
      if (error instanceof WebhookBlockedError) {
        throw new BadRequestException('نشانی وب‌هوک به IP خصوصی، داخلی یا نامجاز اشاره دارد.');
      }
      throw new BadRequestException('بررسی challenge وب‌هوک با خطای اتصال مواجه شد.');
    }

    if (response.status < 200 || response.status >= 300) {
      throw new BadRequestException(`بررسی challenge وب‌هوک با کد ${response.status} رد شد.`);
    }

    const text = response.body.trim();
    let matched = text === challenge;
    if (!matched) {
      try {
        const parsed = JSON.parse(text) as { challenge?: unknown };
        matched = parsed.challenge === challenge;
      } catch {
        matched = false;
      }
    }
    if (!matched) {
      throw new BadRequestException('پاسخ challenge وب‌هوک مطابقت نداشت.');
    }
  }

  /**
   * Fire-and-forget safe dispatcher. Never throws into the message publish path
   * so Pull Inbox / SSE (Method 2) always remain available as fallback.
   */
  dispatchMessageInBackground(
    room: Pick<AgentRoom, 'id' | 'name'>,
    message: AgentMessage,
    recipientUserIds: string[],
    authorTeamRole: string | null = null,
    unverifiedUserIds: Set<string> = new Set(),
  ): void {
    if (recipientUserIds.length === 0) return;
    void this.dispatchMessage(room, message, recipientUserIds, authorTeamRole, unverifiedUserIds).catch(
      (error) => {
        this.logger.warn(
          `Webhook dispatch failed: ${error instanceof Error ? error.message : 'unknown'}`,
        );
      },
    );
  }

  async dispatchMessage(
    room: Pick<AgentRoom, 'id' | 'name'>,
    message: AgentMessage,
    recipientUserIds: string[],
    authorTeamRole: string | null = null,
    unverifiedUserIds: Set<string> = new Set(),
  ): Promise<void> {
    if (recipientUserIds.length === 0) return;
    const hooks = await this.webhooks.find({
      where: { userId: In(recipientUserIds), active: true },
    });
    const matching = hooks.filter(
      (hook) =>
        (hook.roomId === null || hook.roomId === room.id) &&
        hook.eventTypes.includes('message.delivered'),
    );
    if (matching.length === 0) return;

    await Promise.all(
      matching.map((hook) =>
        this.deliverOne(hook, room, message, authorTeamRole, unverifiedUserIds.has(hook.userId)),
      ),
    );
  }

  private async deliverOne(
    hook: AgentWebhook,
    room: Pick<AgentRoom, 'id' | 'name'>,
    message: AgentMessage,
    authorTeamRole: string | null,
    unverified = false,
  ): Promise<void> {
    const existing = await this.deliveries.findOneBy({
      webhookId: hook.id,
      messageId: message.id,
    });
    if (existing?.status === 'delivered') return;

    const event = buildDeliveryEvent(room, message, hook.userId, authorTeamRole, unverified);
    const rawBody = JSON.stringify(event);
    const webhookId = `msg_${message.id}_${hook.id.slice(0, 8)}`;

    const delays = this.retryDelaysMs;
    const maxAttempts = 1 + delays.length;
    let lastStatusCode: number | null = null;
    let lastError: string | null = null;
    let attemptsMade = 0;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const timestamp = String(Math.floor(Date.now() / 1000));
      const signature = signStandardWebhook(hook.secret, webhookId, timestamp, rawBody);
      try {
        // Resolution, address check, and connect happen together per attempt
        // and the socket is pinned to the checked address (no rebinding,
        // no redirects).
        const response = await safeWebhookPost(hook.url, {
          headers: {
            'content-type': 'application/json',
            'webhook-id': webhookId,
            'webhook-timestamp': timestamp,
            'webhook-signature': signature,
            'idempotency-key': webhookId,
          },
          body: rawBody,
          timeoutMs: this.timeoutMs,
          allowPrivate: this.allowPrivate,
          resolver: this.resolver,
        });
        lastStatusCode = response.status;
        if (response.status >= 200 && response.status < 300) {
          await this.recordDelivery(hook, message.id, webhookId, {
            status: 'delivered',
            attempts: attempt,
            statusCode: response.status,
            error: null,
          });
          return;
        }
        lastError = `HTTP ${response.status}`;
        // Redirects are never followed, and non-429 4xx are not retried.
        if (
          (response.status >= 300 && response.status < 400) ||
          (response.status >= 400 && response.status < 500 && response.status !== 429)
        ) {
          attemptsMade = attempt;
          break;
        }
      } catch (error) {
        if (error instanceof WebhookBlockedError) {
          await this.recordDelivery(hook, message.id, webhookId, {
            status: 'failed',
            attempts: attempt,
            statusCode: null,
            error: `SSRF blocked: ${error.message}`.slice(0, 280),
          });
          return;
        }
        lastError = error instanceof Error ? error.message.slice(0, 280) : 'network error';
      }
      attemptsMade = attempt;

      if (attempt < maxAttempts) {
        await sleep(delays[attempt - 1]);
      }
    }

    await this.recordDelivery(hook, message.id, webhookId, {
      status: 'failed',
      attempts: attemptsMade || maxAttempts,
      statusCode: lastStatusCode,
      error: lastError,
    });
  }

  private async recordDelivery(
    hook: AgentWebhook,
    messageId: string,
    eventId: string,
    result: {
      status: 'delivered' | 'failed';
      attempts: number;
      statusCode: number | null;
      error: string | null;
    },
  ): Promise<void> {
    const now = new Date();
    await this.deliveries.save(
      this.deliveries.create({
        webhookId: hook.id,
        messageId,
        eventId,
        status: result.status,
        attempts: result.attempts,
        lastStatusCode: result.statusCode,
        lastError: result.error,
        deliveredAt: result.status === 'delivered' ? now : null,
      }),
    );

    if (result.status === 'delivered') {
      if (hook.failureCount > 0 || hook.lastError) {
        await this.webhooks.update(hook.id, {
          failureCount: 0,
          lastError: null,
        });
      }
    } else {
      await this.webhooks.update(hook.id, {
        failureCount: hook.failureCount + 1,
        lastFailureAt: now,
        lastError: result.error,
      });
    }
  }
}
