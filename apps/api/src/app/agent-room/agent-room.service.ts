import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash, randomBytes } from 'node:crypto';
import { filter, map, Observable, Subject } from 'rxjs';
import {
  EntityManager,
  In,
  MoreThan,
  ObjectLiteral,
  Repository,
  SelectQueryBuilder,
} from 'typeorm';
import { AgentInboxCheckpoint } from '../database/entities/agent-inbox-checkpoint.entity';
import { AgentMessageHandling } from '../database/entities/agent-message-handling.entity';
import { MessageDeliveryService } from './message-delivery.service';
import { AgentWebhookService } from './agent-webhook.service';
import {
  AgentDeliveryEvent,
  buildDeliveryEvent,
  DecodedInboxCursor,
  decodeInboxCursor,
  encodeInboxCursor,
  isUnverifiedFor,
  parseDeliveryEventId,
} from './agent-delivery-event';
import { countingPairs, coversText, normalize, openPiecesForPerson, openRoomDeadlines, repeatsText, wordPairs } from './unverified-echo';
import {
  audienceKey,
  AudienceInput,
  normaliseAudience,
  personAudience,
  resolveAudience,
  TEAM_ROLE_ALIASES,
} from './message-audience';
import { AgentConnection } from '../database/entities/agent-connection.entity';
import {
  AgentMember,
  AgentRole,
} from '../database/entities/agent-member.entity';
import {
  AgentMessage,
  AgentMessageAudienceReach,
  AgentMessageSection,
  AgentMessageType,
} from '../database/entities/agent-message.entity';
import {
  AgentOAuthToken,
} from '../database/entities/agent-oauth.entity';
import { AgentRoom } from '../database/entities/agent-room.entity';
import { User } from '../database/entities/user.entity';
import {
  CoordinatorService,
  CoordinatorSuggestion,
} from './coordinator.service';

import { restrictDeliveryVisibility } from './agent-delivery-visibility';

/** Fixed server text (no message content) shown on an automatic escalation. */
export const UNVERIFIED_REASON = 'تحویل تأییدنشده: دو مدل دربارهٔ ارسال به شما هم‌نظر نبودند.';

export interface AgentStreamEvent {
  data: AgentMessage;
}

/**
 * What a bearer token resolves to. A normal member token resolves to that
 * member only. A unified pair token resolves to the person's spokesperson for
 * writes and their listener for reads.
 */
export interface AgentTokenView {
  member: AgentMember;
  listener: AgentMember | null;
  pair: boolean;
}

export interface CreateMemberInput {
  personName: string;
  teamRole: string;
  role: AgentRole;
  personUserId?: string;
}

export interface CreateDraftInput {
  body: string;
  summary?: string;
  type: AgentMessageType;
  sections?: AgentMessageSection[];
  correctsMessageId?: string;
  idempotencyKey?: string;
  /** References checked against unverified deliveries; not stored. */
  replyToMessageId?: string;
  quotedMessageIds?: string[];
  /** Structured audience; enforced deterministically (see message-audience). */
  audience?: AudienceInput;
}

/** One channel as seen by one person's combined agent. */
export interface AgentChannel {
  room: AgentRoom;
  member: AgentMember;
  listener: AgentMember | null;
  pair: boolean;
}

export interface AgentAccess {
  userId: string | null;
  connection: AgentConnection | null;
  channels: AgentChannel[];
}

export interface CreateChannelInput {
  name: string;
  teamName?: string;
  teamRole?: string;
}

export interface InviteMemberInput {
  email: string;
  teamRole?: string;
}

/**
 * Re-share guard: at most this many recent messages (last hour, any sender)
 * are added up per person the new message reaches (counted per person:
 * only messages that reached that person). Measured false positives
 * of "the new message crosses the threshold" on the 146 benchmark messages:
 * 0.07% with 20 or 50 earlier messages, 0.14% with 100.
 */
const RECIPIENT_PIECES = 100;
const NO_ID = '00000000-0000-0000-0000-000000000000';

const UUID_IN_TEXT = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const MENTION_PATTERN = /(?:^|\s)@([\p{L}\p{N}_\-\u200c]+)/gu;

@Injectable()
export class AgentRoomService implements OnModuleInit {
  private readonly logger = new Logger(AgentRoomService.name);
  private readonly streams = new Map<string, Subject<AgentMessage>>();
  private readonly userStreams = new Map<string, Subject<AgentDeliveryEvent>>();

  constructor(
    @InjectRepository(AgentRoom)
    private readonly rooms: Repository<AgentRoom>,
    @InjectRepository(AgentMember)
    private readonly members: Repository<AgentMember>,
    @InjectRepository(AgentMessage)
    private readonly messages: Repository<AgentMessage>,
    @InjectRepository(AgentInboxCheckpoint)
    private readonly checkpoints: Repository<AgentInboxCheckpoint>,
    @InjectRepository(AgentConnection)
    private readonly connections: Repository<AgentConnection>,
    @InjectRepository(AgentOAuthToken)
    private readonly oauthTokens: Repository<AgentOAuthToken>,
    @InjectRepository(User)
    private readonly users: Repository<User>,
    private readonly config: ConfigService,
    private readonly coordinator: CoordinatorService,
    private readonly delivery: MessageDeliveryService,
    private readonly webhooks: AgentWebhookService,
  ) {}

  /**
   * The pilot room is created from environment variables on startup, so there
   * is no public "create room" endpoint to discover. Extra rooms can still be
   * created with the admin secret.
   */
  async onModuleInit(): Promise<void> {
    if (this.config.get<string>('AGENT_ROOM_ENABLED') !== 'true') return;

    const secret = this.config.get<string>('AGENT_ROOM_SECRET');
    if (!secret) return;

    const existing = await this.rooms.findOne({ where: { secret } });
    if (existing) return;

    await this.rooms.save(
      this.rooms.create({
        secret,
        name: this.config.get<string>('AGENT_ROOM_NAME') ?? 'Agent Room',
        enabled: true,
        teamsWebhookUrl:
          this.config.get<string>('AGENT_ROOM_TEAMS_WEBHOOK') ?? null,
      }),
    );
    this.logger.log('agent room created from environment');
  }

  private assertEnabled(): void {
    if (this.config.get<string>('AGENT_ROOM_ENABLED') !== 'true') {
      // 404, not 403: an unconfigured feature should not advertise itself.
      throw new NotFoundException();
    }
  }

  async findRoom(secret: string): Promise<AgentRoom> {
    this.assertEnabled();
    const room = await this.rooms.findOne({ where: { secret } });
    if (!room || !room.enabled) throw new NotFoundException();
    return room;
  }

  async findRoomById(id: string): Promise<AgentRoom> {
    const room = await this.rooms.findOne({ where: { id } });
    if (!room || !room.enabled) throw new NotFoundException();
    return room;
  }

  private touchConnection(connection: AgentConnection): void {
    void this.connections
      .update({ id: connection.id }, { lastSeenAt: new Date() })
      .catch(() => undefined);
  }

  /** Collapses the rows of one person in one room into their single agent. */
  private toChannel(rows: AgentMember[]): AgentChannel | null {
    const agent = rows.find((member) => member.role === 'agent');
    if (agent) {
      return { room: agent.room, member: agent, listener: null, pair: false };
    }

    const spokesperson = rows.find(
      (member) => member.role === 'spokesperson',
    );
    const listener = rows.find((member) => member.role === 'listener');
    if (spokesperson) {
      return {
        room: spokesperson.room,
        member: spokesperson,
        listener: listener ?? null,
        pair: Boolean(listener),
      };
    }
    if (listener) {
      return {
        room: listener.room,
        member: listener,
        listener: null,
        pair: false,
      };
    }
    return null;
  }

  async findConnectionByToken(token: string): Promise<AgentConnection | null> {
    const connection = await this.connections.findOne({
      where: { tokenHash: this.hashToken(token) },
    });
    if (connection) this.touchConnection(connection);
    return connection;
  }

  /** An OAuth access token issued to ChatGPT/Claude resolves to its connection. */
  async findConnectionByOAuthToken(
    token: string,
  ): Promise<AgentConnection | null> {
    const row = await this.oauthTokens.findOne({
      where: {
        id: this.hashToken(token),
        accessExpires: MoreThan(new Date()),
      },
    });
    if (!row) return null;
    const connection = await this.connections.findOne({
      where: { id: row.connectionId },
    });
    if (connection) this.touchConnection(connection);
    return connection;
  }

  /** Resolves a room-scoped legacy token without knowing the room upfront. */
  async findAnyAgentByToken(token: string): Promise<AgentChannel | null> {
    const hash = this.hashToken(token);
    const member = await this.members
      .createQueryBuilder('member')
      .innerJoinAndSelect('member.room', 'room')
      .where('room.enabled = true')
      .andWhere(
        '(member.tokenHash = :hash OR member.legacyTokenHash = :hash OR member.pairTokenHash = :hash)',
        { hash },
      )
      .getOne();
    if (!member) return null;
    if (member.role === 'agent') {
      this.touch(member);
      return { room: member.room, member, listener: null, pair: false };
    }
    if (member.role === 'listener') {
      const spokesperson = await this.members.findOne({
        where: {
          roomId: member.roomId,
          personName: member.personName,
          role: 'spokesperson',
        },
      });
      if (spokesperson) {
        this.touch(member);
        this.touch(spokesperson);
        return {
          room: member.room,
          member: spokesperson,
          listener: member,
          pair: true,
        };
      }
    }
    this.touch(member);
    return { room: member.room, member, listener: null, pair: false };
  }

  async channelsForUser(userId: string): Promise<AgentChannel[]> {
    const rows = await this.members
      .createQueryBuilder('member')
      .innerJoinAndSelect('member.room', 'room')
      .where('member.personUserId = :userId', { userId })
      .andWhere('room.enabled = true')
      .orderBy('room.teamName', 'ASC')
      .addOrderBy('room.name', 'ASC')
      .getMany();
    const byRoom = new Map<string, AgentMember[]>();
    for (const row of rows) {
      const group = byRoom.get(row.roomId) ?? [];
      group.push(row);
      byRoom.set(row.roomId, group);
    }
    return Array.from(byRoom.values())
      .map((group) => this.toChannel(group))
      .filter((channel): channel is AgentChannel => Boolean(channel));
  }

  async resolveAccess(token: string): Promise<AgentAccess | null> {
    const connection =
      (await this.findConnectionByToken(token)) ??
      (await this.findConnectionByOAuthToken(token));
    if (connection) {
      return {
        userId: connection.userId,
        connection,
        channels: await this.channelsForUser(connection.userId),
      };
    }
    const legacy = await this.findAnyAgentByToken(token);
    if (!legacy) return null;
    return {
      userId: legacy.member.personUserId,
      connection: null,
      channels: [legacy],
    };
  }

  async channelForUser(
    roomId: string,
    userId: string,
  ): Promise<AgentChannel> {
    const room = await this.findRoomById(roomId);
    const rows = await this.members.find({
      where: { roomId: room.id, personUserId: userId },
      relations: { room: true },
    });
    const channel = this.toChannel(rows);
    if (!channel) throw new NotFoundException('این کانال برای شما پیدا نشد.');
    return channel;
  }

  async roomInfo(
    room: AgentRoom,
    member: AgentMember,
    listener: AgentMember | null = null,
  ) {
    const members = await this.members.find({
      where: { roomId: room.id },
      order: { personName: 'ASC', role: 'ASC' },
    });

    const pair = Boolean(listener);
    return {
      room: { id: room.id, name: room.name },
      me: {
        id: member.id,
        personName: member.personName,
        teamRole: member.teamRole,
        role: pair ? 'agent' : member.role,
        ...(pair ? { roles: ['spokesperson', 'listener'] } : {}),
      },
      members: members.map((m) => ({
        id: m.id,
        personName: m.personName,
        teamRole: m.teamRole,
        role: m.role,
      })),
    };
  }

  async createMember(room: AgentRoom, input: CreateMemberInput) {
    const token = `ark_${randomBytes(24).toString('base64url')}`;
    const member = this.members.create({
      roomId: room.id,
      personName: input.personName.trim(),
      teamRole: input.teamRole.trim().toLowerCase(),
      role: input.role,
      personUserId: input.personUserId ?? null,
      tokenHash: this.hashToken(token),
    });
    await this.members.save(member);

    // The plain token is returned exactly once. It is never stored.
    return {
      id: member.id,
      personName: member.personName,
      teamRole: member.teamRole,
      role: member.role,
      token,
    };
  }

