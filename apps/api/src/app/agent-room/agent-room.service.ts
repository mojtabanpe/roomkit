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
import { map, Observable, Subject } from 'rxjs';
import { MoreThan, Repository } from 'typeorm';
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

const MENTION_PATTERN = /(?:^|\s)@([\p{L}\p{N}_-]+)/gu;

/** Persian and English aliases for team roles used in @mentions. */
const TEAM_ROLE_ALIASES: Record<string, string> = {
  backend: 'backend',
  'بک‌اند': 'backend',
  'بک اند': 'backend',
  frontend: 'frontend',
  'فرانت‌اند': 'frontend',
  'فرانت اند': 'frontend',
  qa: 'qa',
  test: 'qa',
  تست: 'qa',
  lead: 'lead',
  'تک‌لید': 'lead',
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

  async roomInfo(room: AgentRoom, member: AgentMember) {
    const members = await this.members.find({
      where: { roomId: room.id },
      order: { personName: 'ASC', role: 'ASC' },
    });

    return {
      room: { id: room.id, name: room.name },
      me: {
        id: member.id,
        personName: member.personName,
        teamRole: member.teamRole,
        role: member.role,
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

  async findMemberByToken(
    roomId: string,
    token: string,
  ): Promise<AgentMember | null> {
    const member = await this.members.findOne({
      where: { roomId, tokenHash: this.hashToken(token) },
    });
    if (!member) return null;

    // Best-effort presence; a failed update must not reject a valid token.
    void this.members
      .update({ id: member.id }, { lastSeenAt: new Date() })
      .catch(() => undefined);

    return member;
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
    const members = await this.members.find({ where: { roomId: room.id } });
    const mentionIds = this.resolveMentions(input.body, members, author);

    const otherListeners = members.filter(
      (m) => m.role === 'listener' && m.personName !== author.personName,
    );
    const fallback = members.filter((m) => m.id !== author.id);
    const recipients =
      mentionIds.length > 0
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
    after?: string,
    limit = 50,
  ): Promise<AgentMessage[]> {
    const take = Math.min(Math.max(limit, 1), 200);
    const where = after
      ? { roomId: room.id, status: 'approved' as const, createdAt: MoreThan(new Date(after)) }
      : { roomId: room.id, status: 'approved' as const };

    return this.messages.find({
      where,
      order: { createdAt: 'ASC' },
      take,
    });
  }

  async getMessage(room: AgentRoom, id: string): Promise<AgentMessage> {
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

  async approve(
    room: AgentRoom,
    id: string,
    userId: string,
  ): Promise<AgentMessage> {
    const message = await this.getMessage(room, id);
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
    const message = await this.getMessage(room, id);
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

  stream(roomId: string): Observable<AgentStreamEvent> {
    let subject = this.streams.get(roomId);
    if (!subject) {
      subject = new Subject<AgentMessage>();
      this.streams.set(roomId, subject);
    }
    return subject.asObservable().pipe(map((data) => ({ data })));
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

    const byName = new Map(
      members.map((m) => [m.personName.trim().toLowerCase(), m]),
    );
    const byTeamRole = new Map<string, AgentMember[]>();
    for (const member of members) {
      const key = member.teamRole.toLowerCase();
      const list = byTeamRole.get(key) ?? [];
      list.push(member);
      byTeamRole.set(key, list);
    }

    const ids = new Set<string>();
    for (const token of tokens) {
      const lower = token.trim().toLowerCase();

      if (lower === 'all' || lower === 'همه') {
        for (const member of members) {
          if (member.id !== author.id) ids.add(member.id);
        }
        continue;
      }

      const person = byName.get(lower);
      if (person) {
        if (person.id !== author.id) ids.add(person.id);
        continue;
      }

      const roleKey = TEAM_ROLE_ALIASES[lower] ?? lower;
      const roleMembers = byTeamRole.get(roleKey);
      if (roleMembers && roleMembers.length > 0) {
        for (const member of roleMembers) {
          if (member.id !== author.id) ids.add(member.id);
        }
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

  private async notifyApproval(
    room: AgentRoom,
    message: AgentMessage,
  ): Promise<void> {
    const webhook =
      room.teamsWebhookUrl ??
      this.config.get<string>('AGENT_ROOM_TEAMS_WEBHOOK');
    if (!webhook) return;

    const base = this.config.get<string>('AGENT_ROOM_PUBLIC_URL');
    const link = base ? `${base.replace(/\/+$/, '')}/${room.secret}` : null;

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
