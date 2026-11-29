import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  NotFoundException,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcrypt';
import {
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  ValidateIf,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { ParticipantInfo, TrackSource } from 'livekit-server-sdk';
import { Repository } from 'typeorm';
import { Room, RoomVisibility } from '../database/entities/room.entity';
import { Tenant } from '../database/entities/tenant.entity';
import { JoinTokenResponse, LivekitService } from '../livekit/livekit.service';
import {
  RecordingView,
  RecordingsService,
} from '../recordings/recordings.service';
import { ROOM_SLUG_MESSAGE, ROOM_SLUG_PATTERN } from '../rooms/slug';
import { ApiKeyGuard, CurrentTenant } from '../tenants/api-key.guard';
import { livekitRoomName } from '../tenants/room-name';
import { TenantRoomPolicyService } from '../tenants/tenant-room-policy.service';
import { BalanceView, UsageService } from '../usage/usage.service';
import { roomFullException } from '../tenants/room-full';

/** Same cost as user passwords — a 4-6 digit PIN is worth slowing down. */
const PASSCODE_ROUNDS = 12;

/**
 * Track sources as the platform names them. Kept to LiveKit's own four so a
 * value here always means exactly one `TrackSource`.
 */
const SOURCE_NAMES = [
  'camera',
  'microphone',
  'screen_share',
  'screen_share_audio',
] as const;
type SourceName = (typeof SOURCE_NAMES)[number];

const SOURCE_TO_TRACK: Record<SourceName, TrackSource> = {
  camera: TrackSource.CAMERA,
  microphone: TrackSource.MICROPHONE,
  screen_share: TrackSource.SCREEN_SHARE,
  screen_share_audio: TrackSource.SCREEN_SHARE_AUDIO,
};

const TRACK_TO_SOURCE = new Map<TrackSource, SourceName>(
  SOURCE_NAMES.map((name) => [SOURCE_TO_TRACK[name], name]),
);

/** Slugs that collide with fixed routes under `v1/rooms/`. */
export const RESERVED_SLUGS = new Set(['live']);

class CreateRoomDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  @Matches(ROOM_SLUG_PATTERN, { message: ROOM_SLUG_MESSAGE })
  slug!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @IsOptional()
  @IsIn(['public', 'private'])
  visibility?: RoomVisibility;

  @IsOptional()
  @IsString()
  @MinLength(4)
  @MaxLength(64)
  passcode?: string;

  @IsOptional()
  @IsInt()
  @Min(2)
  @Max(1000)
  maxParticipants?: number;
}

/**
 * Every field optional; only the ones sent change. `null` clears a field that
 * may be empty: `passcode: null` removes the PIN (public rooms only) and
 * `maxParticipants: null` drops the room's own cap back to the plan's.
 */
export class UpdateRoomDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsIn(['public', 'private'])
  visibility?: RoomVisibility;

  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsString()
  @MinLength(4)
  @MaxLength(64)
  passcode?: string | null;

  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsInt()
  @Min(2)
  @Max(1000)
  maxParticipants?: number | null;
}

class MintTokenDto {
  /** The platform's own user id. Must be unique within the room. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  identity!: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  name?: string;

  @IsOptional()
  @IsBoolean()
  canPublish?: boolean;

  /**
   * Grants moderator powers *inside* the room — mute, remove, change others'
   * permissions — so a teacher can run the class from their own browser without
   * a round trip through this API for every action. Give it to one participant.
   */
  @IsOptional()
  @IsBoolean()
  roomAdmin?: boolean;

  /**
   * Narrows `canPublish` to these sources, so a student allowed to speak cannot
   * also turn a camera on. Omitted means every source.
   */
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsIn(SOURCE_NAMES, { each: true })
  sources?: SourceName[];
}

class StartRecordingDto {
  /** Identity of whoever pressed record, for the platform's own audit trail. */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  startedBy?: string;
}

