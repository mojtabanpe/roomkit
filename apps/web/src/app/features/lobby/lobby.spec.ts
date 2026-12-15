import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, provideRouter } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { Lobby } from './lobby';

async function setup(mode: string, loggedIn: boolean) {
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
  http
    .match(() => true)
    .forEach((r) => r.flush([], { status: 404, statusText: 'x' }));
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
    expect(navigate).toHaveBeenCalled();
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
