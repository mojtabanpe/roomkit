import {
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  ParticipantInfo,
  Room as LivekitRoom,
  TrackInfo,
  TrackSource,
  TrackType,
} from 'livekit-server-sdk';
import { Gauge } from 'prom-client';
import { LivekitService } from '../livekit/livekit.service';
import { MetricsService } from '../metrics/metrics.service';
import { parseLivekitRoomName } from '../tenants/room-name';

/** How long one LiveKit answer is reused. Gam polls every 30 s. */
export const LIVE_CACHE_MS = 12_000;
/** One slow room must not hold the whole response. */
export const PARTICIPANTS_TIMEOUT_MS = 4_000;
/** Per tenant, per minute, for GET /v1/rooms/live. */
export const LIVE_RATE_LIMIT = 20;
const RATE_WINDOW_MS = 60_000;
/** How often the per-tenant gauges are refreshed from the same cache. */
const GAUGE_REFRESH_MS = 30_000;
/** Gauge label for rooms that belong to no tenant (roomkit.ir itself). */
export const FIRST_PARTY_TENANT = 'first-party';

export interface VideoLayerView {
  quality: 'low' | 'medium' | 'high';
  width: number;
  height: number;
  bitrate: number;
}

export interface VideoTrackView {
  sid: string;
  source: 'camera' | 'screen_share' | 'unknown';
  muted: boolean;
  width: number;
  height: number;
  simulcast: boolean;
  layers: VideoLayerView[];
}

export interface LiveParticipantView {
  identity: string;
  name: string;
  joinedAt: string;
  videoTracks: VideoTrackView[];
}

export interface LiveRoomView {
  slug: string;
  /** LiveKit's room counter; lags the real list by up to ~30 s. */
  participants: number;
  publishers: number;
  startedAt: string;
  /** Only with `?detail=participants`. */
  participantDetails?: LiveParticipantView[];
  /** Set when that one room's participant list could not be read. */
  detailError?: 'livekit_timeout' | 'livekit_error';
}

interface Cached<T> {
  at: number;
  value: Promise<T>;
}

/**
 * Live rooms per tenant, read from LiveKit and cached briefly so that many
 * pollers (and the gauge refresher) share one listRooms call.
 */
