import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { BillingService } from './billing.service';

const RECONCILE_INTERVAL_MS = 600_000;

/** Every 10 minutes, reconciles pending Zibal orders whose buyer never returned. */
@Injectable()
export class BillingReconciler implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  private readonly logger = new Logger(BillingReconciler.name);

  constructor(private readonly billing: BillingService) {}

  sweep(): void {
    void this.billing
      .reconcile()
      .catch(() =>
        this.logger.warn('Payment reconciliation failed; will retry'),
      );
  }

  onModuleInit(): void {
    this.timer = setInterval(() => this.sweep(), RECONCILE_INTERVAL_MS);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }
}
