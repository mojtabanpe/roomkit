import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  AckInboxDto,
  CreateDraftDto,
  HandleAgentMessageDto,
  RegisterWebhookDto,
} from './agent-room.dto';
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

  /** Method 2: Authenticated SSE stream of raw delivered events. */
  @Get('events')
  events(
    @Req() request: AgentAccessRequest,
    @Res() response: Response,
    @Query('channel') channel?: string,
    @Query('after') after?: string,
    @Query('unhandledOnly') unhandledOnly?: string,
  ) {
    // `Last-Event-ID` is deliberately not a lower bound: a reconnect replays
    // every unacknowledged delivery (including one whose transaction committed
    // after a newer event was sent); receivers drop repeats by eventId.
    const afterCursor = after || undefined;
    // Validates the scope and cursor before the 200 status is committed.
    const stream$ = this.service.streamUserEvents(request.agentAccess!, {
      channel,
      afterCursor,
      unhandledOnly: unhandledOnly === 'true' || unhandledOnly === '1',
    });

    response.status(200);
    response.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    response.setHeader('Cache-Control', 'no-cache, no-transform');
    response.setHeader('Connection', 'keep-alive');
    response.setHeader('X-Accel-Buffering', 'no');
    response.flushHeaders();
    response.write(': connected\n\n');

    const heartbeat = setInterval(() => {
      if (!response.writableEnded) {
        response.write(': keepalive\n\n');
      }
    }, 25_000);

    const sub = stream$.subscribe({
      next: (event) => {
        if (response.writableEnded) return;
        response.write(`id: ${event.id}\n`);
        response.write(`event: ${event.type}\n`);
        response.write(`data: ${JSON.stringify(event.data)}\n\n`);
      },
      error: () => {
        clearInterval(heartbeat);
        if (!response.writableEnded) response.end();
      },
    });

    request.on('close', () => {
      clearInterval(heartbeat);
      sub.unsubscribe();
    });
  }

  /** Method 2: Pull Inbox with opaque cursor & server-side checkpoint fallback. */
  @Get('inbox')
  async inbox(
    @Req() request: AgentAccessRequest,
    @Query('channel') channel?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
    @Query('unhandledOnly') unhandledOnly?: string,
  ) {
    const parsedLimit = limit ? Number.parseInt(limit, 10) : 20;
    if (Number.isNaN(parsedLimit)) {
      throw new BadRequestException('limit must be a number');
    }
    return this.service.pullInbox(request.agentAccess!, {
      channel,
      cursor,
      limit: parsedLimit,
      unhandledOnly: unhandledOnly === 'true' || unhandledOnly === '1',
    });
  }

  @Post('inbox/ack')
  async ackInbox(
    @Req() request: AgentAccessRequest,
    @Body() dto: AckInboxDto,
  ) {
    return this.service.ackInbox(request.agentAccess!, dto);
  }

  /** Method 1: Outbound Standard Webhooks & MCP Event subscriptions. */
  @Get('webhooks')
  listWebhooks(@Req() request: AgentAccessRequest) {
    return this.service.listWebhooks(request.agentAccess!);
  }

  @Post('webhooks')
  registerWebhook(
    @Req() request: AgentAccessRequest,
    @Body() dto: RegisterWebhookDto,
  ) {
    return this.service.registerWebhook(request.agentAccess!, dto);
  }

  @Delete('webhooks/:id')
  deleteWebhook(
    @Req() request: AgentAccessRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.deleteWebhook(request.agentAccess!, id);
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
