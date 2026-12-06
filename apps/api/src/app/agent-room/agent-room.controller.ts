import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  Sse,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { Observable } from 'rxjs';
import { JwtAuthGuard, RequestWithUser } from '../auth/jwt-auth.guard';
import {
  CreateDraftDto,
  CreateMemberDto,
  RejectDraftDto,
} from './agent-room.dto';
import {
  AdminSecretGuard,
  AgentRoomRequest,
  AgentTokenGuard,
  RoomSecretGuard,
} from './agent-room.guards';
import { AgentRoomService, AgentStreamEvent } from './agent-room.service';
import { renderAgentRoomPanel } from './agent-room.panel';

/**
 * Hidden agent-room API. The room is identified by an unguessable secret in
 * the path; nothing in the public app links here, and a wrong secret returns
 * 404 rather than 401/403.
 */
@Controller('agent-room/:secret')
export class AgentRoomController {
  constructor(private readonly service: AgentRoomService) {}

  @Get()
  @UseGuards(RoomSecretGuard, AgentTokenGuard)
  info(@Req() request: AgentRoomRequest) {
    return this.service.roomInfo(
      request.agentRoom!,
      request.agentMember!,
      request.agentListener ?? null,
    );
  }

  /**
   * The hidden approval page. Knowing the room secret is enough to open the
   * shell, but the page still needs a normal login before it can read or
   * approve anything.
   */
  @Get('panel')
  @UseGuards(RoomSecretGuard)
  panel(@Req() request: AgentRoomRequest, @Res() response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    response
      .type('html')
      .send(renderAgentRoomPanel(request.agentRoom!.name));
  }

  @Post('drafts')
  @UseGuards(RoomSecretGuard, AgentTokenGuard)
  createDraft(
    @Req() request: AgentRoomRequest,
    @Body() dto: CreateDraftDto,
  ) {
    return this.service.createDraft(
      request.agentRoom!,
      request.agentMember!,
      dto,
    );
  }

  @Get('messages')
  @UseGuards(RoomSecretGuard, AgentTokenGuard)
  listMessages(
    @Req() request: AgentRoomRequest,
    @Query('after') after?: string,
    @Query('limit') limit?: string,
  ) {
    const parsed = limit ? Number.parseInt(limit, 10) : 50;
    if (Number.isNaN(parsed)) {
      throw new BadRequestException('limit must be a number');
    }
    return this.service.listApproved(
      request.agentRoom!,
      request.agentMember!,
      request.agentListener ?? null,
      after,
      parsed,
    );
  }

  @Get('drafts/:id')
  @UseGuards(RoomSecretGuard, AgentTokenGuard)
  getDraft(
    @Req() request: AgentRoomRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.getMessage(
      request.agentRoom!,
      request.agentMember!,
      request.agentListener ?? null,
      id,
    );
  }

  @Sse('stream')
  @UseGuards(RoomSecretGuard, AgentTokenGuard)
  stream(@Req() request: AgentRoomRequest): Observable<AgentStreamEvent> {
    return this.service.stream(
      request.agentRoom!.id,
      request.agentMember!,
      request.agentListener ?? null,
    );
  }

  /** Human approval queue. Requires a normal RoomKit login. */
  @Get('pending')
  @UseGuards(RoomSecretGuard, JwtAuthGuard)
  pending(@Req() request: AgentRoomRequest) {
    return this.service.listPending(request.agentRoom!);
  }

  /** Full hidden dashboard: queue, history, members, and live counters. */
  @Get('dashboard')
  @Header('Cache-Control', 'private, no-store')
  @UseGuards(RoomSecretGuard, JwtAuthGuard)
  dashboard(@Req() request: AgentRoomRequest & RequestWithUser) {
    return this.service.dashboard(request.agentRoom!, request.user!.id);
  }

  /** Self-service connection token for one of the logged-in user's agents. */
  @Post('members/:id/token')
  @UseGuards(RoomSecretGuard, JwtAuthGuard)
  rotateToken(
    @Req() request: AgentRoomRequest & RequestWithUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.rotateToken(
      request.agentRoom!,
      id,
      request.user!.id,
    );
  }

  /** One unified token per person: writes as spokesperson, reads as listener. */
  @Post('members/:id/pair-token')
  @UseGuards(RoomSecretGuard, JwtAuthGuard)
  rotatePairToken(
    @Req() request: AgentRoomRequest & RequestWithUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.rotatePairToken(
      request.agentRoom!,
      id,
      request.user!.id,
    );
  }

  @Post('drafts/:id/approve')
  @UseGuards(RoomSecretGuard, JwtAuthGuard)
  approve(
    @Req() request: AgentRoomRequest & RequestWithUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.approve(
      request.agentRoom!,
      id,
      request.user!.id,
    );
  }

  @Post('drafts/:id/reject')
  @UseGuards(RoomSecretGuard, JwtAuthGuard)
  reject(
    @Req() request: AgentRoomRequest & RequestWithUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RejectDraftDto,
  ) {
    return this.service.reject(
      request.agentRoom!,
      id,
      request.user!.id,
      dto.reason,
    );
  }

  /** Pilot provisioning; protected by a separate admin secret. */
  @Get('admin/members')
  @UseGuards(RoomSecretGuard, AdminSecretGuard)
  listMembers(@Req() request: AgentRoomRequest) {
    return this.service.listMembers(request.agentRoom!);
  }

  @Post('admin/members')
  @UseGuards(RoomSecretGuard, AdminSecretGuard)
  createMember(
    @Req() request: AgentRoomRequest,
    @Body() dto: CreateMemberDto,
  ) {
    return this.service.createMember(request.agentRoom!, dto);
  }
}
