import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { HlmButton, HlmInput, HlmLabel } from '@org/ui';
import { AdtraceService } from '../../core/adtrace';
import { AuthService } from '../../core/auth.service';
import { normalizePasscodeInput } from '../../core/passcode-digits';
import {
  PASSCODE_MAX_LENGTH,
  PASSCODE_MIN_LENGTH,
  PASSCODE_TOO_LONG,
  PASSCODE_TOO_SHORT,
  ROOM_ALREADY_EXISTS_MESSAGE,
} from '../../core/passcode-policy';
import { Icon } from '../../shared/icon';
import { BrandPanel } from '../../shared/brand-panel';
import { Logo } from '../../shared/logo';

export const SAVED_ROOMS_WAIT_MS = 4_000;
export const SAVED_ROOMS_RECHECK_MS = 2_000;
export const OWNERSHIP_UNCONFIRMED_MESSAGE =
  'بررسی مالکیت اتاق ممکن نشد. لطفاً دوباره تلاش کنید.';

interface SavedRoom {
  slug: string;
  name: string;
  visibility: 'public' | 'private';
}

interface RoomLookup {
  slug: string;
  name: string;
  visibility: 'public' | 'private';
}

/** Frozen at submit — nothing after `await` may read live form signals. */
export interface JoinSubmitSnapshot {
  mode: 'create' | 'guest';
  loggedIn: boolean;
  roomRaw: string;
  slug: string;
  displayName: string;
  mic: boolean;
  cam: boolean;
  makePrivate: boolean;
  createPasscodeRaw: string;
  joinPasscodeRaw: string;
  lookupPrivate: boolean;
}

@Component({
  selector: 'app-lobby',
  imports: [
    FormsModule,
    RouterLink,
    Logo,
    Icon,
    HlmButton,
    HlmInput,
    HlmLabel,
    BrandPanel,
  ],
  templateUrl: './lobby.html',
  styleUrl: './lobby.scss',
})
export class Lobby {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly http = inject(HttpClient);
  protected readonly auth = inject(AuthService);
  private readonly adtrace = inject(AdtraceService);

  /** `create` (host starting a room) or `guest` (joining with a name); both lead to the same form. */
  protected readonly mode =
    this.route.snapshot.queryParamMap.get('mode') === 'create'
      ? 'create'
      : 'guest';

  /**
   * Signed-in users get their account name; guests type one. A name handed
   * back in navigation state wins — that is the room screen returning us here
   * after a rejected passcode.
   */
  protected name = signal(
    (typeof history !== 'undefined'
      ? (history.state as { name?: string } | undefined)?.name
      : undefined) ??
      this.auth.user()?.displayName ??
      '',
  );
  protected room = signal(this.route.snapshot.queryParamMap.get('room') ?? '');
  protected mic = signal(true);
  protected cam = signal(true);

  protected readonly savedRooms = signal<SavedRoom[]>([]);
  private savedRoomsStatus: 'idle' | 'loading' | 'loaded' | 'failed' = 'idle';
  private savedRoomsPromise: Promise<boolean> | null = null;
  private savedRoomsGeneration = 0;
  private savedRoomsAbort: AbortController | null = null;
  protected savedRoomsWaitMs = SAVED_ROOMS_WAIT_MS;
  protected savedRoomsRecheckMs = SAVED_ROOMS_RECHECK_MS;

  protected passcode = signal('');
  /** Host sets this when claiming a new room while signed in. */
  protected makePrivate = signal(false);
  protected createPasscode = signal('');
  /** Null until we have looked the room up; drives the passcode field. */
  protected readonly lookup = signal<RoomLookup | null>(null);
  protected readonly checking = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  /** Set when the room screen bounced us back for a rejected passcode. */
  protected readonly passcodeRejected = signal(
    this.route.snapshot.queryParamMap.get('passcode') === 'wrong',
  );

  /**
   * Passcode from a room the host *just* created as private. Lookup may still
   * show public until refreshed, so join must not rely on `isPrivate()` alone.
   */
  private readonly ownerJoinPasscode = signal<string | null>(null);

