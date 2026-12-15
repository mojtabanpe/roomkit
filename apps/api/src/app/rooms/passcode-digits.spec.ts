import { toLatinDigits } from './passcode-digits';

describe('toLatinDigits', () => {
  it('maps Persian and Arabic digits', () => {
    expect(toLatinDigits('۴۸۲۱')).toBe('4821');
  });
});