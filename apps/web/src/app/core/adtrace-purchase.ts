const STORAGE_PREFIX = 'roomkit.adtrace.purchase.v1.';

export function purchaseDedupeKey(orderId: string): string {
  return `${STORAGE_PREFIX}${orderId}`;
}

export function hasRecordedPurchase(storage: Storage, orderId: string): boolean {
  return storage.getItem(purchaseDedupeKey(orderId)) === '1';
}

export function markPurchaseRecorded(storage: Storage, orderId: string): void {
  storage.setItem(purchaseDedupeKey(orderId), '1');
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