import { normalizePasscodeInput, toLatinDigits } from './passcode-digits';

describe('passcode digit normalization', () => {
  it('folds Persian and Arabic digits to Latin', () => {
    expect(toLatinDigits('۴۸۲۱')).toBe('4821');
    expect(toLatinDigits('٠١٢٣')).toBe('0123');
  });

  it('trims and normalizes passcode input on set', () => {
    expect(normalizePasscodeInput('  ۴۸۲۱  ')).toBe('4821');
  });
});