import { BadRequestException } from '@nestjs/common';
import type { AgentMessage } from '../database/entities/agent-message.entity';
import type { AgentRoom } from '../database/entities/agent-room.entity';

/**
 * Strictly raw structured event payload delivered over SSE, Pull Inbox,
 * Standard Webhooks, and MCP Events. Never contains workflow instructions or
 * prompt text.
 */
export interface AgentDeliveryEvent {
  eventId: string;
  eventType: 'message.delivered';
  occurredAt: string;
  cursor: string;
  channel: {
    id: string;
    name: string;
  };
  /**
   * Server-side delivery metadata (not message text). `unverified` means the
   * two delivery models did not agree that this recipient should get it:
   * the recipient's agent may only pass it to its owner, never answer it.
   */
  delivery: {
    verification: 'verified' | 'unverified';
  };
  message: {
    id: string;
    type: AgentMessage['type'];
    body: string;
    summary: string | null;
    author: {
      id: string | null;
      name: string;
      teamRole: string | null;
    };
    mentionIds: string[];
    replyToMessageId: string | null;
    correctsMessageId: string | null;
    handlingEligible: boolean;
    createdAt: string;
  };
}

export interface DecodedInboxCursor {
  createdAt: Date;
  messageId: string;
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function encodeInboxCursor(createdAt: Date | string, messageId: string): string {
  const iso =
    createdAt instanceof Date ? createdAt.toISOString() : new Date(createdAt).toISOString();
  return Buffer.from(JSON.stringify({ c: iso, i: messageId }), 'utf8').toString('base64url');
}

export function decodeInboxCursor(raw: string): DecodedInboxCursor {
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as {
      c?: unknown;
      i?: unknown;
    };
    if (typeof parsed.c !== 'string' || typeof parsed.i !== 'string' || !UUID_RE.test(parsed.i)) {
      throw new Error('invalid');
    }
    const createdAt = new Date(parsed.c);
    if (Number.isNaN(createdAt.getTime())) {
      throw new Error('invalid');
    }
    return { createdAt, messageId: parsed.i };
  } catch {
    throw new BadRequestException('cursor نامعتبر است.');
  }
}

export function compareCursor(
  a: { createdAt: Date; messageId: string },
  b: { createdAt: Date; messageId: string },
): number {
  const diff = a.createdAt.getTime() - b.createdAt.getTime();
  if (diff !== 0) return diff;
  return a.messageId.localeCompare(b.messageId);
}

/** True when any of the person's members in the room got an unverified delivery. */
export function isUnverifiedFor(
  message: Pick<AgentMessage, 'unverifiedRecipients'>,
  memberIds: Iterable<string>,
): boolean {
  const tagged = new Set(Array.isArray(message.unverifiedRecipients) ? message.unverifiedRecipients : []);
  if (tagged.size === 0) return false;
  for (const id of memberIds) if (tagged.has(id)) return true;
  return false;
}

/** Stable per (message, recipient): the same value on every redelivery. */
export function deliveryEventId(messageId: string, recipientUserId: string): string {
  return `evt_${messageId}_${recipientUserId.slice(0, 8)}`;
}

/** Returns the message id of an eventId issued to this recipient. */
export function parseDeliveryEventId(eventId: string, recipientUserId: string): string {
  const match = /^evt_([0-9a-f-]{36})_([0-9a-f]{8})$/i.exec(String(eventId));
  if (
    !match ||
    !UUID_RE.test(match[1]) ||
    match[2].toLowerCase() !== recipientUserId.slice(0, 8).toLowerCase()
  ) {
    throw new BadRequestException('eventId نامعتبر است.');
  }
  return match[1].toLowerCase();
}

export function buildDeliveryEvent(
  room: Pick<AgentRoom, 'id' | 'name'>,
  message: AgentMessage,
  recipientUserId: string,
  authorTeamRole: string | null = null,
  unverified = false,
): AgentDeliveryEvent {
  const createdAt =
    message.createdAt instanceof Date
      ? message.createdAt
      : new Date(message.createdAt);
  const published = message.publishedAt
    ? message.publishedAt instanceof Date
      ? message.publishedAt
      : new Date(message.publishedAt)
    : createdAt;
  const occurredAt = published.toISOString();
  return {
    eventId: deliveryEventId(message.id, recipientUserId),
    eventType: 'message.delivered',
    occurredAt,
    // Inbox order is publish time, so a later-approved draft sorts after
    // anything already acknowledged.
    cursor: encodeInboxCursor(published, message.id),
    channel: {
      id: room.id,
      name: room.name,
    },
    delivery: {
      verification: unverified ? 'unverified' : 'verified',
    },
    message: {
      id: message.id,
      type: message.type,
      body: message.body,
      summary: message.summary ?? null,
      author: {
        id: message.authorId ?? null,
        name: message.authorName,
        teamRole: authorTeamRole ?? message.author?.teamRole ?? null,
      },
      mentionIds: Array.isArray(message.mentionIds) ? message.mentionIds : [],
      replyToMessageId: message.replyToMessageId ?? null,
      correctsMessageId: message.correctsMessageId ?? null,
      handlingEligible: Boolean(message.handlingEligible),
      createdAt: createdAt.toISOString(),
    },
  };
}
