import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { AgentConnection } from '../database/entities/agent-connection.entity';
import { AgentInboxAck } from '../database/entities/agent-inbox-ack.entity';
import { AgentInboxCheckpoint } from '../database/entities/agent-inbox-checkpoint.entity';
import { AgentMember } from '../database/entities/agent-member.entity';
import { AgentMessageHandling } from '../database/entities/agent-message-handling.entity';
import { AgentMessage } from '../database/entities/agent-message.entity';
import {
  AgentOAuthClient,
  AgentOAuthCode,
  AgentOAuthPending,
  AgentOAuthToken,
} from '../database/entities/agent-oauth.entity';
import { AgentRoom } from '../database/entities/agent-room.entity';
import { AgentWebhookDelivery } from '../database/entities/agent-webhook-delivery.entity';
import { AgentWebhook } from '../database/entities/agent-webhook.entity';
import { User } from '../database/entities/user.entity';
import { AgentRoomController } from './agent-room.controller';
import { AgentRoomGatewayController } from './agent-room-gateway.controller';
import { AgentRoomHubController } from './agent-room-hub.controller';
import { AgentOAuthService } from './agent-oauth.service';
import {
  AdminSecretGuard,
  AgentAccessGuard,
  AgentTokenGuard,
  RoomSecretGuard,
} from './agent-room.guards';
import { AgentRoomService } from './agent-room.service';
import { AgentWebhookService } from './agent-webhook.service';
import { MessageDeliveryService } from './message-delivery.service';
import { CoordinatorService } from './coordinator.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      AgentRoom,
      AgentMember,
      AgentMessage,
      AgentMessageHandling,
      AgentInboxCheckpoint,
      AgentInboxAck,
      AgentWebhook,
      AgentWebhookDelivery,
      AgentConnection,
      AgentOAuthClient,
      AgentOAuthPending,
      AgentOAuthCode,
      AgentOAuthToken,
      User,
    ]),
    AuthModule,
  ],
  // Literal routes must be registered before the legacy ':secret' controller.
  controllers: [
    AgentRoomGatewayController,
    AgentRoomHubController,
    AgentRoomController,
  ],
  providers: [
    AgentRoomService,
    AgentWebhookService,
    CoordinatorService,
    MessageDeliveryService,
    AgentOAuthService,
    RoomSecretGuard,
    AgentTokenGuard,
    AgentAccessGuard,
    AdminSecretGuard,
  ],
})
export class AgentRoomModule {}
