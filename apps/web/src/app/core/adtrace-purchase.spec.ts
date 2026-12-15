import {
  hasRecordedPurchase,
  markPurchaseRecorded,
  purchaseDedupeKey,
  trackPurchaseOncePaid,
} from './adtrace-purchase';
import { removeLocalStorage } from './browser-storage';

describe('adtrace purchase dedupe', () => {
  beforeEach(() => {
    removeLocalStorage(purchaseDedupeKey('o1'));
    removeLocalStorage(purchaseDedupeKey('o2'));
  });

  it('records each order id once in localStorage', () => {
    expect(purchaseDedupeKey('o1')).toContain('o1');
    expect(hasRecordedPurchase('o1')).toBe(false);
    markPurchaseRecorded('o1');
    expect(hasRecordedPurchase('o1')).toBe(true);
  });

  it('tracks purchase only once when the HTTP send succeeds', async () => {
    const sendPurchase = jest.fn().mockResolvedValue(true);

    const first = await trackPurchaseOncePaid({
      orderId: 'o1',
      amountRial: 70_000_000,
      sendPurchase,
    });
    expect(first).toBe('sent');
    expect(sendPurchase).toHaveBeenCalledWith(70_000_000, 8_000);

    sendPurchase.mockClear();
    const second = await trackPurchaseOncePaid({
      orderId: 'o1',
      amountRial: 70_000_000,
      sendPurchase,
    });
    expect(second).toBe('skipped');
    expect(sendPurchase).not.toHaveBeenCalled();
  });

  it('does not record when the HTTP send never completes', async () => {
    const sendPurchase = jest.fn().mockResolvedValue(false);
    const outcome = await trackPurchaseOncePaid({
      orderId: 'o2',
      amountRial: 1,
      sendPurchase,
    });
    expect(outcome).toBe('not_sent');
    expect(hasRecordedPurchase('o2')).toBe(false);
  });
});