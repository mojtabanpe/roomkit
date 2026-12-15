import { ForbiddenException, HttpException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { PasscodeGuardService } from './passcode-guard.service';
import {
  PASSCODE_FAIL_LIMIT,
  PASSCODE_FAIL_WINDOW_MS,
} from './passcode-policy';

describe('PasscodeGuardService', () => {
  const hash = bcrypt.hashSync('4821', 4);

  it('ignores public first-party rooms', async () => {
    const guard = new PasscodeGuardService();
    await expect(
      guard.assertFirstPartyJoin('fp:a', 'public', null, undefined, '1.2.3.4'),
    ).resolves.toBeUndefined();
  });

  it('rejects private first-party rooms without a stored hash', async () => {
    const guard = new PasscodeGuardService();
    await expect(
      guard.assertFirstPartyJoin(
        'fp:a',
        'private',
        null,
        '4821',
        '1.2.3.4',
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('matches passcodes hashed untrimmed as the API stores them', async () => {
    const spaced = ' 4821';
    const spacedHash = bcrypt.hashSync(spaced, 4);
    const guard = new PasscodeGuardService();
    await expect(
      guard.assertFirstPartyJoin(
        'fp:spaced',
        'private',
        spacedHash,
        spaced,
        '1.2.3.4',
      ),
    ).resolves.toBeUndefined();
    await expect(
      guard.assertFirstPartyJoin(
        'fp:spaced',
        'private',
        spacedHash,
        '4821',
        '1.2.3.4',
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('does not count empty passcode as a failed guess', async () => {
    const guard = new PasscodeGuardService();
    const scope = 'fp:class-1';
    const ip = '198.51.100.10';
    for (let i = 0; i < PASSCODE_FAIL_LIMIT; i++) {
      await expect(
        guard.assertFirstPartyJoin(scope, 'private', hash, '', ip),
      ).rejects.toBeInstanceOf(ForbiddenException);
    }
    await expect(
      guard.assertFirstPartyJoin(scope, 'private', hash, '4821', ip),
    ).resolves.toBeUndefined();
  });

  it('allows a correct passcode and clears failures', async () => {
    const guard = new PasscodeGuardService();
    const scope = 'fp:class-1';
    const ip = '198.51.100.10';
    for (let i = 0; i < PASSCODE_FAIL_LIMIT - 1; i++) {
      await expect(
        guard.assertFirstPartyJoin(scope, 'private', hash, '0000', ip),
      ).rejects.toBeInstanceOf(ForbiddenException);
    }
    await expect(
      guard.assertFirstPartyJoin(scope, 'private', hash, '4821', ip),
    ).resolves.toBeUndefined();
    await expect(
      guard.assertFirstPartyJoin(scope, 'private', hash, '0000', ip),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rate-limits only the failing IP, not another client', async () => {
    const guard = new PasscodeGuardService();
    const scope = 'tn:school:math';
    const now = Date.now();
    for (let i = 0; i < PASSCODE_FAIL_LIMIT; i++) {
      await expect(
        guard.assertTenantJoinKey(scope, hash, 'bad', '10.0.0.1', now),
      ).rejects.toBeInstanceOf(
        i === PASSCODE_FAIL_LIMIT - 1 ? HttpException : ForbiddenException,
      );
    }
    await expect(
      guard.assertTenantJoinKey(scope, hash, 'bad', '10.0.0.2', now),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      guard.assertTenantJoinKey(scope, hash, '4821', '10.0.0.2', now),
    ).resolves.toBeUndefined();
  });

  it('requires tenant join keys even when visibility is public', async () => {
    const guard = new PasscodeGuardService();
    await expect(
      guard.assertTenantJoinKey('tn:t:r', hash, undefined, '9.9.9.9'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      guard.assertTenantJoinKey('tn:t:r', hash, '4821', '9.9.9.9'),
    ).resolves.toBeUndefined();
  });

  it('drops the failure window after ten minutes', async () => {
    const guard = new PasscodeGuardService();
    const scope = 'fp:x';
    const ip = '203.0.113.5';
    const start = 1_000_000;
    for (let i = 0; i < PASSCODE_FAIL_LIMIT; i++) {
      await expect(
        guard.assertFirstPartyJoin(scope, 'private', hash, 'nope', ip, start + i),
      ).rejects.toBeInstanceOf(
        i === PASSCODE_FAIL_LIMIT - 1 ? HttpException : ForbiddenException,
      );
    }
    await expect(
      guard.assertFirstPartyJoin(
        scope,
        'private',
        hash,
        '4821',
        ip,
        start + PASSCODE_FAIL_WINDOW_MS + 1,
      ),
    ).resolves.toBeUndefined();
  });

  it('accepts Persian digits when the hash was set with Latin digits', async () => {
    const guard = new PasscodeGuardService();
    await expect(
      guard.assertFirstPartyJoin(
        'fp:fa-digits',
        'private',
        hash,
        '۴۸۲۱',
        '198.51.100.11',
      ),
    ).resolves.toBeUndefined();
  });

  it('treats a Persian miss and its Latin form as one failed guess', async () => {
    const guard = new PasscodeGuardService();
    const scope = 'fp:fa-miss';
    const ip = '198.51.100.12';
    for (let i = 0; i < PASSCODE_FAIL_LIMIT - 1; i++) {
      await expect(
        guard.assertFirstPartyJoin(scope, 'private', hash, '۰۰۰۰', ip),
      ).rejects.toBeInstanceOf(ForbiddenException);
    }
    await expect(
      guard.assertFirstPartyJoin(scope, 'private', hash, '4821', ip),
    ).resolves.toBeUndefined();
  });

  it('serializes concurrent wrong guesses so the cap cannot be bypassed', async () => {
    const guard = new PasscodeGuardService();
    const scope = 'fp:race';
    const ip = '198.18.0.1';
    const now = 5_000_000;
    const attempts = Array.from({ length: PASSCODE_FAIL_LIMIT + 5 }, () =>
      guard
        .assertFirstPartyJoin(scope, 'private', hash, 'wrong', ip, now)
        .catch((error) => error),
    );
    const results = await Promise.all(attempts);
    const rateLimited = results.filter((e) => e instanceof HttpException).length;
  expect(rateLimited).toBeGreaterThan(0);
    await expect(
      guard.assertFirstPartyJoin(scope, 'private', hash, '4821', ip, now),
    ).rejects.toBeInstanceOf(HttpException);
  });
});