import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { TrackSource, TrackType } from 'livekit-server-sdk';
import request from 'supertest';
import { Room } from '../database/entities/room.entity';
import { UsageEvent } from '../database/entities/usage-event.entity';
import { LivekitService } from '../livekit/livekit.service';
import { MetricsService } from '../metrics/metrics.service';
import { RecordingsService } from '../recordings/recordings.service';
import { TenantRoomPolicyService } from '../tenants/tenant-room-policy.service';
import { TenantsService } from '../tenants/tenants.service';
import { UsageService } from '../usage/usage.service';
import { LiveRoomsController } from './live-rooms.controller';
import {
  LIVE_CACHE_MS,
  LIVE_RATE_LIMIT,
  LiveRoomsService,
} from './live-rooms.service';
import { PlatformController } from './platform.controller';

const TENANTS: Record<string, { id: string; key: string }> = {
  'key-gam': { id: 't-gam', key: 'gamschools' },
  'key-test': { id: 't-test', key: 'turntest3' },
};

const lkRoom = (name: string, numParticipants: number, numPublishers = 1) => ({
  name,
  numParticipants,
  numPublishers,
  creationTime: BigInt(1700000000),
  creationTimeMs: BigInt(1700000000123),
});

const participant = (identity: string, tracks: unknown[] = []) => ({
  identity,
  name: identity.toUpperCase(),
  joinedAt: BigInt(1700000100),
  joinedAtMs: BigInt(1700000100000),
  tracks,
});

const camera = {
  sid: 'TR_cam',
  type: TrackType.VIDEO,
  source: TrackSource.CAMERA,
  muted: false,
  width: 1280,
  height: 720,
  simulcast: true,
  layers: [],
  codecs: [
    {
      layers: [
        { quality: 0, width: 320, height: 180, bitrate: 150_000 },
        { quality: 2, width: 1280, height: 720, bitrate: 1_700_000 },
      ],
    },
  ],
};
const mic = {
  sid: 'TR_mic',
  type: TrackType.AUDIO,
  source: TrackSource.MICROPHONE,
  layers: [],
  codecs: [],
};

