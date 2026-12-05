import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { CreateDraftDto, HandleAgentMessageDto } from './agent-room.dto';
import {
  AgentAccessGuard,
  AgentAccessRequest,
} from './agent-room.guards';
import { AgentRoomService } from './agent-room.service';

/**
 * Fixed tool endpoint. One token sees every channel the person belongs to,
 * and every operation names its channel explicitly so an agent cannot write
 * into an unrelated room.
 */
@Controller('agent-room/gateway')
@UseGuards(AgentAccessGuard)
export class AgentRoomGatewayController {
  constructor(private readonly service: AgentRoomService) {}

  @Get('channels')
  async channels(@Req() request: AgentAccessRequest) {
    const access = request.agentAccess!;
    return {
      channels: await this.service.channelSummaries(access.channels),
    };
  }

  @Get('channels/:roomId/info')
  async info(
    @Req() request: AgentAccessRequest,
    @Param('roomId') roomId: string,
  ) {
    const channel = this.service.channelFromAccess(
      request.agentAccess!,
      roomId,
    );
    return {
      channel: { id: channel.room.id, name: channel.room.name },
      ...(await this.service.channelInfo(channel)),
    };
  }

  @Get('channels/:roomId/messages')
  async messages(
    @Req() request: AgentAccessRequest,
    @Param('roomId') roomId: string,
    @Query('after') after?: string,
    @Query('limit') limit?: string,
  ) {
    const parsed = limit ? Number.parseInt(limit, 10) : 50;
    if (Number.isNaN(parsed)) {
      throw new BadRequestException('limit must be a number');
    }
    const channel = this.service.channelFromAccess(
      request.agentAccess!,
      roomId,
    );
    return {
      channel: { id: channel.room.id, name: channel.room.name },
      messages: await this.service.channelMessages(channel, after, parsed),
    };
  }

  @Post('channels/:roomId/drafts')
  async createDraft(
    @Req() request: AgentAccessRequest,
    @Param('roomId') roomId: string,
    @Body() dto: CreateDraftDto,
  ) {
    const channel = this.service.channelFromAccess(
      request.agentAccess!,
      roomId,
    );
    const result = await this.service.createChannelDraft(channel, dto);
    return {
      channel: { id: channel.room.id, name: channel.room.name },
      ...result,
    };
  }

  @Get('channels/:roomId/handling')
  pendingHandling(@Req() request: AgentAccessRequest, @Param('roomId') roomId: string) {
    return this.service.pendingHandling(this.service.channelFromAccess(request.agentAccess!, roomId));
  }

  @Post('channels/:roomId/handling/:id')
  handleIncoming(
    @Req() request: AgentAccessRequest,
    @Param('roomId') roomId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: HandleAgentMessageDto,
  ) {
    return this.service.handleIncoming(
      this.service.channelFromAccess(request.agentAccess!, roomId), id, dto,
    );
  }

  @Get('channels/:roomId/drafts/:id')
  async draft(
    @Req() request: AgentAccessRequest,
    @Param('roomId') roomId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const channel = this.service.channelFromAccess(
      request.agentAccess!,
      roomId,
    );
    return {
      channel: { id: channel.room.id, name: channel.room.name },
      message: await this.service.channelDraft(channel, id),
    };
  }
}
