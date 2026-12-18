import {
  Injectable,
  InternalServerErrorException,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AccessToken,
  EgressClient,
  EncodedFileOutput,
  EncodedFileType,
  EncodingOptionsPreset,
  ParticipantInfo,
  Room as LivekitRoom,
  RoomServiceClient,
  TrackSource,
  TwirpError,
  VideoGrant,
  WebhookEvent,
  WebhookReceiver,
} from 'livekit-server-sdk';

export interface JoinTokenRequest {
  /** Room the participant will join. Created on demand by LiveKit. */
  room: string;
  /** Stable, unique identity for the participant. */
  identity: string;
  /** Optional human-readable display name. */
  name?: string;
  /** Viewer-only plans mint tokens that cannot publish. */
  canPublish?: boolean;
  /**
   * Moderator powers inside the room: mute someone else, remove them, change
   * their permissions. A classroom needs exactly one of these (the teacher), so
   * the calling platform decides — we only encode what it asks for.
   */
  roomAdmin?: boolean;
  /** Narrows `canPublish` to these sources; omitted means every source. */
  publishSources?: TrackSource[];
  /** Product limits the client must apply when publishing media. */
  limits?: RoomConnectionLimits;
}

export interface RoomConnectionLimits {
  allowFullHd?: true;
  maxParticipants: number | null;
  maxDurationSeconds: number | null;
  video: {
    width: number;
    height: number;
    frameRate: number;
    maxBitrate: number;
  } | null;
}

export interface JoinTokenResponse {
  token: string;
  serverUrl: string;
  room: string;
  identity: string;
  limits?: RoomConnectionLimits;
}

const MIN_TOKEN_TTL_SECONDS = 60 * 60;
const MAX_TOKEN_TTL_SECONDS = 12 * 60 * 60;

/**
 * Long enough to cover the whole call plus a grace margin for a late reconnect,
 * without minting credentials that stay valid all day. An uncapped plan gets
 * the ceiling — we have no session length to size it against.
 */
function tokenTtlSeconds(maxDurationSeconds: number | null): number {
  if (maxDurationSeconds === null) return MAX_TOKEN_TTL_SECONDS;
  const withGrace = maxDurationSeconds + 30 * 60;
  return Math.min(
    MAX_TOKEN_TTL_SECONDS,
    Math.max(MIN_TOKEN_TTL_SECONDS, withGrace),
  );
}

@Injectable()
export class LivekitService {
  private readonly log = new Logger(LivekitService.name);

  constructor(private readonly config: ConfigService) {}

  /**
   * Mint a join token for a participant. The token encodes the room and the
   * permissions (publish + subscribe) needed for a video conference.
   *
   * See https://docs.livekit.io/home/get-started/authentication for the token
   * model and `lk docs get-page /home/server/generating-tokens` for grants.
   */
  async createJoinToken(req: JoinTokenRequest): Promise<JoinTokenResponse> {
    const { apiKey, apiSecret, serverUrl } = this.credentials();

    const at = new AccessToken(apiKey, apiSecret, {
      identity: req.identity,
      name: req.name,
      // Validated on the initial connection *and* on every reconnect, so a
      // token must outlive the call it is for — an hour is not enough for a
      // 90-minute class that drops its connection at minute 70.
      ttl: tokenTtlSeconds(req.limits?.maxDurationSeconds ?? null),
    });

    const grant: VideoGrant = {
      room: req.room,
      roomJoin: true,
      canPublish: req.canPublish ?? true,
      canSubscribe: true,
      canPublishData: true,
      ...(req.roomAdmin ? { roomAdmin: true } : {}),
    };
    if (grant.canPublish && req.publishSources?.length) {
      grant.canPublishSources = req.publishSources;
    }
    at.addGrant(grant);

    const token = await at.toJwt();

    return {
      token,
      serverUrl,
      room: req.room,
      identity: req.identity,
      ...(req.limits ? { limits: req.limits } : {}),
    };
  }

  /**
   * Create the room up front so its ceilings are set by the *server*, not by
   * whatever the client asks for. A room LiveKit auto-creates on first join has
   * no participant limit at all.
   *
   * An existing room is left untouched: LiveKit v1.13 keeps a running room's
   * settings in memory and CreateRoom on it changes nothing. Callers therefore
   * pass the tenant's plan ceiling here and enforce per-room caps themselves.
   */
  async ensureRoom(name: string, maxParticipants?: number | null) {
    const [existing] = await this.roomAdmin().listRooms([name]);
    if (existing) return existing;
    await this.roomAdmin().createRoom({
      name,
      ...(maxParticipants ? { maxParticipants } : {}),
    });
  }

