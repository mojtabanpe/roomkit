import type { Tenant } from '../database/entities/tenant.entity';

/** Monthly Pro plan price: 7,000,000 Toman = 70,000,000 Rial. */
export const PRO_MONTHLY_PRICE_TOMAN = 7_000_000;
export const PRO_MONTHLY_PRICE_RIAL = PRO_MONTHLY_PRICE_TOMAN * 10;
export const PRO_MAX_PARTICIPANTS = 300;
export const PRO_RENEW_WINDOW_MS = 3 * 86_400_000;

/** Usage wallet rate: 100 Toman (1,000 Rial) per participant-minute (60 seconds). */
export const USAGE_RATE_TOMAN_PER_MINUTE = 100;
export const USAGE_MIN_TOPUP_TOMAN = 50_000;
export const USAGE_MAX_TOPUP_TOMAN = 10_000_000;
export const USAGE_DEFAULT_SIGNUP_TOPUP_TOMAN = 100_000;

/**
 * Adds calendar months in UTC, clamping to the last day of the target month
 * (e.g. Jan 31 + 1 month -> Feb 28/29).
 */
export function addMonths(from: Date, months: number): Date {
  const date = new Date(from);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);
  const last = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0),
  ).getUTCDate();
  date.setUTCDate(Math.min(day, last));
  return date;
}

/**
 * Converts a validated Toman top-up amount into billable participant-seconds.
 * 100 Toman = 1 participant-minute = 60 seconds.
 */
export function tomanToUsageUnits(amountToman: number): number {
  return (amountToman / USAGE_RATE_TOMAN_PER_MINUTE) * 60;
}

/**
 * A Pro subscription is expired when `planMode === 'unlimited'` and `paidUntil`
 * is set in the past. A null `paidUntil` on an `unlimited` tenant represents a
 * manual admin grant with no expiry.
 */
export function isSubscriptionExpired(
  tenant: Pick<Tenant, 'planMode' | 'paidUntil'>,
  now = new Date(),
): boolean {
  return (
    tenant.planMode === 'unlimited' &&
    tenant.paidUntil !== null &&
    tenant.paidUntil.getTime() <= now.getTime()
  );
}
