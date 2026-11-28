import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { HlmButton } from '@org/ui';
import { AuthService } from '../core/auth.service';
import { Logo } from './logo';

@Component({
  selector: 'app-public-shell',
  imports: [RouterLink, RouterLinkActive, Logo, HlmButton],
  templateUrl: './public-shell.html',
  styleUrl: './public-shell.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PublicShell {
  protected readonly auth = inject(AuthService);
  protected readonly year = new Date().getFullYear();
}