class MuteDto {
  /** What to mute. Omitted means the microphone — the usual "quiet, please". */
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsIn(SOURCE_NAMES, { each: true })
  sources?: SourceName[];
}

class PermissionsDto {
  @IsBoolean()
  canPublish!: boolean;

  /**
   * Narrows `canPublish: true` to these sources — e.g. `["microphone"]` lets a
   * student speak without turning a camera on. Omitted means every source.
   * Ignored when `canPublish` is false.
   */
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsIn(SOURCE_NAMES, { each: true })
  sources?: SourceName[];
}

interface ParticipantView {
  identity: string;
  name: string;
  joinedAt: string | null;
  canPublish: boolean;
  /** empty while `canPublish` is true means every source is allowed */
  canPublishSources: SourceName[];
  tracks: { sid: string; source: SourceName | 'unknown'; muted: boolean }[];
}

interface RoomView {
  slug: string;
  name: string;
  visibility: RoomVisibility;
  hasPasscode: boolean;
  maxParticipants: number | null;
  livekitRoom: string;
  createdAt: Date;
}

interface TenantAccountView {
  name: string;
  key: string;
  planMode: Tenant['planMode'];
  maxParticipants: number | null;
  active: boolean;
  createdAt: Date;
}

/**
 * The API a partner platform calls from its **backend**, with `X-Api-Key`.
 * Their own UI talks straight to LiveKit with the token this hands back; we
 * only issue credentials and count the minutes.
 */
@Controller('v1')
@UseGuards(ApiKeyGuard)
export class PlatformController {
  constructor(
    @InjectRepository(Room) private readonly rooms: Repository<Room>,
    private readonly livekit: LivekitService,
    private readonly usage: UsageService,
    private readonly policies: TenantRoomPolicyService,
    private readonly recordings: RecordingsService,
  ) {}

  @Get('usage')
  usageSummary(@CurrentTenant() tenant: Tenant): Promise<BalanceView> {
    return this.usage.balanceOf(tenant);
  }

  @Get('account')
  account(@CurrentTenant() tenant: Tenant): TenantAccountView {
    return {
      name: tenant.name,
      key: tenant.key,
      planMode: tenant.planMode,
      maxParticipants: this.policies.limits(tenant).maxParticipants,
      active: tenant.active,
      createdAt: tenant.createdAt,
    };
  }

  @Get('rooms')
  async listRooms(@CurrentTenant() tenant: Tenant): Promise<RoomView[]> {
    const rooms = await this.rooms.find({
      where: { tenantId: tenant.id },
      order: { createdAt: 'DESC' },
    });
    return rooms.map((room) => this.view(tenant, room));
  }

  @Post('rooms')
  async createRoom(
    @CurrentTenant() tenant: Tenant,
    @Body() dto: CreateRoomDto,
  ): Promise<RoomView> {
    if (RESERVED_SLUGS.has(dto.slug)) {
      // `GET rooms/live` is the live-rooms listing, not a room.
      throw new BadRequestException(`نام «${dto.slug}» رزرو شده است.`);
    }
    const visibility = dto.visibility ?? 'public';
    if (visibility === 'private' && !dto.passcode) {
      throw new ForbiddenException('اتاق خصوصی بدون رمز ساخته نمی‌شود.');
    }
    if (await this.rooms.existsBy({ tenantId: tenant.id, slug: dto.slug })) {
      throw new ConflictException('این اتاق قبلاً ثبت شده است.');
    }

    const room = await this.rooms.save(
      this.rooms.create({
        tenantId: tenant.id,
        ownerId: null,
        slug: dto.slug,
        name: dto.name,
        visibility,
        passcodeHash: dto.passcode
          ? await bcrypt.hash(dto.passcode, PASSCODE_ROUNDS)
          : null,
        maxParticipants: this.policies.limits(tenant, dto.maxParticipants)
          .maxParticipants,
      }),
    );
    return this.view(tenant, room);
  }

