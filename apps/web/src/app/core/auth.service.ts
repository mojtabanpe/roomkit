import { isPlatformBrowser } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import {
  Injectable,
  PLATFORM_ID,
  computed,
  inject,
  signal,
} from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  readLocalStorage,
  removeLocalStorage,
  writeLocalStorage,
} from './browser-storage';

export interface AuthUser {
  id: string;
  email: string;
  username: string;
  displayName: string;
}

export interface AuthResult {
  token: string;
  user: AuthUser;
}

const TOKEN_KEY = 'roomkit.token';

/**
 * Accounts are optional — guests use the app without ever signing in — so
 * everything here degrades to "no user" rather than blocking.
 */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  /** When storage is blocked, keep the session for this tab only. */
  private memoryToken: string | null = null;

  readonly user = signal<AuthUser | null>(null);
  readonly ready = signal(false);
  readonly isLoggedIn = computed(() => this.user() !== null);

  get token(): string | null {
    if (!this.isBrowser) return null;
    return readLocalStorage(TOKEN_KEY) ?? this.memoryToken;
  }

  /** Restores the session on boot; safe to call when no token is stored. */
  async restore(): Promise<void> {
    if (!this.isBrowser) {
      this.ready.set(true);
      return;
    }
    const token = this.token;
    if (!token) {
      this.ready.set(true);
      return;
    }
    try {
      const user = await firstValueFrom(
        this.http.get<AuthUser>('/api/auth/me'),
      );
      this.user.set(user);
    } catch {
      // Expired or revoked — drop it and carry on as a guest.
      removeLocalStorage(TOKEN_KEY);
      this.memoryToken = null;
      this.user.set(null);
    } finally {
      this.ready.set(true);
    }
  }

  async login(email: string, password: string): Promise<void> {
    const res = await firstValueFrom(
      this.http.post<AuthResult>('/api/auth/login', { email, password }),
    );
    this.apply(res);
  }

  async register(
    email: string,
    username: string | undefined,
    displayName: string,
    password: string,
    tenantKey?: string,
  ): Promise<void> {
    const res = await firstValueFrom(
      this.http.post<AuthResult>('/api/auth/register', {
        email,
        ...(username ? { username } : {}),
        displayName,
        password,
        ...(tenantKey ? { tenantKey } : {}),
      }),
    );
    this.apply(res);
  }

  async updateProfile(displayName: string, username: string): Promise<void> {
    this.user.set(
      await firstValueFrom(
        this.http.patch<AuthUser>('/api/auth/profile', {
          displayName,
          username,
        }),
      ),
    );
  }

  logout(): void {
    if (this.isBrowser) {
      removeLocalStorage(TOKEN_KEY);
      this.memoryToken = null;
    }
    this.user.set(null);
  }

  /** Used by account-creating flows that return the normal auth contract. */
  establishSession(res: AuthResult): void {
    if (this.isBrowser) {
      if (!writeLocalStorage(TOKEN_KEY, res.token)) {
        this.memoryToken = res.token;
      } else {
        this.memoryToken = null;
      }
    }
    this.user.set(res.user);
  }

  private apply(res: AuthResult): void {
    this.establishSession(res);
  }
}
