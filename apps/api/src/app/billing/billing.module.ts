import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PaymentOrder } from '../database/entities/payment-order.entity';
import { TenantBalance } from '../database/entities/tenant-balance.entity';
import { Tenant } from '../database/entities/tenant.entity';
import { BillingReconciler } from './billing-reconciler';
import { PaymentsController } from './billing.controller';
import { BillingService } from './billing.service';
import { ZibalGateway } from './zibal.gateway';

@Module({
  imports: [TypeOrmModule.forFeature([PaymentOrder, Tenant, TenantBalance])],
  controllers: [PaymentsController],
  providers: [ZibalGateway, BillingService, BillingReconciler],
  exports: [BillingService, ZibalGateway],
})
export class BillingModule {}
