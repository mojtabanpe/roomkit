import {
  Controller,
  Get,
  INestApplication,
  NotFoundException,
  Param,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import request from 'supertest';
import { UsageEvent } from '../database/entities/usage-event.entity';
import { MetricsModule } from './metrics.module';
import { createMetricsServer, startMetricsServer } from './metrics.server';
import { MetricsService, UNMATCHED_ROUTE } from './metrics.service';

@Controller('rooms')
class RoomsTestController {
  @Get(':slug')
  get(@Param('slug') slug: string) {
    if (slug === 'missing') throw new NotFoundException();
    return { slug };
  }
}

function repoReturning(rows: { kind: string; count: string }[]) {
  const qb = {
    select: jest.fn().mockReturnThis(),
    addSelect: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    groupBy: jest.fn().mockReturnThis(),
    getRawMany: jest.fn().mockResolvedValue(rows),
  };
  return { createQueryBuilder: jest.fn(() => qb), qb };
}

async function sample(
  metrics: MetricsService,
  name: string,
  labels: Record<string, string>,
) {
  const metric = (await metrics.registry.getMetricsAsJSON()).find(
    (m) => m.name === name,
  );
  const value = metric?.values.find((v) =>
    Object.entries(labels).every(([k, val]) => String(v.labels[k]) === val),
  );
  return value?.value;
}

describe('metrics', () => {
  let app: INestApplication;
  let metrics: MetricsService;
  let repo: ReturnType<typeof repoReturning>;

  beforeEach(async () => {
    repo = repoReturning([
      { kind: 'participant', count: '3' },
      { kind: 'room', count: '1' },
    ]);
    const moduleRef = await Test.createTestingModule({
      imports: [MetricsModule],
      controllers: [RoomsTestController],
    })
      .overrideProvider(getRepositoryToken(UsageEvent))
      .useValue(repo)
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    metrics = app.get(MetricsService);
  });

  afterEach(() => app.close());

  it('counts requests by route template, not raw URL', async () => {
    await request(app.getHttpServer()).get('/api/rooms/abc').expect(200);
    await request(app.getHttpServer()).get('/api/rooms/xyz').expect(200);
    await request(app.getHttpServer()).get('/api/rooms/missing').expect(404);

    expect(
      await sample(metrics, 'roomkit_http_requests_total', {
        method: 'GET',
        route: '/api/rooms/:slug',
        status: '200',
      }),
    ).toBe(2);
    expect(
      await sample(metrics, 'roomkit_http_requests_total', {
        method: 'GET',
        route: '/api/rooms/:slug',
        status: '404',
      }),
    ).toBe(1);
    const text = await metrics.registry.metrics();
    expect(text).not.toContain('/api/rooms/abc');
    expect(text).toContain('roomkit_http_request_duration_seconds_bucket');
  });

  it('labels unknown paths as unmatched', async () => {
    await request(app.getHttpServer()).get('/api/wp-login.php').expect(404);
    expect(
      await sample(metrics, 'roomkit_http_requests_total', {
        route: UNMATCHED_ROUTE,
        status: '404',
      }),
    ).toBe(1);
    expect(await metrics.registry.metrics()).not.toContain('wp-login');
  });

  it('reports open usage stays by kind, zero for absent kinds', async () => {
    expect(
      await sample(metrics, 'roomkit_usage_open_stays', {
        kind: 'participant',
      }),
    ).toBe(3);
    expect(
      await sample(metrics, 'roomkit_usage_open_stays', { kind: 'room' }),
    ).toBe(1);
    expect(
      await sample(metrics, 'roomkit_usage_open_stays', { kind: 'egress' }),
    ).toBe(0);
    expect(repo.qb.where).toHaveBeenCalledWith({ endedAt: expect.anything() });
  });

  it('still serves metrics when the open-stays query fails', async () => {
    repo.qb.getRawMany.mockRejectedValueOnce(new Error('db down'));
    const text = await metrics.registry.metrics();
    expect(text).toContain('roomkit_http_requests_total');
  });

  it('includes default Node metrics', async () => {
    expect(await metrics.registry.metrics()).toContain(
      'process_cpu_user_seconds_total',
    );
  });

  it('metrics server answers only GET /metrics', async () => {
    const server = createMetricsServer(metrics);
    const res = await request(server).get('/metrics').expect(200);
    expect(res.headers['content-type']).toContain('text/plain');
    expect(res.text).toContain('roomkit_usage_open_stays');
    await request(server).get('/').expect(404);
    await request(server).post('/metrics').expect(404);
  });

  it('METRICS_PORT=0 disables the server', () => {
    expect(startMetricsServer(metrics, 0)).toBeNull();
  });
});

describe('FunnelController', () => {
  it('counts whitelisted events and rejects unknown ones', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [MetricsModule],
    })
      .overrideProvider(getRepositoryToken(UsageEvent))
      .useValue(repoReturning([]))
      .compile();
    const app = moduleRef.createNestApplication();
    const { ValidationPipe } = await import('@nestjs/common');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    await app.init();
    const metrics = app.get(MetricsService);

    await request(app.getHttpServer())
      .post('/events')
      .send({ event: 'register_view' })
      .expect(204);
    await request(app.getHttpServer())
      .post('/events')
      .send({ event: 'not-a-real-event' })
      .expect(400);

    const text = await metrics.registry.metrics();
    expect(text).toContain(
      'roomkit_funnel_events_total{event="register_view"} 1',
    );
    expect(text).not.toContain('not-a-real-event');
    await app.close();
  });
});
