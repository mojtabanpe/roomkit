import {
  hasRecordedPurchase,
  markPurchaseRecorded,
  purchaseDedupeKey,
  readAdtracePurchaseStorage,
  runPaymentReturnAnalytics,
  trackPurchaseOncePaid,
} from './adtrace-purchase';

describe('adtrace purchase dedupe', () => {
  const memoryStorage = () => {
    const data: Record<string, string> = {};
    return {
      data,
      getItem(k: string) {
        return data[k] ?? null;
      },
      setItem(k: string, v: string) {
        data[k] = v;
      },
    } as Storage;
  };

  it('records each order id once', () => {
    const storage = memoryStorage();
    expect(purchaseDedupeKey('o1')).toContain('o1');
    expect(hasRecordedPurchase(storage, 'o1')).toBe(false);
    markPurchaseRecorded(storage, 'o1');
    expect(hasRecordedPurchase(storage, 'o1')).toBe(true);
    expect(hasRecordedPurchase(storage, 'o2')).toBe(false);
  });

  it('tracks purchase only after paid status and only once per order', async () => {
    const storage = memoryStorage();
    const fetchReceipt = jest
      .fn()
      .mockResolvedValue({ amountRial: 70_000_000 });
    const track = jest.fn().mockResolvedValue(undefined);

    const first = await trackPurchaseOncePaid({
      payment: 'paid',
      orderId: 'o1',
      storage,
      fetchReceipt,
      track,
    });
    expect(first).toBe(true);
    expect(track).toHaveBeenCalledWith(70_000_000);

    const second = await trackPurchaseOncePaid({
      payment: 'paid',
      orderId: 'o1',
      storage,
      fetchReceipt,
      track,
    });
    expect(second).toBe(false);
    expect(fetchReceipt).toHaveBeenCalledTimes(1);

    await trackPurchaseOncePaid({
      payment: 'failed',
      orderId: 'o2',
      storage,
      fetchReceipt,
      track,
    });
    expect(fetchReceipt).toHaveBeenCalledTimes(1);

    await trackPurchaseOncePaid({
      payment: 'paid',
      orderId: 'o2',
      storage: null,
      fetchReceipt,
      track,
    });
    expect(fetchReceipt).toHaveBeenCalledTimes(1);
  });

  it('does not track for pending or failed payment', async () => {
    const storage = memoryStorage();
    const fetchReceipt = jest.fn();
    const track = jest.fn();
    await trackPurchaseOncePaid({
      payment: 'pending',
      orderId: 'o1',
      storage,
      fetchReceipt,
      track,
    });
    await trackPurchaseOncePaid({
      payment: 'failed',
      orderId: 'o1',
      storage,
      fetchReceipt,
      track,
    });
    expect(fetchReceipt).not.toHaveBeenCalled();
    expect(track).not.toHaveBeenCalled();
  });

  it('readAdtracePurchaseStorage returns null when localStorage throws', () => {
    const original = globalThis.localStorage;
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('denied', 'SecurityError');
      },
    });
    expect(readAdtracePurchaseStorage()).toBeNull();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: original,
    });
  });

  it('runPaymentReturnAnalytics stops after the overall timeout', async () => {
    const fetchReceipt = jest.fn(
      () => new Promise<{ amountRial: number }>(() => void 0),
    );
    const track = jest.fn();
    const wait = jest.fn(
      (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
    );
    const start = Date.now();
    await runPaymentReturnAnalytics({
      payment: 'paid',
      orderId: 'o-hang',
      readStorage: () => memoryStorage(),
      fetchReceipt,
      track,
      timeoutMs: 30,
      wait,
    });
    expect(Date.now() - start).toBeLessThan(200);
    expect(wait).toHaveBeenCalledWith(30);
    expect(track).not.toHaveBeenCalled();
  });

  it('runPaymentReturnAnalytics completes when receipt and track are fast', async () => {
    const fetchReceipt = jest
      .fn()
      .mockResolvedValue({ amountRial: 1_000_000 });
    const track = jest.fn().mockResolvedValue(undefined);
    await runPaymentReturnAnalytics({
      payment: 'paid',
      orderId: 'o-fast',
      readStorage: () => memoryStorage(),
      fetchReceipt,
      track,
      timeoutMs: 500,
      wait: async () => void 0,
    });
    expect(track).toHaveBeenCalledWith(1_000_000);
  });
});