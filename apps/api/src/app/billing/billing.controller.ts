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
    const status = await this.billing.settle(
      typeof trackId === 'string' ? trackId : '',
    );
    const url = new URL('/', this.billing.tenantPortalUrl());
    url.searchParams.set('payment', status);
    return { url: url.href, statusCode: 303 };
  }
}