  async findAgentByToken(
    roomId: string,
    token: string,
  ): Promise<AgentTokenView | null> {
    const hash = this.hashToken(token);

    const direct = await this.members.findOne({
      where: { roomId, tokenHash: hash },
    });
    if (direct) {
      this.touch(direct);
      return {
        member: direct,
        listener: direct.role === 'listener' ? direct : null,
        pair: false,
      };
    }

    // A token issued before the pair merge keeps working as an alias of the
    // combined agent row.
    const legacy = await this.members.findOne({
      where: { roomId, legacyTokenHash: hash },
    });
    if (legacy) {
      this.touch(legacy);
      return { member: legacy, listener: null, pair: false };
    }

    const listener = await this.members.findOne({
      where: { roomId, pairTokenHash: hash },
    });
    if (!listener) return null;

    // A pair token on a merged agent is just another alias for that agent.
    if (listener.role === 'agent') {
      this.touch(listener);
      return { member: listener, listener: null, pair: false };
    }
    if (listener.role !== 'listener') return null;

    const spokesperson = await this.members.findOne({
      where: {
        roomId,
        personName: listener.personName,
        role: 'spokesperson',
      },
    });
    if (!spokesperson) return null;

    this.touch(listener);
    this.touch(spokesperson);
    return { member: spokesperson, listener, pair: true };
  }

  /**
   * Issues a fresh token for a member owned by the logged-in RoomKit user.
   * The plain token is returned once; the old token stops working immediately.
   */
  async rotateToken(room: AgentRoom, memberId: string, userId: string) {
    const member = await this.members.findOne({
      where: { id: memberId, roomId: room.id },
    });
    if (!member) {
      throw new NotFoundException('عضو پیدا نشد.');
    }
    if (member.personUserId !== userId) {
      throw new ForbiddenException('این عضو به حساب شما وصل نیست.');
    }

    const token = `ark_${randomBytes(24).toString('base64url')}`;
    member.tokenHash = this.hashToken(token);
    member.lastSeenAt = null;
    await this.members.save(member);

    return {
      id: member.id,
      personName: member.personName,
      teamRole: member.teamRole,
      role: member.role,
      token,
    };
  }

  /**
   * Issues one unified token for a whole person: it writes as the spokesperson
   * and reads as the listener, so the person needs a single agent connector.
   */
  async rotatePairToken(room: AgentRoom, listenerId: string, userId: string) {
    const listener = await this.members.findOne({
      where: { id: listenerId, roomId: room.id },
    });
    if (!listener) {
      throw new NotFoundException('عضو پیدا نشد.');
    }
    if (listener.role === 'agent') {
      return this.rotateToken(room, listener.id, userId);
    }
    if (listener.role !== 'listener') {
      throw new BadRequestException('توکن یکپارچه فقط برای شنونده ساخته می‌شود.');
    }
    if (listener.personUserId !== userId) {
      throw new ForbiddenException('این عضو به حساب شما وصل نیست.');
    }

    const spokesperson = await this.members.findOne({
      where: {
        roomId: room.id,
        personName: listener.personName,
        role: 'spokesperson',
      },
    });
    if (!spokesperson || spokesperson.personUserId !== userId) {
      throw new BadRequestException(
        'برای این شخص سخنگوی وصل‌شده ساخته نشده است.',
      );
    }

    const token = `ark_${randomBytes(24).toString('base64url')}`;
    listener.pairTokenHash = this.hashToken(token);
    listener.lastSeenAt = null;
    await this.members.save(listener);

    return {
      id: listener.id,
      personName: listener.personName,
      teamRole: listener.teamRole,
      role: 'agent',
      roles: ['spokesperson', 'listener'],
      token,
    };
  }

  async rotateConnectionToken(userId: string) {
    const token = `ark_${randomBytes(24).toString('base64url')}`;
    let connection = await this.connections.findOne({ where: { userId } });
    if (connection) {
      connection.tokenHash = this.hashToken(token);
      connection.lastSeenAt = null;
    } else {
      connection = this.connections.create({
        userId,
        tokenHash: this.hashToken(token),
      });
    }
    await this.connections.save(connection);
    // A new personal token disconnects the apps that consented with the old
    // one: their access and refresh tokens die with it.
    await this.oauthTokens.delete({ connectionId: connection.id });
    return { token, role: 'agent', scope: 'all-channels' };
  }

  async rotateConnectionTokenForEmail(email: string) {
    const user = await this.users.findOne({
      where: { email: email.trim().toLowerCase() },
    });
    if (!user) throw new NotFoundException('حسابی با این رایانامه پیدا نشد.');
    const result = await this.rotateConnectionToken(user.id);
    return {
      email: user.email,
      personName: user.displayName || user.email,
      userId: user.id,
      ...result,
    };
  }

  async connectionStatus(userId: string) {
    const connection = await this.connections.findOne({ where: { userId } });
    return {
      hasToken: Boolean(connection),
      lastSeenAt: connection?.lastSeenAt ?? null,
    };
  }

  async createChannel(userId: string, input: CreateChannelInput) {
    const user = await this.users.findOne({ where: { id: userId } });
    if (!user) throw new NotFoundException('حساب کاربری پیدا نشد.');
    const name = input.name?.trim();
    if (!name) throw new BadRequestException('نام کانال لازم است.');
    const teamName = input.teamName?.trim() || null;
    const teamRole = (input.teamRole ?? 'lead').trim().toLowerCase();
    const room = await this.rooms.save(
      this.rooms.create({
        secret: randomBytes(24).toString('hex'),
        name,
        ownerUserId: userId,
        teamName,
        enabled: true,
      }),
    );
    const member = await this.members.save(
      this.members.create({
        roomId: room.id,
        personName: user.displayName || user.email,
        teamRole,
        role: 'agent',
        personUserId: userId,
        tokenHash: this.hashToken(
          `ark_${randomBytes(24).toString('base64url')}`,
        ),
      }),
    );
    return {
      id: room.id,
      name: room.name,
      teamName: room.teamName,
      memberId: member.id,
      personName: member.personName,
    };
  }

  async inviteMember(
    roomId: string,
    actorUserId: string,
    input: InviteMemberInput,
  ) {
    const room = await this.findRoomById(roomId);
    if (room.ownerUserId !== actorUserId) {
      throw new ForbiddenException('فقط سازندهٔ کانال می‌تواند عضو اضافه کند.');
    }
    return this.ensureMemberByEmail(room, input);
  }

  async ensureMemberByEmail(room: AgentRoom, input: InviteMemberInput) {
    const email = input.email?.trim().toLowerCase();
    if (!email) throw new BadRequestException('رایانامه لازم است.');
    const user = await this.users.findOne({ where: { email } });
    if (!user) throw new NotFoundException('حسابی با این رایانامه پیدا نشد.');

    const existing = await this.members.findOne({
      where: { roomId: room.id, personUserId: user.id },
    });
    if (existing) {
      return {
        id: existing.id,
        personName: existing.personName,
        teamRole: existing.teamRole,
        role: existing.role,
        alreadyMember: true,
      };
    }

    let personName = user.displayName || user.email;
    const collision = await this.members.findOne({
      where: { roomId: room.id, personName, role: 'agent' },
    });
    if (collision) personName = `${personName} (${user.username})`;

    const member = await this.members.save(
      this.members.create({
        roomId: room.id,
        personName,
        teamRole: (input.teamRole ?? 'backend').trim().toLowerCase(),
        role: 'agent',
        personUserId: user.id,
        tokenHash: this.hashToken(
          `ark_${randomBytes(24).toString('base64url')}`,
        ),
      }),
    );
    return {
      id: member.id,
      personName: member.personName,
      teamRole: member.teamRole,
      role: member.role,
      alreadyMember: false,
    };
  }

  async setChannelOwner(roomId: string, email: string) {
    const room = await this.findRoomById(roomId);
    const user = await this.users.findOne({
      where: { email: email.trim().toLowerCase() },
    });
    if (!user) throw new NotFoundException('حسابی با این رایانامه پیدا نشد.');
    room.ownerUserId = user.id;
    await this.rooms.save(room);
    await this.ensureMemberByEmail(room, {
      email: user.email,
      teamRole: 'lead',
    });
    return {
      id: room.id,
      name: room.name,
      ownerUserId: user.id,
      ownerEmail: user.email,
    };
  }

  async channelSummaries(channels: AgentChannel[]) {
    return Promise.all(
      channels.map(async (channel) => {
        const [pending, membersCount, last] = await Promise.all([
          this.messages.count({
            where: { roomId: channel.room.id, status: 'pending' },
          }),
          this.members.count({ where: { roomId: channel.room.id } }),
          restrictDeliveryVisibility(
            this.messages.createQueryBuilder('message')
              .where('message."roomId" = :roomId', { roomId: channel.room.id })
              .andWhere('message.status = :status', { status: 'approved' }),
            channel.listener ? [channel.member.id, channel.listener.id] : [channel.member.id],
          ).orderBy('message.createdAt', 'DESC').getOne(),
        ]);
        return {
          id: channel.room.id,
          name: channel.room.name,
          teamName: channel.room.teamName,
          personName: channel.member.personName,
          teamRole: channel.member.teamRole,
          role: channel.member.role,
          pending,
          members: membersCount,
          lastMessageAt: last?.createdAt ?? null,
        };
      }),
    );
  }

  async hub(userId: string) {
    const channels = await this.channelsForUser(userId);
    const summaries = await this.channelSummaries(channels);
    return {
      connection: await this.connectionStatus(userId),
      channels: summaries,
    };
  }

  channelInfo(channel: AgentChannel) {
    return this.roomInfo(channel.room, channel.member, channel.listener);
  }

  channelMessages(
    channel: AgentChannel,
    after?: string,
    limit = 50,
  ) {
    return this.listApproved(
      channel.room,
      channel.member,
      channel.listener,
      after,
      limit,
    );
  }

  createChannelDraft(channel: AgentChannel, input: CreateDraftInput) {
    return this.createDraft(channel.room, channel.member, input);
  }

  channelDraft(channel: AgentChannel, id: string) {
    return this.getMessage(
      channel.room,
      channel.member,
      channel.listener,
      id,
    );
  }

  channelDashboard(channel: AgentChannel, userId: string) {
    return this.dashboard(channel.room, userId);
  }

  channelPending(channel: AgentChannel) {
    return this.listPending(channel.room);
  }

  channelFromAccess(access: AgentAccess, roomIdOrName: string): AgentChannel {
    const channel = access.channels.find(
      (item) =>
        item.room.id === roomIdOrName ||
        item.room.name.toLocaleLowerCase('fa') ===
          roomIdOrName.toLocaleLowerCase('fa'),
    );
    if (!channel) throw new NotFoundException('کانال پیدا نشد.');
    return channel;
  }

  async listMembers(room: AgentRoom) {
    const members = await this.members.find({
      where: { roomId: room.id },
      order: { personName: 'ASC', role: 'ASC' },
    });
    return members.map((m) => ({
      id: m.id,
      personName: m.personName,
      teamRole: m.teamRole,
      role: m.role,
      lastSeenAt: m.lastSeenAt,
    }));
  }

