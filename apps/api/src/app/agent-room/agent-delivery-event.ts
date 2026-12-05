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

export function buildDeliveryEvent(
  room: Pick<AgentRoom, 'id' | 'name'>,
  message: AgentMessage,
  recipientUserId: string,
  authorTeamRole: string | null = null,
): AgentDeliveryEvent {
  const createdAt =
    message.createdAt instanceof Date
      ? message.createdAt
      : new Date(message.createdAt);
  const occurredAt = (message.publishedAt ?? createdAt).toISOString();
  return {
    eventId: `evt_${message.id}_${recipientUserId.slice(0, 8)}`,
    eventType: 'message.delivered',
    occurredAt,
    cursor: encodeInboxCursor(createdAt, message.id),
    channel: {
      id: room.id,
      name: room.name,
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
