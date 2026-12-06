import { BadRequestException } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import {
  buildDeliveryEvent,
  compareCursor,
  decodeInboxCursor,
  encodeInboxCursor,
} from './agent-delivery-event';
import {
  assertSafeWebhookUrl,
  generateWebhookSecret,
  isPrivateOrReservedIp,
  signStandardWebhook,
} from './agent-webhook.service';
import type { AgentMessage } from '../database/entities/agent-message.entity';

describe('agent delivery event & webhook security', () => {
  it('encodes, decodes, and compares inbox cursors monotonically', () => {
    const t1 = new Date('2026-12-05T10:00:00.000Z');
    const t2 = new Date('2026-12-05T10:00:01.000Z');
    const id1 = '00000000-0000-4000-8000-000000000001';
    const id2 = '00000000-0000-4000-8000-000000000002';

    const c1 = encodeInboxCursor(t1, id1);
    const c2 = encodeInboxCursor(t1, id2);
    const c3 = encodeInboxCursor(t2, id1);

    expect(decodeInboxCursor(c1)).toEqual({ createdAt: t1, messageId: id1 });
    expect(compareCursor(decodeInboxCursor(c1), decodeInboxCursor(c2))).toBeLessThan(0);
    expect(compareCursor(decodeInboxCursor(c2), decodeInboxCursor(c3))).toBeLessThan(0);
    expect(() => decodeInboxCursor('not-valid')).toThrow(BadRequestException);
  });

  it('builds strictly raw delivery events with no injected instructions', () => {
    const msg = {
      id: '00000000-0000-4000-8000-000000000010',
      type: 'question',
      body: '@رضا زمان انتشار نسخهٔ جدید کی است؟',
      summary: null,
      authorId: '00000000-0000-4000-8000-000000000011',
      authorName: 'سارا',
      mentionIds: ['00000000-0000-4000-8000-000000000012'],
      replyToMessageId: null,
      correctsMessageId: null,
      handlingEligible: true,
      createdAt: new Date('2026-12-05T10:00:00.000Z'),
      publishedAt: new Date('2026-12-05T10:00:00.000Z'),
    } as AgentMessage;

    const event = buildDeliveryEvent(
      { id: '00000000-0000-4000-8000-000000000001', name: 'تیم فنی' },
      msg,
      '00000000-0000-4000-8000-000000000099',
      'backend',
    );

    expect(Object.keys(event).sort()).toEqual([
      'channel',
      'cursor',
      'delivery',
      'eventId',
      'eventType',
      'message',
      'occurredAt',
    ]);
    expect(event.delivery).toEqual({ verification: 'verified' });
    const serialized = JSON.stringify(event);
    expect(serialized).not.toMatch(/instruction|system_prompt|reply_to_message|escalate_to_owner/i);
  });

  it('signs payloads with Standard Webhooks HMAC-SHA256 format', () => {
    const secret = generateWebhookSecret();
    expect(secret.startsWith('whsec_')).toBe(true);
    const id = 'msg_123_abc';
    const ts = '1764950000';
    const body = '{"eventType":"message.delivered"}';

    const sig = signStandardWebhook(secret, id, ts, body);
    const key = Buffer.from(secret.slice('whsec_'.length), 'base64');
    const expected = `v1,${createHmac('sha256', key)
      .update(`${id}.${ts}.${body}`, 'utf8')
      .digest('base64')}`;
    expect(sig).toBe(expected);
  });

  it('blocks private, loopback, link-local, and non-HTTPS URLs when allowPrivate=false', async () => {
    expect(isPrivateOrReservedIp('127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('10.0.0.5')).toBe(true);
    expect(isPrivateOrReservedIp('172.16.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('192.168.1.10')).toBe(true);
    expect(isPrivateOrReservedIp('169.254.169.254')).toBe(true);
    expect(isPrivateOrReservedIp('::1')).toBe(true);
    expect(isPrivateOrReservedIp('fc00::1')).toBe(true);
    expect(isPrivateOrReservedIp('93.184.216.34')).toBe(false);

    await expect(
      assertSafeWebhookUrl('http://example.com/hook', false),
    ).rejects.toThrow(BadRequestException);
    await expect(
      assertSafeWebhookUrl('https://127.0.0.1/hook', false),
    ).rejects.toThrow(BadRequestException);
    await expect(
      assertSafeWebhookUrl('https://169.254.169.254/latest/meta-data', false),
    ).rejects.toThrow(BadRequestException);
    await expect(
      assertSafeWebhookUrl('https://localhost/hook', false),
    ).rejects.toThrow(BadRequestException);
    await expect(
      assertSafeWebhookUrl('https://user:pass@93.184.216.34/hook', false),
    ).rejects.toThrow(BadRequestException);

    // Allowed when explicitly enabled for local testing.
    const local = await assertSafeWebhookUrl('http://127.0.0.1:9999/hook', true);
    expect(local.hostname).toBe('127.0.0.1');
  });
});
