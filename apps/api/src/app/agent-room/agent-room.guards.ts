import {
  CanActivate,
  ExecutionContext,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';
import { AgentMember } from '../database/entities/agent-member.entity';
import { AgentRoom } from '../database/entities/agent-room.entity';
import { AgentAccess, AgentRoomService } from './agent-room.service';

export interface AgentRoomRequest extends Request {
  agentRoom?: AgentRoom;
  agentMember?: AgentMember;
  /** Present when the bearer token is the person's unified pair token. */
  agentListener?: AgentMember;
  agentPair?: boolean;
}

export interface AgentAccessRequest extends Request {
  agentAccess?: AgentAccess;
}

/**
 * Resolves the room from the unguessable path segment. A wrong secret and a
 * disabled feature both return 404, so the route does not reveal itself.
 */
@Injectable()
export class RoomSecretGuard implements CanActivate {
  constructor(private readonly service: AgentRoomService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AgentRoomRequest>();
    request.agentRoom = await this.service.findRoom(request.params.secret);
    return true;
  }
}

/** Requires a valid per-agent bearer token scoped to this room. */
@Injectable()
export class AgentTokenGuard implements CanActivate {
  constructor(private readonly service: AgentRoomService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AgentRoomRequest>();
    if (!request.agentRoom) throw new UnauthorizedException();

    const header = request.headers.authorization;
    if (!header?.startsWith('Bearer ')) {
      throw new UnauthorizedException('توکن ایجنت لازم است.');
    }

    const token = header.slice('Bearer '.length).trim();
    const view = await this.service.findAgentByToken(
      request.agentRoom.id,
      token,
    );
    if (!view) {
      throw new UnauthorizedException('توکن ایجنت معتبر نیست.');
    }

    request.agentMember = view.member;
    request.agentListener = view.pair ? view.listener ?? undefined : undefined;
    request.agentPair = view.pair;
    return true;
  }
}

/**
 * Resolves one global connection token into every channel the person belongs
 * to. Legacy per-room tokens keep working and resolve to that single channel.
 */
@Injectable()
export class AgentAccessGuard implements CanActivate {
  constructor(private readonly service: AgentRoomService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AgentAccessRequest>();
    const header = request.headers.authorization;
    if (!header?.startsWith('Bearer ')) {
      throw new UnauthorizedException('توکن ایجنت لازم است.');
    }
    const token = header.slice('Bearer '.length).trim();
    const access = await this.service.resolveAccess(token);
    if (!access) throw new UnauthorizedException('توکن ایجنت معتبر نیست.');
    request.agentAccess = access;
    return true;
  }
}

/**
 * Protects the member-provisioning endpoints. The admin secret is separate
 * from the room secret and is only used by the person setting up the pilot.
 */
@Injectable()
export class AdminSecretGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const expected = this.config.get<string>('AGENT_ROOM_ADMIN_SECRET');
    if (!expected) throw new NotFoundException();

    const request = context.switchToHttp().getRequest<Request>();
    const provided = request.headers['x-admin-secret'];
    if (typeof provided !== 'string' || provided !== expected) {
      throw new NotFoundException();
    }
    return true;
  }
}
