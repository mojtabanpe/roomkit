import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, IsNull, Repository } from 'typeorm';
import { isSubscriptionExpired } from '../billing/billing.constants';
import { TenantBalance } from '../database/entities/tenant-balance.entity';
import { Tenant } from '../database/entities/tenant.entity';
import { UsageEvent } from '../database/entities/usage-event.entity';
import { LivekitService } from '../livekit/livekit.service';
import { parseLivekitRoomName } from '../tenants/room-name';
import { TenantRoomPolicyService } from '../tenants/tenant-room-policy.service';

/** How often open stays are charged forward and over-limit tenants cut off. */
const DEFAULT_SWEEP_SECONDS = 15;

/** How often open stays are checked against who LiveKit says is connected. */
const DEFAULT_RECONCILE_SECONDS = 300;

/**
 * A stay younger than this is never closed by reconcile: the webhook that
 * opened it can arrive before LiveKit lists the participant (or the room).
 */
export const RECONCILE_MIN_AGE_MS = 2 * 60 * 1000;

export interface BalanceView {
  planMode: Tenant['planMode'];
  paidUntil: string | null;
  subscriptionExpired: boolean;
  includedUnits: number;
  usedUnits: number;
  creditLimitUnits: number;
  /** Null when the plan is `unlimited` and not expired. */
  remainingUnits: number | null;
}

/**
 * Owns billable usage: what a tenant has spent, and cutting them off when it
 * runs out.
 *
 * The single instance assumption: the sweep is guarded by an in-process flag,
 * which is enough because `deploy/compose.prod.yaml` runs one `api` container.
 * Running two would double-charge — an advisory lock has to come first.
 */
