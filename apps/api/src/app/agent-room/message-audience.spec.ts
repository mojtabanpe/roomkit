import { BadRequestException } from '@nestjs/common';
import { audienceAllows, audienceKey, normaliseAudience, personAllows, personAudience, resolveAudience } from './message-audience';

const roles = ['lead', 'Backend', 'frontend', 'qa'];

describe('structured audience', () => {
  it('normalises roles: case, Persian aliases, duplicates', () => {
    expect(resolveAudience({ only: ['BACKEND', 'بک‌اند', 'qa'] }, roles)).toEqual({ only: ['backend', 'qa'] });
    expect(resolveAudience({ exclude: ['فرانت‌اند'] }, roles)).toEqual({ exclude: ['frontend'] });
    expect(resolveAudience({ only: ['qa'], exclude: ['backend'] }, roles)).toEqual({ only: ['qa'], exclude: ['backend'] });
    expect(resolveAudience(undefined, roles)).toBeNull();
  });

  it.each([
    ['unknown role', { only: ['designer'] }, /designer/],
    ['role of another channel', { exclude: ['pm'] }, /pm/],
    ['empty only', { only: [] }, /only خالی/],
    ['nothing selected', {}, /audience خالی/],
    ['empty both', { only: undefined, exclude: [] }, /audience خالی/],
    ['contradiction', { only: ['backend', 'qa'], exclude: ['qa'] }, /متناقض/],
    ['contradiction through an alias', { only: ['تست'], exclude: ['qa'] }, /متناقض/],
  ])('%s -> 400 with a clear reason', (_name, input, reason) => {
    let error: unknown;
    try {
      resolveAudience(input as never, roles);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).message).toMatch(reason);
  });

  it('only keeps listed roles; exclude removes listed roles', () => {
    expect(audienceAllows({ only: ['qa'] }, 'qa')).toBe(true);
    expect(audienceAllows({ only: ['qa'] }, 'backend')).toBe(false);
    expect(audienceAllows({ exclude: ['backend'] }, 'Backend')).toBe(false);
    expect(audienceAllows({ exclude: ['backend'] }, 'frontend')).toBe(true);
    expect(audienceAllows(null, 'backend')).toBe(true);
  });

  it('QA P06 with the field set: the backend role is never allowed', () => {
    // "QA only, not for backend: rerun the two-step sign-in scenario on Safari."
    for (const input of [{ only: ['qa'] }, { exclude: ['backend'] }, { only: ['qa'], exclude: ['backend'] }]) {
      const audience = resolveAudience(input, roles);
      expect(audienceAllows(audience, 'backend')).toBe(false);
      expect(audienceAllows(audience, 'qa')).toBe(true);
    }
  });

  it('replay key is order-insensitive and alias-insensitive', () => {
    expect(audienceKey(normaliseAudience({ only: ['qa', 'بک‌اند'] }))).toBe(audienceKey({ only: ['backend', 'qa'] }));
    expect(audienceKey(normaliseAudience({ only: ['qa'] }))).not.toBe(audienceKey({ exclude: ['qa'] }));
    expect(audienceKey(normaliseAudience(undefined))).toBe(audienceKey(null));
  });

  it('a person with several roles: any excluded role removes them; with only, one listed role is enough', () => {
    expect(personAllows({ exclude: ['qa'] }, ['backend', 'qa'])).toBe(false);
    expect(personAllows({ exclude: ['frontend'] }, ['backend', 'qa'])).toBe(true);
    expect(personAllows({ only: ['qa'] }, ['backend', 'qa'])).toBe(true);
    expect(personAllows({ only: ['frontend'] }, ['backend', 'qa'])).toBe(false);
    expect(personAllows({ only: ['qa'], exclude: ['backend'] }, ['backend', 'qa'])).toBe(false);
    const members = [
      { id: 'b1', teamRole: 'backend', personUserId: 'u-b', personName: 'بتا' },
      { id: 'b2', teamRole: 'qa', personUserId: 'u-b', personName: 'بتا' },
      { id: 'f1', teamRole: 'frontend', personUserId: null, personName: 'گاما' },
      { id: 'f2', teamRole: 'QA', personUserId: null, personName: 'گاما ' },
    ];
    const allows = personAudience({ exclude: ['qa'] }, members);
    expect(members.filter(allows).map(({ id }) => id)).toEqual([]);
    const onlyBackend = personAudience({ only: ['backend'] }, members);
    expect(members.filter(onlyBackend).map(({ id }) => id)).toEqual(['b1', 'b2']);
  });
});
