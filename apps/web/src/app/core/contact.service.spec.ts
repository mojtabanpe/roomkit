import { isValidContact } from './contact.service';

describe('isValidContact', () => {
  it.each([
    'admin@school.ir',
    ' Info@Roomkit.IR ',
    '09121234567',
    '0912 123 4567',
    '+98-912-123-4567',
    '۰۹۱۲۱۲۳۴۵۶۷',
    '021-12345678',
  ])('accepts %s', (v) => expect(isValidContact(v)).toBe(true));

  it.each(['', 'abc', 'a@b', '12345', 'name@school', '+98 abc 1234'])(
    'rejects %p',
    (v) => expect(isValidContact(v)).toBe(false),
  );
});