  /**
   * Every room LiveKit has open right now, by name, with its sid. Throws on
   * any failure — callers that act on "not live" must not mistake an outage
   * for an empty server.
   */
  /** Every open room with LiveKit's own counters. Throws on any failure. */
  async listRooms(): Promise<LivekitRoom[]> {
    return this.roomAdmin().listRooms();
  }

  async liveRooms(): Promise<Map<string, string>> {
    const rooms = await this.roomAdmin().listRooms();
    return new Map(rooms.map((room) => [room.name, room.sid]));
  }

  /**
   * Who is in the room *now*, from LiveKit's live participant list.
   *
   * `Room.numParticipants` (from listRooms) is a cached copy that lags the real
   * list by up to ~30 s while a class empties or fills, so a capacity check
   * built on it answered "full" for seats already free. A room LiveKit has not
   * opened counts as empty, as before.
   *
   * If the live list fails for another reason, fall back to the cached count
   * rather than to 0: a slightly stale "full" is safer than letting everyone in,
   * and only when both calls fail does the error reach the caller (as it did).
   */
  async activeParticipantCount(name: string): Promise<number> {
    try {
      return (await this.roomAdmin().listParticipants(name)).length;
    } catch (error) {
      if (isNotFound(error)) return 0;
      this.log.warn(
        `listParticipants(${name}) failed, using cached numParticipants: ${String(error)}`,
      );
      const [room] = await this.roomAdmin().listRooms([name]);
      return room?.numParticipants ?? 0;
    }
  }

  async mutePublishedTrack(
    room: string,
    identity: string,
    trackSid: string,
  ): Promise<void> {
    await this.roomAdmin().mutePublishedTrack(room, identity, trackSid, true);
  }

  async removeParticipant(room: string, identity: string): Promise<void> {
    await this.roomAdmin().removeParticipant(room, identity);
  }

  /** Who is connected right now. A room nobody has opened yet has no one in it. */
  async listParticipants(room: string): Promise<ParticipantInfo[]> {
    try {
      return await this.roomAdmin().listParticipants(room);
    } catch (error) {
      if (isNotFound(error)) return [];
      throw error;
    }
  }

