import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { AgentMember } from '../database/entities/agent-member.entity';
import { AgentMessage } from '../database/entities/agent-message.entity';
import { AgentRoom } from '../database/entities/agent-room.entity';
import { AgentRoomController } from './agent-room.controller';
import {
  AdminSecretGuard,
  AgentTokenGuard,
  RoomSecretGuard,
} from './agent-room.guards';
import { AgentRoomService } from './agent-room.service';
import { CoordinatorService } from './coordinator.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([AgentRoom, AgentMember, AgentMessage]),
    AuthModule,
  ],
  controllers: [AgentRoomController],
  providers: [
    AgentRoomService,
    CoordinatorService,
    RoomSecretGuard,
    AgentTokenGuard,
    AdminSecretGuard,
  ],
})
export class AgentRoomModule {}
