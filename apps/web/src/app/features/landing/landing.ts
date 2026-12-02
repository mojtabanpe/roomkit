import { isPlatformBrowser } from '@angular/common';
import { Component, PLATFORM_ID, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { HlmButton } from '@org/ui';
import { Analytics } from '../../core/analytics.service';
import { AuthService } from '../../core/auth.service';
import { LANDING_FAQ_ITEMS } from '../../core/seo.data';
import { PublicShell } from '../../shared/public-shell';

@Component({
  selector: 'app-landing',
  imports: [RouterLink, FormsModule, HlmButton, PublicShell],
  templateUrl: './landing.html',
  styleUrl: './landing.scss',
})
export class Landing {
  protected readonly auth = inject(AuthService);
  private readonly analytics = inject(Analytics);
  private readonly router = inject(Router);
  protected readonly faqs = LANDING_FAQ_ITEMS;

  /** Room name typed into the hero; carried to the join form untouched. */
  protected readonly room = signal('');

  constructor() {
    if (isPlatformBrowser(inject(PLATFORM_ID))) {
      this.analytics.track('landing_view');
    }
  }

  protected createRoom(): void {
    this.analytics.track('cta_create_room');
    this.go('create');
  }

  protected guestJoin(): void {
    this.analytics.track('cta_guest_join');
    this.go('guest');
  }

  private go(mode: 'create' | 'guest'): void {
    const room = this.room().trim();
    void this.router.navigate(['/join'], {
      queryParams: { mode, ...(room ? { room } : {}) },
    });
  }

  protected track(event: 'cta_create_room' | 'cta_guest_join'): void {
    this.analytics.track(event);
  }
}
