import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, provideRouter } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { Lobby, OWNERSHIP_UNCONFIRMED_MESSAGE } from './lobby';

async function setup(
  mode: string,
  loggedIn: boolean,
  options?: {
    savedRooms?: { slug: string; name: string; visibility: 'public' | 'private' }[];
    deferMine?: boolean;
    failMine?: boolean;
    waitMs?: number;
    recheckMs?: number;
  },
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
  if (options?.waitMs !== undefined) {
    (lobby as never as { savedRoomsWaitMs: number }).savedRoomsWaitMs =
      options.waitMs;
  }
  if (options?.recheckMs !== undefined) {
    (lobby as never as { savedRoomsRecheckMs: number }).savedRoomsRecheckMs =
      options.recheckMs;
  }
  // The lobby looks the room up and loads saved rooms on construction.
  const reqs = http.match(() => true);
  let mineReq: ReturnType<HttpTestingController['expectOne']> | null = null;
  for (const r of reqs) {
    if (r.request.url === '/api/rooms/mine') {
      if (options?.deferMine) {
        mineReq = r;
      } else if (options?.failMine) {
        r.flush({ message: 'err' }, { status: 500, statusText: 'Error' });
      } else {
        r.flush(options?.savedRooms ?? []);
      }
    } else {
      r.flush([], { status: 404, statusText: 'x' });
    }
  }
  await new Promise((r) => setTimeout(r)); // let the room lookup settle
  (lobby as never as { name: { set(v: string): void } }).name.set('سارا');
  return { lobby, http, navigate, mineReq };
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

  it('slow /api/rooms/mine + owned room (public): waits, skips POST, and enters', async () => {
    const { lobby, http, navigate, mineReq } = await setup('create', true, {
      deferMine: true,
      waitMs: 500,
    });
    const l = lobby as never as {
      join(): Promise<void>;
      busy(): boolean;
    };
    const done = l.join();
    expect(l.busy()).toBe(true);
    // Double submit during wait must be ignored.
    void l.join();
    await new Promise((r) => setTimeout(r, 20));
    http.expectNone('/api/rooms');
    expect(mineReq).not.toBeNull();
    mineReq?.flush([{ slug: 'class-1', name: 'Class 1', visibility: 'public' }]);
    await done;
    expect(l.busy()).toBe(false);
    http.expectNone('/api/rooms');
    expect(navigate).toHaveBeenCalledWith(
      ['/room', 'class-1'],
      expect.anything(),
    );
  });

  it('slow /api/rooms/mine + owned room (private ticked): shows profile message without POST', async () => {
    const { lobby, http, navigate, mineReq } = await setup('create', true, {
      deferMine: true,
      waitMs: 500,
    });
    const l = lobby as never as {
      makePrivate: { set(v: boolean): void };
      createPasscode: { set(v: string): void };
      join(): Promise<void>;
      error(): string | null;
    };
    l.makePrivate.set(true);
    l.createPasscode.set('4821');
    const done = l.join();
    await new Promise((r) => setTimeout(r, 20));
    http.expectNone('/api/rooms');
    expect(mineReq).not.toBeNull();
    mineReq?.flush([{ slug: 'class-1', name: 'Class 1', visibility: 'public' }]);
    await done;
    http.expectNone('/api/rooms');
    expect(navigate).not.toHaveBeenCalled();
    expect(l.error()).toContain('از قبل در لیست شماست');
  });

  it('slow /api/rooms/mine + double submit for new room: sends at most one POST /api/rooms', async () => {
    const { lobby, http, navigate, mineReq } = await setup('create', true, {
      deferMine: true,
      waitMs: 500,
    });
    const l = lobby as never as {
      join(): Promise<void>;
      busy(): boolean;
    };
    const first = l.join();
    const second = l.join();
    expect(l.busy()).toBe(true);
    expect(mineReq).not.toBeNull();
    mineReq?.flush([]);
    await new Promise((r) => setTimeout(r, 20));
    const req = http.expectOne('/api/rooms');
    req.flush({ slug: 'class-1', name: 'class-1', visibility: 'public' });
    await Promise.all([first, second]);
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it('failed /api/rooms/mine + 409: re-checks ownership and enters when confirmed owned', async () => {
    const { lobby, http, navigate } = await setup('create', true, {
      failMine: true,
      waitMs: 50,
      recheckMs: 500,
    });
    const l = lobby as never as { join(): Promise<void> };
    const done = l.join();
    await new Promise((r) => setTimeout(r));
    http
      .expectOne('/api/rooms')
      .flush({ message: 'conflict' }, { status: 409, statusText: 'Conflict' });
    await new Promise((r) => setTimeout(r));
    http
      .expectOne('/api/rooms/mine')
      .flush([{ slug: 'class-1', name: 'Class 1', visibility: 'public' }]);
    await done;
    expect(navigate).toHaveBeenCalledWith(
      ['/room', 'class-1'],
      expect.anything(),
    );
  });

  it('failed /api/rooms/mine + 409 + failed re-check: shows unconfirmed message and does not enter', async () => {
    const { lobby, http, navigate } = await setup('create', true, {
      failMine: true,
      waitMs: 50,
      recheckMs: 500,
    });
    const l = lobby as never as {
      join(): Promise<void>;
      error(): string | null;
    };
    const done = l.join();
    await new Promise((r) => setTimeout(r));
    http
      .expectOne('/api/rooms')
      .flush({ message: 'conflict' }, { status: 409, statusText: 'Conflict' });
    await new Promise((r) => setTimeout(r));
    http
      .expectOne('/api/rooms/mine')
      .flush({ message: 'err' }, { status: 500, statusText: 'Error' });
    await done;
    expect(navigate).not.toHaveBeenCalled();
    expect(l.error()).toBe(OWNERSHIP_UNCONFIRMED_MESSAGE);
  });

  it('hanging /api/rooms/mine: bounded wait proceeds to POST and shows unconfirmed error on 409', async () => {
    const { lobby, http, navigate } = await setup('create', true, {
      deferMine: true,
      waitMs: 40,
      recheckMs: 40,
    });
    const l = lobby as never as {
      join(): Promise<void>;
      busy(): boolean;
      error(): string | null;
    };
    const done = l.join();
    await new Promise((r) => setTimeout(r, 70));
    const post = http.expectOne('/api/rooms');
    post.flush({ message: 'conflict' }, { status: 409, statusText: 'Conflict' });
    await done;
    expect(l.busy()).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
    expect(l.error()).toBe(OWNERSHIP_UNCONFIRMED_MESSAGE);
  });

  it('submit snapshot: live form changes during /api/rooms/mine wait are ignored for POST and navigation', async () => {
    const { lobby, http, navigate, mineReq } = await setup('create', true, {
      deferMine: true,
      waitMs: 500,
    });
    const l = lobby as never as {
      makePrivate: { set(v: boolean): void };
      createPasscode: { set(v: string): void };
      room: { set(v: string): void };
      join(): Promise<void>;
    };
    l.makePrivate.set(true);
    l.createPasscode.set('4821');
    const done = l.join();
    await new Promise((r) => setTimeout(r, 20));
    l.makePrivate.set(false);
    l.createPasscode.set('12');
    l.room.set('beta-room');
    expect(mineReq).not.toBeNull();
    mineReq?.flush([]);
    await new Promise((r) => setTimeout(r, 20));
    const req = http.expectOne('/api/rooms');
    expect(req.request.body).toMatchObject({
      slug: 'class-1',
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

  it('dropped /api/rooms/mine: a late answer does not overwrite savedRooms', async () => {
    const { lobby, http, mineReq } = await setup('create', true, {
      deferMine: true,
      waitMs: 40,
    });
    const l = lobby as never as { join(): Promise<void> };
    const done = l.join();
    await new Promise((r) => setTimeout(r, 80));
    http.expectOne('/api/rooms').flush({
      slug: 'class-1',
      name: 'class-1',
      visibility: 'public',
    });
    await done;
    expect(mineReq).not.toBeNull();
    try {
      mineReq?.flush([{ slug: 'stale', name: 'Stale', visibility: 'public' }]);
    } catch {
      // Dropped loads are unsubscribed — a late flush must not apply.
    }
    await new Promise((r) => setTimeout(r, 20));
    const read = lobby as never as {
      savedRooms(): { slug: string }[];
    };
    expect(read.savedRooms().map((r) => r.slug)).toEqual(['class-1']);
  });

  it('hanging first /api/rooms/mine: second submit issues a fresh GET and enters owned room', async () => {
    const { lobby, http, navigate, mineReq } = await setup('create', true, {
      deferMine: true,
      waitMs: 40,
      recheckMs: 40,
    });
    const l = lobby as never as { join(): Promise<void>; error(): string | null };
    const first = l.join();
    await new Promise((r) => setTimeout(r, 80));
    http
      .expectOne('/api/rooms')
      .flush({ message: 'x' }, { status: 409, statusText: 'Conflict' });
    await first;
    expect(l.error()).toBe(OWNERSHIP_UNCONFIRMED_MESSAGE);

    const second = l.join();
    await new Promise((r) => setTimeout(r, 20));
    const pendingMine = http.match('/api/rooms/mine');
    expect(pendingMine.length).toBeGreaterThanOrEqual(1);
    pendingMine[pendingMine.length - 1].flush([
      { slug: 'class-1', name: 'Class 1', visibility: 'public' },
    ]);
    await second;
    expect(navigate).toHaveBeenCalledWith(
      ['/room', 'class-1'],
      expect.anything(),
    );
    const read = lobby as never as { savedRooms(): { slug: string }[] };
    expect(read.savedRooms().some((r) => r.slug === 'class-1')).toBe(true);
    expect(mineReq).not.toBeNull();
  });

  it('hanging /api/rooms/mine + new room: bounded wait allows creating room without staying stuck', async () => {
    const { lobby, http, navigate } = await setup('create', true, {
      deferMine: true,
      waitMs: 40,
      recheckMs: 40,
    });
    const l = lobby as never as { join(): Promise<void>; busy(): boolean };
    const done = l.join();
    await new Promise((r) => setTimeout(r, 70));
    http
      .expectOne('/api/rooms')
      .flush({ slug: 'class-1', name: 'class-1', visibility: 'public' });
    await done;
    expect(l.busy()).toBe(false);
    expect(navigate).toHaveBeenCalledWith(
      ['/room', 'class-1'],
      expect.anything(),
    );
  });
});
