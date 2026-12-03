import {
  BadRequestException,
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
import { Repository } from 'typeorm';
import {
  AgentMember,
  AgentRole,
} from '../database/entities/agent-member.entity';
import {
  AgentMessage,
  AgentMessageSection,
  AgentMessageType,
} from '../database/entities/agent-message.entity';
import { AgentRoom } from '../database/entities/agent-room.entity';
import {
  CoordinatorService,
  CoordinatorSuggestion,
} from './coordinator.service';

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
}

const MENTION_PATTERN = /(?:^|\s)@([\p{L}\p{N}_\-\u200c]+)/gu;

/** Persian and English aliases for team roles used in @mentions. */
const TEAM_ROLE_ALIASES: Record<string, string> = {
  backend: 'backend',
  'بک‌اند': 'backend',
  'بکاند': 'backend',
  'بک اند': 'backend',
  frontend: 'frontend',
  'فرانت‌اند': 'frontend',
  'فرانتاند': 'frontend',
  'فرانت اند': 'frontend',
  qa: 'qa',
  test: 'qa',
  تست: 'qa',
  lead: 'lead',
  'تک‌لید': 'lead',
  'تکلید': 'lead',
  'تک لید': 'lead',
  pm: 'pm',
  product: 'pm',
  'مدیرمحصول': 'pm',
};

@Injectable()
export class AgentRoomService implements OnModuleInit {
  private readonly logger = new Logger(AgentRoomService.name);
  private readonly streams = new Map<string, Subject<AgentMessage>>();

  constructor(
    @InjectRepository(AgentRoom)
    private readonly rooms: Repository<AgentRoom>,
    @InjectRepository(AgentMember)
    private readonly members: Repository<AgentMember>,
    @InjectRepository(AgentMessage)
    private readonly messages: Repository<AgentMessage>,
    private readonly config: ConfigService,
    private readonly coordinator: CoordinatorService,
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

    const listener = await this.members.findOne({
      where: { roomId, pairTokenHash: hash },
    });
    if (!listener || listener.role !== 'listener') return null;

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
    if (author.role !== 'spokesperson') {
      throw new ForbiddenException(
        'توکن شنونده فقط برای خواندن است؛ برای ارسال از توکن یکپارچهٔ همان شخص استفاده کنید.',
      );
    }
    const members = await this.members.find({ where: { roomId: room.id } });
    const mentionIds = this.resolveMentions(input.body, members, author);
    // An explicit mention that resolves to nobody (for example a self-mention)
    // must not silently become a broadcast to the whole room.
    const hasMentions = this.extractMentions(input.body).length > 0;

    const otherListeners = members.filter(
      (m) => m.role === 'listener' && m.personName !== author.personName,
    );
    const fallback = members.filter(
      (m) => m.personName !== author.personName,
    );
    const recipients = hasMentions
      ? mentionIds
      : (otherListeners.length > 0 ? otherListeners : fallback).map(
          (m) => m.id,
        );

    const message = this.messages.create({
      roomId: room.id,
      authorId: author.id,
      authorName: author.personName,
      type: input.type,
      status: 'pending',
      body: input.body,
      summary: input.summary ?? null,
      mentionIds,
      recipients,
      sections: input.sections ?? [],
      correctsMessageId: input.correctsMessageId ?? null,
    });
    await this.messages.save(message);

    const coordinator = await this.coordinator.suggest({
      body: input.body,
      mentions: this.extractMentions(input.body),
      members: members.map((m) => ({
        name: m.personName,
        teamRole: m.teamRole,
        role: m.role,
      })),
    });

    await this.notifyApproval(room, message);
    return { message, coordinator };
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
    const [members, pending, approved, approvedCount] = await Promise.all([
      this.members.find({
        where: { roomId: room.id },
        order: { personName: 'ASC', role: 'ASC' },
      }),
      this.listPending(room),
      this.messages.find({
        where: { roomId: room.id, status: 'approved' },
        order: { createdAt: 'DESC' },
        take: 50,
        relations: { author: true },
      }),
      this.messages.count({
        where: { roomId: room.id, status: 'approved' },
      }),
    ]);

    const names = new Map(members.map((m) => [m.id, m.personName]));
    const enrich = (message: AgentMessage) => ({
      ...message,
      mentionNames: message.mentionIds
        .map((id) => names.get(id))
        .filter((name): name is string => Boolean(name)),
      recipientNames: message.recipients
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
        hasPairToken: Boolean(member.pairTokenHash),
      })),
      pending: pending.map(enrich),
      messages: approved.map(enrich),
      stats: {
        members: members.length,
        spokespeople: members.filter((m) => m.role === 'spokesperson').length,
        listeners: members.filter((m) => m.role === 'listener').length,
        onlineListeners: members.filter(
          (m) => m.role === 'listener' && isOnline(m),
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

  private async notifyApproval(
    room: AgentRoom,
    message: AgentMessage,
  ): Promise<void> {
    const webhook =
      room.teamsWebhookUrl ??
      this.config.get<string>('AGENT_ROOM_TEAMS_WEBHOOK');
    if (!webhook) return;

    const base = this.config.get<string>('AGENT_ROOM_PUBLIC_URL');
    const link = base
      ? `${base.replace(/\/+$/, '')}/${room.secret}/panel`
      : null;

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
                text: 'پیش‌نویس در انتظار تأیید',
                weight: 'Bolder',
                size: 'Medium',
              },
              {
                type: 'TextBlock',
                text: message.summary ?? message.body.slice(0, 200),
                wrap: true,
              },
              {
                type: 'FactSet',
                facts: [
                  { title: 'فرستنده', value: message.authorName },
                  { title: 'نوع', value: message.type },
                ],
              },
              ...(link
                ? [
                    {
                      type: 'TextBlock',
                      text: `[باز کردن صفحهٔ تأیید](${link})`,
                      wrap: true,
                    },
                  ]
                : []),
            ],
          },
        },
      ],
    });
  }

  private async notifyPublished(
    room: AgentRoom,
    message: AgentMessage,
  ): Promise<void> {
    const webhook =
      room.teamsWebhookUrl ??
      this.config.get<string>('AGENT_ROOM_TEAMS_WEBHOOK');
    if (!webhook) return;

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
