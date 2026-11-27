import {
  BadGatewayException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const ORIGIN = 'https://gateway.zibal.ir';
const DEFAULT_CALLBACK_URL = 'https://roomkit.ir/api/payments/callback';
const REQUEST_TIMEOUT_MS = 15_000;

/** Zibal result codes for a missing, inactive, or invalid merchant. */
const MERCHANT_ERRORS = new Set([102, 103, 104]);

interface ZibalApiResponse {
  result: number;
  trackId?: number;
  amount?: number;
  status?: number;
  orderId?: string;
  refNumber?: string | number;
}

function isSafePositiveInt(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value > 0
  );
}

function parseZibalResponse(raw: unknown): ZibalApiResponse {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Malformed gateway response');
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj['result'] !== 'number' || !Number.isInteger(obj['result'])) {
    throw new Error('Missing result code');
  }
  const parsed: ZibalApiResponse = { result: obj['result'] };
  if (obj['trackId'] !== undefined && obj['trackId'] !== null) {
    if (!isSafePositiveInt(obj['trackId'])) {
      throw new Error('Invalid trackId');
    }
    parsed.trackId = obj['trackId'];
  }
  if (obj['amount'] !== undefined && obj['amount'] !== null) {
    if (!isSafePositiveInt(obj['amount'])) {
      throw new Error('Invalid amount');
    }
    parsed.amount = obj['amount'];
  }
  if (obj['status'] !== undefined && obj['status'] !== null) {
    if (typeof obj['status'] !== 'number' || !Number.isInteger(obj['status'])) {
      throw new Error('Invalid status');
    }
    parsed.status = obj['status'];
  }
  if (obj['orderId'] !== undefined && obj['orderId'] !== null) {
    if (typeof obj['orderId'] !== 'string') {
      throw new Error('Invalid orderId');
    }
    parsed.orderId = obj['orderId'];
  }
  if (obj['refNumber'] !== undefined && obj['refNumber'] !== null) {
    if (
      typeof obj['refNumber'] !== 'string' &&
      typeof obj['refNumber'] !== 'number'
    ) {
      throw new Error('Invalid refNumber');
    }
    parsed.refNumber = obj['refNumber'];
  }
  return parsed;
}

/**
 * Transport layer for Zibal payment gateway.
 * BillingService binds `trackId` to an owned order and activates atomically.
 */
@Injectable()
export class ZibalGateway {
  constructor(private readonly config: ConfigService) {}

  private merchant(): string {
    if (this.config.get<string>('ZIBAL_SANDBOX') === 'true') return 'zibal';
    const merchant = this.config.get<string>('ZIBAL_MERCHANT')?.trim();
    if (!merchant || merchant === 'zibal') {
      throw new ServiceUnavailableException('درگاه پرداخت تنظیم نشده است.');
    }
    return merchant;
  }

  private assertAmount(value: number): void {
    if (!isSafePositiveInt(value)) {
      throw new BadGatewayException('مبلغ پرداخت معتبر نیست.');
    }
  }

  private async post(
    path: 'request' | 'verify',
    payload: Record<string, unknown>,
  ): Promise<ZibalApiResponse> {
    const merchant = this.merchant();
    let data: ZibalApiResponse;
    try {
      const response = await fetch(`${ORIGIN}/v1/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, merchant }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        redirect: 'error',
      });
      if (!response.ok) {
        throw new Error('Gateway HTTP failure');
      }
      data = parseZibalResponse(await response.json());
    } catch {
      // Provider bodies/errors can include secrets; never forward or log them.
      throw new ServiceUnavailableException(
        'درگاه پرداخت در حال حاضر در دسترس نیست.',
      );
    }
    // Merchant configuration errors must not mark a paid order as FAILED.
    if (MERCHANT_ERRORS.has(data.result)) {
      throw new ServiceUnavailableException(
        'درگاه پرداخت در حال حاضر در دسترس نیست.',
      );
    }
    return data;
  }

  async request(
    orderId: string,
    amountRial: number,
    description?: string,
  ): Promise<{ trackId: string; paymentUrl: string }> {
    this.assertAmount(amountRial);
    if (!orderId || orderId.length > 128) {
      throw new BadGatewayException('شناسه سفارش معتبر نیست.');
    }
    const callback =
      this.config.get<string>('ZIBAL_CALLBACK_URL')?.trim() ||
      DEFAULT_CALLBACK_URL;
    let url: URL;
    try {
      url = new URL(callback);
    } catch {
      throw new ServiceUnavailableException('آدرس بازگشت درگاه معتبر نیست.');
    }
    const sandbox = this.config.get<string>('ZIBAL_SANDBOX') === 'true';
    if (
      url.username ||
      url.password ||
      url.hash ||
      (url.protocol !== 'https:' &&
        !(
          sandbox &&
          url.protocol === 'http:' &&
          ['localhost', '127.0.0.1'].includes(url.hostname)
        ))
    ) {
      throw new ServiceUnavailableException('آدرس بازگشت درگاه معتبر نیست.');
    }
    const data = await this.post('request', {
      orderId,
      amount: amountRial,
      callbackUrl: callback,
      description: description ?? `Roomkit ${orderId}`,
    });
    if (data.result !== 100 || !data.trackId) {
      throw new BadGatewayException('درخواست پرداخت توسط درگاه رد شد.');
    }
    return {
      trackId: String(data.trackId),
      paymentUrl: `${ORIGIN}/start/${data.trackId}`,
    };
  }

  async verify(
    trackId: string,
    amountRial: number,
    orderId: string,
  ): Promise<{
    kind: 'verified' | 'already_verified';
    refNumber: string | null;
  }> {
    this.assertAmount(amountRial);
    if (
      !/^\d+$/.test(trackId) ||
      !Number.isSafeInteger(Number(trackId)) ||
      Number(trackId) <= 0
    ) {
      throw new BadGatewayException('شناسه پیگیری پرداخت معتبر نیست.');
    }
    const data = await this.post('verify', { trackId: Number(trackId) });
    if (
      ![100, 201].includes(data.result) ||
      ![1, 2].includes(data.status ?? -1) ||
      data.amount !== amountRial ||
      (data.orderId !== undefined && data.orderId !== orderId)
    ) {
      throw new BadGatewayException('پرداخت قابل تأیید نیست.');
    }
    return {
      kind: data.result === 100 ? 'verified' : 'already_verified',
      refNumber: data.refNumber === undefined ? null : String(data.refNumber),
    };
  }
}
