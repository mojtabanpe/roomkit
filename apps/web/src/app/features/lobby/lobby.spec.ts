import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, provideRouter } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { Lobby } from './lobby';

async function setup(
  mode: string,
  loggedIn: boolean,
  options?: { savedRooms?: { slug: string; name: string; visibility: 'public' | 'private' }[] },
) {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      provideHttpClient(),
      provideHttpClientTesting(),
      {
        provide: ActivatedRoute,
        useValue: {
          snapshot: {
            queryParamMap: new Map([
              ['mode', mode],
              ['room', 'class-1'],
            ]),
          },
        },
      },
      {
        provide: AuthService,
        useValue: {
          isLoggedIn: () => loggedIn,
          user: () => (loggedIn ? { displayName: 'سارا' } : null),
        },
      },
    ],
  });
  const http = TestBed.inject(HttpTestingController);
  const navigate = jest
    .spyOn(TestBed.inject(Router), 'navigate')
    .mockResolvedValue(true);
  const lobby = TestBed.runInInjectionContext(() => new Lobby());
  // The lobby looks the room up and loads saved rooms on construction.
  const reqs = http.match(() => true);
  for (const r of reqs) {
    if (r.request.url === '/api/rooms/mine') {
      r.flush(options?.savedRooms ?? []);
    } else {
      r.flush([], { status: 404, statusText: 'x' });
    }
  }
  await new Promise((r) => setTimeout(r)); // let the room lookup settle
  (lobby as never as { name: { set(v: string): void } }).name.set('سارا');
  return { lobby, http, navigate };
}

describe('Lobby room claiming', () => {
  it('create + signed in: saves the room, then enters it', async () => {
    const { lobby, http, navigate } = await setup('create', true);
    const done = (lobby as never as { join(): Promise<void> }).join();
    await new Promise((r) => setTimeout(r));
    const req = http.expectOne('/api/rooms');
    expect(req.request.method).toBe('POST');
    expect(req.request.body.slug).toBe('class-1');
    req.flush({ slug: 'class-1', name: 'class-1', visibility: 'public' });
    await done;
    expect(navigate).toHaveBeenCalled();
  });

  it('guest mode: enters without creating anything', async () => {
    const { lobby, http, navigate } = await setup('guest', true);
    await (lobby as never as { join(): Promise<void> }).join();
    http.expectNone('/api/rooms');
    expect(navigate).toHaveBeenCalled();
  });

  it('create without an account: ad-hoc room, nothing saved', async () => {
    const { lobby, http, navigate } = await setup('create', false);
    await (lobby as never as { join(): Promise<void> }).join();
    http.expectNone('/api/rooms');
    expect(navigate).toHaveBeenCalled();
  });

  it('create + signed in + private: sends visibility and passcode', async () => {
    const { lobby, http, navigate } = await setup('create', true);
    const l = lobby as never as {
      makePrivate: { set(v: boolean): void };
      createPasscode: { set(v: string): void };
      join(): Promise<void>;
    };
    l.makePrivate.set(true);
    l.createPasscode.set('4821');
    const done = l.join();
    await new Promise((r) => setTimeout(r));
    const req = http.expectOne('/api/rooms');
    expect(req.request.body).toMatchObject({
      visibility: 'private',
      passcode: '4821',
    });
    req.flush({ slug: 'class-1', name: 'class-1', visibility: 'private' });
    await done;
    expect(navigate).toHaveBeenCalledWith(
      ['/room', 'class-1'],
      expect.objectContaining({
        state: expect.objectContaining({ passcode: '4821' }),
      }),
    );
  });

  it('create + private: passes passcode even when lookup was still public', async () => {
    const { lobby, http, navigate } = await setup('create', true);
    const l = lobby as never as {
      lookup: { set(v: { slug: string; name: string; visibility: 'public' | 'private' } | null): void };
      makePrivate: { set(v: boolean): void };
      createPasscode: { set(v: string): void };
      join(): Promise<void>;
    };
    l.lookup.set({ slug: 'class-1', name: 'class-1', visibility: 'public' });
    l.makePrivate.set(true);
    l.createPasscode.set('secret');
    const done = l.join();
    await new Promise((r) => setTimeout(r));
    http.expectOne('/api/rooms').flush({
      slug: 'class-1',
      name: 'class-1',
      visibility: 'private',
    });
    await done;
    expect(navigate).toHaveBeenCalledWith(
      ['/room', 'class-1'],
      expect.objectContaining({
        state: expect.objectContaining({ passcode: 'secret' }),
      }),
    );
  });

  it('overlong private passcode shows the maximum message', async () => {
    const { lobby } = await setup('create', true);
    const l = lobby as never as {
      makePrivate: { set(v: boolean): void };
      createPasscode: { set(v: string): void };
      createPasscodeFieldError(): string | null;
    };
    l.makePrivate.set(true);
    l.createPasscode.set('x'.repeat(65));
    expect(l.createPasscodeFieldError()).toContain('64 کاراکتر');
  });

  it('short private passcode shows the profile minimum message', async () => {
    const { lobby } = await setup('create', true);
    const l = lobby as never as {
      makePrivate: { set(v: boolean): void };
      createPasscode: { set(v: string): void };
      createPasscodeFieldError(): string | null;
    };
    l.makePrivate.set(true);
    l.createPasscode.set('12');
    expect(l.createPasscodeFieldError()).toBe(
      'رمز اتاق خصوصی باید حداقل ۴ کاراکتر باشد.',
    );
  });

  it('existing owned room + private toggle: explains instead of silently skipping', async () => {
    const { lobby, http, navigate } = await setup('create', true, {
      savedRooms: [{ slug: 'class-1', name: 'Class', visibility: 'public' }],
    });
    const l = lobby as never as {
      makePrivate: { set(v: boolean): void };
      createPasscode: { set(v: string): void };
      join(): Promise<void>;
      error(): string | null;
    };
    l.makePrivate.set(true);
    l.createPasscode.set('4821');
    await l.join();
    http.expectNone('/api/rooms');
    expect(navigate).not.toHaveBeenCalled();
    expect(l.error()).toContain('از قبل در لیست شماست');
  });

  it('create + private: normalizes Persian digits before POST', async () => {
    const { lobby, http } = await setup('create', true);
    const l = lobby as never as {
      makePrivate: { set(v: boolean): void };
      createPasscode: { set(v: string): void };
      join(): Promise<void>;
    };
    l.makePrivate.set(true);
    l.createPasscode.set('۴۸۲۱');
    const done = l.join();
    await new Promise((r) => setTimeout(r));
    const req = http.expectOne('/api/rooms');
    expect(req.request.body.passcode).toBe('4821');
    req.flush({
      slug: 'class-1',
      name: 'class-1',
      visibility: 'private',
    });
    await done;
  });

  it('create + name already taken: stays on the form with a message', async () => {
    const { lobby, http, navigate } = await setup('create', true);
    const l = lobby as never as {
      join(): Promise<void>;
      error(): string | null;
    };
    const done = l.join();
    await new Promise((r) => setTimeout(r));
    http
      .expectOne('/api/rooms')
      .flush({ message: 'x' }, { status: 409, statusText: 'Conflict' });
    await done;
    expect(navigate).not.toHaveBeenCalled();
    expect(l.error()).toContain('قبلاً ثبت شده');
  });
});