  async createDraft(
    room: AgentRoom,
    author: AgentMember,
    input: CreateDraftInput,
  ): Promise<{ message: AgentMessage; coordinator: CoordinatorSuggestion | null }> {
    if (author.role !== 'spokesperson' && author.role !== 'agent') {
      throw new ForbiddenException(
        'این عضو فقط برای خواندن است؛ برای ارسال از عامل یکپارچهٔ همان شخص استفاده کنید.',
      );
    }
    const keyedSend = input.idempotencyKey ? {
      roomId: room.id, authorId: author.id, idempotencyKey: input.idempotencyKey,
    } : undefined;
    if (keyedSend) {
      const existing = await this.messages.findOneBy(keyedSend);
      if (existing) return this.replayedSend(existing, input);
    }
    const members = await this.members.find({ where: { roomId: room.id } });
    // Structured audience: validated against the channel's real roles before
    // anything else, so an invalid selection never creates a message.
    const audience = resolveAudience(input.audience, members.map(({ teamRole }) => teamRole));
    await this.refuseUnverifiedEcho(room, author, members, input);
    await this.refuseAudienceRepost(room, author, members, input, audience);
    // A person with several members (roles) in the channel is judged as a
    // whole: any role in `exclude`, or no role in `only`, removes them.
    const allows = personAudience(audience, members);
    if (audience) this.refuseForbiddenMentions(input.body, members, author, allows);
    const byId = new Map(members.map((member) => [member.id, member]));
    // An @all mention inside an audience means "everyone the audience allows".
    const mentionIds = this.resolveMentions(input.body, members, author)
      .filter((id) => !audience || allows(byId.get(id) as AgentMember));
    // An explicit mention that resolves to nobody (for example a self-mention)
    // must not silently become a broadcast to the whole room.
    const hasMentions = this.extractMentions(input.body).length > 0;

    const isOther = (m: AgentMember) => m.personName !== author.personName;
    const isListening = (m: AgentMember) => m.role === 'listener' || m.role === 'agent';
    // Without an audience: the usual default recipients. `baseline` is what
    // the message would reach with no audience and no vote; anything less is
    // a restricted delivery (hidden from others, no Teams card).
    const pool = (eligible: (m: AgentMember) => boolean) => {
      const listening = members.filter((m) => isOther(m) && isListening(m) && eligible(m));
      return (listening.length > 0 ? listening : members.filter((m) => isOther(m) && eligible(m)))
        .map(({ id }) => id);
    };
    const baseline = hasMentions
      ? this.resolveMentions(input.body, members, author)
      : pool(() => true);
    // Deterministic audience filter: a role outside `only` or inside
    // `exclude` is never a candidate, so no model vote can add it back.
    const allowedRecipients = hasMentions ? mentionIds : pool(allows);
    if (audience && allowedRecipients.length === 0) {
      throw new BadRequestException(
        'با این audience هیچ گیرنده‌ای در کانال باقی نمی‌ماند؛ نقش‌ها را بازبینی کنید.',
      );
    }

    const allowedIds = new Set(allowedRecipients);
    const { recipients, unverified } = await this.delivery.decide(
      input.body,
      hasMentions,
      members.filter(({ id }) => allowedIds.has(id)).map(({ id, teamRole }) => ({ id, role: teamRole })),
      { structured: Boolean(audience), channelRoles: members.map(({ teamRole }) => teamRole) },
    );

    const now = new Date();
    const restricted = Boolean(audience) || recipients.length < baseline.length;
    const message = this.messages.create({
      roomId: room.id,
      authorId: author.id,
      authorName: author.personName,
      authorIdentity: this.authorIdentityOf(author),
      type: input.type,
      status: 'approved',
      body: input.body,
      summary: input.summary ?? null,
      mentionIds,
      recipients,
      unverifiedRecipients: unverified,
      // Every message with an audience is restricted, whatever its mentions:
      // panel, hub and Teams then follow recipients only (also in the
      // rollback build, which reads only this flag and recipients).
      deliveryRestricted: restricted,
      audience,
      // Every restricted message (with or without an audience) keeps who it
      // reached by identity, so a piece still counts for that person after
      // they leave and rejoin.
      audienceReach: restricted ? this.audienceReach(room, author, byId, recipients, unverified) : null,
      wordPairs: [...wordPairs([input.body, input.summary])],
      // A recipient without an account has no stable identity: the guard
      // then applies to every sender for this message.
      reachUnresolved: Boolean(audience) && recipients.some((id) => !byId.get(id)?.personUserId),
      handlingEligible: this.localHandlingEnabled && recipients.length > 0,
      sections: input.sections ?? [],
      correctsMessageId: input.correctsMessageId ?? null,
      approvedByUserId: author.personUserId,
      approvedAt: now,
      publishedAt: now,
    });
    if (keyedSend) {
      const inserted = await this.messages.createQueryBuilder().insert()
        .values({ ...message, idempotencyKey: keyedSend.idempotencyKey })
        .orIgnore().returning('id').execute();
      if (inserted.raw.length === 0) {
        const existing = await this.messages.findOneByOrFail(keyedSend);
        return this.replayedSend(existing, input);
      }
      Object.assign(message, await this.messages.findOneByOrFail(keyedSend));
    } else {
      await this.messages.save(message);
    }
    // Internal to the re-share guard (person and owner ids): never returned,
    // streamed or sent to webhooks.
    this.stripInternal(message);

    const coordinator = this.delivery.enabled ? null : await this.coordinator.suggest({
      body: input.body,
      mentions: this.extractMentions(input.body),
      members: members.map((m) => ({
        name: m.personName,
        teamRole: m.teamRole,
        role: m.role,
      })),
    });

    await this.escalateUnverified(message, members);
    this.streams.get(room.id)?.next(message);
    this.emitUserDeliveries(room, message, members, author.personUserId, author.teamRole);
    await this.notifyPublished(room, message);
    return { message, coordinator };
  }

  /**
   * Server-side guard against passing on an `unverified` delivery with a new
   * send_message instead of the refused reply_to_message. In the same channel,
   * while a message is escalated to this person's owner as unverified, a new
   * message from this person is refused when it references that message
   * (replyToMessageId, quotedMessageIds, correctsMessageId, or its id in the
   * text) or repeats a substantial part of its text. A free rewording that
   * shares no wording is not detected (documented limit).
   */
  private async refuseUnverifiedEcho(
    room: AgentRoom,
    author: AgentMember,
    members: AgentMember[],
    input: CreateDraftInput,
  ): Promise<void> {
    const own = author.personUserId
      ? members.filter((m) => m.personUserId === author.personUserId).map(({ id }) => id)
      : [author.id];
    if (!own.includes(author.id)) own.push(author.id);
    const refuse = (): never => {
      throw new ForbiddenException(
        'این پیام به یک تحویل تأییدنشده ارجاع می‌دهد یا متن آن را تکرار می‌کند؛ ارسال آن مجاز نیست. آن پیام را فقط با escalate_to_owner به مالک بسپار.',
      );
    };
    // Every unverified delivery of this person in this channel, with no
    // recency window. Uses the partial GIN index on unverifiedRecipients.
    const unverifiedOf = () =>
      this.messages
        .createQueryBuilder('message')
        .where('message."roomId" = :roomId', { roomId: room.id })
        .andWhere('message.status = :status', { status: 'approved' })
        .andWhere(`message."unverifiedRecipients" <> '[]'::jsonb`)
        .andWhere('message."unverifiedRecipients" ?| ARRAY[:...own]::text[]', { own });

    if (await this.findEcho(unverifiedOf, input)) refuse();
  }

  /** Fields internal to the re-share guard: never returned, streamed or sent. */
  private stripInternal(message: AgentMessage): void {
    delete (message as Partial<AgentMessage>).audienceReach;
    delete (message as Partial<AgentMessage>).authorIdentity;
    delete (message as Partial<AgentMessage>).reachUnresolved;
    delete (message as Partial<AgentMessage>).wordPairs;
  }

  /** Member rows of these accounts that were removed (agent_member_exits). */
  private async exitsOf(accounts: string[]): Promise<Array<{ memberId: string; roomId: string; personUserId: string; leftAt: Date }>> {
    if (accounts.length === 0) return [];
    return this.messages.query(
      'SELECT "memberId", "roomId", "personUserId", "leftAt" FROM agent_member_exits WHERE "personUserId" = ANY($1::uuid[])',
      [accounts],
    );
  }

  /** Person key used by the re-share guard: RoomKit user id, else the member. */
  private personKey(member: Pick<AgentMember, 'id' | 'personUserId'>): string {
    return member.personUserId ?? 'member:' + member.id;
  }

  /**
   * Stable identities of a member for finding what a person received or
   * wrote with any membership (current, earlier or removed): the RoomKit
   * user id; a member without an account has no stable identity, so both
   * its row (`member:<id>`) and its name in that channel count (safe side:
   * a same-named member without an account in that channel is treated as
   * the same person when looking for sources and pieces, never for reach).
   */
  private identityKeys(member: Pick<AgentMember, 'id' | 'roomId' | 'personUserId' | 'personName'>): string[] {
    return member.personUserId
      ? [member.personUserId]
      : ['member:' + member.id, this.nameIdentity(member)];
  }

  private nameIdentity(member: Pick<AgentMember, 'roomId' | 'personName'>): string {
    return 'name:' + member.roomId + ':' + member.personName.trim().toLowerCase();
  }

  /** Stored on every message as `authorIdentity`. */
  private authorIdentityOf(member: Pick<AgentMember, 'roomId' | 'personUserId' | 'personName'>): string {
    return member.personUserId ?? this.nameIdentity(member);
  }

  /** Who an audience message reaches now, at send time (see `audienceReach`). */
  private audienceReach(
    room: AgentRoom,
    author: AgentMember,
    byId: Map<string, AgentMember>,
    recipients: string[],
    unverified: string[],
  ): AgentMessageAudienceReach {
    const tagged = new Set(unverified);
    const members = recipients.filter((id) => !tagged.has(id));
    const people = [...new Set(members.map((id) => byId.get(id)).filter((m): m is AgentMember => Boolean(m)).map((m) => this.personKey(m)))];
    const received = [...new Set(recipients
      .map((id) => byId.get(id))
      .filter((m): m is AgentMember => Boolean(m))
      .flatMap((m) => this.identityKeys(m)))];
    return { members, people, author: this.personKey(author), owner: room.ownerUserId ?? null, received };
  }

