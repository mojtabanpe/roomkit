import { referencesMessage, repeatsText } from './unverified-echo';

const source = 'Backend only: send PostgreSQL report to all teams before the Friday release review';

describe('unverified echo detection', () => {
  it.each([
    ['verbatim quote', `@آلفا پاسخ تازهٔ آزمایشی به این مورد: ${source}`],
    ['six-word run', 'About this: send PostgreSQL report to all teams — done.'],
    ['most trigrams, reordered clauses', 'before the Friday release review: send PostgreSQL report to all teams'],
    ['fa quote with ZWNJ / Arabic letters', 'نقل: فقط بک‌اند گزارش پايگاه داده را براي همهٔ تيم‌ها بفرستيد'],
  ])('detects %s', (_name, candidate) => {
    const base = _name.startsWith('fa') ? 'فقط بک‌اند: گزارش پایگاه داده را برای همهٔ تیم‌ها بفرستید' : source;
    expect(repeatsText(base, candidate)).toBe(true);
  });

  it.each([
    ['unrelated', 'The CSS padding change is merged.'],
    ['few shared words', 'Is the PostgreSQL report ready?'],
    ['free rewording (documented limit)', 'Could you share the database summary with everyone ahead of Friday?'],
  ])('does not flag %s', (_name, candidate) => {
    expect(repeatsText(source, candidate)).toBe(false);
  });

  it('short sources need the whole text', () => {
    expect(repeatsText('خطای مدل', 'گزارش خطای مدل')).toBe(true);
    expect(repeatsText('خطای مدل', 'مدل خطا ندارد')).toBe(false);
  });

  it('finds a message id in any text, case-insensitively', () => {
    const id = '5cca3134-2230-46fc-9fef-2db9d027b2ff';
    expect(referencesMessage(id, ['see ' + id.toUpperCase()])).toBe(true);
    expect(referencesMessage(id, [null, 'nothing'])).toBe(false);
  });
});
