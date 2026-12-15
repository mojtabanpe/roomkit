import { HttpClient } from '@angular/common/http';
import { Component, OnInit, inject } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AdtraceService } from '../../core/adtrace';
import {
  readAdtracePurchaseStorage,
  runPaymentReturnAnalytics,
  tenantPortalReturnUrl,
} from '../../core/adtrace-purchase';

@Component({
  selector: 'app-payment-return',
  template: `
    <main class="page">
      <p>در حال بازگشت به پنل سازمان…</p>
      <p>
        <a [href]="portalHref">رفتن به پنل سازمان</a>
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

  protected portalHref = tenantPortalReturnUrl('failed');

  async ngOnInit(): Promise<void> {
    const payment = this.route.snapshot.queryParamMap.get('payment') ?? 'failed';
    const orderId = this.route.snapshot.queryParamMap.get('orderId');
    this.portalHref = tenantPortalReturnUrl(payment);

    try {
      await runPaymentReturnAnalytics({
        payment,
        orderId,
        readStorage: readAdtracePurchaseStorage,
        fetchReceipt: async (id) =>
          firstValueFrom(
            this.http.get<{ orderId: string; amountRial: number }>(
              '/api/payments/adtrace-receipt',
              { params: { orderId: id } },
            ),
          ),
        track: async (revenue) =>
          this.adtrace.trackAwait('purchase', {
            revenue,
            currency: 'IRR',
          }),
      });
    } catch {
      // Analytics must never block return to the tenant portal.
    } finally {
      globalThis.location.replace(this.portalHref);
    }
  }
}