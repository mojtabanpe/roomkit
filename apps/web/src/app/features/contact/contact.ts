import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  HlmAlertImports,
  HlmButton,
  HlmCardImports,
  HlmInput,
  HlmLabel,
  HlmSpinner,
} from '@org/ui';
import {
  ContactService,
  ContactTopic,
  isValidContact,
} from '../../core/contact.service';
import { PublicShell } from '../../shared/public-shell';

const TOPICS: { value: ContactTopic; label: string }[] = [
  { value: 'demo', label: 'درخواست دمو' },
  { value: 'sales', label: 'خرید و پلن سازمانی' },
  { value: 'support', label: 'پشتیبانی فنی' },
];

@Component({
  selector: 'app-contact',
  imports: [
    FormsModule,
    RouterLink,
    PublicShell,
    HlmAlertImports,
    HlmButton,
    HlmCardImports,
    HlmInput,
    HlmLabel,
    HlmSpinner,
  ],
  templateUrl: './contact.html',
  styleUrls: ['../../shared/seo-page.scss', './contact.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Contact {
  private readonly api = inject(ContactService);
  private readonly route = inject(ActivatedRoute);

  protected readonly topics = TOPICS;
  protected readonly topic = signal<ContactTopic>(this.readTopic());
  protected readonly name = signal('');
  protected readonly organization = signal('');
  protected readonly contact = signal('');
  protected readonly message = signal('');
  protected readonly website = signal('');
  protected readonly busy = signal(false);
  protected readonly sent = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly touchedContact = signal(false);

  protected readonly contactInvalid = computed(
    () =>
      this.touchedContact() &&
      this.contact().trim().length > 0 &&
      !isValidContact(this.contact()),
  );

  protected readonly canSubmit = computed(
    () =>
      !this.busy() &&
      this.name().trim().length >= 2 &&
      this.organization().trim().length >= 2 &&
      isValidContact(this.contact()) &&
      this.message().length <= 1000,
  );

  protected async submit(): Promise<void> {
    this.touchedContact.set(true);
    if (!this.canSubmit()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.api.submit({
        topic: this.topic(),
        name: this.name().trim(),
        organization: this.organization().trim(),
        contact: this.contact().trim(),
        message: this.message().trim(),
        website: this.website(),
      });
      this.sent.set(true);
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  protected reset(): void {
    this.sent.set(false);
    this.message.set('');
  }

  private readTopic(): ContactTopic {
    const q = this.route.snapshot.queryParamMap.get('topic');
    return TOPICS.some((t) => t.value === q) ? (q as ContactTopic) : 'demo';
  }
}

function errorMessage(err: unknown): string {
  if (err instanceof HttpErrorResponse) {
    if (err.status === 429 || err.status === 400) {
      const msg = err.error?.message;
      if (typeof msg === 'string') return msg;
      if (Array.isArray(msg) && typeof msg[0] === 'string') return msg[0];
    }
  }
  return 'ارسال درخواست انجام نشد. دوباره امتحان کنید یا به info@roomkit.ir ایمیل بزنید.';
}
