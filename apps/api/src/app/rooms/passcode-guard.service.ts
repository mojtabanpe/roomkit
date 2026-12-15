import {
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { RoomVisibility } from '../database/entities/room.entity';
import {
  PASSCODE_FAIL_LIMIT,
  PASSCODE_FAIL_WINDOW_MS,
} from './passcode-policy';

const RATE_MESSAGE =
  'تعداد تلاش‌های اشتباه برای رمز این اتاق زیاد شده است. حدود ده دقیقهٔ دیگر دوباره امتحان کنید.';

/**
 * In-process limiter (one API container). Resets on restart; multiple API
 * replicas keep independent counters — abusive traffic is split across instances.
 */
@Injectable()
export class PasscodeGuardService {
  private readonly failures = new Map<string, number[]>();

  /**
   * Guards a *private* saved room. Public and ad-hoc rooms are unchanged.
   * Key is room slug (first-party) or tenant-scoped slug (organizational).
   */
  async assertCanJoin(
    scopeKey: string,
    visibility: RoomVisibility,
    passcodeHash: string | null,
    passcode: string | undefined,
    clientIp: string | undefined,
    now = Date.now(),
  ): Promise<void> {
    if (visibility !== 'private' || !passcodeHash) return;

    const limitKey = `${scopeKey}:${clientIp ?? 'unknown'}`;
    this.throwIfBlocked(limitKey, now);

    const ok =
      !!passcode?.length &&
      (await bcrypt.compare(passcode, passcodeHash));
    if (ok) {
      this.clear(limitKey);
      return;
    }

    this.recordFailure(limitKey, now);
    this.throwIfBlocked(limitKey, now);
    throw new ForbiddenException('رمز اتاق درست نیست.');
  }

  private throwIfBlocked(limitKey: string, now: number): void {
    const times = this.prune(limitKey, now);
    if (times.length >= PASSCODE_FAIL_LIMIT) {
      throw new HttpException(RATE_MESSAGE, HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  private recordFailure(limitKey: string, now: number): void {
    const times = this.prune(limitKey, now);
    times.push(now);
    this.failures.set(limitKey, times);
    if (this.failures.size > 20_000) this.pruneStale(now);
  }

  private clear(limitKey: string): void {
    this.failures.delete(limitKey);
  }

  private prune(limitKey: string, now: number): number[] {
    const times = (this.failures.get(limitKey) ?? []).filter(
      (t) => now - t < PASSCODE_FAIL_WINDOW_MS,
    );
    if (times.length) this.failures.set(limitKey, times);
    else this.failures.delete(limitKey);
    return times;
  }

  private pruneStale(now: number): void {
    for (const [key, times] of this.failures) {
      if (times.every((t) => now - t >= PASSCODE_FAIL_WINDOW_MS)) {
        this.failures.delete(key);
      }
    }
  }
}