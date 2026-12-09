import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { Icon } from './icon';

/**
 * Bottom navigation of App Mode (installed PWA, Android app): only what the
 * app needs. The website's menu and footer never show there.
 */
@Component({
  selector: 'app-app-nav',
  imports: [RouterLink, RouterLinkActive, Icon],
  template: `
    <nav class="app-nav" aria-label="ناوبری اپ">
      <a routerLink="/join" routerLinkActive="active">
        <app-icon name="video" />
        <span>ورود به جلسه</span>
      </a>
      <a routerLink="/agent-rooms" routerLinkActive="active">
        <app-icon name="chat" />
        <span>اتاق‌های ایجنت</span>
      </a>
      @if (auth.isLoggedIn()) {
        <a routerLink="/profile" routerLinkActive="active">
          <app-icon name="user" />
          <span>حساب کاربری</span>
        </a>
      } @else {
        <a routerLink="/login" routerLinkActive="active">
          <app-icon name="user" />
          <span>ورود</span>
        </a>
      }
    </nav>
  `,
  styles: `
    .app-nav {
      position: fixed;
      inset-inline: 0;
      bottom: 0;
      z-index: 30;
      display: flex;
      justify-content: space-around;
      padding: 6px 8px calc(6px + env(safe-area-inset-bottom));
      background: var(--glass-bg);
      backdrop-filter: var(--glass-blur);
      -webkit-backdrop-filter: var(--glass-blur);
      border-top: 1px solid var(--glass-border);
    }
    a {
      flex: 1;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 2px;
      padding: 6px 4px;
      border-radius: var(--rk-radius-sm);
      color: var(--on-surface-variant);
      font: var(--label);
      text-decoration: none;
      --icon-size: 22px;
    }
    a.active {
      color: var(--primary);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AppNav {
  protected readonly auth = inject(AuthService);
}
