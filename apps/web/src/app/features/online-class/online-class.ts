import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { HlmButton, HlmCardImports } from '@org/ui';
import { ONLINE_CLASS_FAQ_ITEMS } from '../../core/seo.data';
import { PublicShell } from '../../shared/public-shell';

@Component({
  selector: 'app-online-class',
  imports: [RouterLink, PublicShell, HlmButton, HlmCardImports],
  templateUrl: './online-class.html',
  styleUrl: '../../shared/seo-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OnlineClass {
  protected readonly faqs = ONLINE_CLASS_FAQ_ITEMS;
}