  protected readonly createPasscodeFieldError = computed(() => {
    if (!this.wantsPrivateRoom()) return null;
    const len = this.createPasscode().trim().length;
    if (len === 0) return null;
    if (len < PASSCODE_MIN_LENGTH) return PASSCODE_TOO_SHORT;
    if (len > PASSCODE_MAX_LENGTH) return PASSCODE_TOO_LONG;
    return null;
  });

  constructor() {
    if (this.auth.isLoggedIn()) void this.loadSavedRooms();
    // A room may already be filled in from ?room= on a bounced direct link.
    if (this.room().trim()) void this.checkRoom();
    // A host arriving from "create room" gets a ready name instead of a blank field.
    else if (this.mode === 'create') this.suggestRoom();
  }

  private loadSavedRooms(): Promise<boolean> {
    if (this.savedRoomsStatus === 'loading' && this.savedRoomsPromise) {
      return this.savedRoomsPromise;
    }
    const gen = ++this.savedRoomsGeneration;
    this.savedRoomsAbort?.abort();
    const abort = new AbortController();
    this.savedRoomsAbort = abort;
    this.savedRoomsStatus = 'loading';
    const promise = new Promise<boolean>((resolve) => {
      const sub = this.http.get<SavedRoom[]>('/api/rooms/mine').subscribe({
        next: (rooms) => {
          if (gen !== this.savedRoomsGeneration) {
            resolve(false);
            return;
          }
          this.savedRooms.set(rooms);
          this.savedRoomsStatus = 'loaded';
          this.savedRoomsAbort = null;
          resolve(true);
        },
        error: () => {
          if (gen !== this.savedRoomsGeneration) {
            resolve(false);
            return;
          }
          this.savedRoomsAbort = null;
          this.savedRoomsStatus = 'failed';
          resolve(false);
        },
      });
      const onAbort = () => {
        sub.unsubscribe();
        if (gen !== this.savedRoomsGeneration) {
          resolve(false);
          return;
        }
        this.savedRoomsAbort = null;
        this.savedRoomsStatus = 'idle';
        resolve(false);
      };
      if (abort.signal.aborted) onAbort();
      else abort.signal.addEventListener('abort', onAbort, { once: true });
    });
    this.savedRoomsPromise = promise;
    return promise;
  }

  /** Drops a hung or timed-out list fetch so the next submit starts a fresh GET. */
  private dropInFlightSavedRoomsLoad(): void {
    this.savedRoomsGeneration++;
    this.savedRoomsAbort?.abort();
    this.savedRoomsAbort = null;
    this.savedRoomsPromise = null;
    if (this.savedRoomsStatus === 'loading') {
      this.savedRoomsStatus = 'idle';
    }
  }

