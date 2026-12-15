import { HttpClient } from '@angular/common/http';
import { Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AdtraceService } from '../../core/adtrace';
import {
  PAYMENT_RETURN_MAX_MS,
  trackPurchaseOncePaid,
  tenantPortalReturnUrl,
} from '../../core/adtrace-purchase';

type ReturnCopy = 'neutral' | 'success';

@Component({
  selector: 'app-payment-return',
  template: `
    <main class="page">
      @if (copy() === 'success') {
        <p>پرداخت با موفقیت انجام شد.</p>
      } @else {
        <p>در حال بازگشت به پنل سازمان…</p>
      }
      <p>
        <a [href]="portalHref" (click)="onPortalClick($event)">رفتن به پنل سازمان</a>
      </p>
    </main>
  `,
  styles: [
    `
      .page {
        min-height: 40vh;
        display: grid;
        place-items: center;
        padding: 24px;
        gap: 12px;
        text-align: center;
      }
    `,
  ],
})
export class PaymentReturn implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly http = inject(HttpClient);
  private readonly adtrace = inject(AdtraceService);

  protected readonly copy = signal<ReturnCopy>('neutral');
  protected portalHref = tenantPortalReturnUrl('failed');
  private redirectScheduled = false;
  private redirected = false;
  private redirectTimer?: ReturnType<typeof setTimeout>;

  ngOnInit(): void {
    const payment = this.route.snapshot.queryParamMap.get('payment') ?? 'failed';
    const orderId = this.route.snapshot.queryParamMap.get('orderId');
    this.portalHref = tenantPortalReturnUrl(payment);

    if (payment !== 'paid') {
      this.goPortal();
      return;
    }

    void this.handlePaid(orderId);
  }

  ngOnDestroy(): void {
    if (this.redirectTimer !== undefined) {
      globalThis.clearTimeout(this.redirectTimer);
      this.redirectTimer = undefined;
    }
  }

  protected onPortalClick(event: MouseEvent): void {
    event.preventDefault();
    this.goPortal();
  }

  private async handlePaid(orderId: string | null): Promise<void> {
    const deadlineAt = Date.now() + PAYMENT_RETURN_MAX_MS;
    this.schedulePortalRedirectBefore(deadlineAt);

    if (!orderId) return;

    let receipt: { orderId: string; amountRial: number } | null = null;
    try {
      receipt = await firstValueFrom(
        this.http.get<{ orderId: string; amountRial: number }>(
          '/api/payments/adtrace-receipt',
          { params: { orderId } },
        ),
      );
      this.copy.set('success');
    } catch {
      this.copy.set('neutral');
    }

    if (!receipt || this.redirected) return;

    const remaining = Math.max(0, deadlineAt - Date.now());
    const outcome = await trackPurchaseOncePaid({
      orderId,
      amountRial: receipt.amountRial,
      sendPurchase: (revenue, ms, onQueued) =>
        this.adtrace.trackAwaitDelivered(
          'purchase',
          { revenue, currency: 'IRR' },
          ms,
          onQueued,
        ),
      waitForQueued: (ms) => this.adtrace.waitForQueuedDelivery('purchase', ms),
      deadlineMs: remaining,
    });
    if (outcome === 'sent' || outcome === 'skipped') {
      this.goPortal();
    }
  }

  /** Hard cap on this page: runs even if receipt or Adtrace never answer. */
  private schedulePortalRedirectBefore(deadlineAt: number): void {
    if (this.redirectScheduled) return;
    this.redirectScheduled = true;
    const ms = Math.max(0, deadlineAt - Date.now());
    this.redirectTimer = globalThis.setTimeout(() => this.goPortal(), ms);
  }

  private goPortal(): void {
    if (this.redirected) return;
    this.redirected = true;
    if (this.redirectTimer !== undefined) {
      globalThis.clearTimeout(this.redirectTimer);
      this.redirectTimer = undefined;
    }
    globalThis.location.replace(this.portalHref);
  }
}