describe('GET /api/v1/rooms/live', () => {
  let app: INestApplication;
  let live: LiveRoomsService;
  let metrics: MetricsService;
  let clock: number;
  const livekit = {
    listRooms: jest.fn(),
    listParticipants: jest.fn(),
  };

  beforeEach(async () => {
    clock = 1_000_000;
    livekit.listRooms
      .mockReset()
      .mockResolvedValue([
        lkRoom('gamschools~math-7', 25, 2),
        lkRoom('gamschools~phys-9', 3, 1),
        lkRoom('turntest3~e2e', 2),
        lkRoom('first-party-room', 4),
      ]);
    livekit.listParticipants
      .mockReset()
      .mockImplementation(async (name: string) =>
        name === 'gamschools~math-7'
          ? [
              participant('teacher', [camera, mic]),
              participant('student-1', [mic]),
            ]
          : [participant('x')],
      );
    // The boot-time gauge refresh would consume the mocks; tests call it directly.
    jest
      .spyOn(LiveRoomsService.prototype, 'onModuleInit')
      .mockImplementation(() => undefined);
    const moduleRef = await Test.createTestingModule({
      controllers: [LiveRoomsController, PlatformController],
      providers: [
        LiveRoomsService,
        MetricsService,
        { provide: LivekitService, useValue: livekit },
        {
          provide: TenantsService,
          useValue: { resolveKey: async (k: string) => TENANTS[k] ?? null },
        },
        {
          provide: getRepositoryToken(Room),
          useValue: { findOne: jest.fn().mockResolvedValue(null) },
        },
        { provide: getRepositoryToken(UsageEvent), useValue: {} },
        { provide: UsageService, useValue: {} },
        { provide: TenantRoomPolicyService, useValue: {} },
        { provide: RecordingsService, useValue: {} },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    await app.init();
    live = app.get(LiveRoomsService);
    live.now = () => clock;
    metrics = app.get(MetricsService);
  });

  afterEach(() => app.close());

  const get = (key?: string, query = '') => {
    const r = request(app.getHttpServer()).get(`/api/v1/rooms/live${query}`);
    return key ? r.set('x-api-key', key) : r;
  };

  it('rejects a missing or unknown API key', async () => {
    await get().expect(401);
    await get('nope').expect(401);
    expect(livekit.listRooms).not.toHaveBeenCalled();
  });

  it("returns only the calling tenant's rooms, by slug", async () => {
    const res = await get('key-gam').expect(200);
    expect(res.body).toEqual([
      {
        slug: 'math-7',
        participants: 25,
        publishers: 2,
        startedAt: '2023-11-14T22:13:20.123Z',
      },
      {
        slug: 'phys-9',
        participants: 3,
        publishers: 1,
        startedAt: '2023-11-14T22:13:20.123Z',
      },
    ]);
    const other = await get('key-test').expect(200);
    expect(other.body.map((r: { slug: string }) => r.slug)).toEqual(['e2e']);
  });

  it('is routed before rooms/:slug', async () => {
    await get('key-gam').expect(200);
    expect(app.get(getRepositoryToken(Room)).findOne).not.toHaveBeenCalled();
  });

  it('serves polls from one cached listRooms call, refreshing after the TTL', async () => {
    await get('key-gam').expect(200);
    await get('key-test').expect(200);
    expect(livekit.listRooms).toHaveBeenCalledTimes(1);
    clock += LIVE_CACHE_MS;
    await get('key-gam').expect(200);
    expect(livekit.listRooms).toHaveBeenCalledTimes(2);
  });

  it('adds participant and video-layer detail on request', async () => {
    const res = await get('key-gam', '?detail=participants').expect(200);
    const math = res.body[0];
    expect(math.participants).toBe(2);
    expect(math.publishers).toBe(2);
    expect(math.participantDetails[0]).toEqual({
      identity: 'teacher',
      name: 'TEACHER',
      joinedAt: '2023-11-14T22:15:00.000Z',
      videoTracks: [
        {
          sid: 'TR_cam',
          source: 'camera',
          muted: false,
          width: 1280,
          height: 720,
          simulcast: true,
          layers: [
            { quality: 'low', width: 320, height: 180, bitrate: 150_000 },
            { quality: 'high', width: 1280, height: 720, bitrate: 1_700_000 },
          ],
        },
      ],
    });
    expect(math.participantDetails[1].videoTracks).toEqual([]);
  });

  it('keeps the response when one room fails or hangs', async () => {
    live.participantsTimeoutMs = 50;
    livekit.listParticipants.mockImplementation((name: string) =>
      name === 'gamschools~math-7'
        ? Promise.reject(new Error('boom'))
        : new Promise(() => undefined),
    );
    const res = await get('key-gam', '?detail=participants').expect(200);
    expect(res.body[0]).toMatchObject({
      slug: 'math-7',
      participants: 25,
      detailError: 'livekit_error',
    });
    expect(res.body[1]).toMatchObject({
      slug: 'phys-9',
      participants: 3,
      detailError: 'livekit_timeout',
    });
    expect(res.body[0].participantDetails).toBeUndefined();
  });

  it('answers 503 livekit_unavailable when LiveKit is down, and does not cache it', async () => {
    livekit.listRooms.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    const res = await get('key-gam').expect(503);
    expect(res.body.code).toBe('livekit_unavailable');
    await get('key-gam').expect(200);
  });

  it('rejects an unknown detail value', async () => {
    await get('key-gam', '?detail=everything').expect(400);
  });

  it(`rate-limits each tenant to ${LIVE_RATE_LIMIT} calls a minute`, async () => {
    for (let i = 0; i < LIVE_RATE_LIMIT; i++) await get('key-gam').expect(200);
    const res = await get('key-gam').expect(429);
    expect(res.body).toMatchObject({ code: 'rate_limited', retryAfter: 60 });
    await get('key-test').expect(200); // other tenants unaffected
    clock += 60_000;
    await get('key-gam').expect(200);
  });

  it('exports per-tenant gauges, dropping quiet tenants to 0', async () => {
    await live.refreshGauges();
    const value = async (name: string, tenant: string) =>
      (await metrics.registry.getSingleMetric(name)?.get())?.values.find(
        (v) => v.labels.tenant === tenant,
      )?.value;
    expect(await value('roomkit_tenant_rooms_live', 'gamschools')).toBe(2);
    expect(await value('roomkit_tenant_participants_live', 'gamschools')).toBe(
      28,
    );
    expect(await value('roomkit_tenant_rooms_live', 'first-party')).toBe(1);

    livekit.listRooms.mockResolvedValue([lkRoom('turntest3~e2e', 2)]);
    clock += LIVE_CACHE_MS;
    await live.refreshGauges();
    expect(await value('roomkit_tenant_rooms_live', 'gamschools')).toBe(0);
    expect(await value('roomkit_tenant_participants_live', 'gamschools')).toBe(
      0,
    );
    const text = await metrics.registry.metrics();
    expect(text).not.toMatch(/roomkit_tenant_\w+\{[^}]*room=/);
  });
});