  @Get('rooms/:slug')
  async getRoom(
    @CurrentTenant() tenant: Tenant,
    @Param('slug') slug: string,
  ): Promise<RoomView> {
    return this.view(tenant, await this.mustFind(tenant, slug));
  }

  /**
   * Change a room in place. Unlike DELETE + POST this never touches the live
   * LiveKit room, so nobody in a running class is affected:
   *
   * - `maxParticipants` applies to the *next* token. LiveKit (v1.13) has no way
   *   to change a running room's cap, so RoomKit creates LiveKit rooms with the
   *   plan's ceiling and enforces the per-room cap itself when minting tokens.
   *   Lowering it never disconnects anyone already inside.
   * - `passcode` / `visibility` guard the public join path only; tokens already
   *   issued stay valid until they expire and connected people stay connected.
   *   To cut a room off at once, follow with `POST rooms/:slug/end`.
   */
  @Patch('rooms/:slug')
  async updateRoom(
    @CurrentTenant() tenant: Tenant,
    @Param('slug') slug: string,
    @Body() dto: UpdateRoomDto,
  ): Promise<RoomView> {
    const fields = [
      'name',
      'visibility',
      'passcode',
      'maxParticipants',
    ] as const;
    if (fields.every((field) => dto[field] === undefined)) {
      throw new BadRequestException('هیچ فیلدی برای تغییر فرستاده نشده است.');
    }
    const room = await this.mustFind(tenant, slug);

    const visibility = dto.visibility ?? room.visibility;
    const passcodeHash =
      dto.passcode === undefined
        ? room.passcodeHash
        : dto.passcode === null
          ? null
          : await bcrypt.hash(dto.passcode, PASSCODE_ROUNDS);
    if (visibility === 'private' && passcodeHash === null) {
      throw new BadRequestException('اتاق خصوصی بدون رمز ممکن نیست.');
    }

    if (dto.name !== undefined) room.name = dto.name;
    room.visibility = visibility;
    room.passcodeHash = passcodeHash;
    if (dto.maxParticipants !== undefined) {
      // Same clamp as POST: a room may tighten the plan's cap, never lift it.
      room.maxParticipants = this.policies.limits(
        tenant,
        dto.maxParticipants,
      ).maxParticipants;
    }
    return this.view(tenant, await this.rooms.save(room));
  }

  @Delete('rooms/:slug')
  async deleteRoom(
    @CurrentTenant() tenant: Tenant,
    @Param('slug') slug: string,
  ): Promise<{ ok: true }> {
    const room = await this.mustFind(tenant, slug);
    await this.rooms.remove(room);
    return { ok: true };
  }

  /**
   * Mint a join token. No passcode is asked for here — the passcode guards the
   * *public* join path, and a platform holding the API key already owns the
   * room, so making it repeat its own PIN would prove nothing.
   */
  @Post('rooms/:slug/tokens')
  async mintToken(
    @CurrentTenant() tenant: Tenant,
    @Param('slug') slug: string,
    @Body() dto: MintTokenDto,
  ): Promise<JoinTokenResponse> {
    const room = await this.mustFind(tenant, slug);

    const livekitRoom = livekitRoomName(tenant.key, room.slug);
    const admission = await this.policies.admission(tenant, livekitRoom);
    if ('reason' in admission) {
      const cap = this.policies.limits(tenant).maxDurationSeconds;
      throw new HttpException(
        admission.reason === 'duration_exceeded'
          ? `زمان ${Math.round((cap ?? 0) / 60)} دقیقه‌ای این جلسه به پایان رسیده است.`
          : admission.reason === 'subscription_expired'
            ? 'اشتراک پرو این سازمان منقضی شده است.'
            : 'اعتبار این حساب تمام شده است.',
        admission.reason === 'duration_exceeded'
          ? HttpStatus.GONE
          : HttpStatus.PAYMENT_REQUIRED,
      );
    }

    const limits = this.policies.limits(tenant, room.maxParticipants);
    if (
      limits.maxParticipants !== null &&
      (await this.livekit.activeParticipantCount(livekitRoom)) >=
        limits.maxParticipants
    ) {
      throw roomFullException('ظرفیت این اتاق تکمیل است.');
    }
    // Create it first so the participant cap is the server's, not the client's.
    // LiveKit gets the plan's ceiling, not the room's: a running LiveKit room's
    // cap cannot be changed, and the room's own cap is the check just above —
    // so a PATCH to maxParticipants takes effect without ending the class.
    await this.livekit.ensureRoom(
      livekitRoom,
      this.policies.limits(tenant).maxParticipants,
    );

    return this.livekit.createJoinToken({
      room: livekitRoom,
      identity: dto.identity,
      name: dto.name,
      canPublish: dto.canPublish,
      roomAdmin: dto.roomAdmin,
      publishSources: dto.sources?.map((name) => SOURCE_TO_TRACK[name]),
      limits,
    });
  }

