const STORAGE_PREFIX = 'roomkit.adtrace.purchase.v1.';

export const PAYMENT_RETURN_ANALYTICS_MS = 2_000;
export const SIGNUP_PURCHASE_STARTED_MS = 1_000;

export function purchaseDedupeKey(orderId: string): string {
  return `${STORAGE_PREFIX}${orderId}`;
}

export function hasRecordedPurchase(storage: Storage, orderId: string): boolean {
  return storage.getItem(purchaseDedupeKey(orderId)) === '1';
}

export function markPurchaseRecorded(storage: Storage, orderId: string): void {
  storage.setItem(purchaseDedupeKey(orderId), '1');
}

/** Per-origin dedupe until server-side claim exists (see Manager note). */
export function readAdtracePurchaseStorage(): Storage | null {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

export async function trackPurchaseOncePaid(opts: {
  payment: string;
  orderId: string | null;
  storage: Storage | null;
  fetchReceipt: (orderId: string) => Promise<{ amountRial: number }>;
  track: (revenue: number) => Promise<void>;
}): Promise<boolean> {
  const { payment, orderId, storage, fetchReceipt, track } = opts;
  if (payment !== 'paid' || !orderId || !storage) return false;
  if (hasRecordedPurchase(storage, orderId)) return false;
  const receipt = await fetchReceipt(orderId);
  await track(receipt.amountRial);
  markPurchaseRecorded(storage, orderId);
  return true;
}

export function tenantPortalReturnUrl(
  payment: string,
  base = 'https://tenant.roomkit.ir',
): string {
  const portal = new URL('/', base);
  portal.searchParams.set('payment', payment);
  return portal.href;
}

/** Receipt + Adtrace purchase, capped so the user always reaches the portal. */
export async function runPaymentReturnAnalytics(opts: {
  payment: string;
  orderId: string | null;
  readStorage: () => Storage | null;
  fetchReceipt: (orderId: string) => Promise<{ amountRial: number }>;
  track: (revenue: number) => Promise<void>;
  timeoutMs?: number;
  wait?: (ms: number) => Promise<void>;
}): Promise<void> {
  const wait = opts.wait ?? delay;
  const timeoutMs = opts.timeoutMs ?? PAYMENT_RETURN_ANALYTICS_MS;
  const analytics = trackPurchaseOncePaid({
    payment: opts.payment,
    orderId: opts.orderId,
    storage: opts.readStorage(),
    fetchReceipt: opts.fetchReceipt,
    track: opts.track,
  });
  await Promise.race([analytics, wait(timeoutMs)]);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}