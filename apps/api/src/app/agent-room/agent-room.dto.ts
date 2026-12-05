import { Type } from 'class-transformer';
import {
  IsArray,
  IsIn,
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
}

export class HandleAgentMessageDto {
  @IsIn(['reply', 'escalate'])
  action!: 'reply' | 'escalate';

  @IsOptional()
  @IsString()
  @Length(1, 2000)
  body?: string;
}

export class RejectDraftDto {
  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}
