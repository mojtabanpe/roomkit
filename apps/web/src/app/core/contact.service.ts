import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export type ContactTopic = 'demo' | 'sales' | 'support';

export interface ContactRequestInput {
  topic: ContactTopic;
  name: string;
  organization: string;
  contact: string;
  message?: string;
  /** Honeypot; always empty for people. */
  website?: string;
}

@Injectable({ providedIn: 'root' })
export class ContactService {
  private readonly http = inject(HttpClient);

  async submit(input: ContactRequestInput): Promise<void> {
    await firstValueFrom(
      this.http.post<{ ok: true }>('/api/contact', input),
    );
  }
}

/** Mirrors the API check so the form can say what is wrong before sending. */
export function isValidContact(raw: string): boolean {
  const value = raw
    .trim()
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
  if (value.includes('@')) return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);
  return /^\+?\d{8,15}$/.test(value.replace(/[\s\-().]/g, ''));
}
