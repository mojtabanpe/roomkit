import {
  hasRecordedPurchase,
  markPurchaseRecorded,
  purchaseDedupeKey,
  purchaseRecordState,
  trackPurchaseOncePaid,
} from './adtrace-purchase';
import { removeLocalStorage } from './browser-storage';

describe('adtrace purchase dedupe', () => {
  beforeEach(() => {
    removeLocalStorage(purchaseDedupeKey('o1'));
    removeLocalStorage(purchaseDedupeKey('o2'));
    removeLocalStorage(purchaseDedupeKey('o3'));
  });

  it('records each order id once in localStorage', () => {
    expect(purchaseDedupeKey('o1')).toContain('o1');
    expect(hasRecordedPurchase('o1')).toBe(false);
    markPurchaseRecorded('o1');
    expect(hasRecordedPurchase('o1')).toBe(true);
    expect(purchaseRecordState('o1')).toBe('sent');
  });

  it('tracks purchase only once when the HTTP send succeeds', async () => {
    const sendPurchase = jest
      .fn()
      .mockImplementation(async (_rev, _ms, onQueued?: () => void) => {
        onQueued?.();
        return { eventQueued: true, delivered: true };
      });

    const first = await trackPurchaseOncePaid({
      orderId: 'o1',
      amountRial: 70_000_000,
      sendPurchase,
    });
    expect(first).toBe('sent');
    expect(sendPurchase).toHaveBeenCalledWith(
      70_000_000,
      8_000,
      expect.any(Function),
    );
    expect(purchaseRecordState('o1')).toBe('sent');

    sendPurchase.mockClear();
    const second = await trackPurchaseOncePaid({
      orderId: 'o1',
      amountRial: 70_000_000,
      sendPurchase,
    });
    expect(second).toBe('skipped');
    expect(sendPurchase).not.toHaveBeenCalled();
  });

  it('marks immediately via onQueued before delivery resolves and waits for queue flush on reopen without double tracking', async () => {
    let finishDelivery!: (val: { eventQueued: boolean; delivered: boolean }) => void;
    const sendPurchase = jest.fn(
      (_rev: number, _ms: number, onQueued?: () => void) => {
        onQueued?.();
        return new Promise<{ eventQueued: boolean; delivered: boolean }>(
          (resolve) => {
            finishDelivery = resolve;
          },
        );
      },
    );

    const firstPromise = trackPurchaseOncePaid({
      orderId: 'o2',
      amountRial: 1,
      sendPurchase,
    });
    // Marked as queued even before HTTP delivery resolves (e.g. early button click)
    expect(hasRecordedPurchase('o2')).toBe(true);
    expect(purchaseRecordState('o2')).toBe('queued');

    finishDelivery({ eventQueued: true, delivered: false });
    expect(await firstPromise).toBe('not_sent');

    sendPurchase.mockClear();
    const waitForQueued = jest.fn().mockResolvedValue(true);
    const second = await trackPurchaseOncePaid({
      orderId: 'o2',
      amountRial: 1,
      sendPurchase,
      waitForQueued,
    });
    expect(second).toBe('sent');
    expect(sendPurchase).not.toHaveBeenCalled();
    expect(waitForQueued).toHaveBeenCalledTimes(1);
    expect(purchaseRecordState('o2')).toBe('sent');

    // Third open skips immediately without waiting or sending
    waitForQueued.mockClear();
    const third = await trackPurchaseOncePaid({
      orderId: 'o2',
      amountRial: 1,
      sendPurchase,
      waitForQueued,
    });
    expect(third).toBe('skipped');
    expect(sendPurchase).not.toHaveBeenCalled();
    expect(waitForQueued).not.toHaveBeenCalled();
  });

  it('does not record when trackEvent never completes', async () => {
    const sendPurchase = jest
      .fn()
      .mockResolvedValue({ eventQueued: false, delivered: false });
    const outcome = await trackPurchaseOncePaid({
      orderId: 'o3',
      amountRial: 1,
      sendPurchase,
    });
    expect(outcome).toBe('not_sent');
    expect(hasRecordedPurchase('o3')).toBe(false);
    expect(purchaseRecordState('o3')).toBe('none');
  });
});