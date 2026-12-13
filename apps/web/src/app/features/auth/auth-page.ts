import { HttpErrorResponse } from '@angular/common/http';
import {
  Component,
  OnInit,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { HlmAlertImports, HlmButton, HlmInput, HlmLabel } from '@org/ui';
import { Analytics } from '../../core/analytics.service';
import { AdtraceService } from '../../core/adtrace';
import { AuthService } from '../../core/auth.service';
import { BrandPanel } from '../../shared/brand-panel';
import { Logo } from '../../shared/logo';

type Mode = 'login' | 'register';

export function isSafeNextPath(next: string | null): next is string {
  return typeof next === 'string' && /^\/(?![\\/])/.test(next);
}

@Component({
  selector: 'app-auth-page',
  imports: [
    FormsModule,
    RouterLink,
    Logo,
    BrandPanel,
    HlmButton,
    HlmInput,
    HlmLabel,
    HlmAlertImports,
  ],
  templateUrl: './auth-page.html',
  styleUrl: './auth-page.scss',
})
export class AuthPage implements OnInit {
  /** Set from the route data so one component serves both screens. */
  readonly mode = input.required<Mode>();

  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly analytics = inject(Analytics);
  private readonly adtrace = inject(AdtraceService);

  protected readonly email = signal('');
  protected readonly displayName = signal('');
  /** Tenant invitations arrive as `?tenant=`, so the form no longer asks for it. */
  private readonly tenantKey =
    this.route.snapshot.queryParamMap.get('tenant')?.trim().toLowerCase() ||
    undefined;
  protected readonly password = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly isRegister = computed(() => this.mode() === 'register');

  protected readonly canSubmit = computed(() => {
    if (this.busy()) return false;
    const base = this.email().trim().length > 0 && this.password().length > 0;
    return this.isRegister()
      ? base &&
          this.password().length >= 8 &&
          this.displayName().trim().length > 0
      : base;
  });

  ngOnInit(): void {
    if (this.mode() === 'register') this.analytics.track('register_view');
  }

  protected async submit(): Promise<void> {
    if (!this.canSubmit()) return;
    this.busy.set(true);
    this.error.set(null);

    try {
      if (this.isRegister()) {
        this.analytics.track('register_submit');
        await this.auth.register(
          this.email().trim(),
          undefined,
          this.displayName().trim(),
          this.password(),
          this.tenantKey,
        );
        this.adtrace.track('sign_up');
      } else {
        await this.auth.login(this.email().trim(), this.password());
      }
      const next = this.route.snapshot.queryParamMap.get('next');
      if (isSafeNextPath(next)) {
        void this.router.navigateByUrl(next);
      } else {
        void this.router.navigate([this.isRegister() ? '/profile' : '/join']);
      }
    } catch (err) {
      this.error.set(this.messageFor(err));
    } finally {
      this.busy.set(false);
    }
  }

  /** Surfaces the API's Persian validation messages rather than a generic one. */
  private messageFor(err: unknown): string {
    if (err instanceof HttpErrorResponse) {
      const body = err.error as { message?: string | string[] } | null;
      const message = body?.message;
      if (Array.isArray(message)) return message.join(' ');
      if (typeof message === 'string') return message;
      if (err.status === 0) return 'ارتباط با سرور برقرار نشد.';
    }
    return 'مشکلی پیش آمد. دوباره تلاش کنید.';
  }
}
