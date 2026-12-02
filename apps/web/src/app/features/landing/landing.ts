import { isPlatformBrowser } from '@angular/common';
import { Component, PLATFORM_ID, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { HlmButton } from '@org/ui';
import { Analytics } from '../../core/analytics.service';
import { AuthService } from '../../core/auth.service';
import { LANDING_FAQ_ITEMS } from '../../core/seo.data';
import { PublicShell } from '../../shared/public-shell';

@Component({
  selector: 'app-landing',
  imports: [RouterLink, HlmButton, PublicShell],
  templateUrl: './landing.html',
  styleUrl: './landing.scss',
})
export class Landing {
  protected readonly auth = inject(AuthService);
  private readonly analytics = inject(Analytics);
  protected readonly faqs = LANDING_FAQ_ITEMS;

  constructor() {
    if (isPlatformBrowser(inject(PLATFORM_ID))) {
      this.analytics.track('landing_view');
    }
  }

  protected createRoom(): void {
    this.analytics.track('cta_create_room');
  }

  protected guestJoin(): void {
    this.analytics.track('cta_guest_join');
  }
}
