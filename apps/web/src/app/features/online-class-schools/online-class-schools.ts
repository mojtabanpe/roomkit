import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { HlmButton, HlmCardImports } from '@org/ui';
import { SCHOOLS_FAQ_ITEMS } from '../../core/seo.data';
import { PublicShell } from '../../shared/public-shell';

@Component({
  selector: 'app-online-class-schools',
  imports: [RouterLink, PublicShell, HlmButton, HlmCardImports],
  templateUrl: './online-class-schools.html',
  styleUrl: '../../shared/seo-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OnlineClassSchools {
  protected readonly faqs = SCHOOLS_FAQ_ITEMS;
}
