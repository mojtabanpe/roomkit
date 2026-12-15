import { HttpClient } from '@angular/common/http';
import { Component, OnInit, inject, signal } from '@angular/core';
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
export class PaymentReturn implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly http = inject(HttpClient);
  private readonly adtrace = inject(AdtraceService);

  protected readonly copy = signal<ReturnCopy>('neutral');
  protected portalHref = tenantPortalReturnUrl('failed');
  private redirectScheduled = false;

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

  protected onPortalClick(event: MouseEvent): void {
    event.preventDefault();
    this.goPortal();
  }

  private async handlePaid(orderId: string | null): Promise<void> {
    const started = Date.now();
    if (!orderId) {
      this.schedulePortalRedirect(PAYMENT_RETURN_MAX_MS);
      return;
    }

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

    const remaining = Math.max(0, PAYMENT_RETURN_MAX_MS - (Date.now() - started));

    if (receipt) {
      const outcome = await trackPurchaseOncePaid({
        orderId,
        amountRial: receipt.amountRial,
        sendPurchase: (revenue, ms) =>
          this.adtrace.trackAwaitDelivered(
            'purchase',
            { revenue, currency: 'IRR' },
            ms,
          ),
        deadlineMs: remaining,
      });
      if (outcome === 'sent' || outcome === 'skipped') {
        this.goPortal();
        return;
      }
    }

    this.schedulePortalRedirect(remaining);
  }

  private schedulePortalRedirect(ms: number): void {
    if (this.redirectScheduled) return;
    this.redirectScheduled = true;
    globalThis.setTimeout(() => this.goPortal(), ms);
  }

  private goPortal(): void {
    globalThis.location.replace(this.portalHref);
  }
}