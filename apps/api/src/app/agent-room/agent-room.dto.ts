import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { AgentRole } from '../database/entities/agent-member.entity';
import { AgentMessageType } from '../database/entities/agent-message.entity';

import { TEAM_ROLES, TeamRole } from './agent-team-role';

const TEAM_ROLE_MESSAGE = 'یکی از نقش‌های تیمی فهرست را انتخاب کنید.';

function normalizeTeamRole(value: unknown): unknown {
  return typeof value === 'string' ? value.trim().toLowerCase() : value;
}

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

export class InviteChannelMemberDto {
  @IsString()
  @Length(3, 200)
  email!: string;

  @Transform(({ value }) => normalizeTeamRole(value))
  @ValidateIf((_object, value) => value !== undefined)
  @IsIn(TEAM_ROLES, { message: TEAM_ROLE_MESSAGE })
  teamRole?: TeamRole;
}

export class UpdateChannelTeamRoleDto {
  @Transform(({ value }) => normalizeTeamRole(value))
  @IsIn(TEAM_ROLES, { message: TEAM_ROLE_MESSAGE })
  teamRole!: TeamRole;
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
}

export class RejectDraftDto {
  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}
