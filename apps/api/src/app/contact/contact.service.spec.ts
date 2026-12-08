import { HttpException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ContactRequest } from '../database/entities/contact-request.entity';
import { CreateContactRequestDto } from './contact.dto';
import { ContactService, normalizeContact } from './contact.service';

function makeService() {
  const saved: Partial<ContactRequest>[] = [];
  const repo = {
    create: jest.fn((v: Partial<ContactRequest>) => v),
    save: jest.fn(async (v: Partial<ContactRequest>) => {
      saved.push(v);
      return v;
    }),
    find: jest.fn(async () => saved),
    update: jest.fn(async () => ({ affected: 1 })),
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const service = new ContactService(repo as any);
  return { service, repo, saved };
}

const base = {
  name: 'مریم احمدی',
  organization: 'دبستان نمونه',
  contact: '۰۹۱۲ ۱۲۳ ۴۵۶۷',
  message: 'برای ۱۲ کلاس دمو می‌خواهیم',
};

describe('normalizeContact', () => {
  it('normalises Persian digits and separators in phone numbers', () => {
    expect(normalizeContact('۰۹۱۲-۱۲۳ ۴۵۶۷')).toEqual({
      contact: '09121234567',
      channel: 'phone',
    });
    expect(normalizeContact('+98 (21) 2222 3333')).toEqual({
      contact: '+982122223333',
      channel: 'phone',
    });
  });

  it('lower-cases valid emails and rejects junk', () => {
    expect(normalizeContact(' Admin@School.IR ')).toEqual({
      contact: 'admin@school.ir',
      channel: 'email',
    });
    expect(normalizeContact('not-an-email@')).toBeNull();
    expect(normalizeContact('123')).toBeNull();
    expect(normalizeContact('call me')).toBeNull();
  });
});

describe('CreateContactRequestDto', () => {
  it('trims fields and rejects short names or unknown topics', async () => {
    const ok = plainToInstance(CreateContactRequestDto, {
      ...base,
      name: '  مریم  ',
      topic: 'demo',
    });
    expect(await validate(ok)).toHaveLength(0);
    expect(ok.name).toBe('مریم');

    const bad = plainToInstance(CreateContactRequestDto, {
      ...base,
      name: ' ',
      topic: 'spam',
    });
    const props = (await validate(bad)).map((e) => e.property).sort();
    expect(props).toEqual(['name', 'topic']);
  });
});

describe('ContactService', () => {
  it('stores a normalised lead with a hashed IP, never the raw address', async () => {
    const { service, saved } = makeService();
    await expect(
      service.submit({ ...base, topic: 'demo' }, '1.2.3.4'),
    ).resolves.toEqual({ ok: true });
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      topic: 'demo',
      contact: '09121234567',
      contactChannel: 'phone',
      organization: 'دبستان نمونه',
    });
    expect(saved[0].ipHash).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(saved[0])).not.toContain('1.2.3.4');
  });

  it('defaults topic to demo and message to empty', async () => {
    const { service, saved } = makeService();
    await service.submit(
      { name: 'علی', organization: 'آموزشگاه آرمان', contact: 'a@b.ir' },
      '5.6.7.8',
    );
    expect(saved[0]).toMatchObject({ topic: 'demo', message: '' });
  });

  it('silently drops honeypot submissions', async () => {
    const { service, repo } = makeService();
    await expect(
      service.submit({ ...base, website: 'http://spam' }, '1.2.3.4'),
    ).resolves.toEqual({ ok: true });
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('rejects an invalid contact with 400', async () => {
    const { service, repo } = makeService();
    await expect(
      service.submit({ ...base, contact: 'whatsapp me' }, '1.2.3.4'),
    ).rejects.toMatchObject({ status: 400 });
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('limits each IP to 5 requests per 10 minutes, then recovers', async () => {
    const { service } = makeService();
    const t0 = 1_000_000;
    for (let i = 0; i < 5; i++) {
      await service.submit(base, '9.9.9.9', t0 + i);
    }
    await expect(
      service.submit(base, '9.9.9.9', t0 + 10),
    ).rejects.toBeInstanceOf(HttpException);
    await expect(service.submit(base, '8.8.8.8', t0 + 10)).resolves.toEqual({
      ok: true,
    });
    await expect(
      service.submit(base, '9.9.9.9', t0 + 10 * 60 * 1000 + 5),
    ).resolves.toEqual({ ok: true });
  });

  it('caps total submissions per hour across all IPs', async () => {
    const { service } = makeService();
    for (let i = 0; i < 200; i++) {
      await service.submit(base, `10.0.${Math.floor(i / 5)}.${i % 5}`, i);
    }
    await expect(service.submit(base, '11.1.1.1', 300)).rejects.toMatchObject({
      status: 429,
    });
  });
});