@Injectable()
export class LiveRoomsService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(LiveRoomsService.name);
  private rooms: Cached<LivekitRoom[]> | null = null;
  private readonly participants = new Map<string, Cached<ParticipantInfo[]>>();
  private readonly hits = new Map<string, { start: number; count: number }>();
  private readonly seenTenants = new Set<string>();
  private timer: NodeJS.Timeout | null = null;
  private readonly roomsGauge: Gauge<'tenant'>;
  private readonly participantsGauge: Gauge<'tenant'>;
  /** Clock and per-room timeout, replaceable in tests. */
  now: () => number = () => Date.now();
  participantsTimeoutMs = PARTICIPANTS_TIMEOUT_MS;

  constructor(
    private readonly livekit: LivekitService,
    metrics: MetricsService,
  ) {
    this.roomsGauge = new Gauge({
      name: 'roomkit_tenant_rooms_live',
      help: 'Rooms open in LiveKit right now, per tenant',
      labelNames: ['tenant'] as const,
      registers: [metrics.registry],
    });
    this.participantsGauge = new Gauge({
      name: 'roomkit_tenant_participants_live',
      help: 'Participants in open LiveKit rooms right now, per tenant',
      labelNames: ['tenant'] as const,
      registers: [metrics.registry],
    });
  }

  onModuleInit(): void {
    const refresh = () =>
      this.refreshGauges().catch((err) =>
        this.log.warn(`live gauges not refreshed: ${String(err)}`),
      );
    setTimeout(refresh, 0).unref?.();
    this.timer = setInterval(refresh, GAUGE_REFRESH_MS);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Throws 429 once a tenant exceeds LIVE_RATE_LIMIT calls in a minute. */
  checkRate(tenantId: string): void {
    const now = this.now();
    const hit = this.hits.get(tenantId);
    if (!hit || now - hit.start >= RATE_WINDOW_MS) {
      this.hits.set(tenantId, { start: now, count: 1 });
      return;
    }
    hit.count++;
    if (hit.count > LIVE_RATE_LIMIT) {
      const retryAfter = Math.ceil((hit.start + RATE_WINDOW_MS - now) / 1000);
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          code: 'rate_limited',
          message: `حداکثر ${LIVE_RATE_LIMIT} درخواست در دقیقه.`,
          retryAfter,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  async forTenant(tenantKey: string, detail: boolean): Promise<LiveRoomView[]> {
    const all = await this.allRooms();
    const mine = all
      .map((room) => ({ room, parsed: parseLivekitRoomName(room.name) }))
      .filter(({ parsed }) => parsed.tenantKey === tenantKey)
      .sort((a, b) => a.parsed.slug.localeCompare(b.parsed.slug));

    return Promise.all(
      mine.map(async ({ room, parsed }) => {
        const view: LiveRoomView = {
          slug: parsed.slug,
          participants: room.numParticipants,
          publishers: room.numPublishers,
          startedAt: msToIso(room.creationTimeMs, room.creationTime),
        };
        if (!detail) return view;
        try {
          const list = await withTimeout(
            this.roomParticipants(room.name),
            this.participantsTimeoutMs,
          );
          view.participants = list.length;
          view.publishers = list.filter((p) => p.tracks.length > 0).length;
          view.participantDetails = list.map(participantView);
        } catch (error) {
          view.detailError =
            error instanceof TimeoutError ? 'livekit_timeout' : 'livekit_error';
          this.log.warn(
            `listParticipants(${room.name}) failed: ${String(error)}`,
          );
        }
        return view;
      }),
    );
  }

  /** Per-tenant gauges; tenants that went quiet drop to 0 instead of vanishing. */
  async refreshGauges(): Promise<void> {
    const rooms = await this.allRooms();
    const counts = new Map<string, { rooms: number; participants: number }>();
    for (const t of this.seenTenants)
      counts.set(t, { rooms: 0, participants: 0 });
    for (const room of rooms) {
      const tenant =
        parseLivekitRoomName(room.name).tenantKey ?? FIRST_PARTY_TENANT;
      const c = counts.get(tenant) ?? { rooms: 0, participants: 0 };
      c.rooms++;
      c.participants += room.numParticipants;
      counts.set(tenant, c);
      this.seenTenants.add(tenant);
    }
    for (const [tenant, c] of counts) {
      this.roomsGauge.set({ tenant }, c.rooms);
      this.participantsGauge.set({ tenant }, c.participants);
    }
  }

  private allRooms(): Promise<LivekitRoom[]> {
    const now = this.now();
    if (!this.rooms || now - this.rooms.at >= LIVE_CACHE_MS) {
      const value = this.livekit.listRooms().catch((error: unknown) => {
        // Never cache a failure: the next poll asks LiveKit again.
        this.rooms = null;
        this.log.warn(`listRooms failed: ${String(error)}`);
        throw new ServiceUnavailableException({
          statusCode: HttpStatus.SERVICE_UNAVAILABLE,
          code: 'livekit_unavailable',
          message:
            'سرور تماس (LiveKit) پاسخ نمی‌دهد؛ چند ثانیهٔ دیگر دوباره بپرسید.',
        });
      });
      this.rooms = { at: now, value };
    }
    return this.rooms.value;
  }

  private roomParticipants(name: string): Promise<ParticipantInfo[]> {
    const now = this.now();
    for (const [key, c] of this.participants) {
      if (now - c.at >= LIVE_CACHE_MS) this.participants.delete(key);
    }
    let cached = this.participants.get(name);
    if (!cached) {
      const value = this.livekit
        .listParticipants(name)
        .catch((error: unknown) => {
          this.participants.delete(name);
          throw error;
        });
      cached = { at: now, value };
      this.participants.set(name, cached);
    }
    return cached.value;
  }
}

class TimeoutError extends Error {}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new TimeoutError(`timeout ${ms}ms`)), ms);
    t.unref?.();
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

function msToIso(ms: bigint | undefined, seconds: bigint | undefined): string {
  const value =
    ms && ms > BigInt(0) ? Number(ms) : Number(seconds ?? BigInt(0)) * 1000;
  return new Date(value).toISOString();
}

/** VideoQuality LOW/MEDIUM/HIGH = 0/1/2; OFF (3) is dropped. */
const QUALITY: readonly VideoLayerView['quality'][] = ['low', 'medium', 'high'];

function sourceName(source: TrackSource): VideoTrackView['source'] {
  if (source === TrackSource.CAMERA) return 'camera';
  if (source === TrackSource.SCREEN_SHARE) return 'screen_share';
  return 'unknown';
}

function videoTrackView(track: TrackInfo): VideoTrackView {
  // Newer servers report layers per codec; older ones on the track itself.
  const layers = track.layers.length
    ? track.layers
    : (track.codecs.find((c) => c.layers.length)?.layers ?? []);
  return {
    sid: track.sid,
    source: sourceName(track.source),
    muted: track.muted,
    width: track.width,
    height: track.height,
    simulcast: track.simulcast,
    layers: layers
      .filter((l) => (l.quality as number) < QUALITY.length)
      .map((l) => ({
        quality: QUALITY[l.quality as number],
        width: l.width,
        height: l.height,
        bitrate: l.bitrate,
      })),
  };
}

function participantView(p: ParticipantInfo): LiveParticipantView {
  return {
    identity: p.identity,
    name: p.name,
    joinedAt: msToIso(p.joinedAtMs, p.joinedAt),
    videoTracks: p.tracks
      .filter((t) => t.type === TrackType.VIDEO)
      .map(videoTrackView),
  };
}