  /**
   * Who is connected right now, and what each of them is sending. A platform
   * knows who it *invited*; only LiveKit knows who actually turned up.
   */
  @Get('rooms/:slug/participants')
  async participants(
    @CurrentTenant() tenant: Tenant,
    @Param('slug') slug: string,
  ): Promise<ParticipantView[]> {
    const room = await this.mustFind(tenant, slug);
    const people = await this.livekit.listParticipants(
      livekitRoomName(tenant.key, room.slug),
    );
    return people.map((person) => this.participantView(person));
  }

  /**
   * Mutes one participant's tracks. They can unmute themselves — to take the
   * right to speak away, use `permissions` with `canPublish: false`.
   */
  @Post('rooms/:slug/participants/:identity/mute')
  @HttpCode(HttpStatus.OK)
  async mute(
    @CurrentTenant() tenant: Tenant,
    @Param('slug') slug: string,
    @Param('identity') identity: string,
    @Body() dto: MuteDto,
  ): Promise<{ ok: true; muted: number }> {
    const room = await this.mustFind(tenant, slug);
    const sources = (dto.sources ?? ['microphone']).map(
      (name) => SOURCE_TO_TRACK[name],
    );
    const muted = await this.livekit.muteSources(
      livekitRoomName(tenant.key, room.slug),
      identity,
      sources,
    );
    if (muted === null) throw this.notInRoom();
    return { ok: true, muted };
  }

  /**
   * Changes what a connected participant may publish, live. The participant's
   * browser gets `ParticipantPermissionsChanged` and can open its microphone at
   * once — no new token, no reconnect. It lasts for this connection only: the
   * next token you mint decides again, so store the grant on your side too.
   */
  @Post('rooms/:slug/participants/:identity/permissions')
  @HttpCode(HttpStatus.OK)
  async setPermissions(
    @CurrentTenant() tenant: Tenant,
    @Param('slug') slug: string,
    @Param('identity') identity: string,
    @Body() dto: PermissionsDto,
  ): Promise<ParticipantView> {
    const room = await this.mustFind(tenant, slug);
    const sources = dto.canPublish
      ? (dto.sources ?? SOURCE_NAMES).map((name) => SOURCE_TO_TRACK[name])
      : [];
    if (dto.canPublish && sources.length === 0) {
      throw new BadRequestException(
        'برای اجازهٔ انتشار دست‌کم یک منبع لازم است.',
      );
    }
    const updated = await this.livekit.setPublishSources(
      livekitRoomName(tenant.key, room.slug),
      identity,
      sources,
    );
    if (!updated) throw this.notInRoom();
    return this.participantView(updated);
  }

