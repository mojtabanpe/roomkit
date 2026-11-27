import {
  BadGatewayException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ZibalGateway } from './zibal.gateway';

describe('ZibalGateway', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  const makeGateway = (env: Record<string, string | undefined>) =>
    new ZibalGateway({
      get: (key: string) => env[key],
    } as unknown as ConfigService);

  it('throws 503 when merchant is missing or set to sandbox keyword in prod', async () => {
    const gw = makeGateway({ ZIBAL_SANDBOX: 'false', ZIBAL_MERCHANT: '' });
    await expect(gw.request('order-1', 70_000_000)).rejects.toThrow(
      ServiceUnavailableException,
    );

    const gwSandboxWord = makeGateway({
      ZIBAL_SANDBOX: 'false',
      ZIBAL_MERCHANT: 'zibal',
    });
    await expect(gwSandboxWord.request('order-1', 70_000_000)).rejects.toThrow(
      ServiceUnavailableException,
    );
  });

  it('requests a payment URL and trackId successfully', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ result: 100, trackId: 987654321 }),
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const gw = makeGateway({
      ZIBAL_MERCHANT: 'prod-merchant-key',
      ZIBAL_CALLBACK_URL: 'https://roomkit.ir/api/payments/callback',
    });

    const res = await gw.request('order-1', 70_000_000, 'Pro plan');
    expect(res).toEqual({
      trackId: '987654321',
      paymentUrl: 'https://gateway.zibal.ir/start/987654321',
    });
    expect(fetchMock).toHaveBeenCalledWith(
      'https://gateway.zibal.ir/v1/request',
      expect.objectContaining({
        method: 'POST',
        redirect: 'error',
      }),
    );
  });

  it('maps merchant error codes (102/103/104) and network failures to 503', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ result: 102 }),
    }) as unknown as typeof fetch;

    const gw = makeGateway({ ZIBAL_SANDBOX: 'true' });
    await expect(
      gw.verify('12345', 70_000_000, 'order-1'),
    ).rejects.toThrow(ServiceUnavailableException);

    global.fetch = jest
      .fn()
      .mockRejectedValue(new Error('ETIMEDOUT')) as unknown as typeof fetch;
    await expect(
      gw.verify('12345', 70_000_000, 'order-1'),
    ).rejects.toThrow(ServiceUnavailableException);
  });

  it('verifies a paid transaction (100 and 201) and rejects amount or orderId mismatch', async () => {
    const gw = makeGateway({ ZIBAL_SANDBOX: 'true' });

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        result: 100,
        status: 1,
        amount: 70_000_000,
        orderId: 'order-1',
        refNumber: 555666,
      }),
    }) as unknown as typeof fetch;
    await expect(
      gw.verify('12345', 70_000_000, 'order-1'),
    ).resolves.toEqual({ kind: 'verified', refNumber: '555666' });

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        result: 201,
        status: 2,
        amount: 70_000_000,
        orderId: 'order-1',
        refNumber: '555666',
      }),
    }) as unknown as typeof fetch;
    await expect(
      gw.verify('12345', 70_000_000, 'order-1'),
    ).resolves.toEqual({ kind: 'already_verified', refNumber: '555666' });

    // Amount mismatch
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        result: 100,
        status: 1,
        amount: 10_000,
        orderId: 'order-1',
      }),
    }) as unknown as typeof fetch;
    await expect(
      gw.verify('12345', 70_000_000, 'order-1'),
    ).rejects.toThrow(BadGatewayException);

    // OrderId mismatch
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        result: 100,
        status: 1,
        amount: 70_000_000,
        orderId: 'other-order',
      }),
    }) as unknown as typeof fetch;
    await expect(
      gw.verify('12345', 70_000_000, 'order-1'),
    ).rejects.toThrow(BadGatewayException);
  });
});
