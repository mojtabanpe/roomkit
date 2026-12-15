import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { AdtraceService } from '../../core/adtrace';
import { TenantOnboardingService } from '../../core/tenant-onboarding.service';
import { TenantSignup } from './tenant-signup';

describe('TenantSignup Adtrace purchase', () => {
  it('does not send purchase on the free plan or before Zibal confirms payment', async () => {
    const adtrace = {
      track: jest.fn(),
      trackAwait: jest.fn().mockResolvedValue(undefined),
    };
    const onboarding = {
      register: jest.fn().mockResolvedValue({
        tenant: { name: 'T', key: 't' },
        subscription: { plan: 'free' },
        paymentUrl: null,
      }),
    };
    await TestBed.configureTestingModule({
      imports: [TenantSignup],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { queryParamMap: { get: () => 'free' } },
          },
        },
        { provide: AdtraceService, useValue: adtrace },
        { provide: TenantOnboardingService, useValue: onboarding },
      ],
    }).compileComponents();

    const fixture: ComponentFixture<TenantSignup> =
      TestBed.createComponent(TenantSignup);
    const component = fixture.componentInstance;
    component.email.set('a@b.test');
    component.password.set('secret12');
    component.tenantName.set('مدرسه');
    component.tenantKey.set('school');
    await component.submit();
    expect(adtrace.track).not.toHaveBeenCalledWith('purchase', expect.anything());
    expect(adtrace.trackAwait).not.toHaveBeenCalledWith('purchase', expect.anything());
  });
});