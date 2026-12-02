import { BrandPanel } from '../../shared/brand-panel';
import { Component, computed, inject } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { HlmButton, HlmCardImports } from '@org/ui';
import { tenantPortalUrl } from '../../core/tenant-portal-url';

const plans = {
  free: {
    code: 'free',
    label: 'رایگان',
    price: '۰ تومان',
    description:
      'پس از ثبت مشخصات سازمان، فضای رایگان شما با ۳۰۰ نفر-دقیقه اعتبار اولیه و بدون نیاز به پرداخت فوراً فعال می‌شود.',
  },
  pro: {
    code: 'pro',
    label: 'پرو',
    price: '۷٬۰۰۰٬۰۰۰ تومان ماهانه',
    description:
      'پس از ثبت مشخصات سازمان، مستقیماً به درگاه پرداخت آنلاین زیبال هدایت می‌شوید و بلافاصله پس از تأیید پرداخت، اشتراک ماهانه پرو (تا ۳۰۰ نفر هم‌زمان) فعال می‌شود.',
  },
  usage: {
    code: 'usage',
    label: 'مصرفی',
    price: 'نفری دقیقه‌ای ۱۰۰ تومان (پیش‌شارژ کیف‌پول)',
    description:
      'پس از ثبت مشخصات سازمان و انتخاب مبلغ شارژ اولیه کیف‌پول، به درگاه پرداخت آنلاین زیبال هدایت می‌شوید و اعتبار دقیقه‌ای به حساب سازمان اضافه می‌شود.',
  },
} as const;

@Component({
  selector: 'app-checkout',
  imports: [RouterLink, HlmButton, HlmCardImports, BrandPanel],
  templateUrl: './checkout.html',
  styleUrl: './pricing.scss',
})
export class Checkout {
  private readonly route = inject(ActivatedRoute);
  protected readonly tenantPortalUrl = tenantPortalUrl();
  protected readonly plan = computed(
    () =>
      plans[this.route.snapshot.paramMap.get('plan') as keyof typeof plans] ??
      plans.free,
  );
}
