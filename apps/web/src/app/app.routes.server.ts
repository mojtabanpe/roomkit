import { RenderMode, ServerRoute } from '@angular/ssr';

export const serverRoutes: ServerRoute[] = [
  { path: '', renderMode: RenderMode.Prerender },
  { path: 'pricing', renderMode: RenderMode.Prerender },
  { path: 'join', renderMode: RenderMode.Prerender },
  { path: 'tenant/register', renderMode: RenderMode.Prerender },
  { path: 'online-class', renderMode: RenderMode.Prerender },
  { path: 'online-class-schools', renderMode: RenderMode.Prerender },
  { path: 'webinar', renderMode: RenderMode.Prerender },
  { path: 'alternatives', renderMode: RenderMode.Prerender },
  { path: 'faq', renderMode: RenderMode.Prerender },
  { path: 'contact', renderMode: RenderMode.Prerender },
  { path: 'privacy', renderMode: RenderMode.Prerender },
  {
    path: 'checkout/:plan',
    renderMode: RenderMode.Prerender,
    async getPrerenderParams() {
      return [{ plan: 'free' }, { plan: 'pro' }, { plan: 'usage' }];
    },
  },
  { path: '**', renderMode: RenderMode.Client },
];
