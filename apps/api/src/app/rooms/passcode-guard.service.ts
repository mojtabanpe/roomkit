import {
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { RoomVisibility } from '../database/entities/room.entity';
import { toLatinDigits } from './passcode-digits';
import {
  PASSCODE_FAIL_LIMIT,
  PASSCODE_FAIL_WINDOW_MS,
} from './passcode-policy';

const RATE_MESSAGE =
  'تعداد تلاش‌های اشتباه برای رمز این اتاق زیاد شده است. حدود ده دقیقهٔ دیگر دوباره امتحان کنید (فقط رمز غلط شمرده می‌شود).';

const PRIVATE_MISCONFIGURED = 'اتاق خصوصی پیکربندی نشده است.';
const WRONG_SECRET = 'رمز اتاق درست نیست.';
const TENANT_KEY_WRONG = 'کلید ورود به روم درست نیست.';

/**
 * In-process limiter (one API container). Resets on restart; multiple API
 * replicas keep independent counters — abusive traffic is split across instances.
 */
@Injectable()
export class PasscodeGuardService {
  private readonly failures = new Map<string, number[]>();
  /** Serializes check+record per limit key so concurrent bcrypt cannot bypass the cap. */
  private readonly locks = new Map<string, Promise<unknown>>();

  /** First-party claimed rooms (`POST /livekit/token`). */
  async assertFirstPartyJoin(
    scopeKey: string,
    visibility: RoomVisibility,
    passcodeHash: string | null,
    passcode: string | undefined,
    clientIp: string | undefined,
    now = Date.now(),
  ): Promise<void> {
    if (visibility !== 'private') return;
    if (!passcodeHash) {
      throw new ForbiddenException(PRIVATE_MISCONFIGURED);
    }
    await this.verifySecret({
      scopeKey,
      passcodeHash,
      secret: passcode,
      clientIp,
      wrongMessage: WRONG_SECRET,
      now,
    });
  }

  /**
   * Tenant rooms for guests / members not assigned to this room: key is always
   * required, regardless of `visibility`.
   */
  async assertTenantJoinKey(
    scopeKey: string,
    passcodeHash: string | null,
    key: string | undefined,
    clientIp: string | undefined,
    now = Date.now(),
  ): Promise<void> {
    if (!passcodeHash) {
      throw new ForbiddenException(TENANT_KEY_WRONG);
    }
    await this.verifySecret({
      scopeKey,
      passcodeHash,
      secret: key,
      clientIp,
      wrongMessage: TENANT_KEY_WRONG,
      now,
    });
  }

  private verifySecret(opts: {
    scopeKey: string;
    passcodeHash: string;
    secret: string | undefined;
    clientIp: string | undefined;
    wrongMessage: string;
    now: number;
  }): Promise<void> {
    const limitKey = `${opts.scopeKey}:${opts.clientIp ?? 'unknown'}`;
    return this.withLock(limitKey, () =>
      this.verifySecretLocked(opts, limitKey),
    );
  }

  private async verifySecretLocked(
    opts: {
      scopeKey: string;
      passcodeHash: string;
      secret: string | undefined;
      wrongMessage: string;
      now: number;
    },
    limitKey: string,
  ): Promise<void> {
    this.throwIfBlocked(limitKey, opts.now);

    if (!opts.secret?.trim()) {
      throw new ForbiddenException(opts.wrongMessage);
    }

    const matched = await this.secretMatches(opts.secret, opts.passcodeHash);
    if (matched) {
      this.clear(limitKey);
      return;
    }

    this.recordFailure(limitKey, opts.now);
    this.throwIfBlocked(limitKey, opts.now);
    throw new ForbiddenException(opts.wrongMessage);
  }

  private async secretMatches(
    secret: string,
    passcodeHash: string,
  ): Promise<boolean> {
    if (await bcrypt.compare(secret, passcodeHash)) return true;
    const latin = toLatinDigits(secret);
    if (latin !== secret && (await bcrypt.compare(latin, passcodeHash))) {
      return true;
    }
    return false;
  }

  private withLock<T>(key: string, work: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(key) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(work);
    this.locks.set(key, next);
    return next.finally(() => {
      if (this.locks.get(key) === next) this.locks.delete(key);
    });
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