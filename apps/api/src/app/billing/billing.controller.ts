import { Controller, Get, Query, Redirect } from '@nestjs/common';
import { BillingService } from './billing.service';

/**
 * Public Zibal return endpoint (`GET /api/payments/callback?trackId=...`).
 * Never trusts query `success`; verifies server-side and redirects with 303.
 */
@Controller('payments')
export class PaymentsController {
  constructor(private readonly billing: BillingService) {}

  @Get('callback')
  @Redirect()
  async callback(@Query('trackId') trackId: unknown) {
    const result = await this.billing.settle(
      typeof trackId === 'string' ? trackId : '',
    );
    const url = new URL('/payment/return', this.billing.publicWebUrl());
    url.searchParams.set('payment', result.status);
    if (result.orderId) url.searchParams.set('orderId', result.orderId);
    return { url: url.href, statusCode: 303 };
  }

  @Get('adtrace-receipt')
  adtraceReceipt(@Query('orderId') orderId: unknown) {
    return this.billing.adtraceReceipt(
      typeof orderId === 'string' ? orderId : '',
    );
  }
}
