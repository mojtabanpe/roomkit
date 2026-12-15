import { adtracePayloadIncludesToken } from './adtrace-event-delivery';
import {
  readLocalStorage,
  writeLocalStorage,
} from './browser-storage';

const STORAGE_PREFIX = 'roomkit.adtrace.purchase.v1.';

export const PAYMENT_RETURN_MAX_MS = 8_000;
export const SIGNUP_PURCHASE_STARTED_MS = 1_000;

export type PurchaseTrackOutcome = 'sent' | 'skipped' | 'not_sent';

export function purchaseDedupeKey(orderId: string): string {
  return `${STORAGE_PREFIX}${orderId}`;
}

export function hasRecordedPurchase(orderId: string): boolean {
  return readLocalStorage(purchaseDedupeKey(orderId)) === '1';
}

export function markPurchaseRecorded(orderId: string): boolean {
  return writeLocalStorage(purchaseDedupeKey(orderId), '1');
}

export async function trackPurchaseOncePaid(opts: {
  orderId: string;
  amountRial: number;
  sendPurchase: (revenue: number, deadlineMs: number) => Promise<boolean>;
  deadlineMs?: number;
}): Promise<PurchaseTrackOutcome> {
  const deadlineMs = opts.deadlineMs ?? PAYMENT_RETURN_MAX_MS;
  if (hasRecordedPurchase(opts.orderId)) return 'skipped';

  const sent = await opts.sendPurchase(opts.amountRial, deadlineMs);
  if (sent) {
    markPurchaseRecorded(opts.orderId);
    return 'sent';
  }
  return 'not_sent';
}

export function tenantPortalReturnUrl(
  payment: string,
  base = 'https://tenant.roomkit.ir',
): string {
  const portal = new URL('/', base);
  portal.searchParams.set('payment', payment);
  return portal.href;
}

/** @deprecated Use browser-storage helpers; kept for tests that inject Storage. */
export function readAdtracePurchaseStorage(): Storage | null {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

export { adtracePayloadIncludesToken };