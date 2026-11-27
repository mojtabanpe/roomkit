import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { HlmButton, HlmCardImports } from '@org/ui';
import { AuthService } from '../../core/auth.service';
import { LANDING_FAQ_ITEMS } from '../../core/seo.data';
import { Logo } from '../../shared/logo';

@Component({
  selector: 'app-landing',
  imports: [RouterLink, Logo, HlmButton, HlmCardImports],
  templateUrl: './landing.html',
  styleUrl: './landing.scss',
})
export class Landing {
  protected readonly auth = inject(AuthService);
  protected readonly faqs = LANDING_FAQ_ITEMS;

  /** Persian calendar year, so the footer never goes stale. */
  protected readonly year = new Intl.DateTimeFormat('fa-IR', {
    year: 'numeric',
  }).format(new Date());
}
