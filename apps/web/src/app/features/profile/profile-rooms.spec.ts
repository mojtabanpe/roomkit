import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { TenantMembershipService } from '../../core/tenant-membership.service';
import { Profile } from './profile';

describe('Profile room security', () => {
  it('PATCHes private passcode and public removal', async () => {
    await TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        {
          provide: AuthService,
          useValue: {
            isLoggedIn: () => true,
            user: () => ({
              displayName: 'سارا',
              username: 'sara',
              email: 's@t.test',
            }),
            updateProfile: jest.fn(),
          },
        },
        {
          provide: TenantMembershipService,
          useValue: { current: async () => null },
        },
      ],
    }).compileComponents();

    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(Profile);
    fixture.detectChanges();
    await fixture.whenStable();
    http.expectOne('/api/rooms/mine').flush([
      { slug: 'class-1', name: 'کلاس', visibility: 'public' },
    ]);
    await fixture.whenStable();

    const profile = fixture.componentInstance;
    profile.startRoomEdit({
      slug: 'class-1',
      name: 'کلاس',
      visibility: 'public',
    });
    profile.editPrivate.set(true);
    profile.editPasscode.set('4821');
    const lock = profile.saveRoomSecurity('class-1');
    const lockReq = http.expectOne('/api/rooms/class-1');
    expect(lockReq.request.body).toEqual({
      visibility: 'private',
      passcode: '4821',
    });
    lockReq.flush({ slug: 'class-1', name: 'کلاس', visibility: 'private' });
    await lock;

    profile.startRoomEdit({
      slug: 'class-1',
      name: 'کلاس',
      visibility: 'private',
    });
    profile.editPrivate.set(false);
    const unlock = profile.saveRoomSecurity('class-1');
    const unlockReq = http.expectOne('/api/rooms/class-1');
    expect(unlockReq.request.body).toEqual({ passcode: null });
    unlockReq.flush({ slug: 'class-1', name: 'کلاس', visibility: 'public' });
    await unlock;
  });

  it('normalizes Persian digits when saving a private passcode', async () => {
    await TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        {
          provide: AuthService,
          useValue: {
            isLoggedIn: () => true,
            user: () => ({
              displayName: 'سارا',
              username: 'sara',
              email: 's@t.test',
            }),
            updateProfile: jest.fn(),
          },
        },
        {
          provide: TenantMembershipService,
          useValue: { current: async () => null },
        },
      ],
    }).compileComponents();

    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(Profile);
    fixture.detectChanges();
    await fixture.whenStable();
    http.expectOne('/api/rooms/mine').flush([
      { slug: 'class-1', name: 'کلاس', visibility: 'public' },
    ]);
    await fixture.whenStable();

    const profile = fixture.componentInstance;
    profile.startRoomEdit({
      slug: 'class-1',
      name: 'کلاس',
      visibility: 'public',
    });
    profile.editPrivate.set(true);
    profile.editPasscode.set('۴۸۲۱');
    const lock = profile.saveRoomSecurity('class-1');
    const lockReq = http.expectOne('/api/rooms/class-1');
    expect(lockReq.request.body.passcode).toBe('4821');
    lockReq.flush({ slug: 'class-1', name: 'کلاس', visibility: 'private' });
    await lock;
  });
});