import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { BillingService } from '../billing/billing.service';
import { UsageTopupDto } from '../billing/dto/billing.dto';
import { TenantSession } from './tenant-auth.service';
import {
  CurrentTenantSession,
  TenantSessionGuard,
} from './tenant-session.guard';

@Controller('tenant-portal/billing')
@UseGuards(TenantSessionGuard)
export class TenantBillingController {
  constructor(private readonly billing: BillingService) {}

  @Get('orders')
  orders(@CurrentTenantSession() session: TenantSession) {
    return this.billing.listOrders(session.id);
  }

  @Post('pro')
  buyPro(@CurrentTenantSession() session: TenantSession) {
    return this.billing.createProCheckout(session.id);
  }

  @Post('topup')
  topup(
    @CurrentTenantSession() session: TenantSession,
    @Body() dto: UsageTopupDto,
  ) {
    return this.billing.createUsageTopupCheckout(session.id, dto.amountToman);
  }

  @Post('orders/:id/verify')
  async verifyOrder(
    @CurrentTenantSession() session: TenantSession,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return { status: await this.billing.recheck(session.id, id) };
  }
}
