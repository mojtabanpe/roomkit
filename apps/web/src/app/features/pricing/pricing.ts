import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { HlmButton, HlmCardImports } from '@org/ui';
import { PRICING_FAQ_ITEMS } from '../../core/seo.data';
import { Logo } from '../../shared/logo';

@Component({
  selector: 'app-pricing',
  imports: [RouterLink, Logo, HlmButton, HlmCardImports],
  templateUrl: './pricing.html',
  styleUrl: './pricing.scss',
})
export class Pricing {
  protected readonly faqs = PRICING_FAQ_ITEMS;
}
