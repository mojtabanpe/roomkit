import { adtracePayloadIncludesToken } from './adtrace-event-delivery';
import {
  readLocalStorage,
  writeLocalStorage,
} from './browser-storage';

const STORAGE_PREFIX = 'roomkit.adtrace.purchase.v1.';

export const PAYMENT_RETURN_MAX_MS = 8_000;
export const SIGNUP_PURCHASE_STARTED_MS = 1_000;

export type PurchaseTrackOutcome = 'sent' | 'skipped' | 'not_sent';
export type PurchaseRecordState = 'none' | 'queued' | 'sent';

export function purchaseDedupeKey(orderId: string): string {
  return `${STORAGE_PREFIX}${orderId}`;
}

export function purchaseRecordState(orderId: string): PurchaseRecordState {
  const raw = readLocalStorage(purchaseDedupeKey(orderId));
  if (raw === 'sent' || raw === '1') return 'sent';
  if (raw === 'queued') return 'queued';
  return 'none';
}

export function hasRecordedPurchase(orderId: string): boolean {
  return purchaseRecordState(orderId) !== 'none';
}

export function markPurchaseQueued(orderId: string): boolean {
  if (purchaseRecordState(orderId) === 'sent') return true;
  return writeLocalStorage(purchaseDedupeKey(orderId), 'queued');
}

export function markPurchaseRecorded(orderId: string): boolean {
  return writeLocalStorage(purchaseDedupeKey(orderId), 'sent');
}

export type PurchaseSendResult = {
  eventQueued: boolean;
  delivered: boolean;
};

export async function trackPurchaseOncePaid(opts: {
  orderId: string;
  amountRial: number;
  sendPurchase: (
    revenue: number,
    deadlineMs: number,
    onQueued?: () => void,
  ) => Promise<PurchaseSendResult>;
  waitForQueued?: (deadlineMs: number) => Promise<boolean>;
  deadlineMs?: number;
}): Promise<PurchaseTrackOutcome> {
  const deadlineMs = opts.deadlineMs ?? PAYMENT_RETURN_MAX_MS;
  const state = purchaseRecordState(opts.orderId);
  if (state === 'sent') return 'skipped';
  if (state === 'queued') {
    if (!opts.waitForQueued) return 'skipped';
    const delivered = await opts.waitForQueued(deadlineMs);
    if (delivered) {
      markPurchaseRecorded(opts.orderId);
      return 'sent';
    }
    return 'not_sent';
  }

  const { eventQueued, delivered } = await opts.sendPurchase(
    opts.amountRial,
    deadlineMs,
    () => markPurchaseQueued(opts.orderId),
  );
  if (delivered) {
    markPurchaseRecorded(opts.orderId);
    return 'sent';
  }
  if (eventQueued) {
    markPurchaseQueued(opts.orderId);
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