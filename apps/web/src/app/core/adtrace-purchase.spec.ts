import {
  hasRecordedPurchase,
  markPurchaseRecorded,
  purchaseDedupeKey,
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
  });
});