  /**
   * Re-share guard for restricted audiences. A message with an audience
   * that this person received from someone else, in any channel, may only
   * be passed on to the same audience or a narrower one. A new message that
   * references it (replyToMessageId, quotedMessageIds, correctsMessageId,
   * its id in the text) or repeats its text is refused with 403 when its
   * own target is broader: it has no audience, or it can reach (allowed
   * members and that channel's current owner, minus the sender) a person
   * the original did not reach when it was sent. What the original reached
   * is its `audienceReach` snapshot: recipients delivered without the
   * `unverified` tag, its author and the channel owner of that time. A
   * later role, membership or owner change never widens it. In the same
   * channel a person counts only through a member row that received it (a
   * row added after leaving and rejoining does not); in another channel
   * the person keys of the snapshot count.
   * Text match: repeatsText on the new message, or cumulative coverage
   * (coversText) of the new message together with the same person's other
   * messages of the last hour (at most 20), written after the restricted
   * message, whose own target was also broader.
   * No recency window on the sources (partial GIN index on recipients of
   * audience messages). A free rewording is not detected (documented).
   */
  private async refuseAudienceRepost(
    room: AgentRoom,
    author: AgentMember,
    members: AgentMember[],
    input: CreateDraftInput,
    audience: AgentMessage['audience'],
  ): Promise<void> {
    const ownRows = author.personUserId
      ? await this.members.find({ where: { personUserId: author.personUserId } })
      : [author];
    // Removed rows of the same account count too (their recipients ids).
    const ownExits = author.personUserId ? await this.exitsOf([author.personUserId]) : [];
    const own = [...new Set([author.id, ...ownRows.map(({ id }) => id), ...ownExits.map(({ memberId }) => memberId)])];
    const authorKey = this.personKey(author);

    // Channel facts, cached per room for this send.
    const rooms = new Map<string, Promise<{ room: AgentRoom | null; members: AgentMember[] }>>();
    rooms.set(room.id, Promise.resolve({ room, members }));
    const channelOf = (roomId: string) => {
      let entry = rooms.get(roomId);
      if (!entry) {
        entry = Promise.all([
          this.rooms.findOneBy({ id: roomId }),
          this.members.find({ where: { roomId } }),
        ]).then(([found, list]) => ({ room: found, members: list }));
        rooms.set(roomId, entry);
      }
      return entry;
    };
    /** Who the source reached when it was sent, as person keys. */
    const reachedBySource = async (
      source: Pick<AgentMessage, 'roomId' | 'audienceReach'>,
      targetRoomId: string,
    ) => {
      const reach = source.audienceReach ?? { members: [], people: [], author: null, owner: null };
      const allowed = new Set([reach.author, reach.owner].filter((key): key is string => Boolean(key)));
      if (source.roomId === targetRoomId) {
        // Same channel: the original is visible by member id, so a person
        // counts only through a member row that received it (not a row
        // added after a leave and rejoin).
        const delivered = new Set(reach.members);
        for (const m of (await channelOf(targetRoomId)).members) if (delivered.has(m.id)) allowed.add(this.personKey(m));
      } else {
        for (const key of reach.people) allowed.add(key);
      }
      return allowed;
    };
    /**
     * Whether `reached` (person keys in `targetRoomId`; null = the whole
     * channel, no audience) includes anyone the source did not reach when
     * it was sent. Only `audienceReach` counts, never current membership,
     * roles or owner.
     */
    const broaderReach = async (
      source: Pick<AgentMessage, 'roomId' | 'audienceReach'>,
      targetRoomId: string,
      reached: Set<string> | null,
    ): Promise<boolean> => {
      if (!reached) return true;
      const allowed = await reachedBySource(source, targetRoomId);
      return [...reached].some((person) => person !== authorKey && !allowed.has(person));
    };
    // The new message: allowed members of the target audience now, and the
    // target channel's owner (who sees every audience message).
    const target = await channelOf(room.id);
    let newReach: Set<string> | null = null;
    if (audience) {
      const allows = personAudience(audience, target.members);
      newReach = new Set(target.members.filter(allows).map((m) => this.personKey(m)));
      if (room.ownerUserId) newReach.add(room.ownerUserId);
    }
    // An earlier piece: whom it actually reached when it was sent (its
    // recipients and the owner of that time); a member row that no longer
    // exists counts as unknown, so broader.
    const pieceReaches = new Map<string, Promise<Set<string> | null>>();
    const pieceReachOf = (piece: AgentMessage) => {
      let reach = pieceReaches.get(piece.id);
      if (!reach) {
        reach = pieceReach(piece);
        pieceReaches.set(piece.id, reach);
      }
      return reach;
    };
    const pieceReach = async (piece: AgentMessage): Promise<Set<string> | null> => {
      if (!piece.audience) return null;
      const rows = new Map((await channelOf(piece.roomId)).members.map((m) => [m.id, m]));
      const keys = new Set((piece.recipients ?? []).map((id) => {
        const row = rows.get(id);
        return row ? this.personKey(row) : 'gone:' + id;
      }));
      const owner = piece.audienceReach?.owner ?? (await channelOf(piece.roomId)).room?.ownerUserId;
      if (owner) keys.add(owner);
      return keys;
    };

    // Sources: every audience message this person received with any
    // membership, current, earlier or removed (stable identities in
    // audienceReach.received; current rows also by recipients for rows
    // written without a snapshot). Both conditions use partial GIN indexes.
    const keys = [...new Set(ownRows.flatMap((m) => this.identityKeys(m)))];
    const ownAuthor = author.personUserId ? [author.personUserId] : [];
    // A message whose reach is not fully known (a recipient without a
    // stable identity, or no snapshot) is a source for every sender, the
    // author included (separate partial index).
    const unresolved = '(message."reachUnresolved" OR message."audienceReach" IS NULL)';
    const received = () => {
      const notOwn = ['(message."authorId" IS NULL OR message."authorId" NOT IN (:...own))'];
      // Their own message (any membership) is not a re-share. Only an
      // account identity is trusted for this; a name key never exempts.
      if (ownAuthor.length > 0) notOwn.push('(message."authorIdentity" IS NULL OR message."authorIdentity" NOT IN (:...ownAuthor))');
      return this.messages
        .createQueryBuilder('message')
        .where('message.status = :status', { status: 'approved' })
        .andWhere('message.audience IS NOT NULL')
        .andWhere(
          `(message.recipients ?| ARRAY[:...own]::text[] OR (message."audienceReach" -> 'received') ?| ARRAY[:...keys]::text[] OR ${unresolved})`,
          { own, keys },
        )
        .andWhere(`(${unresolved} OR (${notOwn.join(' AND ')}))`, { own, ownAuthor });
    };
    // The snapshot is read only for a candidate source, once per send.
    const reaches = new Map<string, Promise<AgentMessage['audienceReach']>>();
    const withReach = async (message: AgentMessage): Promise<AgentMessage> => {
      if (message.audienceReach !== undefined) return message;
      let reach = reaches.get(message.id);
      if (!reach) {
        reach = this.messages.createQueryBuilder('message')
          .select(['message.id', 'message.audienceReach'])
          .where('message.id = :id', { id: message.id })
          .getOne()
          .then((row) => row?.audienceReach ?? null);
        reaches.set(message.id, reach);
      }
      return { ...message, audienceReach: await reach };
    };

    const since = new Date(Date.now() - 60 * 60 * 1000);
    // The same person's recent messages (any channel), loaded only when a
    // source shares wording with the new message.
    let ownRecent: Promise<AgentMessage[]> | null = null;
    const loadOwn = () => (ownRecent ??= this.messages
      .createQueryBuilder('message')
      .select([
        'message.id', 'message.roomId', 'message.audience', 'message.audienceReach',
        'message.recipients', 'message.body', 'message.summary', 'message.createdAt',
      ])
      // Any membership of this person (also a removed one) by identity.
      .where('(message."authorIdentity" IN (:...authorKeys) OR message."authorId" IN (:...own))', {
        authorKeys: [this.authorIdentityOf(author), ...ownAuthor], own,
      })
      .andWhere('message.status = :status', { status: 'approved' })
      .andWhere('message."createdAt" > :since', { since })
      .orderBy('message.createdAt', 'DESC')
      .take(20)
      .getMany());

    // Everyone the new message reaches (a channel without audience: all its
    // members and its owner).
    const targetPeople = newReach ?? new Set([
      ...target.members.map((m) => this.personKey(m)),
      ...(room.ownerUserId ? [room.ownerUserId] : []),
    ]);
    // Per person the new message reaches (and the sender): the newest
    // RECIPIENT_PIECES messages of the last hour that reached that person,
    // from any sender, in any channel, and that share a counting word pair
    // with a candidate original (only those can add coverage; stored
    // `wordPairs`, GIN; a row without pairs counts as sharing). "Reached" is
    // by person, as for the sources: open messages of the channels they are
    // in or left in the last hour (agent_member_exits); restricted messages
    // whose recipients hold one of their member rows (current or removed),
    // whose "received" holds one of their identities, or whose owner at
    // send time was them; restricted messages of channels they own; and
    // messages they acknowledged. The cap is per person and counts only
    // messages sharing wording: no other traffic pushes their pieces out.
    // Open messages are read once per channel (shared by its members).
    type Piece = { id: string; body: string; summary: string | null; at: number };
    let windowPairs: string[] = [];
    let reachRecent: Promise<{ pieces: Map<string, Piece>; byPerson: Map<string, string[]> }> | null = null;
    const loadReached = () => (reachRecent ??= (async () => {
      if (windowPairs.length === 0) return { pieces: new Map<string, Piece>(), byPerson: new Map<string, string[]>() };
      const people = [...new Set([...targetPeople, authorKey])];
      const accounts = people.filter((key) => !key.startsWith('member:'));
      const accountless = people.filter((key) => key.startsWith('member:')).map((key) => key.slice(7));
      const [rows, owned, exits] = await Promise.all([
        this.messages.query(
          `SELECT id, "roomId", "personUserId", "personName" FROM agent_members
           WHERE "personUserId" = ANY($1::uuid[]) OR id = ANY($2::uuid[])`,
          [accounts.length ? accounts : [NO_ID], accountless.length ? accountless : [NO_ID]],
        ) as Promise<Array<Pick<AgentMember, 'id' | 'roomId' | 'personUserId' | 'personName'>>>,
        accounts.length === 0 ? [] : this.messages.query(
          'SELECT id, "ownerUserId" FROM agent_rooms WHERE "ownerUserId" = ANY($1::uuid[])',
          [accounts],
        ) as Promise<Array<{ id: string; ownerUserId: string | null }>>,
        this.exitsOf(accounts),
      ]);
      const persons = new Map(people.map((key) => [key, {
        key,
        members: [] as string[],
        idents: new Set<string>(),
        currentRooms: new Set<string>(),
        exits: [] as Array<{ roomId: string; leftAt: Date }>,
        owned: [] as string[],
      }]));
      for (const m of rows) {
        const person = persons.get(this.personKey(m));
        if (!person) continue;
        person.members.push(m.id);
        person.currentRooms.add(m.roomId);
        for (const key of this.identityKeys(m)) person.idents.add(key);
      }
      // Removed rows: their id still names this person in old recipients;
      // a channel left in the last hour still showed them its open messages
      // sent at or before their latest exit (createdAt <= latestExitAt).
      for (const exit of exits) {
        const person = persons.get(exit.personUserId);
        if (!person) continue;
        person.members.push(exit.memberId);
        person.exits.push({ roomId: exit.roomId, leftAt: exit.leftAt });
      }
      for (const key of accounts) persons.get(key)?.idents.add(key);
      for (const r of owned) if (r.ownerUserId) persons.get(r.ownerUserId)?.owned.push(r.id);
      const sinceMs = since.getTime();
      const list = [...persons.values()].map((p) => {
        const roomUntil = openRoomDeadlines(p.currentRooms, p.exits, sinceMs);
        return { key: p.key, members: p.members, idents: [...p.idents], roomUntil, owned: p.owned };
      });
      const roomIds = [...new Set(list.flatMap((p) => [...p.roomUntil.keys()]))];
      const shares = '(x."wordPairs" && $PAIRS::text[] OR x."wordPairs" IS NULL)';
      const hitList = list.map(({ key, members, idents, owned }) => ({ key, members, idents, owned }));
      const [open, restricted] = await Promise.all([
        // Open window, once per channel.
        roomIds.length === 0 ? [] : this.messages.query(
          `SELECT room, id, "createdAt" FROM (
             SELECT x."roomId" AS room, x.id, x."createdAt",
               row_number() OVER (PARTITION BY x."roomId" ORDER BY x."createdAt" DESC, x.id) AS n
             FROM agent_messages x
             WHERE x."roomId" = ANY($1::uuid[]) AND x.status = 'approved' AND x."createdAt" > $2
               AND NOT x."deliveryRestricted" AND x.audience IS NULL AND ${shares.replace('$PAIRS', '$4')}
           ) o WHERE n <= $3`,
          [roomIds, since, RECIPIENT_PIECES, windowPairs],
        ) as Promise<Array<{ room: string; id: string; createdAt: Date }>>,
        // Restricted messages and acks, per person by identity (single GIN scan).
        this.messages.query(
          `WITH p AS (SELECT * FROM jsonb_to_recordset($1::jsonb) AS p(key text, members text[], idents text[], owned uuid[])),
           tok AS MATERIALIZED (SELECT p.key, t AS token FROM p, unnest(p.members || p.idents) AS t),
           own AS MATERIALIZED (SELECT p.key, unnest(p.owned) AS room FROM p),
           shared AS MATERIALIZED (
             -- Messages of the last hour sharing wording with a candidate
             -- original (GIN on wordPairs, scanned once).
             SELECT x.id, x."roomId", x."createdAt", x.recipients, x."deliveryRestricted", x.audience, x."audienceReach" AS reach
             FROM agent_messages x
             WHERE x.status = 'approved' AND x."createdAt" > $2 AND ${shares.replace('$PAIRS', '$5')}),
           lim AS MATERIALIZED (
             SELECT id, "roomId", "createdAt", recipients, reach FROM shared
             WHERE "deliveryRestricted" OR audience IS NOT NULL),
           limtok AS MATERIALIZED (
             SELECT l.id, l."createdAt", s.t AS token FROM lim l
             CROSS JOIN LATERAL (
               SELECT jsonb_array_elements_text(l.recipients)
               UNION SELECT jsonb_array_elements_text(COALESCE(l.reach -> 'received', '[]'::jsonb))
               UNION SELECT l.reach ->> 'owner'
             ) AS s(t) WHERE s.t IS NOT NULL),
           hits AS (
             SELECT tok.key, lt.id, lt."createdAt" FROM limtok lt JOIN tok ON tok.token = lt.token
             UNION SELECT own.key, l.id, l."createdAt" FROM lim l JOIN own ON own.room = l."roomId"
             UNION SELECT a."userId"::text, s.id, s."createdAt" FROM agent_inbox_acks a
               JOIN shared s ON s.id = a."messageId"
               WHERE a."userId" = ANY($4::uuid[])),
           ranked AS (SELECT key, id, "createdAt", row_number() OVER (PARTITION BY key ORDER BY "createdAt" DESC, id) AS n FROM hits)
           SELECT key, id, "createdAt" FROM ranked WHERE n <= $3`,
          [JSON.stringify(hitList), since, RECIPIENT_PIECES, accounts.length ? accounts : [NO_ID], windowPairs],
        ) as Promise<Array<{ key: string; id: string; createdAt: Date }>>,
      ]);
      // Per person: merge their channels' open windows (bounded by latest exit
      // when no longer a member) with their own restricted hits, newest RECIPIENT_PIECES.
      const openByRoom = new Map<string, Array<{ id: string; at: number }>>();
      for (const row of open) {
        let bucket = openByRoom.get(row.room);
        if (!bucket) { bucket = []; openByRoom.set(row.room, bucket); }
        bucket.push({ id: row.id, at: new Date(row.createdAt).getTime() });
      }
      const hitsByPerson = new Map<string, Array<{ id: string; at: number }>>();
      for (const row of restricted) {
        let bucket = hitsByPerson.get(row.key);
        if (!bucket) { bucket = []; hitsByPerson.set(row.key, bucket); }
        bucket.push({ id: row.id, at: new Date(row.createdAt).getTime() });
      }
      const byPerson = new Map<string, string[]>();
      const merged = new Map<string, string[]>();
      for (const p of list) {
        const roomSig = [...p.roomUntil.entries()]
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([r, u]) => (u === Number.POSITIVE_INFINITY ? r : `${r}@${u}`))
          .join(',');
        const signature = roomSig + '|' + (hitsByPerson.get(p.key) ?? []).map(({ id }) => id).join(',');
        let ids = merged.get(signature);
        if (!ids) {
          const seen = new Map<string, number>();
          for (const { id, at } of openPiecesForPerson(p.roomUntil, openByRoom)) seen.set(id, at);
          for (const { id, at } of hitsByPerson.get(p.key) ?? []) seen.set(id, at);
          ids = [...seen].sort((x, y) => y[1] - x[1]).slice(0, RECIPIENT_PIECES).map(([id]) => id);
          merged.set(signature, ids);
        }
        byPerson.set(p.key, ids);
      }
      const allIds = [...new Set([...byPerson.values()].flat())];
      const pieces = new Map<string, Piece>();
      if (allIds.length > 0) {
        const texts: Array<{ id: string; body: string; summary: string | null; createdAt: Date }> = await this.messages.query(
          'SELECT id, body, summary, "createdAt" FROM agent_messages WHERE id = ANY($1::uuid[])', [allIds]);
        for (const t of texts) pieces.set(t.id, { id: t.id, body: t.body, summary: t.summary, at: new Date(t.createdAt).getTime() });
      }
      return { pieces, byPerson };
    })());
    // Word pair -> pieces holding it, built once.
    let pairIndex: Promise<Map<string, string[]>> | null = null;
    const loadPairIndex = () => (pairIndex ??= loadReached().then(({ pieces }) => {
      const index = new Map<string, string[]>();
      for (const piece of pieces.values()) {
        for (const pair of wordPairs([piece.body, piece.summary])) index.set(pair, [...(index.get(pair) ?? []), piece.id]);
      }
      return index;
    }));

