import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, DataSource, IsNull, LessThan, Not, Repository } from 'typeorm';
import {
  PaymentOrder,
  PaymentOrderKind,
  PaymentOrderStatus,
} from '../database/entities/payment-order.entity';
import { TenantBalance } from '../database/entities/tenant-balance.entity';
import { Tenant } from '../database/entities/tenant.entity';
import {
  PRO_MAX_PARTICIPANTS,
  PRO_MONTHLY_PRICE_RIAL,
  PRO_RENEW_WINDOW_MS,
  USAGE_MAX_TOPUP_TOMAN,
  USAGE_MIN_TOPUP_TOMAN,
  USAGE_RATE_TOMAN_PER_MINUTE,
  addMonths,
  isSubscriptionExpired,
  tomanToUsageUnits,
} from './billing.constants';
import { isPaymentOrderId } from './order-id';
import { ZibalGateway } from './zibal.gateway';

export type BillingReturnStatus = 'paid' | 'failed' | 'pending';

export interface BillingSettleResult {
  status: BillingReturnStatus;
  orderId?: string;
}

export interface PaymentOrderSummary {
  id: string;
  kind: PaymentOrderKind;
  months: number | null;
  units: number | null;
  amountRial: number;
  amountToman: number;
  status: PaymentOrderStatus;
  refNumber: string | null;
  createdAt: string;
  paidAt: string | null;
}

const DEFAULT_TENANT_PORTAL_URL = 'https://tenant.roomkit.ir';
const DEFAULT_PUBLIC_WEB_URL = 'https://roomkit.ir';

/** An order with no trackId after this long never reached the gateway. */
const ABANDONED_MS = 10 * 60_000;
/** Long enough for someone still on the gateway page to finish paying. */
const RECONCILE_AFTER_MS = 30 * 60_000;
const RECONCILE_WITHIN_MS = 7 * 86_400_000;
const RECONCILE_BATCH = 20;

@Injectable()
export class BillingService {
  constructor(
    @InjectRepository(PaymentOrder)
    private readonly orders: Repository<PaymentOrder>,
    @InjectRepository(Tenant)
    private readonly tenants: Repository<Tenant>,
    private readonly dataSource: DataSource,
    private readonly gateway: ZibalGateway,
    private readonly config: ConfigService,
  ) {}

  tenantPortalUrl(): string {
    return (
      this.config.get<string>('TENANT_PORTAL_URL')?.trim() ||
      DEFAULT_TENANT_PORTAL_URL
    );
  }

  publicWebUrl(): string {
    return (
      this.config.get<string>('PUBLIC_WEB_URL')?.trim() ||
      DEFAULT_PUBLIC_WEB_URL
    );
  }

  /** Paid-order receipt for a one-shot Adtrace purchase event (no PII). */
  async adtraceReceipt(orderId: string): Promise<{ orderId: string; amountRial: number }> {
    if (!isPaymentOrderId(orderId)) {
      throw new NotFoundException('سفارش پیدا نشد.');
    }
    const order = await this.orders.findOne({ where: { id: orderId } });
    if (!order || order.status !== 'PAID') {
      throw new NotFoundException('سفارش پیدا نشد.');
    }
    return { orderId: order.id, amountRial: order.amountRial };
  }

