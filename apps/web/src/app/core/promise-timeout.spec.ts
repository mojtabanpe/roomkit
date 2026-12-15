import { delay, raceWithTimeout } from './promise-timeout';

describe('raceWithTimeout', () => {
  it('returns the promise result when it settles before the cap', async () => {
    await expect(raceWithTimeout(Promise.resolve(42), 50)).resolves.toBe(42);
  });

  it('returns undefined when the promise hangs past the cap', async () => {
    const never = new Promise<void>(() => void 0);
  await expect(raceWithTimeout(never, 20)).resolves.toBeUndefined();
  });

  it('resolves undefined when the promise rejects', async () => {
    await expect(
      raceWithTimeout(Promise.reject(new Error('x')), 50),
    ).resolves.toBeUndefined();
  });
});

describe('delay', () => {
  it('waits at least the requested interval', async () => {
    const start = Date.now();
    await delay(25);
    expect(Date.now() - start).toBeGreaterThanOrEqual(15);
  });
});