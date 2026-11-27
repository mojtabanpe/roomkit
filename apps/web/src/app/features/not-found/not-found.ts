import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { HlmButton, HlmCardImports } from '@org/ui';
import { Logo } from '../../shared/logo';

@Component({
  selector: 'app-not-found',
  imports: [RouterLink, Logo, HlmButton, HlmCardImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="not-found">
      <a class="brand" routerLink="/" aria-label="صفحهٔ اصلی روم‌کیت">
        <app-logo [size]="34" />
      </a>
      <section hlmCard class="card glass">
        <p class="code" dir="ltr">404</p>
        <h1>این صفحه پیدا نشد</h1>
        <p>
          نشانی واردشده وجود ندارد یا جابه‌جا شده است. می‌توانید به صفحهٔ اصلی
          برگردید یا مستقیم وارد یک اتاق جلسه شوید.
        </p>
        <div class="actions">
          <a hlmBtn size="lg" routerLink="/">صفحهٔ اصلی</a>
          <a hlmBtn size="lg" variant="outline" routerLink="/join">
            ورود به اتاق جلسه
          </a>
        </div>
      </section>
    </main>
  `,
  styles: [
    `
      :host {
        display: block;
        min-height: 100%;
      }
      .not-found {
        min-height: 100dvh;
        display: grid;
        place-items: center;
        align-content: center;
        gap: 24px;
        padding: 32px 20px;
        text-align: center;
      }
      .brand {
        display: inline-flex;
        text-decoration: none;
      }
      .card {
        display: grid;
        gap: 16px;
        max-width: 480px;
        padding: 36px 28px;
        box-shadow: var(--shadow);
      }
      .code {
        margin: 0;
        font-size: 44px;
        font-weight: 800;
        color: var(--primary);
        line-height: 1;
      }
      h1 {
        margin: 0;
        font: var(--title-lg);
      }
      p {
        margin: 0;
        color: var(--on-surface-variant);
        line-height: 1.9;
      }
      .actions {
        display: flex;
        flex-wrap: wrap;
        justify-content: center;
        gap: 12px;
        margin-top: 8px;
      }
    `,
  ],
})
export class NotFound {}