  async listOrders(tenantId: string): Promise<PaymentOrderSummary[]> {
    const rows = await this.orders.find({
      where: { tenantId },
      order: { createdAt: 'DESC' },
      take: 20,
    });
    return rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      months: row.months,
      units: row.units,
      amountRial: row.amountRial,
      amountToman: Math.floor(row.amountRial / 10),
      status: row.status,
      refNumber: row.refNumber,
      createdAt: row.createdAt.toISOString(),
      paidAt: row.paidAt?.toISOString() ?? null,
    }));
  }

  /**
   * Starts a Zibal checkout for the monthly Pro subscription (7,000,000 Toman).
   * Blocks redundant purchases while more than 3 days remain on an active Pro plan.
   */
  async createProCheckout(
    tenantId: string,
    now = new Date(),
  ): Promise<{ orderId: string; paymentUrl: string }> {
    const tenant = await this.tenants.findOne({
      where: { id: tenantId, active: true },
    });
    if (!tenant) {
      throw new NotFoundException('سازمان پیدا نشد.');
    }
    if (tenant.planMode === 'unlimited' && tenant.paidUntil === null) {
      throw new ConflictException(
        'اشتراک نامحدود شما به‌صورت دائمی فعال است.',
      );
    }
    if (
      tenant.planMode === 'unlimited' &&
      tenant.paidUntil !== null &&
      tenant.paidUntil.getTime() - now.getTime() > PRO_RENEW_WINDOW_MS
    ) {
      throw new ConflictException(
        'اشتراک پرو شما هنوز فعال است. تمدید از ۳ روز مانده به پایان اشتراک ممکن است.',
      );
    }

    const order = await this.orders.save(
      this.orders.create({
        tenantId: tenant.id,
        kind: 'pro_subscription',
        months: 1,
        units: null,
        amountRial: PRO_MONTHLY_PRICE_RIAL,
        status: 'PENDING',
        trackId: null,
        refNumber: null,
        paidAt: null,
      }),
    );

    return this.requestGateway(order, 'اشتراک ماهانه پرو رومکیت');
  }

  /**
   * Starts a Zibal checkout for a prepaid usage wallet top-up.
   * Rate: 100 Toman = 1 participant-minute (60 billable seconds).
   */
  async createUsageTopupCheckout(
    tenantId: string,
    amountToman: number,
  ): Promise<{ orderId: string; paymentUrl: string }> {
    if (
      !Number.isSafeInteger(amountToman) ||
      amountToman < USAGE_MIN_TOPUP_TOMAN ||
      amountToman > USAGE_MAX_TOPUP_TOMAN ||
      amountToman % USAGE_RATE_TOMAN_PER_MINUTE !== 0
    ) {
      throw new BadRequestException(
        `مبلغ شارژ باید مضرب ${USAGE_RATE_TOMAN_PER_MINUTE} تومان و بین ${USAGE_MIN_TOPUP_TOMAN.toLocaleString('fa-IR')} تا ${USAGE_MAX_TOPUP_TOMAN.toLocaleString('fa-IR')} تومان باشد.`,
      );
    }

    const tenant = await this.tenants.findOne({
      where: { id: tenantId, active: true },
    });
    if (!tenant) {
      throw new NotFoundException('سازمان پیدا نشد.');
    }

    const units = tomanToUsageUnits(amountToman);
    const amountRial = amountToman * 10;

    const order = await this.orders.save(
      this.orders.create({
        tenantId: tenant.id,
        kind: 'usage_topup',
        months: null,
        units,
        amountRial,
        status: 'PENDING',
        trackId: null,
        refNumber: null,
        paidAt: null,
      }),
    );

    return this.requestGateway(order, 'شارژ کیف‌پول مصرفی رومکیت');
  }

  private async requestGateway(
    order: PaymentOrder,
    description: string,
  ): Promise<{ orderId: string; paymentUrl: string }> {
    try {
      const { trackId, paymentUrl } = await this.gateway.request(
        order.id,
        order.amountRial,
        description,
      );
      await this.orders.update({ id: order.id }, { trackId });
      return { orderId: order.id, paymentUrl };
    } catch (error) {
      await this.orders.update(
        { id: order.id, status: 'PENDING' },
        { status: 'FAILED' },
      );
      throw error;
    }
  }

  /**
   * Gateway callback handler. Never trusts the query's `success` flag: looks up
   * the order by `trackId` and verifies directly with Zibal for the exact amount.
   * A gateway outage (503) leaves the order PENDING so it can be verified later.
   */
  async settle(trackId: string): Promise<BillingSettleResult> {
    if (!/^\d{1,20}$/.test(trackId)) return { status: 'failed' };
    const order = await this.orders.findOne({ where: { trackId } });
    if (order?.status === 'PAID') {
      return { status: 'paid', orderId: order.id };
    }
    if (order?.status !== 'PENDING') return { status: 'failed' };

    let refNumber: string | null;
    try {
      ({ refNumber } = await this.gateway.verify(
        trackId,
        order.amountRial,
        order.id,
      ));
    } catch (error) {
      if (error instanceof ServiceUnavailableException) return { status: 'pending' };
      await this.orders.update(
        { id: order.id, status: 'PENDING' },
        { status: 'FAILED' },
      );
      return { status: 'failed' };
    }

    await this.activate(order.id, refNumber);
    return { status: 'paid', orderId: order.id };
  }

  /** Tenant retries verification for a pending order. */
  async recheck(
    tenantId: string,
    orderId: string,
    now = new Date(),
  ): Promise<BillingReturnStatus> {
    const order = await this.orders.findOne({
      where: { id: orderId, tenantId },
    });
    if (!order) {
      throw new NotFoundException('سفارش پیدا نشد.');
    }
    if (order.trackId) return (await this.settle(order.trackId)).status;
    if (order.status === 'PAID') return 'paid';
    if (order.status !== 'PENDING') return 'failed';
    if (now.getTime() - order.createdAt.getTime() < ABANDONED_MS) {
      return 'pending';
    }
    await this.orders.update(
      { id: orderId, status: 'PENDING', trackId: IsNull() },
      { status: 'FAILED' },
    );
    return 'failed';
  }

  /**
   * Periodic sweep:
   * 1. Marks abandoned orders without `trackId` older than 10 minutes as FAILED.
   * 2. Verifies pending orders with `trackId` aged 30 minutes to 7 days with Zibal.
   */
  async reconcile(now = new Date()): Promise<number> {
    await this.orders.update(
      {
        status: 'PENDING',
        trackId: IsNull(),
        createdAt: LessThan(new Date(now.getTime() - ABANDONED_MS)),
      },
      { status: 'FAILED' },
    );

    const stale = await this.orders.find({
      where: {
        status: 'PENDING',
        trackId: Not(IsNull()),
        createdAt: Between(
          new Date(now.getTime() - RECONCILE_WITHIN_MS),
          new Date(now.getTime() - RECONCILE_AFTER_MS),
        ),
      },
      order: { createdAt: 'ASC' },
      take: RECONCILE_BATCH,
    });

    for (const order of stale) {
      await this.recheck(order.tenantId, order.id, now);
    }
    return stale.length;
  }

  /**
   * Atomically claims the order (`PENDING` -> `PAID`) and applies the grant
   * under a row lock on `tenants`. Concurrent callbacks for the same order are
   * guaranteed to grant exactly once.
   */
  private async activate(
    orderId: string,
    refNumber: string | null,
  ): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const paidAt = new Date();
      const claimed = await manager
        .createQueryBuilder()
        .update(PaymentOrder)
        .set({ status: 'PAID', paidAt, refNumber })
        .where('id = :id AND status = :status', {
          id: orderId,
          status: 'PENDING',
        })
        .execute();

      if (claimed.affected !== 1) return;

      const order = await manager.findOneOrFail(PaymentOrder, {
        where: { id: orderId },
      });

      const tenant = await manager.findOneOrFail(Tenant, {
        where: { id: order.tenantId },
        lock: { mode: 'pessimistic_write' },
      });

      if (order.kind === 'pro_subscription') {
        const start =
          tenant.paidUntil && tenant.paidUntil > paidAt
            ? tenant.paidUntil
            : paidAt;
        const paidUntil = addMonths(start, order.months ?? 1);
        await manager.update(
          Tenant,
          { id: tenant.id },
          {
            planMode: 'unlimited',
            maxParticipants: PRO_MAX_PARTICIPANTS,
            paidUntil,
          },
        );
        return;
      }

      // usage_topup: add purchased seconds to includedUnits and lift free-tier caps.
      const units = order.units ?? 0;
      const balance = await manager.findOne(TenantBalance, {
        where: { tenantId: tenant.id },
        lock: { mode: 'pessimistic_write' },
      });
      if (balance) {
        await manager.increment(
          TenantBalance,
          { tenantId: tenant.id },
          'includedUnits',
          units,
        );
      } else {
        await manager.save(
          TenantBalance,
          manager.create(TenantBalance, {
            tenantId: tenant.id,
            includedUnits: units,
            usedUnits: 0,
            creditLimitUnits: 0,
          }),
        );
      }

      if (
        tenant.planMode === 'prepaid' ||
        isSubscriptionExpired(tenant, paidAt)
      ) {
        await manager.update(
          Tenant,
          { id: tenant.id },
          {
            planMode: 'pay_as_you_go',
            maxParticipants: null,
            paidUntil: null,
          },
        );
      }
    });
  }
}
