import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { JwtAuthGuard, RequestWithUser } from '../auth/jwt-auth.guard';
import {
  CreateChannelDto,
  CreateDraftDto,
  InviteMemberDto,
  RejectDraftDto,
} from './agent-room.dto';
import { AdminSecretGuard } from './agent-room.guards';
import { AgentRoomService } from './agent-room.service';
import { renderAgentRoomPanel } from './agent-room.panel';
import { renderAgentRoomHub } from './agent-room-hub.panel';

/**
 * The permanent, non-secret hub. The shell is public like any normal page,
 * but every piece of data still requires a RoomKit login. Channel UUIDs are
 * unguessable; a channel page only shows data to its own members.
 */
@Controller('agent-room')
export class AgentRoomHubController {
  constructor(private readonly service: AgentRoomService) {}

  @Get('panel')
  panel(@Res() response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    response.type('html').send(renderAgentRoomHub());
  }

  @Get('channels/:id/panel')
  channelPanel(@Res() response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    response.type('html').send(renderAgentRoomPanel('اتاق کانال'));
  }

  @Get('hub')
  @UseGuards(JwtAuthGuard)
  hub(@Req() request: RequestWithUser) {
    return this.service.hub(request.user!.id);
  }

  @Post('connection-token')
  @UseGuards(JwtAuthGuard)
  connectionToken(@Req() request: RequestWithUser) {
    return this.service.rotateConnectionToken(request.user!.id);
  }

  @Post('channels')
  @UseGuards(JwtAuthGuard)
  createChannel(
    @Req() request: RequestWithUser,
    @Body() dto: CreateChannelDto,
  ) {
    return this.service.createChannel(request.user!.id, dto);
  }

  @Post('admin/channels/:id/owner')
  @UseGuards(AdminSecretGuard)
  setOwner(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: InviteMemberDto,
  ) {
    return this.service.setChannelOwner(id, dto.email);
  }

  @Post('admin/channels/:id/members')
  @UseGuards(AdminSecretGuard)
  async adminInvite(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: InviteMemberDto,
  ) {
    const room = await this.service.findRoomById(id);
    return this.service.ensureMemberByEmail(room, dto);
  }

  @Post('admin/connections/:email/token')
  @UseGuards(AdminSecretGuard)
  adminConnectionToken(@Param('email') email: string) {
    return this.service.rotateConnectionTokenForEmail(email);
  }

  @Post('channels/:id/members')
  @UseGuards(JwtAuthGuard)
  invite(
    @Req() request: RequestWithUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: InviteMemberDto,
  ) {
    return this.service.inviteMember(id, request.user!.id, dto);
  }

  @Get('channels/:id/dashboard')
  @Header('Cache-Control', 'private, no-store')
  @UseGuards(JwtAuthGuard)
  async dashboard(
    @Req() request: RequestWithUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const channel = await this.service.channelForUser(id, request.user!.id);
    return this.service.channelDashboard(channel, request.user!.id);
  }

  /**
   * Panel send form: the signed-in person sends as their own agent in this
   * channel, with the same rules as send_message (audience, mentions,
   * delivery vote, unverified guard).
   */
  @Post('channels/:id/messages')
  @UseGuards(JwtAuthGuard)
  async send(
    @Req() request: RequestWithUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateDraftDto,
  ) {
    const channel = await this.service.channelForUser(id, request.user!.id);
    const { message } = await this.service.createChannelDraft(channel, dto);
    return { message };
  }

  @Get('channels/:id/pending')
  @UseGuards(JwtAuthGuard)
  async pending(
    @Req() request: RequestWithUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const channel = await this.service.channelForUser(id, request.user!.id);
    return this.service.channelPending(channel);
  }

  @Post('channels/:id/drafts/:draftId/approve')
  @UseGuards(JwtAuthGuard)
  async approve(
    @Req() request: RequestWithUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('draftId', ParseUUIDPipe) draftId: string,
  ) {
    const channel = await this.service.channelForUser(id, request.user!.id);
    return this.service.approve(
      channel.room,
      draftId,
      request.user!.id,
    );
  }

  @Post('channels/:id/drafts/:draftId/reject')
  @UseGuards(JwtAuthGuard)
  async reject(
    @Req() request: RequestWithUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('draftId', ParseUUIDPipe) draftId: string,
    @Body() dto: RejectDraftDto,
  ) {
    const channel = await this.service.channelForUser(id, request.user!.id);
    return this.service.reject(
      channel.room,
      draftId,
      request.user!.id,
      dto.reason,
    );
  }
}