  /**
   * Waits up to `maxMs` for `/api/rooms/mine` to settle so submitting right
   * after page load does not race the initial list fetch. Never hangs forever.
   */
  private async awaitSavedRooms(
    maxMs: number,
    retryIfFailed = false,
  ): Promise<boolean> {
    if (this.savedRoomsStatus === 'loaded') return true;
    let pending = this.savedRoomsPromise;
    if (!pending || (retryIfFailed && this.savedRoomsStatus === 'failed')) {
      pending = this.loadSavedRooms();
    } else if (this.savedRoomsStatus === 'failed') {
      return false;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;
    try {
      return await Promise.race([
        pending,
        new Promise<boolean>((resolve) => {
          timer = setTimeout(() => {
            timedOut = true;
            resolve(false);
          }, maxMs);
        }),
      ]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      if (timedOut && this.savedRoomsStatus === 'loading') {
        this.dropInFlightSavedRoomsLoad();
      }
    }
  }

  protected useRoom(slug: string): void {
    if (this.busy()) return;
    this.room.set(slug);
    void this.checkRoom();
  }

  /**
   * Looks the room up so a private one can ask for its passcode *before* the
   * user leaves this page. Without it the join succeeds as far as the router
   * and then dies with a 403 inside the room screen, where there is nowhere to
   * type the passcode.
   *
   * A 404 is the normal case, not an error: most rooms are ad-hoc and have no
   * record at all.
   */
  protected async checkRoom(): Promise<void> {
    const slug = this.slug(this.room());
    if (!slug) {
      this.lookup.set(null);
      return;
    }
    if (this.lookup()?.slug === slug) return;

    this.checking.set(true);
    try {
      this.lookup.set(
        await firstValueFrom(
          this.http.get<RoomLookup>(`/api/rooms/${encodeURIComponent(slug)}`),
        ),
      );
    } catch {
      this.lookup.set(null);
    } finally {
      this.checking.set(false);
    }
  }

  protected isPrivate(): boolean {
    return this.lookup()?.visibility === 'private';
  }

  protected suggestRoom(): void {
    if (this.busy()) return;
    const words = ['signal', 'studio', 'channel', 'relay', 'beacon', 'array'];
    const w = words[Math.floor(Math.random() * words.length)];
    this.room.set(`${w}-${Math.floor(1000 + Math.random() * 8999)}`);
  }

  protected captureSubmitSnapshot(): JoinSubmitSnapshot {
    const roomRaw = this.room();
    return {
      mode: this.mode,
      loggedIn: this.auth.isLoggedIn(),
      roomRaw,
      slug: this.slug(roomRaw),
      displayName: this.name().trim(),
      mic: this.mic(),
      cam: this.cam(),
      makePrivate: this.makePrivate(),
      createPasscodeRaw: this.createPasscode(),
      joinPasscodeRaw: this.passcode(),
      lookupPrivate: this.isPrivate(),
    };
  }

  protected validateSubmitSnapshot(snap: JoinSubmitSnapshot): boolean {
    if (snap.displayName.length === 0 || snap.slug.length === 0) return false;
    if (snap.lookupPrivate && !snap.joinPasscodeRaw.trim()) return false;
    if (this.wantsPrivateFromSnapshot(snap)) {
      const len = snap.createPasscodeRaw.trim().length;
      if (len < PASSCODE_MIN_LENGTH) {
        this.error.set(PASSCODE_TOO_SHORT);
        return false;
      }
      if (len > PASSCODE_MAX_LENGTH) {
        this.error.set(PASSCODE_TOO_LONG);
        return false;
      }
    }
    return true;
  }

  private wantsPrivateFromSnapshot(snap: JoinSubmitSnapshot): boolean {
    return snap.mode === 'create' && snap.loggedIn && snap.makePrivate;
  }

  protected canJoin(): boolean {
    if (this.checking()) return false;
    if (this.isPrivate() && !this.passcode().trim()) return false;
    if (this.wantsPrivateRoom()) {
      const len = this.createPasscode().trim().length;
      if (len < PASSCODE_MIN_LENGTH || len > PASSCODE_MAX_LENGTH) return false;
    }
    return this.name().trim().length > 0 && this.slug(this.room()).length > 0;
  }

  protected wantsPrivateRoom(): boolean {
    return this.mode === 'create' && this.auth.isLoggedIn() && this.makePrivate();
  }

  protected togglePrivate(checked: boolean): void {
    if (this.busy()) return;
    if (checked && !this.auth.isLoggedIn()) return;
    this.makePrivate.set(checked);
    if (!checked) this.createPasscode.set('');
  }

  /**
   * A signed-in host who chose "create" claims the room for their account, so
   * it shows up under "your rooms" next time. The api counts the host's first
   * room itself (once per account), so this only has to make the request.
   * Re-entering a room the account already owns, or joining as a guest, never
   * creates anything.
   */
  private async claimRoom(
    snap: JoinSubmitSnapshot,
  ): Promise<{ ok: true; ownerPasscode?: string } | { ok: false }> {
    if (snap.mode !== 'create' || !snap.loggedIn) return { ok: true };

    const slug = snap.slug;
    const listReady = await this.awaitSavedRooms(this.savedRoomsWaitMs);
    if (listReady) {
      const alreadyOwned = this.savedRooms().some((r) => r.slug === slug);
      if (alreadyOwned) {
        if (this.wantsPrivateFromSnapshot(snap)) {
          this.error.set(ROOM_ALREADY_EXISTS_MESSAGE);
          return { ok: false };
        }
        return { ok: true };
      }
    }

    const firstSavedRoom = listReady && this.savedRooms().length === 0;
    try {
      const body: {
        slug: string;
        name: string;
        visibility?: 'public' | 'private';
        passcode?: string;
      } = {
        slug,
        name: snap.roomRaw.trim().slice(0, 120) || slug,
      };
      if (this.wantsPrivateFromSnapshot(snap)) {
        body.visibility = 'private';
        body.passcode = normalizePasscodeInput(snap.createPasscodeRaw);
      }
      const created = await firstValueFrom(
        this.http.post<SavedRoom>('/api/rooms', body),
      );
      this.savedRooms.update((rooms) => [created, ...rooms]);
      let ownerPasscode: string | undefined;
      if (created.visibility === 'private' && body.passcode) {
        this.lookup.set({
          slug: created.slug,
          name: created.name,
          visibility: 'private',
        });
        ownerPasscode = body.passcode;
        this.ownerJoinPasscode.set(body.passcode);
      }
      if (firstSavedRoom) this.adtrace.track('first_room_created');
      return { ok: true, ownerPasscode };
    } catch (err) {
      const status = (err as { status?: number }).status;
      if (status === 409) {
        const confirmed =
          listReady ||
          (await this.awaitSavedRooms(this.savedRoomsRecheckMs, true));
        if (confirmed) {
          const ownedNow = this.savedRooms().some((r) => r.slug === slug);
          if (ownedNow) {
            if (this.wantsPrivateFromSnapshot(snap)) {
              this.error.set(ROOM_ALREADY_EXISTS_MESSAGE);
              return { ok: false };
            }
            return { ok: true };
          }
          this.error.set(
            'این نام اتاق قبلاً ثبت شده است. نام دیگری انتخاب کنید.',
          );
          return { ok: false };
        }
        this.error.set(OWNERSHIP_UNCONFIRMED_MESSAGE);
        return { ok: false };
      }
      this.error.set('ذخیرهٔ اتاق انجام نشد. دوباره تلاش کنید.');
      return { ok: false };
    }
  }

  protected async join(): Promise<void> {
    if (!this.canJoin() || this.busy()) return;
    const snap = this.captureSubmitSnapshot();
    if (!this.validateSubmitSnapshot(snap)) return;

    this.passcodeRejected.set(false);
    this.error.set(null);
    this.busy.set(true);
    try {
      const claim = await this.claimRoom(snap);
      if (!claim.ok) return;

      const display = snap.displayName;
      const identity = `${this.slug(display) || 'guest'}-${Math.random()
        .toString(36)
        .slice(2, 7)}`;

      this.router.navigate(['/room', snap.slug], {
        state: {
          identity,
          name: display,
          mic: snap.mic,
          cam: snap.cam,
          passcode: this.passcodeFromSnapshot(snap, claim.ownerPasscode),
        },
      });
    } finally {
      this.busy.set(false);
    }
  }

  private passcodeFromSnapshot(
    snap: JoinSubmitSnapshot,
    ownerPasscode?: string,
  ): string | undefined {
    if (ownerPasscode) return ownerPasscode;
    if (snap.lookupPrivate) {
      const raw = snap.joinPasscodeRaw.trim();
      return raw || undefined;
    }
    return undefined;
  }

  /**
   * Room/identity slug. Persian letters are kept as-is (users name rooms in
   * Persian), Persian/Arabic digits are folded to ASCII, and everything else
   * collapses to a dash.
   */
  private slug(value: string): string {
    return value
      .trim()
      .toLowerCase()
      .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
      .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
      .replace(/‌/g, '') // ZWNJ joins one word — drop it, don't dash it
      .replace(/[^a-z0-9؀-ۿ]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }
}
