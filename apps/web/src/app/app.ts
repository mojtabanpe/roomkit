import { Component, afterNextRender, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { AppMode } from './core/app-mode';
import { AppNav } from './shared/app-nav';

/** Full-screen screens (a call, an agent room) keep the whole viewport. */
export function hidesAppNav(url: string): boolean {
  const path = url.split(/[?#]/)[0];
  return (
    path.startsWith('/room/') ||
    /^\/t\/[^/]+\/[^/]+\/call\/?$/.test(path) ||
    /^\/agent-rooms\/.+/.test(path)
  );
}

@Component({
  imports: [RouterOutlet, AppNav],
  selector: 'app-root',
  templateUrl: './app.html',
  styleUrl: './app.scss',
  host: { '[class.with-app-nav]': 'showAppNav()' },
})
export class App {
  protected readonly appMode = inject(AppMode);
  private readonly router = inject(Router);
  private readonly url = toSignal(
    this.router.events.pipe(
      filter((e): e is NavigationEnd => e instanceof NavigationEnd),
      map((e) => e.urlAfterRedirects),
    ),
    { initialValue: this.router.url },
  );
  protected readonly showAppNav = computed(
    () => this.appMode.shown() && !hidesAppNav(this.url()),
  );

  constructor() {
    afterNextRender(() => this.appMode.reveal());
  }
}
