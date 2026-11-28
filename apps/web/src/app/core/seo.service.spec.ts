import { DOCUMENT } from '@angular/common';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Meta, Title } from '@angular/platform-browser';
import { Router, provideRouter } from '@angular/router';
import { PRICING_SOFTWARE_SCHEMA } from './seo.data';
import { SeoService } from './seo.service';

@Component({ template: '' })
class DummyPage {}

describe('SeoService', () => {
  let router: Router;
  let title: Title;
  let meta: Meta;
  let doc: Document;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      providers: [
        provideRouter([
          {
            path: '',
            component: DummyPage,
            data: {
              seo: {
                title: 'خانه | روم‌کیت',
                description: 'توضیح خانه',
                robots: 'index, follow',
              },
            },
          },
          {
            path: 'pricing',
            component: DummyPage,
            data: {
              seo: {
                title: 'تعرفه | روم‌کیت',
                description: 'توضیح تعرفه',
                robots: 'index, follow',
                jsonLd: [PRICING_SOFTWARE_SCHEMA],
              },
            },
          },
          {
            path: 'admin',
            component: DummyPage,
            data: {
              seo: {
                title: 'مدیریت | روم‌کیت',
                robots: 'noindex, nofollow',
              },
            },
          },
          {
            path: 'tenant/register',
            component: DummyPage,
            data: {
              seo: {
                title: 'ثبت سازمان | روم‌کیت',
                robots: 'index, follow',
              },
            },
          },
          {
            path: 'checkout/:plan',
            component: DummyPage,
            data: {
              seo: {
                title: 'تکمیل سفارش | روم‌کیت',
                robots: 'noindex, nofollow',
              },
            },
          },
        ]),
      ],
    }).compileComponents();

    TestBed.inject(SeoService).init();
    router = TestBed.inject(Router);
    title = TestBed.inject(Title);
    meta = TestBed.inject(Meta);
    doc = TestBed.inject(DOCUMENT);
  });

  it('sets title, meta tags, canonical without trailing slash, and JSON-LD per route', async () => {
    await router.navigateByUrl('/pricing?ref=nav');

    expect(title.getTitle()).toBe('تعرفه | روم‌کیت');
    expect(meta.getTag('name="description"')?.content).toBe('توضیح تعرفه');
    expect(meta.getTag('name="robots"')?.content).toBe('index, follow');
    expect(
      doc.head.querySelector('link[rel="canonical"]')?.getAttribute('href'),
    ).toBe('https://roomkit.ir/pricing');
    const scripts = doc.head.querySelectorAll(
      'script[type="application/ld+json"][data-seo-ld="true"]',
    );
    expect(scripts.length).toBe(1);
    expect(scripts[0].textContent).toContain('SoftwareApplication');

    await router.navigateByUrl('/admin');
    expect(meta.getTag('name="robots"')?.content).toBe('noindex, nofollow');
    expect(
      doc.head.querySelectorAll(
        'script[type="application/ld+json"][data-seo-ld="true"]',
      ).length,
    ).toBe(0);
  });

  it('strips query params from /tenant/register canonical and marks /checkout/* as noindex', async () => {
    await router.navigateByUrl('/tenant/register?plan=free');
    expect(
      doc.head.querySelector('link[rel="canonical"]')?.getAttribute('href'),
    ).toBe('https://roomkit.ir/tenant/register');
    expect(meta.getTag('name="robots"')?.content).toBe('index, follow');

    await router.navigateByUrl('/checkout/pro');
    expect(meta.getTag('name="robots"')?.content).toBe('noindex, nofollow');
    expect(
      doc.head.querySelector('link[rel="canonical"]')?.getAttribute('href'),
    ).toBe('https://roomkit.ir/checkout/pro');
  });
});
