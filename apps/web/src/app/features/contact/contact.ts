import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { HlmButton, HlmCardImports } from '@org/ui';
import { PublicShell } from '../../shared/public-shell';

@Component({
  selector: 'app-contact',
  imports: [RouterLink, PublicShell, HlmButton, HlmCardImports],
  templateUrl: './contact.html',
  styleUrl: '../../shared/seo-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Contact {}
