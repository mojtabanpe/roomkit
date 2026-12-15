import { HttpClient } from '@angular/common/http';
import { Component, OnInit, inject } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AdtraceService } from '../../core/adtrace';
import { trackPurchaseOncePaid } from '../../core/adtrace-purchase';

const TENANT_PORTAL = 'https://tenant.roomkit.ir';

@Component({
  selector: 'app-payment-return',
  template: `<main class="page"><p>در حال بازگشت به پنل سازمان…</p></main>`,
  styles: [
    `
      .page {
        min-height: 40vh;
        display: grid;
        place-items: center;
        padding: 24px;
      }
    `,
  ],
})
export class PaymentReturn implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly http = inject(HttpClient);
  private readonly adtrace = inject(AdtraceService);

  async ngOnInit(): Promise<void> {
    const payment = this.route.snapshot.queryParamMap.get('payment') ?? 'failed';
    const orderId = this.route.snapshot.queryParamMap.get('orderId');
    const storage = globalThis.sessionStorage;

    try {
      await trackPurchaseOncePaid({
        payment,
        orderId,
        storage,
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
      // Still send the user to the portal even if analytics fails.
    }

    const portal = new URL('/', TENANT_PORTAL);
    portal.searchParams.set('payment', payment);
    globalThis.location.replace(portal.href);
  }
}