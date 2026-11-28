import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { HlmButton, HlmCardImports } from '@org/ui';
import { WEBINAR_FAQ_ITEMS } from '../../core/seo.data';
import { PublicShell } from '../../shared/public-shell';

@Component({
  selector: 'app-webinar',
  imports: [RouterLink, PublicShell, HlmButton, HlmCardImports],
  templateUrl: './webinar.html',
  styleUrl: '../../shared/seo-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Webinar {
  protected readonly faqs = WEBINAR_FAQ_ITEMS;
}
