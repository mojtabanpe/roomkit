import { DOCUMENT } from '@angular/common';
import { Injectable, inject } from '@angular/core';
import { Meta, Title } from '@angular/platform-browser';
import { ActivatedRouteSnapshot, NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs';

export interface RouteSeoData {
  title: string;
  ogTitle?: string;
  description?: string;
  robots?: string;
  ogType?: string;
  jsonLd?: Record<string, unknown> | Record<string, unknown>[];
}

const SITE_ORIGIN = 'https://roomkit.ir';
const DEFAULT_TITLE = 'روم‌کیت | ویدیوکنفرانس و جلسه آنلاین ایرانی، بدون نصب';
const DEFAULT_DESCRIPTION =
  'روم‌کیت پلتفرم ایرانی ویدیوکنفرانس برای جلسهٔ آنلاین، وبینار و کلاس مجازی است؛ بدون نصب برنامه، مستقیم در مرورگر. پلن رایگان تا ۱۰ نفر.';
const DEFAULT_OG_IMAGE = `${SITE_ORIGIN}/og-image.png`;

@Injectable({ providedIn: 'root' })
export class SeoService {
  private readonly router = inject(Router);
  private readonly title = inject(Title);
  private readonly meta = inject(Meta);
  private readonly doc = inject(DOCUMENT);
  private initialized = false;

  init(): void {
    if (this.initialized) return;
    this.initialized = true;

    this.router.events
      .pipe(filter((event): event is NavigationEnd => event instanceof NavigationEnd))
      .subscribe((event) => {
        this.apply(event.urlAfterRedirects);
      });
  }

  private apply(url: string): void {
    const seo = this.deepestSeoData(this.router.routerState.snapshot.root);
    const title = seo?.title ?? DEFAULT_TITLE;
    const description = seo?.description ?? DEFAULT_DESCRIPTION;
    const robots = seo?.robots ?? 'index, follow';
    const canonical = this.canonicalUrl(url);

    this.title.setTitle(title);
    this.meta.updateTag({ name: 'description', content: description });
    this.meta.updateTag({ name: 'robots', content: robots });
    this.meta.updateTag({ property: 'og:title', content: seo?.ogTitle ?? title });
    this.meta.updateTag({ property: 'og:description', content: description });
    this.meta.updateTag({ property: 'og:url', content: canonical });
    this.meta.updateTag({
      property: 'og:type',
      content: seo?.ogType ?? 'website',
    });
    this.meta.updateTag({ property: 'og:image', content: DEFAULT_OG_IMAGE });
    this.meta.updateTag({
      name: 'twitter:card',
      content: 'summary_large_image',
    });

    this.setCanonical(canonical);
    this.setJsonLd(seo?.jsonLd);
  }

  private deepestSeoData(
    snapshot: ActivatedRouteSnapshot,
  ): RouteSeoData | undefined {
    let current: ActivatedRouteSnapshot = snapshot;
    while (current.firstChild) {
      current = current.firstChild;
    }
    return current.data['seo'] as RouteSeoData | undefined;
  }

  private canonicalUrl(rawUrl: string): string {
    const pathOnly = rawUrl.split(/[?#]/)[0] || '/';
    if (pathOnly === '/') return `${SITE_ORIGIN}/`;
    const normalized = pathOnly.replace(/\/+$/, '');
    return `${SITE_ORIGIN}${normalized}`;
  }

  private setCanonical(href: string): void {
    let link = this.doc.head.querySelector<HTMLLinkElement>(
      'link[rel="canonical"]',
    );
    if (!link) {
      link = this.doc.createElement('link');
      link.setAttribute('rel', 'canonical');
      this.doc.head.appendChild(link);
    }
    link.setAttribute('href', href);
  }

  private setJsonLd(
    payload?: Record<string, unknown> | Record<string, unknown>[],
  ): void {
    const existing = this.doc.head.querySelectorAll(
      'script[type="application/ld+json"][data-seo-ld="true"]',
    );
    existing.forEach((node) => node.remove());

    if (!payload) return;
    const list = Array.isArray(payload) ? payload : [payload];
    for (const item of list) {
      const script = this.doc.createElement('script');
      script.setAttribute('type', 'application/ld+json');
      script.setAttribute('data-seo-ld', 'true');
      script.textContent = JSON.stringify(item);
      this.doc.head.appendChild(script);
    }
  }
}