  /** Disconnects one participant. A fresh token lets them back in — refusing one is yours to do. */
  @Delete('rooms/:slug/participants/:identity')
  async removeParticipant(
    @CurrentTenant() tenant: Tenant,
    @Param('slug') slug: string,
    @Param('identity') identity: string,
  ): Promise<{ ok: true }> {
    const room = await this.mustFind(tenant, slug);
    const livekitRoom = livekitRoomName(tenant.key, room.slug);
    if (!(await this.livekit.getParticipant(livekitRoom, identity))) {
      throw this.notInRoom();
    }
    await this.livekit.removeParticipant(livekitRoom, identity);
    return { ok: true };
  }

  /**
   * Recording. One at a time per room — `start` on a room already recording is
   * a 409 rather than a second file nobody asked for.
   */
  @Post('rooms/:slug/recordings')
  async startRecording(
    @CurrentTenant() tenant: Tenant,
    @Param('slug') slug: string,
    @Body() dto: StartRecordingDto,
  ): Promise<RecordingView> {
    await this.mustFind(tenant, slug);
    return this.recordings.start(tenant, slug, dto.startedBy);
  }

  @Post('rooms/:slug/recordings/stop')
  async stopRecording(
    @CurrentTenant() tenant: Tenant,
    @Param('slug') slug: string,
  ): Promise<RecordingView> {
    await this.mustFind(tenant, slug);
    return this.recordings.stop(tenant, slug);
  }

  /** Finished recordings carry a signed `playbackUrl` a browser can open. */
  @Get('rooms/:slug/recordings')
  async listRecordings(
    @CurrentTenant() tenant: Tenant,
    @Param('slug') slug: string,
  ): Promise<RecordingView[]> {
    await this.mustFind(tenant, slug);
    return this.recordings.list(tenant, slug);
  }

  @Get('recordings')
  listAllRecordings(@CurrentTenant() tenant: Tenant): Promise<RecordingView[]> {
    return this.recordings.list(tenant);
  }

  @Delete('recordings/:id')
  deleteRecording(
    @CurrentTenant() tenant: Tenant,
    @Param('id') id: string,
  ): Promise<{ ok: true }> {
    return this.recordings.remove(tenant, id);
  }

  /** End the call for everyone, without deleting the room record. */
  @Post('rooms/:slug/end')
  async endSession(
    @CurrentTenant() tenant: Tenant,
    @Param('slug') slug: string,
  ): Promise<{ ok: true }> {
    const room = await this.mustFind(tenant, slug);
    await this.livekit.closeRoom(livekitRoomName(tenant.key, room.slug));
    return { ok: true };
  }

  private notInRoom(): NotFoundException {
    return new NotFoundException('این شرکت‌کننده الان در اتاق نیست.');
  }

  private participantView(person: ParticipantInfo): ParticipantView {
    const permission = person.permission;
    const joinedAt = Number(person.joinedAt);
    return {
      identity: person.identity,
      name: person.name,
      joinedAt: joinedAt > 0 ? new Date(joinedAt * 1000).toISOString() : null,
      canPublish: permission?.canPublish ?? false,
      canPublishSources: (permission?.canPublishSources ?? [])
        .map((source) => TRACK_TO_SOURCE.get(source))
        .filter((name): name is SourceName => name !== undefined),
      tracks: person.tracks.map((track) => ({
        sid: track.sid,
        source: TRACK_TO_SOURCE.get(track.source) ?? 'unknown',
        muted: track.muted,
      })),
    };
  }

  private async mustFind(tenant: Tenant, slug: string): Promise<Room> {
    const room = await this.rooms.findOne({
      where: { tenantId: tenant.id, slug },
    });
    if (!room) throw new NotFoundException('اتاق پیدا نشد.');
    return room;
  }

  private view(tenant: Tenant, room: Room): RoomView {
    return {
      slug: room.slug,
      name: room.name,
      visibility: room.visibility,
      hasPasscode: room.passcodeHash !== null,
      maxParticipants: this.policies.limits(tenant, room.maxParticipants)
        .maxParticipants,
      livekitRoom: livekitRoomName(tenant.key, room.slug),
      createdAt: room.createdAt,
    };
  }
}