  /** `null` when the participant is not in the room — the caller decides what that means. */
  async getParticipant(
    room: string,
    identity: string,
  ): Promise<ParticipantInfo | null> {
    try {
      return await this.roomAdmin().getParticipant(room, identity);
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  }

  /**
   * Mutes what `identity` is sending from the given sources. Muting is the
   * server's say, but unmuting stays the participant's: LiveKit lets a client
   * reopen its own track, which is why taking away the right to speak is
   * `setPublishSources`, not this.
   */
  async muteSources(
    room: string,
    identity: string,
    sources: TrackSource[],
  ): Promise<number | null> {
    const participant = await this.getParticipant(room, identity);
    if (!participant) return null;
    const targets = participant.tracks.filter(
      (track) => !track.muted && sources.includes(track.source),
    );
    for (const track of targets) {
      await this.roomAdmin().mutePublishedTrack(
        room,
        identity,
        track.sid,
        true,
      );
    }
    return targets.length;
  }

  /**
   * Changes what a connected participant may publish, without a new token and
   * without a reconnect. An empty list takes publishing away entirely; LiveKit
   * itself unpublishes any track whose source is no longer allowed.
   *
   * LiveKit replaces the permission as a whole, so the fields this call is not
   * about are carried over from the participant's current grant — otherwise
   * granting a microphone would quietly take away chat (`canPublishData`).
   */
  async setPublishSources(
    room: string,
    identity: string,
    sources: TrackSource[],
  ): Promise<ParticipantInfo | null> {
    const participant = await this.getParticipant(room, identity);
    if (!participant) return null;
    const current = participant.permission;
    return this.roomAdmin().updateParticipant(room, identity, {
      permission: {
        canSubscribe: current?.canSubscribe ?? true,
        canPublishData: current?.canPublishData ?? true,
        canUpdateMetadata: current?.canUpdateMetadata ?? false,
        hidden: current?.hidden ?? false,
        canPublish: sources.length > 0,
        canPublishSources: sources,
      },
    });
  }

  /** Ends a call for everyone in it — how a spent tenant gets cut off. */
  async closeRoom(name: string): Promise<void> {
    await this.roomAdmin().deleteRoom(name);
  }

  /**
   * Start a room-composite recording — one mp4 of the call as a viewer would
   * see it, rather than one file per track.
   *
   * `filepath` is a path *inside the egress container*, which shares
   * `RECORDINGS_DIR` with the API container through a docker volume. The two
   * must agree on that mount or the API will serve 404s for files that exist.
   */
  async startRoomRecording(
    room: string,
    relativePath: string,
  ): Promise<{ egressId: string }> {
    const info = await this.egressCall(() =>
      this.egress().startRoomCompositeEgress(
        room,
        new EncodedFileOutput({
          fileType: EncodedFileType.MP4,
          filepath: `${this.recordingsDir()}/${relativePath}`,
        }),
        {
          layout: 'speaker',
          // 720p keeps a 90-minute class near ~1GB and keeps the headless
          // browser's CPU cost survivable on a shared box.
          encodingOptions: EncodingOptionsPreset.H264_720P_30,
        },
      ),
    );
    return { egressId: info.egressId };
  }

  async stopRecording(egressId: string): Promise<void> {
    await this.egressCall(() => this.egress().stopEgress(egressId));
  }

  /**
   * Egress is a separate service that finds LiveKit through redis, so on an
   * install that deliberately runs single-node (see deploy/livekit/livekit.yaml)
   * these calls fail at the transport instead of answering. Untranslated that
   * surfaces to a tenant as a bare 500 for a feature this deployment simply
   * does not run — say so instead, with the status that means it.
   */
  private async egressCall<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      if (!isRecorderUnreachable(error)) throw error;
      throw new ServiceUnavailableException(
        'سرویس ضبط در دسترس نیست: LiveKit Egress روی این نصب اجرا نمی‌شود.',
      );
    }
  }

  /** Where finished files land, as both containers see it. */
  recordingsDir(): string {
    return this.config.get<string>('RECORDINGS_DIR') ?? '/recordings';
  }

  private egress(): EgressClient {
    const { apiKey, apiSecret, serverUrl } = this.credentials();
    return new EgressClient(
      serverUrl.replace(/^ws/, 'http'),
      apiKey,
      apiSecret,
    );
  }

  async listRoomNames(prefix: string): Promise<string[]> {
    const rooms = await this.roomAdmin().listRooms();
    return rooms.map((r) => r.name).filter((n) => n.startsWith(prefix));
  }

  /**
   * Verify a webhook delivery. `body` must be the raw request string — parsing
   * it to JSON first loses the exact bytes the signature covers.
   */
  async receiveWebhook(
    body: string,
    authHeader?: string,
  ): Promise<WebhookEvent> {
    const { apiKey, apiSecret } = this.credentials();
    return new WebhookReceiver(apiKey, apiSecret).receive(body, authHeader);
  }

  private roomAdmin(): RoomServiceClient {
    const { apiKey, apiSecret, serverUrl } = this.credentials();
    // RoomServiceClient speaks HTTP, not the websocket signalling URL.
    const httpUrl = serverUrl.replace(/^ws/, 'http');
    return new RoomServiceClient(httpUrl, apiKey, apiSecret);
  }

  private credentials(): {
    apiKey: string;
    apiSecret: string;
    serverUrl: string;
  } {
    const apiKey = this.config.get<string>('LIVEKIT_API_KEY');
    const apiSecret = this.config.get<string>('LIVEKIT_API_SECRET');
    const serverUrl = this.config.get<string>('LIVEKIT_URL');

    if (!apiKey || !apiSecret || !serverUrl) {
      throw new InternalServerErrorException(
        'LiveKit is not configured. Set LIVEKIT_API_KEY, LIVEKIT_API_SECRET and LIVEKIT_URL.',
      );
    }
    return { apiKey, apiSecret, serverUrl };
  }
}

/** LiveKit answers 404 for a room that does not exist and a participant who is not in it. */
function isNotFound(error: unknown): boolean {
  return error instanceof TwirpError && error.status === 404;
}

/** Connection failures as node reports them; undici hides its own under `cause`. */
const UNREACHABLE_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'ETIMEDOUT',
  'EAI_AGAIN',
]);

/**
 * True when the recorder could not be reached at all, as opposed to reaching it
 * and being told no. LiveKit itself answers 503 when no egress worker has ever
 * registered with it, which is the same situation from the caller's side.
 */
function isRecorderUnreachable(error: unknown): boolean {
  if (error instanceof TwirpError) return error.status >= 500;
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === 'string' && UNREACHABLE_CODES.has(code)) return true;
  const cause = (error as { cause?: { code?: unknown } } | null)?.cause;
  return typeof cause?.code === 'string' && UNREACHABLE_CODES.has(cause.code);
}
