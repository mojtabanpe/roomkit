import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { Privacy } from './privacy';

describe('Privacy page', () => {
  async function render() {
    TestBed.configureTestingModule({
      imports: [Privacy],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
    const fixture = TestBed.createComponent(Privacy);
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  it('covers what the store listings require', async () => {
    const el = await render();
    const text = el.textContent ?? '';
    expect(el.querySelector('h1')?.textContent).toContain('حریم خصوصی');
    for (const topic of [
      'نام نمایشی',
      'حساب کاربری',
      'دوربین و میکروفون',
      'ضبط پنهانی',
      'Adtrace',
      'تبلیغات درون‌برنامه‌ای',
      'localStorage',
      'حذف حساب',
    ]) {
      expect(text).toContain(topic);
    }
  });

  it('links to the contact email and page', async () => {
    const el = await render();
    expect(el.querySelector('a[href="mailto:info@roomkit.ir"]')).not.toBeNull();
    expect(el.querySelector('main a[href="/contact"]')).not.toBeNull();
  });

  it('is linked from the footer', async () => {
    const el = await render();
    expect(el.querySelector('footer a[href="/privacy"]')).not.toBeNull();
  });
});
