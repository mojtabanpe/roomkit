import { ForbiddenException, HttpException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { PasscodeGuardService } from './passcode-guard.service';
import {
  PASSCODE_FAIL_LIMIT,
  PASSCODE_FAIL_WINDOW_MS,
} from './passcode-policy';

describe('PasscodeGuardService', () => {
  const hash = bcrypt.hashSync('4821', 4);

  it('ignores public rooms', async () => {
    const guard = new PasscodeGuardService();
    await expect(
      guard.assertCanJoin('room:a', 'public', null, undefined, '1.2.3.4'),
    ).resolves.toBeUndefined();
  });

  it('allows a correct passcode and clears failures', async () => {
    const guard = new PasscodeGuardService();
    const scope = 'room:class-1';
    const ip = '198.51.100.10';
    for (let i = 0; i < PASSCODE_FAIL_LIMIT - 1; i++) {
      await expect(
        guard.assertCanJoin(scope, 'private', hash, '0000', ip),
      ).rejects.toBeInstanceOf(ForbiddenException);
    }
    await expect(
      guard.assertCanJoin(scope, 'private', hash, '4821', ip),
    ).resolves.toBeUndefined();
    await expect(
      guard.assertCanJoin(scope, 'private', hash, '0000', ip),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rate-limits only the failing IP, not another client', async () => {
    const guard = new PasscodeGuardService();
    const scope = 'tn:school:math';
    const now = Date.now();
    for (let i = 0; i < PASSCODE_FAIL_LIMIT; i++) {
      await expect(
        guard.assertCanJoin(scope, 'private', hash, 'bad', '10.0.0.1', now),
      ).rejects.toBeInstanceOf(
        i === PASSCODE_FAIL_LIMIT - 1 ? HttpException : ForbiddenException,
      );
    }
    await expect(
      guard.assertCanJoin(scope, 'private', hash, 'bad', '10.0.0.2', now),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      guard.assertCanJoin(scope, 'private', hash, '4821', '10.0.0.2', now),
    ).resolves.toBeUndefined();
  });

  it('drops the failure window after ten minutes', async () => {
    const guard = new PasscodeGuardService();
    const scope = 'room:x';
    const ip = '203.0.113.5';
    const start = 1_000_000;
    for (let i = 0; i < PASSCODE_FAIL_LIMIT; i++) {
      await expect(
        guard.assertCanJoin(scope, 'private', hash, 'nope', ip, start + i),
      ).rejects.toBeInstanceOf(
        i === PASSCODE_FAIL_LIMIT - 1 ? HttpException : ForbiddenException,
      );
    }
    await expect(
      guard.assertCanJoin(
        scope,
        'private',
        hash,
        '4821',
        ip,
        start + PASSCODE_FAIL_WINDOW_MS + 1,
      ),
    ).resolves.toBeUndefined();
  });
});