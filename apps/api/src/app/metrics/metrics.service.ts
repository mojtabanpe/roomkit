import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  collectDefaultMetrics,
  Counter,
  Gauge,
  Histogram,
  Registry,
} from 'prom-client';
import { IsNull, Repository } from 'typeorm';
import { UsageEvent } from '../database/entities/usage-event.entity';

/** Label used for requests no route matched, so 404 scans cannot blow up cardinality. */
export const UNMATCHED_ROUTE = 'unmatched';

/**
 * Prometheus metrics for the api. Own registry (not the prom-client global)
 * so tests can build as many instances as they like.
 *
 * Served on a separate port by `startMetricsServer`, never on the public
 * Nest app — nginx only proxies the app port.
 */
@Injectable()
export class MetricsService {
  readonly registry = new Registry();

  readonly httpRequests = new Counter({
    name: 'roomkit_http_requests_total',
    help: 'HTTP requests handled by the api, by route template and status',
    labelNames: ['method', 'route', 'status'] as const,
    registers: [this.registry],
  });

  readonly httpDuration = new Histogram({
    name: 'roomkit_http_request_duration_seconds',
    help: 'HTTP request duration, by route template and status',
    labelNames: ['method', 'route', 'status'] as const,
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
    registers: [this.registry],
  });

  /** Account sign-ups by outcome. No identifiers, only the aggregate. */
  readonly signups = new Counter({
    name: 'roomkit_signups_total',
    help: 'Account registrations by result (success, conflict, invalid)',
    labelNames: ['result'] as const,
    registers: [this.registry],
  });

  /** Accounts that claimed their very first permanent room (once per account). */
  readonly hostFirstRooms = new Counter({
    name: 'roomkit_host_first_rooms_total',
    help: 'Host accounts that created their first room, counted once per account',
    registers: [this.registry],
  });

  /** Funnel steps reported by the web app (whitelisted names only). */
  readonly funnel = new Counter({
    name: 'roomkit_funnel_events_total',
    help: 'Anonymous funnel events reported by the web app',
    labelNames: ['event'] as const,
    registers: [this.registry],
  });

  constructor(
    @InjectRepository(UsageEvent)
    private readonly events: Repository<UsageEvent>,
  ) {
    collectDefaultMetrics({ register: this.registry });
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;
    new Gauge({
      name: 'roomkit_usage_open_stays',
      help: 'Usage stays (usage_events) still open, by kind',
      labelNames: ['kind'] as const,
      registers: [this.registry],
      async collect() {
        let counts: Record<string, number>;
        try {
          counts = await self.openStays();
        } catch (error) {
          // A DB hiccup must not fail the whole scrape (the api would show
          // as DOWN); keep the last values and say so.
          Logger.warn(`open stays not counted: ${String(error)}`, 'Metrics');
          return;
        }
        this.reset();
        for (const kind of ['participant', 'room', 'egress']) {
          this.set({ kind }, counts[kind] ?? 0);
        }
      },
    });
  }

  /** Open stays grouped by kind. */
  async openStays(): Promise<Record<string, number>> {
    const rows = await this.events
      .createQueryBuilder('e')
      .select('e.kind', 'kind')
      .addSelect('COUNT(*)', 'count')
      .where({ endedAt: IsNull() })
      .groupBy('e.kind')
      .getRawMany<{ kind: string; count: string }>();
    return Object.fromEntries(rows.map((r) => [r.kind, Number(r.count)]));
  }

  /** Record one finished request. */
  observe(method: string, route: string, status: number, seconds: number) {
    const labels = { method, route, status: String(status) };
    this.httpRequests.inc(labels);
    this.httpDuration.observe(labels, seconds);
  }
}