@Injectable()
export class UsageService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(UsageService.name);
  private timer: NodeJS.Timeout | null = null;
  private reconcileTimer: NodeJS.Timeout | null = null;
  /** Shared by sweep and reconcile so they never lock the same rows at once. */
  private sweeping = false;

  constructor(
    @InjectRepository(UsageEvent)
    private readonly events: Repository<UsageEvent>,
    @InjectRepository(TenantBalance)
    private readonly balances: Repository<TenantBalance>,
    private readonly dataSource: DataSource,
    private readonly livekit: LivekitService,
    private readonly config: ConfigService,
    private readonly policies: TenantRoomPolicyService,
  ) {}

  onModuleInit(): void {
    const seconds =
      Number(this.config.get('USAGE_SWEEP_SECONDS')) || DEFAULT_SWEEP_SECONDS;
    this.timer = setInterval(() => {
      this.sweep().catch((err) => this.log.error('usage sweep failed', err));
    }, seconds * 1000);
    // Do not hold the process open in tests or short-lived CLI runs.
    this.timer.unref?.();

    const reconcileSeconds =
      Number(this.config.get('USAGE_RECONCILE_SECONDS')) ||
      DEFAULT_RECONCILE_SECONDS;
    const runReconcile = () =>
      this.reconcile().catch((err) =>
        this.log.error('usage reconcile failed', err),
      );
    // Once at boot — a LiveKit restart or a lost webhook while the api was
    // down leaves stays open that nothing else will ever close — then on a timer.
    setTimeout(runReconcile, 0).unref?.();
    this.reconcileTimer = setInterval(runReconcile, reconcileSeconds * 1000);
    this.reconcileTimer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.reconcileTimer) clearInterval(this.reconcileTimer);
  }

  /**
   * Whether a tenant may start another participant. `unlimited` always can;
   * the other two share one rule, because prepaid is simply pay-as-you-go with
   * a credit limit of zero.
   */
  async canAdmit(tenant: Tenant, now = new Date()): Promise<boolean> {
    if (tenant.planMode === 'unlimited') {
      return !isSubscriptionExpired(tenant, now);
    }
    const balance = await this.balances.findOne({
      where: { tenantId: tenant.id },
    });
    if (!balance) return false;
    return balance.usedUnits < balance.includedUnits + balance.creditLimitUnits;
  }

  async balanceOf(tenant: Tenant, now = new Date()): Promise<BalanceView> {
    const balance =
      (await this.balances.findOne({ where: { tenantId: tenant.id } })) ??
      this.balances.create({ tenantId: tenant.id });
    const subscriptionExpired = isSubscriptionExpired(tenant, now);

    return {
      planMode: tenant.planMode,
      paidUntil: tenant.paidUntil?.toISOString() ?? null,
      subscriptionExpired,
      includedUnits: balance.includedUnits,
      usedUnits: balance.usedUnits,
      creditLimitUnits: balance.creditLimitUnits,
      remainingUnits:
        tenant.planMode === 'unlimited'
          ? subscriptionExpired
            ? 0
            : null
          : balance.includedUnits +
            balance.creditLimitUnits -
            balance.usedUnits,
    };
  }

  /**
   * Record a participant arriving. Idempotent on the LiveKit sid, because
   * LiveKit retries webhook deliveries and promises nothing about duplicates.
   */
  async openStay(input: {
    tenantId: string | null;
    room: string;
    identity: string;
    sourceSid: string;
    startedAt: Date;
  }): Promise<void> {
    await this.events
      .createQueryBuilder()
      .insert()
      .values({
        tenantId: input.tenantId,
        room: input.room,
        identity: input.identity,
        sourceSid: input.sourceSid,
        kind: 'participant',
        startedAt: input.startedAt,
        billedUntil: input.startedAt,
        units: 0,
      })
      .orIgnore()
      .execute();
  }

  /**
   * Persist the first participant's arrival as the room-session origin. This
   * is deliberately a usage event (rather than an in-memory timer), so a
   * process restart cannot reset the free plan's 30-minute allowance.
   */
  async openRoom(input: {
    tenantId: string;
    room: string;
    sourceSid: string;
    startedAt: Date;
  }): Promise<void> {
    await this.events
      .createQueryBuilder()
      .insert()
      .values({
        tenantId: input.tenantId,
        room: input.room,
        identity: 'room-session',
        sourceSid: input.sourceSid,
        kind: 'room',
        startedAt: input.startedAt,
        billedUntil: input.startedAt,
        units: 0,
      })
      .orIgnore()
      .execute();
  }

  /** Charge the last slice and close one participant's stay. */
  async closeStay(sourceSid: string, endedAt: Date): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const event = await manager.findOne(UsageEvent, {
        where: { sourceSid, endedAt: IsNull() },
        lock: { mode: 'pessimistic_write' },
      });
      if (!event) return;
      if (event.kind === 'participant') {
        await this.chargeSlice(manager, event, endedAt);
      }
      await manager.update(UsageEvent, { id: event.id }, { endedAt });
    });
  }

  /** Close every stay still open in a room — LiveKit's `room_finished`. */
  async closeRoom(room: string, endedAt: Date): Promise<void> {
    const open = await this.events.find({
      where: { room, endedAt: IsNull() },
      select: { sourceSid: true },
    });
    for (const event of open) {
      await this.closeStay(event.sourceSid, endedAt);
    }
  }

  /**
   * Close stays LiveKit no longer knows about.
   *
   * LiveKit sends no `participant_left` / `room_finished` for people who were
   * connected when it restarts, and a webhook it gives up on is gone for good.
   * Without this those stays stay open and the sweep bills them forever (on
   * 2026-11-29 a restart left 31 open, ~42 billed hours a day).
   *
   * - A participant stay is closed when its room is not open in LiveKit or its
   *   sid is not in the room's participant list; a room stay when its room's
   *   live sid is not the one it was opened for.
   * - Closed at the stay's own watermark (`billedUntil`), so nothing more is
   *   charged — the slice since the last sweep is lost, at most one sweep.
   * - Stays younger than RECONCILE_MIN_AGE_MS are left alone.
   * - Any LiveKit failure closes nothing: an outage must never look like
   *   "everyone left".
   *
   * Returns how many stays were closed.
   */
  async reconcile(now = new Date()): Promise<number> {
    if (this.sweeping) return 0;
    this.sweeping = true;
    try {
      const cutoff = new Date(now.getTime() - RECONCILE_MIN_AGE_MS);
      const open = (
        await this.events.find({ where: { endedAt: IsNull() } })
      ).filter((event) => event.startedAt.getTime() <= cutoff.getTime());
      if (open.length === 0) return 0;

      let live: Map<string, string>;
      const participantsByRoom = new Map<string, Set<string>>();
      try {
        live = await this.livekit.liveRooms();
        const rooms = new Set(
          open
            .filter((event) => event.kind === 'participant')
            .map((event) => event.room)
            .filter((room) => live.has(room)),
        );
        for (const room of rooms) {
          const people = await this.livekit.listParticipants(room);
          participantsByRoom.set(room, new Set(people.map((p) => p.sid)));
        }
      } catch (error) {
        this.log.warn(
          `usage reconcile skipped, LiveKit did not answer: ${String(error)}`,
        );
        return 0;
      }

      let closed = 0;
      for (const event of open) {
        const stale =
          event.kind === 'participant'
            ? !participantsByRoom.get(event.room)?.has(event.sourceSid)
            : event.kind === 'room'
              ? live.get(event.room) !== event.sourceSid
              : false;
        if (stale && (await this.closeAtWatermark(event.id))) closed += 1;
      }
      if (closed > 0) {
        this.log.warn(`usage reconcile closed ${closed} stale stay(s)`);
      }
      return closed;
    } finally {
      this.sweeping = false;
    }
  }

  /** Close a stay at its own billing watermark — no further charge. */
  private async closeAtWatermark(id: string): Promise<boolean> {
    return this.dataSource.transaction(async (manager) => {
      const fresh = await manager.findOne(UsageEvent, {
        where: { id, endedAt: IsNull() },
        lock: { mode: 'pessimistic_write' },
      });
      if (!fresh) return false;
      await manager.update(
        UsageEvent,
        { id },
        {
          endedAt:
            fresh.kind === 'participant' ? fresh.billedUntil : new Date(),
        },
      );
      return true;
    });
  }

  /**
   * Charge every open stay up to now, then cut off whoever has run out.
   *
   * Charging only on `participant_left` is not enough: a tenant whose balance
   * hits zero mid-call would keep the room for as long as the participants
   * stayed, and the overdraft would only be discovered once it was unbillable.
   */
  async sweep(now = new Date()): Promise<void> {
    if (this.sweeping) return;
    this.sweeping = true;
    try {
      const open = await this.events.find({ where: { endedAt: IsNull() } });

      const touched = new Set<string>();
      for (const event of open) {
        await this.dataSource.transaction(async (manager) => {
          const fresh = await manager.findOne(UsageEvent, {
            where: { id: event.id, endedAt: IsNull() },
            lock: { mode: 'pessimistic_write' },
          });
          if (!fresh) return;
          if (fresh.kind === 'participant') {
            await this.chargeSlice(manager, fresh, now);
          }
        });
        if (event.tenantId) touched.add(event.tenantId);
      }

      for (const tenantId of touched) {
        await this.evictExpiredRooms(tenantId, now);
        await this.evictIfSpent(tenantId, now);
      }
    } finally {
      this.sweeping = false;
    }
  }

  /**
   * Bill the time between the event's watermark and `until`, then move the
   * watermark. Doing it as a watermark rather than "now minus startedAt" is
   * what makes a repeated or overlapping sweep harmless.
   */
  private async chargeSlice(
    manager: EntityManager,
    event: UsageEvent,
    until: Date,
  ): Promise<void> {
    const seconds = Math.floor(
      (until.getTime() - event.billedUntil.getTime()) / 1000,
    );
    if (seconds <= 0) return;

    await manager.increment(UsageEvent, { id: event.id }, 'units', seconds);
    await manager.update(UsageEvent, { id: event.id }, { billedUntil: until });

    // First-party rooms are metered for reporting but nobody is billed.
    if (event.tenantId) {
      await manager.increment(
        TenantBalance,
        { tenantId: event.tenantId },
        'usedUnits',
        seconds,
      );
    }
  }

  private async evictIfSpent(
    tenantId: string,
    now = new Date(),
  ): Promise<void> {
    const balance = await this.balances.findOne({
      where: { tenantId },
      relations: { tenant: true },
    });
    if (!balance?.tenant) return;
    if (balance.tenant.planMode === 'unlimited') {
      if (!isSubscriptionExpired(balance.tenant, now)) return;
    } else if (
      balance.usedUnits <
      balance.includedUnits + balance.creditLimitUnits
    ) {
      return;
    }

    const rooms = await this.events
      .createQueryBuilder('e')
      .select('DISTINCT e.room', 'room')
      .where('e.tenantId = :tenantId', { tenantId })
      .andWhere('e.endedAt IS NULL')
      .getRawMany<{ room: string }>();

    for (const { room } of rooms) {
      // Belt and braces: never close a room that is not this tenant's.
      if (parseLivekitRoomName(room).tenantKey !== balance.tenant.key) continue;
      try {
        await this.livekit.closeRoom(room);
        this.log.warn(`closed ${room}: tenant ${tenantId} is out of balance`);
      } catch (err) {
        this.log.error(`could not close ${room}`, err);
      }
    }
  }

  private async evictExpiredRooms(tenantId: string, now: Date): Promise<void> {
    const expired = await this.policies.expiredRoomsForTenant(tenantId, now);
    if (!expired) return;

    for (const room of expired.rooms) {
      // A corrupted usage row must never let one tenant close another's room.
      if (parseLivekitRoomName(room).tenantKey !== expired.tenant.key) continue;
      try {
        await this.livekit.closeRoom(room);
        await this.closeRoom(room, now);
        this.log.warn(`closed ${room}: free session reached 30 minutes`);
      } catch (err) {
        this.log.error(`could not close expired room ${room}`, err);
      }
    }
  }
}
