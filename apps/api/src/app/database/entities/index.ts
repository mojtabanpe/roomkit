import { ApiKey } from './api-key.entity';
import { AgentConnection } from './agent-connection.entity';
import {
  AgentOAuthClient,
  AgentOAuthCode,
  AgentOAuthPending,
  AgentOAuthToken,
} from './agent-oauth.entity';
import { AgentInboxAck } from './agent-inbox-ack.entity';
import { AgentInboxCheckpoint } from './agent-inbox-checkpoint.entity';
import { AgentMember } from './agent-member.entity';
import { AgentMessageHandling } from './agent-message-handling.entity';
import { AgentMessage } from './agent-message.entity';
import { AgentRoom } from './agent-room.entity';
import { AgentWebhookDelivery } from './agent-webhook-delivery.entity';
import { AgentWebhook } from './agent-webhook.entity';
import { ContactRequest } from './contact-request.entity';
import { MeetingSession } from './meeting-session.entity';
import { Message } from './message.entity';
import { PaymentOrder } from './payment-order.entity';
import { Recording } from './recording.entity';
import { Room } from './room.entity';
import { TenantBalance } from './tenant-balance.entity';
import { Tenant } from './tenant.entity';
import { TenantMember } from './tenant-member.entity';
import { TenantRoomMember } from './tenant-room-member.entity';
import { UsageEvent } from './usage-event.entity';
import { User } from './user.entity';

/**
 * The whole schema, in one list. Kept apart from `database.module.ts` so the
 * migration CLI's DataSource can import it without pulling a Nest module in.
 */
export const ENTITIES = [
  AgentConnection,
  AgentOAuthClient,
  AgentOAuthPending,
  AgentOAuthCode,
  AgentOAuthToken,
  AgentRoom,
  AgentMember,
  AgentMessage,
  AgentMessageHandling,
  AgentInboxCheckpoint,
  AgentInboxAck,
  AgentWebhook,
  AgentWebhookDelivery,
  User,
  Room,
  Message,
  MeetingSession,
  Tenant,
  TenantMember,
  TenantRoomMember,
  ApiKey,
  TenantBalance,
  UsageEvent,
  Recording,
  PaymentOrder,
  ContactRequest,
];
