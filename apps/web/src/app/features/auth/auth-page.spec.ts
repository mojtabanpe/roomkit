import { isSafeNextPath } from './auth-page';

describe('isSafeNextPath', () => {
  it.each([
    ['/agent-rooms'],
    ['/agent-rooms/channels/abc-123'],
    ['/profile?tab=rooms'],
  ])('accepts safe relative path: %s', (value) => {
    expect(isSafeNextPath(value)).toBe(true);
  });

  it.each([
    ['https://evil.com'],
    ['//evil.com'],
    ['/\\evil.com'],
    ['javascript:alert(1)'],
    [''],
    [null],
  ])('rejects unsafe redirect target: %s', (value) => {
    expect(isSafeNextPath(value)).toBe(false);
  });
});
