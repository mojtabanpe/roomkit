import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { AgentRole } from '../database/entities/agent-member.entity';
import { AgentMessageType } from '../database/entities/agent-message.entity';

export class CreateMemberDto {
  @IsString()
  @Length(1, 80)
  personName!: string;

  @IsString()
  @Length(1, 32)
  teamRole!: string;

  @IsIn(['spokesperson', 'listener', 'coordinator', 'agent'])
  role!: AgentRole;

  @IsOptional()
  @IsUUID()
  personUserId?: string;
}

export class SectionDto {
  @IsString()
  @Length(1, 40)
  audience!: string;

  @IsString()
  @Length(1, 4000)
  text!: string;
}

export class CreateChannelDto {
  @IsString()
  @Length(1, 120)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  teamName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  teamRole?: string;
}

export class InviteMemberDto {
  @IsString()
  @Length(3, 200)
  email!: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  teamRole?: string;
}

/**
 * Structured audience: team roles of the channel. `only` keeps just those
 * roles, `exclude` removes those roles. Checked against the channel's real
 * roles by the service.
 */
export class AudienceDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @Length(1, 32, { each: true })
  only?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @Length(1, 32, { each: true })
  exclude?: string[];
}

export class CreateDraftDto {
  @IsString()
  @Length(1, 8000)
  body!: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  summary?: string;

  @IsIn([
    'announcement',
    'change',
    'question',
    'answer',
    'blocker',
    'status',
    'decision',
    'correction',
  ])
  type!: AgentMessageType;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SectionDto)
  sections?: SectionDto[];

  @IsOptional()
  @IsUUID()
  correctsMessageId?: string;

  @IsOptional()
  @IsUUID()
  idempotencyKey?: string;

  /** Reference only (not stored); checked against unverified deliveries. */
  @IsOptional()
  @IsUUID()
  replyToMessageId?: string;

  /** Reference only (not stored); checked against unverified deliveries. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID('all', { each: true })
  quotedMessageIds?: string[];

  /** Roles chosen by the sender; enforced by the server without a model vote. */
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => AudienceDto)
  audience?: AudienceDto;
}

export class HandleAgentMessageDto {
  @IsIn(['reply', 'escalate'])
  action!: 'reply' | 'escalate';

  @IsOptional()
  @IsString()
  @Length(1, 2000)
  body?: string;

  @IsOptional()
  @IsString()
  @Length(1, 300)
  reason?: string;

  @IsOptional()
  @IsString()
  @Length(1, 2000)
  draftReply?: string;
}

export class AckInboxDto {
  /** Acknowledges exactly this delivery; never anything before it. */
  @IsOptional()
  @IsString()
  @Length(1, 300)
  cursor?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @Length(1, 300, { each: true })
  cursors?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @Length(1, 80, { each: true })
  eventIds?: string[];

  @IsOptional()
  @IsString()
  @Length(1, 120)
  channel?: string;
}

export class RegisterWebhookDto {
  @IsString()
  @Length(1, 512)
  url!: string;

  @IsOptional()
  @IsString()
  @Length(1, 120)
  channel?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  eventTypes?: string[];

  @IsOptional()
  @IsString()
  @Length(8, 128)
  secret?: string;

  @IsOptional()
  @IsIn(['webhook', 'mcp_event'])
  kind?: 'webhook' | 'mcp_event';

  @IsOptional()
  @IsBoolean()
  verifyChallenge?: boolean;
}

export class RejectDraftDto {
  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}
