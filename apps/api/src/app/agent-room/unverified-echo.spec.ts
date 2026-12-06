import { countingPairs, coversText, openPiecesForPerson, openRoomDeadlines, referencesMessage, repeatsText, sharedCoverage } from './unverified-echo';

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

describe('cumulative coverage (re-share guard)', () => {
  // QA 778b29a exact source and its "selections" case.
  const qa = 'کاوش‌گر گزارش نمونه را امروز کنار بایگانی کاغذی برای تمرین گروه ثبت کرد.';
  const selections = qa.split(' ').slice(0, 4).join(' ') + ' … ' + qa.split(' ').slice(-4).join(' ');

  it('QA selections case: first and last words in one message', () => {
    expect(repeatsText(qa, selections)).toBe(false);
    expect(coversText(qa, [selections])).toBe(true);
  });

  it('adds up short pieces in separate messages, in any order', () => {
    const pieces = ['امروز کنار بایگانی کاغذی', 'کاوش‌گر گزارش نمونه', 'تمرین گروه ثبت کرد'];
    expect(coversText(qa, [pieces[0]])).toBe(false);
    expect(coversText(qa, pieces.slice(0, 2))).toBe(true);
    expect(coversText(qa, pieces)).toBe(true);
  });

  it('English pieces and function-word-only pairs', () => {
    const en = 'The staging vault key rotates at ten tonight and the old key stays valid for ten minutes.';
    expect(coversText(en, ['staging vault key rotates', 'old key stays valid'])).toBe(true);
    expect(coversText(en, ['and the', 'for the', 'at the'])).toBe(false);
    expect(sharedCoverage(en, ['and the old']).covered).toBeLessThan(3);
  });

  it.each([
    ['same template, other task', 'فقط تست: آزمون فراموشی رمز را در دو مرورگر اجرا و شواهد نتیجه را ثبت کنید.', 'فقط تست: سناریوی خرید با کد تخفیف منقضی را در موبایل اجرا و نتیجه را با شمارهٔ مورد ثبت کنید.'],
    ['unrelated status', qa, 'گزارش وضعیت مستقل: استقرار آزمایشی تمام شد.'],
    ['translation (documented limit)', qa, 'The explorer logged the sample report today beside the paper archive.'],
  ])('does not flag %s', (_name, src, candidate) => {
    expect(coversText(src, [candidate])).toBe(false);
  });

  it('short sources are left to repeatsText', () => {
    expect(coversText('خطای مدل تازه', ['خطای مدل تازه'])).toBe(false);
  });

  it('countingPairs drops function-word-only pairs and normalizes Persian', () => {
    const pairs = countingPairs(['در و با گزارش پايگاه داده را برای تیم', 'and the old key']);
    expect(pairs).toContain('گزارش پایگاه');
    expect(pairs).toContain('پایگاه داده');
    expect(pairs).toContain('the old');
    expect(pairs).toContain('old key');
    expect(pairs).not.toContain('در و');
    expect(pairs).not.toContain('و با');
    expect(pairs).not.toContain('and the');
  });
});

describe('open-channel exit deadlines (re-share piece window)', () => {
  const since = 1_000_000;

  it('excludes open messages posted after the person left the channel', () => {
    const leftAt = since + 10_000;
    const deadlines = openRoomDeadlines([], [{ roomId: 'r1', leftAt }], since);
    const openByRoom = new Map([
      ['r1', [
        { id: 'before', at: leftAt - 1000 },
        { id: 'exact', at: leftAt },
        { id: 'after', at: leftAt + 1000 },
      ]],
    ]);
    const pieces = openPiecesForPerson(deadlines, openByRoom).map(({ id }) => id);
    expect(pieces).toEqual(['before', 'exact']);
  });

  it('uses latestExitAt across multiple exits and ignores exits older than the window', () => {
    const deadlines = openRoomDeadlines(
      [],
      [
        { roomId: 'r1', leftAt: since + 5_000 },
        { roomId: 'r1', leftAt: since + 20_000 },
        { roomId: 'r-old', leftAt: since - 1 },
      ],
      since,
    );
    expect(deadlines.get('r1')).toBe(since + 20_000);
    expect(deadlines.has('r-old')).toBe(false);
  });

  it('current membership overrides earlier exits (covers messages after rejoin)', () => {
    const leftAt = since + 10_000;
    const deadlines = openRoomDeadlines(['r1'], [{ roomId: 'r1', leftAt }], since);
    const openByRoom = new Map([
      ['r1', [
        { id: 'before', at: leftAt - 1000 },
        { id: 'after', at: leftAt + 5000 },
      ]],
    ]);
    const pieces = openPiecesForPerson(deadlines, openByRoom).map(({ id }) => id);
    expect(pieces).toEqual(['before', 'after']);
  });
});
