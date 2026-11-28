import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { HlmButton } from '@org/ui';
import { FULL_FAQ_CATEGORIES } from '../../core/seo.data';
import { PublicShell } from '../../shared/public-shell';

@Component({
  selector: 'app-faq',
  imports: [RouterLink, PublicShell, HlmButton],
  templateUrl: './faq.html',
  styleUrl: '../../shared/seo-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Faq {
  protected readonly categories = FULL_FAQ_CATEGORIES;
}