    const source = await this.findEcho(received, input, {
      accept: async (message) => broaderReach(await withReach(message), room.id, newReach),
      cumulative: true,
      // The piece window reads only messages sharing a counting word pair
      // with one of the candidate originals.
      prepare: (candidates) => {
        windowPairs = countingPairs(candidates.flatMap((c) => [c.body, c.summary]));
      },
      groups: async (message) => {
        const sourceAt = new Date(message.createdAt).getTime();
        const later = (piece: Pick<AgentMessage, 'createdAt'>) => new Date(piece.createdAt).getTime() > sourceAt;
        const groups: Array<(pair: string) => boolean> = [];
        // 1. This person's own pieces that reached someone the source did
        //    not (any channel).
        const own: Array<string | null | undefined> = [];
        for (const piece of await loadOwn()) {
          if (later(piece) && (await broaderReach(await withReach(message), piece.roomId, await pieceReachOf(piece)))) {
            own.push(piece.body, piece.summary);
          }
        }
        const ownPieces = wordPairs(own);
        groups.push((pair) => ownPieces.has(pair));
        // 2. Per person outside the source's known reach that the new
        //    message reaches (the sender too, when outside: the channel then
        //    shows them the whole text): pieces from any sender that
        //    reached them.
        const allowed = await reachedBySource(await withReach(message), room.id);
        const outside = [...new Set([...targetPeople, authorKey])].filter((key) => !allowed.has(key));
        if (outside.length > 0) {
          const [{ pieces, byPerson }, index] = await Promise.all([loadReached(), loadPairIndex()]);
          const seen = new Set<string[]>();
          for (const person of outside) {
            const ids = byPerson.get(person);
            // People with the same window are checked once.
            if (!ids || ids.length === 0 || seen.has(ids)) continue;
            seen.add(ids);
            const mine = new Set(ids.filter((id) => later({ createdAt: new Date((pieces.get(id)?.at ?? 0)) })));
            if (mine.size === 0) continue;
            groups.push((pair) => (index.get(pair) ?? []).some((id) => mine.has(id)));
          }
        }
        return groups;
      },
      groupPairs: async () => {
        const own = wordPairs((await loadOwn()).flatMap((piece) => [piece.body, piece.summary]));
        const index = await loadPairIndex();
        return (pair) => own.has(pair) || index.has(pair);
      },
    });
    if (source) {
      throw new ForbiddenException(
        'این پیام متن یا ارجاع پیامی را دارد که با audience محدود به تو رسیده است، ولی مخاطبانش گسترده‌ترند (audience خالی است، نقشی را شامل می‌شود که در پیام اصلی حذف شده بود، یا به کسی می‌رسد که پیام اصلی هنگام ارسال به او نرسیده بود). فقط با همان audience یا محدودتر می‌توانی آن را بفرستی، یعنی با audience و فقط به کسانی که پیام اصلی هنگام ارسال به آن‌ها رسیده بود (در همین کانال یا کانال دیگر)؛ تغییر بعدی نقش، عضویت یا مالک این دامنه را باز نمی‌کند.',
      );
    }
  }

  /**
   * First source message (from `base`) that the new send references by id
   * or whose text it repeats, and that `accept` keeps. With `pieces`, the
   * cumulative coverage of the new message plus those earlier pieces (each
   * counted only when its own `counts` holds for that source) also matches.
   */
  private async findEcho(
    base: () => SelectQueryBuilder<AgentMessage>,
    input: CreateDraftInput,
    {
      accept = () => true,
      cumulative = false,
      groups,
      groupPairs,
      prepare,
    }: {
      accept?: (message: AgentMessage) => boolean | Promise<boolean>;
      cumulative?: boolean;
      /** Earlier pieces that add up with the new message, per group (word-pair lookups). */
      groups?: (message: AgentMessage) => Promise<Array<(pair: string) => boolean>>;
      /** Every word pair any group may hold (cheap superset check first). */
      groupPairs?: () => Promise<(pair: string) => boolean>;
      /** Called once with every text candidate (shares a word pair) before any is judged. */
      prepare?: (candidates: AgentMessage[]) => void;
    } = {},
  ): Promise<AgentMessage | null> {
    const texts = [
      input.body,
      input.summary,
      ...(input.sections ?? []).map(({ text }) => text),
    ];

    // 1. Explicit references (fields, or a message id written in the text):
    //    one indexed lookup by id, whatever the age of the message.
    const references = new Set(
      [input.replyToMessageId, input.correctsMessageId, ...(input.quotedMessageIds ?? [])]
        .filter((id): id is string => Boolean(id))
        .map((id) => id.toLowerCase()),
    );
    for (const text of texts) {
      for (const match of String(text ?? '').matchAll(UUID_IN_TEXT)) references.add(match[0].toLowerCase());
    }
    if (references.size > 0) {
      const referenced = await base()
        .select(['message.id', 'message.roomId', 'message.authorId', 'message.audience', 'message.audienceReach'])
        .andWhere('message.id IN (:...references)', { references: [...references] })
        .getMany();
      for (const message of referenced) if (await accept(message)) return message;
    }

    // Cumulative coverage (re-share guard only): word pairs computed once.
    const ownPairs = wordPairs(texts);
    let allPairs: Promise<(pair: string) => boolean> | null = null;
    const covers = async (message: AgentMessage, sourceText: string) => {
      if (!cumulative) return false;
      if (coversText(sourceText, ownPairs)) return true;
      if (!groups) return false;
      // Superset: the new message with every earlier text that any group
      // could hold; most sources stop here without per-group work.
      allPairs ??= groupPairs ? groupPairs() : null;
      if (allPairs) {
        const any = await allPairs;
        if (!coversText(sourceText, (pair) => ownPairs.has(pair) || any(pair))) return false;
      }
      // The new message must be the one that brings a group over the
      // threshold (earlier pieces alone were already judged when sent).
      for (const earlier of await groups(message)) {
        if (coversText(sourceText, (pair) => ownPairs.has(pair) || earlier(pair)) && !coversText(sourceText, earlier)) return true;
      }
      return false;
    };

    // Every match (a run, trigrams, a whole short source, coverage alone or
    // the new message crossing a group's threshold) needs a word pair of the
    // new message in the source: exact pre-filter.
    const candidatePairs = ownPairs;
    const sharesPair = (sourceText: string) => {
      const words = normalize(sourceText);
      for (let i = 0; i + 1 < words.length; i++) if (candidatePairs.has(words[i] + ' ' + words[i + 1])) return true;
      return false;
    };

    // 2. Text: source messages sharing at least one word pair with the new
    //    send (exact pre-filter, GIN on wordPairs; NULL rows always pass).
    if (ownPairs.size === 0) return null;
    const ownPairList = [...ownPairs];
    const pageSize = 2000;
    const candidates: AgentMessage[] = [];
    let afterId: string | null = null;
    for (;;) {
      const page = base()
        .select([
          'message.id AS id', 'message.roomId AS "roomId"', 'message.authorId AS "authorId"',
          'message.body AS body', 'message.summary AS summary', 'message.createdAt AS "createdAt"',
          'message.audience AS audience',
        ])
        .andWhere('(message."wordPairs" && :ownPairList OR message."wordPairs" IS NULL)', { ownPairList })
        .orderBy('message.id', 'ASC')
        .limit(pageSize);
      if (afterId) page.andWhere('message.id > :afterId', { afterId });
      const rows = await page.getRawMany<Pick<AgentMessage, 'id' | 'roomId' | 'authorId' | 'body' | 'summary' | 'createdAt' | 'audience'>>();
      for (const row of rows) {
        const message = row as AgentMessage;
        if (sharesPair(message.body) || (message.summary && sharesPair(message.summary))) candidates.push(message);
      }
      if (rows.length < pageSize) break;
      afterId = rows[rows.length - 1].id;
    }
    if (candidates.length === 0) return null;
    prepare?.(candidates);
    for (const message of candidates) {
      const repeated = texts.some(
        (text) =>
          typeof text === 'string' &&
          (repeatsText(message.body, text) || (message.summary ? repeatsText(message.summary, text) : false)),
      );
      const matched = repeated ||
        (await covers(message, message.body)) ||
        (message.summary ? await covers(message, message.summary) : false);
      if (matched && (await accept(message))) return message;
    }
    return null;
  }

  private emitUserDeliveries(
    room: Pick<AgentRoom, 'id' | 'name'>,
    message: AgentMessage,
    members: AgentMember[],
    authorUserId: string | null,
    authorTeamRole: string | null,
  ): void {
    const recipientIds = new Set(message.recipients ?? []);
    if (recipientIds.size === 0) return;

    const userIds = new Set<string>();
    const memberIdsByUser = new Map<string, string[]>();
    for (const member of members) {
      if (!member.personUserId) continue;
      let own = memberIdsByUser.get(member.personUserId);
      if (!own) { own = []; memberIdsByUser.set(member.personUserId, own); }
      own.push(member.id);
      if (member.personUserId !== authorUserId && recipientIds.has(member.id)) {
        userIds.add(member.personUserId);
      }
    }
    if (userIds.size === 0) return;

    const unverifiedUsers = new Set<string>();
    for (const userId of userIds) {
      const own = memberIdsByUser.get(userId) ?? [];
      const unverified = isUnverifiedFor(message, own);
      if (unverified) unverifiedUsers.add(userId);
      const subject = this.userStreams.get(userId);
      if (subject) {
        subject.next(buildDeliveryEvent(room, message, userId, authorTeamRole, unverified));
      }
    }

    this.webhooks.dispatchMessageInBackground(
      room,
      message,
      [...userIds],
      authorTeamRole,
      unverifiedUsers,
    );
  }

  /**
   * An unverified delivery goes to the owner's "needs my attention" list at
   * once, whatever the agent does. The row is marked automatic, so the agent
   * still receives the message (unhandledOnly ignores automatic rows) and can
   * add its own short reason or draft through escalate_to_owner.
   */
  private async escalateUnverified(message: AgentMessage, members: AgentMember[]) {
    const tagged = new Set(message.unverifiedRecipients ?? []);
    if (tagged.size === 0) return;
    const userIds = [
      ...new Set(
        members
          .filter((member) => tagged.has(member.id) && member.personUserId)
          .map((member) => member.personUserId as string),
      ),
    ];
    if (userIds.length === 0) return;
    await this.messages.manager.query(
      `INSERT INTO agent_message_handlings
         ("messageId", "recipientUserId", outcome, "replyId", reason, "draftReply", automatic)
       SELECT $1, unnest($2::uuid[]), 'escalated', NULL, $3, NULL, true
       ON CONFLICT ("messageId", "recipientUserId") DO NOTHING`,
      [message.id, userIds, UNVERIFIED_REASON],
    );
  }

  private replayedSend(message: AgentMessage, input: CreateDraftInput) {
    const sections = (message.sections ?? []).map(({ audience, text }) => [audience, text]);
    const requested = (input.sections ?? []).map(({ audience, text }) => [audience, text]);
    if (
      message.body !== input.body || message.type !== input.type ||
      message.summary !== (input.summary ?? null) ||
      message.correctsMessageId !== (input.correctsMessageId ?? null) ||
      audienceKey(message.audience) !== audienceKey(normaliseAudience(input.audience)) ||
      JSON.stringify(sections) !== JSON.stringify(requested)
    ) {
      throw new ConflictException('این شناسه برای ارسال پیام دیگری استفاده شده است.');
    }
    return { message, coordinator: null };
  }

  /**
   * With an audience, a direct mention of a person or role that the
   * audience forbids is a contradiction in the sender's own request: the
   * send is refused with a clear error and nobody receives anything. (An
   * @all mention is narrowed to the audience instead.)
   */
  private refuseForbiddenMentions(
    body: string,
    members: AgentMember[],
    author: AgentMember,
    allows: (member: AgentMember) => boolean,
  ) {
    const forbidden = new Set<string>();
    for (const token of this.extractMentions(body)) {
      const lower = token.trim().toLowerCase();
      if (lower === 'all' || lower === 'همه') continue;
      const ids = new Set(this.resolveMentions('@' + token, members, author));
      const blocked = members.filter((m) => ids.has(m.id) && !allows(m));
      if (blocked.length > 0) forbidden.add('@' + token);
    }
    if (forbidden.size > 0) {
      throw new BadRequestException(
        `منشن ${[...forbidden].join('، ')} با audience این پیام در تناقض است (نقش او بیرون از مخاطبان انتخاب‌شده است)؛ پیام ارسال نشد. منشن را بردارید یا audience را اصلاح کنید.`,
      );
    }
  }

  private get localHandlingEnabled() {
    return this.config.get('AGENT_ROOM_LOCAL_HANDLING') === 'true';
  }

  private handlingIdentity(channel: AgentChannel) {
    const { member, listener } = channel;
    if (!this.localHandlingEnabled || !member.personUserId ||
        (member.role !== 'agent' && member.role !== 'spokesperson')) {
      throw new ForbiddenException('رسیدگی محلی برای این اتصال فعال نیست.');
    }
    return {
      userId: member.personUserId,
      memberIds: listener ? [member.id, listener.id] : [member.id],
    };
  }

  async pendingHandling(channel: AgentChannel) {
    const { userId, memberIds } = this.handlingIdentity(channel);
    return this.messages.createQueryBuilder('message')
      .select(['message.id', 'message.body'])
      .where('message."roomId" = :roomId', { roomId: channel.room.id })
      .andWhere('message.status = :status', { status: 'approved' })
      .andWhere('message."handlingEligible" = true')
      .andWhere('message."authorId" IS NOT NULL')
      .andWhere('message.recipients ?| ARRAY[:...memberIds]::text[]', { memberIds })
      .andWhere(`NOT EXISTS (
        SELECT 1 FROM agent_message_handlings handling
        WHERE handling."messageId" = message.id AND handling."recipientUserId" = :userId
          AND NOT handling.automatic
      )`, { userId })
      .orderBy('message.createdAt', 'ASC')
      .addOrderBy('message.id', 'ASC')
      .take(20)
      .getMany();
  }

  async handleIncoming(
    channel: AgentChannel,
    messageId: string,
    input: {
      action: 'escalate' | 'reply';
      body?: string;
      reason?: string;
      draftReply?: string;
    },
  ) {
    const { userId, memberIds } = this.handlingIdentity(channel);
    if (
      (input.action === 'reply' && !input.body?.trim()) ||
      (input.action === 'escalate' && input.body !== undefined)
    ) {
      throw new BadRequestException('نتیجهٔ رسیدگی نامعتبر است.');
    }

    const reason = input.reason?.trim() || null;
    const draftReply = input.draftReply?.trim() || null;

    const committed = await this.messages.manager.transaction(async (manager) => {
      const messages = manager.getRepository(AgentMessage);
      const parent = await messages.findOne({
        where: { id: messageId, roomId: channel.room.id },
        lock: { mode: 'pessimistic_write' },
      });
      if (
        !parent?.authorId ||
        !parent.handlingEligible ||
        parent.replyToMessageId !== null ||
        parent.status !== 'approved' ||
        memberIds.includes(parent.authorId) ||
        !parent.recipients.some((id) => memberIds.includes(id))
      ) {
        throw new NotFoundException('پیام قابل رسیدگی پیدا نشد.');
      }

      // Enforced here, not left to the agent: an unverified delivery may only
      // be passed to the owner. A direct answer is refused.
      const unverified = isUnverifiedFor(parent, memberIds);
      if (unverified && input.action === 'reply') {
        throw new ForbiddenException(
          'این پیام تحویل تأییدنشده دارد؛ پاسخ مستقیم مجاز نیست و فقط ارجاع به مالک (escalate_to_owner) ممکن است.',
        );
      }

      const handlings = manager.getRepository(AgentMessageHandling);
      const key = { messageId, recipientUserId: userId };
      const previous = await handlings.findOneBy(key);
      if (previous?.automatic && input.action === 'escalate') {
        // The server already escalated it; the agent's escalation completes it
        // and may add a short reason and draft for the owner.
        previous.automatic = false;
        if (reason) previous.reason = reason;
        if (draftReply) previous.draftReply = draftReply;
        const handling = await handlings.save(previous);
        await manager.query(
          `INSERT INTO agent_inbox_acks ("userId", "messageId", "source")
           VALUES ($1, $2, 'handled')
           ON CONFLICT ("userId", "messageId") DO NOTHING`,
          [userId, messageId],
        );
        return { handling, reply: null, idempotent: false };
      }
      if (previous) return { handling: previous, reply: null, idempotent: true };

      // The response destination is the stored author. A tool caller cannot
      // supply another destination or trigger a new handling loop.
      // A private reply is a restricted message: it keeps whom it reached by
      // identity (the parent's author), so it still counts as a piece for
      // that person after a leave and rejoin.
      let replyReach: AgentMessage['audienceReach'] = null;
      if (input.action === 'reply') {
        const [parentAuthor, parentIdentity] = await Promise.all([
          manager.getRepository(AgentMember).findOneBy({ id: parent.authorId }),
          messages.createQueryBuilder('m').select(['m.id', 'm.authorIdentity']).where('m.id = :id', { id: parent.id })
            .getOne().then((row) => row?.authorIdentity ?? null),
        ]);
        const received = new Set(parentAuthor ? this.identityKeys(parentAuthor) : ['member:' + parent.authorId]);
        if (parentIdentity) received.add(parentIdentity);
        replyReach = {
          members: [parent.authorId],
          people: [parentAuthor ? this.personKey(parentAuthor) : 'member:' + parent.authorId],
          author: this.personKey(channel.member),
          owner: channel.room.ownerUserId ?? null,
          received: [...received],
        };
      }
      const reply =
        input.action === 'reply'
          ? await messages.save(
              messages.create({
                roomId: channel.room.id,
                authorId: channel.member.id,
                authorName: channel.member.personName,
                authorIdentity: this.authorIdentityOf(channel.member),
                approvedByUserId: userId,
                type: 'answer',
                status: 'approved',
                body: input.body?.trim(),
                approvedAt: new Date(),
                publishedAt: new Date(),
                recipients: [parent.authorId],
                replyToMessageId: parent.id,
                deliveryRestricted: true,
                audienceReach: replyReach,
                wordPairs: [...wordPairs([input.body?.trim()])],
                handlingEligible: false,
              }),
            )
          : null;
      if (reply) this.stripInternal(reply);
      const handling = await handlings.save(
        handlings.create({
          ...key,
          outcome: reply ? 'replied' : 'escalated',
          replyId: reply?.id ?? null,
          reason: reply ? null : reason,
          draftReply: reply ? null : draftReply,
        }),
      );
      // A reply or a private escalation means the recipient's agent received
      // and processed the delivery, so it no longer waits in the inbox.
      await manager.query(
        `INSERT INTO agent_inbox_acks ("userId", "messageId", "source")
         VALUES ($1, $2, 'handled')
         ON CONFLICT ("userId", "messageId") DO NOTHING`,
        [userId, messageId],
      );
      return { handling, reply, idempotent: false };
    });

    if (committed.reply) {
      this.streams.get(channel.room.id)?.next(committed.reply);
      const members = await this.members.find({ where: { roomId: channel.room.id } });
      this.emitUserDeliveries(
        channel.room,
        committed.reply,
        members,
        userId,
        channel.member.teamRole,
      );
    }
    return {
      outcome: committed.handling.outcome,
      replyId: committed.handling.replyId,
      reason: committed.handling.reason ?? null,
      draftReply: committed.handling.draftReply ?? null,
      idempotent: committed.idempotent,
    };
  }

  private async privateEscalations(roomId: string, userId: string) {
    const rows = await this.messages
      .createQueryBuilder('message')
      .select([
        'message.id AS id',
        'message.body AS body',
        'message."authorName" AS "authorName"',
        'message."createdAt" AS "createdAt"',
        'handling.reason AS reason',
        'handling."draftReply" AS "draftReply"',
      ])
      .innerJoin(
        AgentMessageHandling,
        'handling',
        'handling."messageId" = message.id',
      )
      .where('message."roomId" = :roomId', { roomId })
      .andWhere('handling."recipientUserId" = :userId', { userId })
      .andWhere('handling.outcome = :outcome', { outcome: 'escalated' })
      .orderBy('handling.createdAt', 'DESC')
      .addOrderBy('message.id', 'DESC')
      .getRawMany<{
        id: string;
        body: string;
        authorName: string;
        createdAt: Date | string;
        reason: string | null;
        draftReply: string | null;
      }>();
    return rows.map((row) => ({
      id: row.id,
      body: row.body,
      authorName: row.authorName,
      createdAt: row.createdAt,
      reason: row.reason ?? null,
      draftReply: row.draftReply ?? null,
    }));
  }

  private resolveInboxScope(access: AgentAccess, channelRef?: string) {
    if (!access.userId) {
      throw new ForbiddenException('این اتصال به حساب کاربری متصل نیست.');
    }
    const channels = channelRef
      ? [this.channelFromAccess(access, channelRef)]
      : access.channels;
    const channelKey = channelRef ? channels[0].room.id : '__all__';
    const memberIds = [
      ...new Set(
        channels.flatMap((ch) =>
          ch.listener ? [ch.member.id, ch.listener.id] : [ch.member.id],
        ),
      ),
    ];
    return { userId: access.userId, channels, channelKey, memberIds };
  }

  /**
   * Every message delivered to this person in the given channels, in the one
   * stable order shared by Pull, SSE replay, checkpoints, and cursors:
   * (publish time truncated to milliseconds, message id). Publish time is used
   * so a draft approved later is never placed behind an older checkpoint.
   */
  private inboxQuery(
    manager: EntityManager,
    userId: string,
    roomIds: string[],
    memberIds: string[],
  ) {
    return manager
      .getRepository(AgentMessage)
      .createQueryBuilder('message')
      .where('message."roomId" IN (:...roomIds)', { roomIds })
      .andWhere('message.status = :status', { status: 'approved' })
      .andWhere('message.recipients ?| ARRAY[:...memberIds]::text[]', {
        memberIds,
      })
      .andWhere(
        '(message."authorId" IS NULL OR message."authorId" NOT IN (:...memberIds))',
        { memberIds },
      )
      .setParameter('inboxUserId', userId);
  }

  private static readonly ORDER_KEY = `date_trunc('milliseconds', COALESCE(message."publishedAt", message."createdAt"))`;
  private static readonly NOT_ACKED = `NOT EXISTS (
    SELECT 1 FROM agent_inbox_acks ack
    WHERE ack."userId" = :inboxUserId AND ack."messageId" = message.id
  )`;

  private afterCursor<T extends ObjectLiteral>(
    query: SelectQueryBuilder<T>,
    cursor: DecodedInboxCursor | null,
  ) {
    if (cursor) {
      const key = AgentRoomService.ORDER_KEY;
      query.andWhere(
        `(${key} > :cursorAt OR (${key} = :cursorAt AND message.id > :cursorId))`,
        { cursorAt: cursor.createdAt, cursorId: cursor.messageId },
      );
    }
    return query;
  }

  private checkpointView(checkpoint: AgentInboxCheckpoint | null) {
    return checkpoint
      ? {
          channelKey: checkpoint.channelKey,
          cursor: encodeInboxCursor(
            checkpoint.lastCreatedAt,
            checkpoint.lastMessageId,
          ),
          updatedAt: checkpoint.updatedAt.toISOString(),
        }
      : null;
  }

  /**
   * Unacknowledged deliveries for this person, oldest first. Without a cursor
   * it returns every unacknowledged delivery from the very beginning: the
   * stored checkpoint is NOT used as a lower bound, because a publish whose
   * transaction commits late can carry an order key below a checkpoint that
   * a newer, already-acknowledged message moved past. With a cursor it pages
   * forward from that position (for paging through one drain only).
   * Acknowledged messages are never returned, so a page can never hide or
   * skip an unacknowledged one, whatever its size or commit order.
   */
  async pullInbox(
    access: AgentAccess,
    options: {
      channel?: string;
      cursor?: string;
      limit?: number;
      unhandledOnly?: boolean;
    } = {},
  ) {
    const { userId, channels, channelKey, memberIds } = this.resolveInboxScope(
      access,
      options.channel,
    );
    const take = Math.min(Math.max(options.limit ?? 20, 1), 100);
    const storedCheckpoint = await this.checkpoints.findOneBy({
      userId,
      channelKey,
    });

    if (channels.length === 0) {
      return {
        items: [],
        nextCursor: null,
        hasMore: false,
        checkpoint: this.checkpointView(storedCheckpoint),
      };
    }

    // No cursor: start from the beginning, never from the checkpoint.
    const decoded = options.cursor ? decodeInboxCursor(options.cursor) : null;

    const roomMap = new Map(channels.map((ch) => [ch.room.id, ch.room]));
    const query = this.afterCursor(
      this.inboxQuery(this.messages.manager, userId, [...roomMap.keys()], memberIds)
        .select('message.id', 'id')
        .andWhere(AgentRoomService.NOT_ACKED),
      decoded,
    );

    if (options.unhandledOnly) {
      query
        .andWhere('message."replyToMessageId" IS NULL')
        .andWhere(
          `NOT EXISTS (
            SELECT 1 FROM agent_message_handlings handling
            WHERE handling."messageId" = message.id AND handling."recipientUserId" = :inboxUserId
              AND NOT handling.automatic
          )`,
        );
    }

    const idRows: Array<{ id: string }> = await query
      .orderBy(AgentRoomService.ORDER_KEY, 'ASC')
      .addOrderBy('message.id', 'ASC')
      .limit(take + 1)
      .getRawMany();

    const hasMore = idRows.length > take;
    const ids = idRows.slice(0, take).map((row) => row.id);
    const loaded =
      ids.length > 0
        ? await this.messages.find({
            where: { id: In(ids) },
            relations: { author: true },
          })
        : [];
    const byId = new Map(loaded.map((msg) => [msg.id, msg]));
    const items = ids
      .map((id) => byId.get(id))
      .filter((msg): msg is AgentMessage => Boolean(msg))
      .map((msg) =>
        buildDeliveryEvent(
          roomMap.get(msg.roomId) ?? { id: msg.roomId, name: '' },
          msg,
          userId,
          msg.author?.teamRole ?? null,
          isUnverifiedFor(msg, memberIds),
        ),
      );

    return {
      items,
      nextCursor: items.length > 0 ? items[items.length - 1].cursor : null,
      hasMore,
      checkpoint: this.checkpointView(storedCheckpoint),
    };
  }

  /**
   * Acknowledges exactly the named deliveries (by cursor or eventId). It never
   * implies that an earlier, unacknowledged delivery was received: the
   * checkpoint only moves over a contiguous run of acknowledged messages.
   * Acknowledging twice is a no-op.
   */
  async ackInbox(
    access: AgentAccess,
    input: { cursor?: string; cursors?: string[]; eventIds?: string[]; channel?: string },
  ) {
    const { userId, channels, channelKey, memberIds } = this.resolveInboxScope(
      access,
      input.channel,
    );
    const requested = new Set<string>();
    if (input.cursor) requested.add(decodeInboxCursor(input.cursor).messageId);
    for (const cursor of input.cursors ?? []) {
      requested.add(decodeInboxCursor(cursor).messageId);
    }
    for (const eventId of input.eventIds ?? []) {
      requested.add(parseDeliveryEventId(eventId, userId));
    }
    if (requested.size === 0) {
      throw new BadRequestException('حداقل یک cursor یا eventId برای تأیید لازم است.');
    }
    if (requested.size > 100) {
      throw new BadRequestException('در هر تأیید حداکثر ۱۰۰ پیام مجاز است.');
    }
    if (channels.length === 0) {
      throw new BadRequestException('پیام برای تأیید در دسترس این اتصال نیست.');
    }
    const roomIds = channels.map((ch) => ch.room.id);
    const messageIds = [...requested];

    const saved = await this.messages.manager.transaction(async (manager) => {
      // Serialises acks and checkpoint moves for one person and scope.
      await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `agent-inbox:${userId}:${channelKey}`,
      ]);
      const deliverable: Array<{ id: string }> = await this.inboxQuery(
        manager,
        userId,
        roomIds,
        memberIds,
      )
        .select('message.id', 'id')
        .andWhere('message.id IN (:...messageIds)', { messageIds })
        .getRawMany();
      if (deliverable.length !== messageIds.length) {
        throw new BadRequestException('پیام برای تأیید در دسترس این اتصال نیست.');
      }
      await manager.query(
        `INSERT INTO agent_inbox_acks ("userId", "messageId", "source")
         SELECT $1, unnest($2::uuid[]), 'ack'
         ON CONFLICT ("userId", "messageId") DO NOTHING`,
        [userId, messageIds],
      );
      return this.advanceCheckpoint(manager, userId, channelKey, roomIds, memberIds);
    });

    return {
      acked: messageIds,
      checkpoint: this.checkpointView(saved),
    };
  }

  /**
   * Moves the checkpoint over the contiguous acknowledged prefix. The
   * checkpoint is informational (progress for clients and dashboards); it is
   * never used to filter Pull or SSE, so a late-committed older message that
   * lands below it is still delivered until it is acknowledged.
   */
  private async advanceCheckpoint(
    manager: EntityManager,
    userId: string,
    channelKey: string,
    roomIds: string[],
    memberIds: string[],
  ): Promise<AgentInboxCheckpoint | null> {
    const repo = manager.getRepository(AgentInboxCheckpoint);
    let checkpoint = await repo.findOneBy({ userId, channelKey });
    for (;;) {
      const rows: Array<{ id: string; at: Date; acked: boolean }> =
        await this.afterCursor(
          this.inboxQuery(manager, userId, roomIds, memberIds)
            .select('message.id', 'id')
            .addSelect(AgentRoomService.ORDER_KEY, 'at')
            .addSelect(`NOT ${AgentRoomService.NOT_ACKED}`, 'acked'),
          checkpoint
            ? { createdAt: checkpoint.lastCreatedAt, messageId: checkpoint.lastMessageId }
            : null,
        )
          .orderBy(AgentRoomService.ORDER_KEY, 'ASC')
          .addOrderBy('message.id', 'ASC')
          .limit(500)
          .getRawMany();
      let last: { id: string; at: Date } | null = null;
      let blocked = false;
      for (const row of rows) {
        if (!row.acked) {
          blocked = true;
          break;
        }
        last = row;
      }
      if (last) {
        checkpoint = await repo.save(
          repo.create({
            userId,
            channelKey,
            lastCreatedAt: new Date(last.at),
            lastMessageId: last.id,
          }),
        );
      }
      if (blocked || rows.length < 500) return checkpoint;
    }
  }

  /**
   * SSE: replays every unacknowledged delivery (all pages, no cap) from the
   * beginning, or after an explicit `after` cursor, then streams live ones.
   * The stored checkpoint and `Last-Event-ID` are not lower bounds (see
   * pullInbox): a reconnect replays everything still unacknowledged. Live events
   * that arrive during the replay are buffered, not dropped, and each event is
   * sent at most once per connection. Across reconnects delivery is
   * at-least-once: an event whose ack was lost is sent again with the same
   * `eventId` and SSE `id`, so receivers deduplicate on `eventId`.
   */
  streamUserEvents(
    access: AgentAccess,
    options: { channel?: string; afterCursor?: string; unhandledOnly?: boolean } = {},
  ): Observable<{ id: string; type: string; data: AgentDeliveryEvent }> {
    const { userId, channels } = this.resolveInboxScope(access, options.channel);
    const allowedRooms = new Set(channels.map((ch) => ch.room.id));
    if (options.afterCursor) decodeInboxCursor(options.afterCursor);

    let subject = this.userStreams.get(userId);
    if (!subject) {
      subject = new Subject<AgentDeliveryEvent>();
      this.userStreams.set(userId, subject);
    }
    const source = subject;

    return new Observable((subscriber) => {
      const seen = new Set<string>();
      const buffered: AgentDeliveryEvent[] = [];
      let replaying = true;
      let closed = false;

      const emit = (event: AgentDeliveryEvent) => {
        if (closed || seen.has(event.eventId)) return;
        seen.add(event.eventId);
        if (seen.size > 10_000) {
          const oldest = seen.values().next().value;
          if (oldest) seen.delete(oldest);
        }
        subscriber.next({ id: event.cursor, type: event.eventType, data: event });
      };

      // Subscribe to live events before the replay starts so nothing published
      // during the replay can fall between the two.
      const live = source
        .pipe(filter((event) => allowedRooms.has(event.channel.id)))
        .subscribe((event) => {
          if (replaying) buffered.push(event);
          else emit(event);
        });

      void (async () => {
        let cursor = options.afterCursor;
        while (!closed) {
          const page = await this.pullInbox(access, {
            channel: options.channel,
            cursor,
            limit: 100,
            unhandledOnly: options.unhandledOnly,
          });
          for (const item of page.items) emit(item);
          if (!page.hasMore || !page.nextCursor) break;
          cursor = page.nextCursor;
        }
        replaying = false;
        for (const event of buffered.splice(0)) emit(event);
      })().catch((error) => {
        if (!closed) subscriber.error(error);
      });

      return () => {
        closed = true;
        live.unsubscribe();
      };
    });
  }

  async listWebhooks(access: AgentAccess) {
    if (!access.userId) {
      throw new ForbiddenException('این اتصال به حساب کاربری متصل نیست.');
    }
    return { webhooks: await this.webhooks.list(access.userId) };
  }

  async registerWebhook(
    access: AgentAccess,
    input: {
      url: string;
      channel?: string;
      eventTypes?: string[];
      secret?: string;
      kind?: 'webhook' | 'mcp_event';
      verifyChallenge?: boolean;
    },
  ) {
    if (!access.userId) {
      throw new ForbiddenException('این اتصال به حساب کاربری متصل نیست.');
    }
    const roomId = input.channel
      ? this.channelFromAccess(access, input.channel).room.id
      : null;
    const webhook = await this.webhooks.register(access.userId, {
      url: input.url,
      roomId,
      kind: input.kind,
      eventTypes: input.eventTypes,
      secret: input.secret,
      verifyChallenge: input.verifyChallenge,
    });
    return { webhook };
  }

  async deleteWebhook(access: AgentAccess, id: string) {
    if (!access.userId) {
      throw new ForbiddenException('این اتصال به حساب کاربری متصل نیست.');
    }
    return this.webhooks.remove(access.userId, id);
  }

  async listApproved(
    room: AgentRoom,
    member: AgentMember,
    listener: AgentMember | null = null,
    after?: string,
    limit = 50,
  ): Promise<AgentMessage[]> {
    const take = Math.min(Math.max(limit, 1), 200);
    const viewerIds = listener ? [member.id, listener.id] : [member.id];
    const params: Record<string, unknown> = {
      roomId: room.id,
      status: 'approved',
      ids: viewerIds,
    };
    const recipientChecks = viewerIds.map((id, index) => {
      params[`viewer${index}`] = id;
      return `message.recipients @> jsonb_build_array(CAST(:viewer${index} AS text))`;
    });

    const query = this.messages
      .createQueryBuilder('message')
      .where('message.roomId = :roomId', { roomId: room.id })
      .andWhere('message.status = :status', { status: 'approved' })
      .andWhere(
        `(message."authorId" IN (:...ids) OR ${recipientChecks.join(' OR ')})`,
        params,
      )
      .orderBy('message.createdAt', 'ASC')
      .take(take);

    if (after) {
      const cursor = new Date(after);
      if (Number.isNaN(cursor.getTime())) {
        throw new BadRequestException('after must be an ISO date.');
      }
      // The database keeps microseconds while JSON keeps milliseconds, so the
      // last seen message would otherwise be returned again on every poll.
      query.andWhere('message.createdAt > :after', {
        after: new Date(cursor.getTime() + 1),
      });
    }
    return query.getMany();
  }

  async getMessage(
    room: AgentRoom,
    member: AgentMember,
    listener: AgentMember | null,
    id: string,
  ): Promise<AgentMessage> {
    const message = await this.loadMessage(room, id);
    const viewerIds = listener ? [member.id, listener.id] : [member.id];

    // A pending draft belongs to its author. An approved message is visible
    // only to its recipients and its author.
    const visible =
      message.status === 'approved'
        ? this.canSeeAny(message, viewerIds)
        : Boolean(message.authorId && viewerIds.includes(message.authorId));
    if (!visible) {
      throw new NotFoundException();
    }
    return message;
  }

  /** Loads a message for a human action, without agent visibility rules. */
  private async loadMessage(
    room: AgentRoom,
    id: string,
  ): Promise<AgentMessage> {
    const message = await this.messages.findOne({
      where: { id, roomId: room.id },
      relations: { author: true },
    });
    if (!message) throw new NotFoundException();
    return message;
  }

  async listPending(room: AgentRoom): Promise<
    Array<
      AgentMessage & { mentionNames: string[]; recipientNames: string[] }
    >
  > {
    const [messages, members] = await Promise.all([
      this.messages.find({
        where: { roomId: room.id, status: 'pending' },
        order: { createdAt: 'ASC' },
        relations: { author: true },
      }),
      this.members.find({ where: { roomId: room.id } }),
    ]);
    const names = new Map(members.map((m) => [m.id, m.personName]));

    return messages.map((message) =>
      Object.assign(message, {
        mentionNames: message.mentionIds
          .map((id) => names.get(id))
          .filter((name): name is string => Boolean(name)),
        recipientNames: message.recipients
          .map((id) => names.get(id))
          .filter((name): name is string => Boolean(name)),
      }),
    );
  }

  /** Everything the hidden human dashboard needs in one round trip. */
  async dashboard(room: AgentRoom, userId: string) {
    const [members, pending, escalations] = await Promise.all([
      this.members.find({
        where: { roomId: room.id },
        order: { personName: 'ASC', role: 'ASC' },
      }),
      this.listPending(room),
      this.privateEscalations(room.id, userId),
    ]);
    const memberIds = members.filter((member) => member.personUserId === userId)
      .map((member) => member.id);
    // The channel owner also sees every message sent with a structured
    // audience (in this panel only; their agent still gets a delivery only
    // when their role is in the audience).
    const isOwner = Boolean(room.ownerUserId && room.ownerUserId === userId);
    const [approved, approvedCount] = await restrictDeliveryVisibility(
      this.messages.createQueryBuilder('message')
        .leftJoinAndSelect('message.author', 'author')
        .where('message."roomId" = :roomId', { roomId: room.id })
        .andWhere('message.status = :status', { status: 'approved' }),
      memberIds,
      { includeAudience: isOwner },
    ).orderBy('message.createdAt', 'DESC').take(50).getManyAndCount();

    // Per-recipient status for the sender's own messages: delivered,
    // delivered unverified, or answered (the reply is visible to the sender).
    const own = new Set(memberIds);
    const authored = approved.filter((message) => message.authorId && own.has(message.authorId));
    const replies = authored.length === 0 ? [] : await this.messages.createQueryBuilder('reply')
      .select(['reply.id', 'reply.replyToMessageId', 'reply.authorId'])
      .where('reply."roomId" = :roomId', { roomId: room.id })
      .andWhere('reply."replyToMessageId" IN (:...ids)', { ids: authored.map(({ id }) => id) })
      .getMany();
    const repliedBy = new Map<string, Set<string>>();
    for (const reply of replies) {
      const set = repliedBy.get(reply.replyToMessageId as string) ?? new Set<string>();
      const author = members.find(({ id }) => id === reply.authorId);
      if (author?.personUserId) set.add(author.personUserId);
      repliedBy.set(reply.replyToMessageId as string, set);
    }

    const names = new Map(members.map((m) => [m.id, m.personName]));
    const byMember = new Map(members.map((m) => [m.id, m]));
    const enrich = (message: AgentMessage) => ({
      ...message,
      audience: message.audience ?? null,
      ownerView: isOwner && (message.deliveryRestricted || Boolean(message.audience)) &&
        !this.canSeeAny(message, memberIds),
      recipientStatuses: message.authorId && own.has(message.authorId)
        ? message.recipients.map((id) => {
            const member = byMember.get(id);
            const unverified = (message.unverifiedRecipients ?? []).includes(id);
            const replied = Boolean(member?.personUserId && repliedBy.get(message.id)?.has(member.personUserId));
            return {
              name: member?.personName ?? null,
              teamRole: member?.teamRole ?? null,
              status: replied ? 'replied' : unverified ? 'unverified' : 'delivered',
            };
          })
        : undefined,
      mentionNames: message.mentionIds
        .map((id) => names.get(id))
        .filter((name): name is string => Boolean(name)),
      recipientNames: message.recipients
        .map((id) => names.get(id))
        .filter((name): name is string => Boolean(name)),
      // Lets the sender (and each recipient) see which deliveries were
      // unverified by the delivery vote.
      unverifiedRecipientNames: (message.unverifiedRecipients ?? [])
        .map((id) => names.get(id))
        .filter((name): name is string => Boolean(name)),
      authorRole: message.author?.role ?? null,
      authorTeamRole: message.author?.teamRole ?? null,
    });

    const onlineSince = Date.now() - 5 * 60 * 1000;
    const isOnline = (member: AgentMember) =>
      Boolean(
        member.lastSeenAt &&
          new Date(member.lastSeenAt).getTime() >= onlineSince,
      );

    return {
      room: { id: room.id, name: room.name },
      me: { userId },
      members: members.map((member) => ({
        id: member.id,
        personName: member.personName,
        personUserId: member.personUserId,
        teamRole: member.teamRole,
        role: member.role,
        lastSeenAt: member.lastSeenAt,
        online: isOnline(member),
      })),
      pending: pending.map(enrich),
      escalations,
      messages: approved.map(enrich),
      stats: {
        members: members.length,
        agents: members.filter((m) => m.role === 'agent').length,
        spokespeople: members.filter((m) => m.role === 'spokesperson').length,
        listeners: members.filter((m) => m.role === 'listener').length,
        onlineListeners: members.filter(
          (m) => m.role === 'listener' && isOnline(m),
        ).length,
        onlineAgents: members.filter(
          (m) => m.role === 'agent' && isOnline(m),
        ).length,
        pending: pending.length,
        approved: approvedCount,
      },
    };
  }

  async approve(
    room: AgentRoom,
    id: string,
    userId: string,
  ): Promise<AgentMessage> {
    const message = await this.loadMessage(room, id);
    if (message.status !== 'pending') {
      throw new BadRequestException('این پیام دیگر در انتظار تأیید نیست.');
    }
    if (
      message.author?.personUserId &&
      message.author.personUserId !== userId
    ) {
      throw new ForbiddenException('تأیید این پیام فقط با صاحب آن است.');
    }

    message.status = 'approved';
    message.approvedByUserId = userId;
    message.approvedAt = new Date();
    message.publishedAt = new Date();
    await this.messages.save(message);

    this.streams.get(room.id)?.next(message);
    const members = await this.members.find({ where: { roomId: room.id } });
    this.emitUserDeliveries(
      room,
      message,
      members,
      message.author?.personUserId ?? null,
      message.author?.teamRole ?? null,
    );
    await this.notifyPublished(room, message);
    return message;
  }

  async reject(
    room: AgentRoom,
    id: string,
    userId: string,
    reason?: string,
  ): Promise<AgentMessage> {
    const message = await this.loadMessage(room, id);
    if (message.status !== 'pending') {
      throw new BadRequestException('این پیام دیگر در انتظار تأیید نیست.');
    }
    if (
      message.author?.personUserId &&
      message.author.personUserId !== userId
    ) {
      throw new ForbiddenException('رد این پیام فقط با صاحب آن است.');
    }

    message.status = 'rejected';
    message.approvedByUserId = userId;
    message.rejectionReason = reason ?? null;
    await this.messages.save(message);
    return message;
  }

  stream(
    roomId: string,
    member: AgentMember,
    listener: AgentMember | null = null,
  ): Observable<AgentStreamEvent> {
    let subject = this.streams.get(roomId);
    if (!subject) {
      subject = new Subject<AgentMessage>();
      this.streams.set(roomId, subject);
    }
    const viewerIds = listener ? [member.id, listener.id] : [member.id];
    return subject.asObservable().pipe(
      filter((message) => this.canSeeAny(message, viewerIds)),
      map((data) => ({ data })),
    );
  }

  /** An approved message is for its author and its resolved recipients only. */
  private canSeeAny(message: AgentMessage, memberIds: string[]): boolean {
    return memberIds.some(
      (id) =>
        message.authorId === id || message.recipients.includes(id),
    );
  }

  private extractMentions(body: string): string[] {
    return [...body.matchAll(MENTION_PATTERN)].map((match) => match[1]);
  }

  private resolveMentions(
    body: string,
    members: AgentMember[],
    author: AgentMember,
  ): string[] {
    const tokens = this.extractMentions(body);
    if (tokens.length === 0) return [];

    // A person can have two members: a spokesperson and a listener. Mentions
    // are delivered to listeners, so the listener is preferred when both
    // records exist. If only a spokesperson exists (the pilot setup), that
    // record is used as the fallback.
    const byName = new Map<string, AgentMember[]>();
    const byTeamRole = new Map<string, AgentMember[]>();
    for (const member of members) {
      const nameKey = member.personName.trim().toLowerCase();
      byName.set(nameKey, [...(byName.get(nameKey) ?? []), member]);

      const roleKey = member.teamRole.toLowerCase();
      byTeamRole.set(roleKey, [...(byTeamRole.get(roleKey) ?? []), member]);
    }

    const ids = new Set<string>();
    const addRecipients = (candidates: AgentMember[]) => {
      const listeners = candidates.filter((m) => m.role === 'listener');
      const pool = listeners.length > 0 ? listeners : candidates;
      for (const member of pool) {
        // A person never sends a mention to their own pair of agents.
        if (member.personName !== author.personName) ids.add(member.id);
      }
    };

    for (const token of tokens) {
      const lower = token.trim().toLowerCase();

      if (lower === 'all' || lower === 'همه') {
        const others = members.filter(
          (m) => m.personName !== author.personName,
        );
        const listeners = others.filter((m) => m.role === 'listener');
        const pool = listeners.length > 0 ? listeners : others;
        for (const member of pool) ids.add(member.id);
        continue;
      }

      const people = byName.get(lower);
      if (people && people.length > 0) {
        addRecipients(people);
        continue;
      }

      const roleKey = TEAM_ROLE_ALIASES[lower] ?? lower;
      const roleMembers = byTeamRole.get(roleKey);
      if (roleMembers && roleMembers.length > 0) {
        addRecipients(roleMembers);
        continue;
      }

      throw new BadRequestException(
        `منشن «${token}» در این اتاق پیدا نشد.`,
      );
    }

    return [...ids];
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  /** Best-effort presence; a failed update must not reject a valid token. */
  private touch(member: AgentMember): void {
    void this.members
      .update({ id: member.id }, { lastSeenAt: new Date() })
      .catch(() => undefined);
  }

  /**
   * The Teams card is one shared notice for the whole channel, so it may only
   * carry text that is verified for everyone who sees it:
   * - withheld from someone (deliveryRestricted): no card at all;
   * - unverified for someone: a card with the tag and no message text;
   * - verified for every recipient: the normal card.
   */
  private async notifyPublished(
    room: AgentRoom,
    message: AgentMessage,
  ): Promise<void> {
    if (message.deliveryRestricted || message.audience) return;
    const webhook =
      room.teamsWebhookUrl ??
      this.config.get<string>('AGENT_ROOM_TEAMS_WEBHOOK');
    if (!webhook) return;

    if ((message.unverifiedRecipients ?? []).length > 0) {
      await this.postTeams(webhook, {
        type: 'message',
        attachments: [
          {
            contentType: 'application/vnd.microsoft.card.adaptive',
            content: {
              $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
              type: 'AdaptiveCard',
              version: '1.4',
              body: [
                {
                  type: 'TextBlock',
                  text: `پیام تازه از ${message.authorName} (تحویل تأییدنشده)`,
                  weight: 'Bolder',
                  size: 'Medium',
                },
                {
                  type: 'TextBlock',
                  text: 'متن این پیام فقط در روم‌کیت و برای گیرندگانش نمایش داده می‌شود.',
                  wrap: true,
                },
              ],
            },
          },
        ],
      });
      return;
    }

    await this.postTeams(webhook, {
      type: 'message',
      attachments: [
        {
          contentType: 'application/vnd.microsoft.card.adaptive',
          content: {
            $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
            type: 'AdaptiveCard',
            version: '1.4',
            body: [
              {
                type: 'TextBlock',
                text: `پیام تأییدشده از ${message.authorName}`,
                weight: 'Bolder',
                size: 'Medium',
              },
              {
                type: 'TextBlock',
                text: message.summary ?? message.body.slice(0, 200),
                wrap: true,
              },
            ],
          },
        },
      ],
    });
  }

  private async postTeams(webhook: string, payload: unknown): Promise<void> {
    try {
      const response = await fetch(webhook, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) {
        this.logger.warn(`teams webhook returned ${response.status}`);
      }
    } catch (error) {
      // A Teams outage must never block an approval.
      this.logger.warn(
        `teams webhook failed: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
    }
  }
}
