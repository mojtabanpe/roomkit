import { ConflictException, Injectable } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { DataSource } from 'typeorm';
import { USAGE_DEFAULT_SIGNUP_TOPUP_TOMAN } from '../billing/billing.constants';
import { BillingService } from '../billing/billing.service';
import { TenantBalance } from '../database/entities/tenant-balance.entity';
import { PlanMode, Tenant } from '../database/entities/tenant.entity';
import { PublicPlanCode, RegisterTenantDto } from './dto/tenant-onboarding.dto';

export const FREE_STARTER_UNITS = 10 * 30 * 60;

interface PlanSettings {
  planMode: PlanMode;
  maxParticipants: number | null;
  includedUnits: number;
  creditLimitUnits: number;
}

export interface TenantWorkspaceResult {
  tenant: { name: string; key: string };
  subscription: { plan: PublicPlanCode; planMode: PlanMode };
  paymentUrl: string | null;
  paymentError?: string;
}

/**
 * Initial settings assigned at signup *before* any payment is verified.
 *
 * Pro is NEVER granted `unlimited` before Zibal verifies payment: a Pro signup
 * starts in the base `free` (`prepaid`, 10-participant) state and is upgraded
 * atomically when `BillingService` verifies the Zibal order.
 */
export function settingsForPlan(plan: PublicPlanCode): PlanSettings {
  switch (plan) {
    case 'free':
    case 'pro':
      return {
        planMode: 'prepaid',
        maxParticipants: 10,
        includedUnits: FREE_STARTER_UNITS,
        creditLimitUnits: 0,
      };
    case 'usage':
      return {
        planMode: 'pay_as_you_go',
        maxParticipants: null,
        includedUnits: 0,
        creditLimitUnits: 0,
      };
  }
}

@Injectable()
export class TenantOnboardingService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly billing: BillingService,
  ) {}

  async register(dto: RegisterTenantDto): Promise<TenantWorkspaceResult> {
    const passwordHash = await bcrypt.hash(dto.password, 12);

    const tenant = await this.dataSource.transaction(async (manager) => {
      if (
        await manager.exists(Tenant, {
          where: [{ email: dto.email }, { key: dto.tenantKey }],
        })
      ) {
        throw new ConflictException(
          'این ایمیل یا شناسه tenant قبلاً ثبت شده است.',
        );
      }

      const settings = settingsForPlan(dto.plan);
      const saved = await manager.save(
        Tenant,
        manager.create(Tenant, {
          key: dto.tenantKey,
          name: dto.tenantName.trim(),
          email: dto.email,
          passwordHash,
          planMode: settings.planMode,
          maxParticipants: settings.maxParticipants,
          paidUntil: null,
        }),
      );
      await manager.save(
        TenantBalance,
        manager.create(TenantBalance, {
          tenantId: saved.id,
          includedUnits: settings.includedUnits,
          creditLimitUnits: settings.creditLimitUnits,
        }),
      );
      return saved;
    });

    if (dto.plan === 'free') {
      return {
        tenant: { name: tenant.name, key: tenant.key },
        subscription: { plan: dto.plan, planMode: tenant.planMode },
        paymentUrl: null,
      };
    }

    try {
      const checkout =
        dto.plan === 'pro'
          ? await this.billing.createProCheckout(tenant.id)
          : await this.billing.createUsageTopupCheckout(
              tenant.id,
              dto.topupAmountToman ?? USAGE_DEFAULT_SIGNUP_TOPUP_TOMAN,
            );
      return {
        tenant: { name: tenant.name, key: tenant.key },
        subscription: { plan: dto.plan, planMode: tenant.planMode },
        paymentUrl: checkout.paymentUrl,
      };
    } catch {
      return {
        tenant: { name: tenant.name, key: tenant.key },
        subscription: { plan: dto.plan, planMode: tenant.planMode },
        paymentUrl: null,
        paymentError:
          'سازمان شما ساخته شد اما اتصال به درگاه پرداخت با خطا مواجه شد. وارد پنل سازمان شوید و پرداخت را تکمیل کنید.',
      };
    }
  }
}
