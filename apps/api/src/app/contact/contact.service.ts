import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash } from 'node:crypto';
import { Repository } from 'typeorm';
import {
  ContactChannel,
  ContactRequest,
} from '../database/entities/contact-request.entity';
import { CreateContactRequestDto } from './contact.dto';

const PER_IP_LIMIT = 5;
const PER_IP_WINDOW_MS = 10 * 60 * 1000;
const GLOBAL_LIMIT = 200;
const GLOBAL_WINDOW_MS = 60 * 60 * 1000;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
/** Iranian mobile/landline or an international number, after normalising. */
const PHONE = /^(?:\+?\d{8,15})$/;

/** Persian (۰-۹) and Arabic-Indic (٠-٩) digits to Latin. */
export function toLatinDigits(value: string): string {
  return value
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
}

export function normalizeContact(
  raw: string,
): { contact: string; channel: ContactChannel } | null {
  const value = toLatinDigits(raw.trim());
  if (value.includes('@')) {
    const email = value.toLowerCase();
    return EMAIL.test(email) && email.length <= 160
      ? { contact: email, channel: 'email' }
      : null;
  }
  const phone = value.replace(/[\s\-().]/g, '');
  return PHONE.test(phone) ? { contact: phone, channel: 'phone' } : null;
}

export interface ContactSubmitResult {
  ok: true;
}

/**
 * Stores leads from the public contact form. Abuse control is deliberately
 * simple and in-process (one API container): a per-IP and a global sliding
 * window, plus a honeypot field that silently drops naive bots.
 */
@Injectable()
export class ContactService {
  private readonly logger = new Logger(ContactService.name);
  private readonly hits = new Map<string, number[]>();
  private globalHits: number[] = [];

  constructor(
    @InjectRepository(ContactRequest)
    private readonly requests: Repository<ContactRequest>,
  ) {}

  async submit(
    dto: CreateContactRequestDto,
    ip: string | undefined,
    now = Date.now(),
  ): Promise<ContactSubmitResult> {
    if (dto.website) {
      // Pretend success so the bot learns nothing.
      return { ok: true };
    }

    const normalized = normalizeContact(dto.contact);
    if (!normalized) {
      throw new BadRequestException(
        'ایمیل یا شمارهٔ تماس معتبر نیست. مثلاً name@school.ir یا ۰۹۱۲۱۲۳۴۵۶۷',
      );
    }

    const ipHash = ip ? createHash('sha256').update(ip).digest('hex') : null;
    this.enforceLimits(ipHash ?? 'unknown', now);

    await this.requests.save(
      this.requests.create({
        topic: dto.topic ?? 'demo',
        name: dto.name,
        organization: dto.organization,
        contact: normalized.contact,
        contactChannel: normalized.channel,
        message: dto.message ?? '',
        ipHash,
      }),
    );
    this.logger.log(`New contact request (${dto.topic ?? 'demo'})`);
    return { ok: true };
  }

  list(limit = 100): Promise<ContactRequest[]> {
    return this.requests.find({
      order: { createdAt: 'DESC' },
      take: Math.min(Math.max(limit, 1), 500),
    });
  }

  async markHandled(id: string): Promise<{ ok: true }> {
    await this.requests.update({ id }, { status: 'handled' });
    return { ok: true };
  }

  private enforceLimits(key: string, now: number): void {
    this.globalHits = this.globalHits.filter((t) => now - t < GLOBAL_WINDOW_MS);
    const mine = (this.hits.get(key) ?? []).filter(
      (t) => now - t < PER_IP_WINDOW_MS,
    );
    if (mine.length >= PER_IP_LIMIT || this.globalHits.length >= GLOBAL_LIMIT) {
      this.hits.set(key, mine);
      throw new HttpException(
        'تعداد درخواست‌ها زیاد است. چند دقیقهٔ دیگر دوباره امتحان کنید یا به info@roomkit.ir ایمیل بزنید.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    mine.push(now);
    this.hits.set(key, mine);
    this.globalHits.push(now);
    if (this.hits.size > 10_000) this.prune(now);
  }

  private prune(now: number): void {
    for (const [key, times] of this.hits) {
      if (times.every((t) => now - t >= PER_IP_WINDOW_MS))
        this.hits.delete(key);
    }
  }
}
