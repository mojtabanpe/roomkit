import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

interface Candidate {
  id: string;
  role: string;
}

const ROLE_CUES = {
  backend: 'backend|بک[‌ -]?اند',
  frontend: 'frontend|فرانت[‌ -]?اند',
  qa: 'qa|تست',
  lead: 'lead|تک[‌ -]?لید',
  pm: 'pm|مدیر[‌ -]?محصول',
};

const SCOPES = Object.entries(ROLE_CUES).map(([role, cue]) => ({
  role,
  heading: new RegExp(
    `^(?:فقط (?:تیم )?(?:${cue})|(?:${cue}) only|only (?:${cue}))(?=[:،,.\\s]|$)`,
    'iu',
  ),
  mention: new RegExp(
    `(?:^|[^\\p{L}\\p{N}])(?:${cue})(?=$|[^\\p{L}\\p{N}])`,
    'iu',
  ),
}));

@Injectable()
export class MessageDeliveryService {
  private readonly logger = new Logger(MessageDeliveryService.name);

  constructor(private readonly config: ConfigService) {}

  get enabled(): boolean {
    return this.config.get('AGENT_ROOM_DELIVERY_FILTER') === 'true';
  }

  async filter(body: string, addressed: boolean, candidates: Candidate[]) {
    const ids = candidates.map(({ id }) => id);
    if (!this.enabled || ids.length === 0 || addressed) return ids;
    // A real mention and a broad announcement retain the existing delivery.
    // The local classifier cannot establish a delivery scope on its own.
    const trimmed = body.trim();
    const scope = SCOPES.find(({ heading }) => heading.test(trimmed));
    if (!scope || !candidates.some(({ role }) => role === scope.role))
      return ids;
    const content = trimmed.replace(scope.heading, '');
    if (
      SCOPES.some(
        ({ role, mention }) => role !== scope.role && mention.test(content),
      )
    ) {
      return ids;
    }

    // Avoid a negative decision based on an incomplete message or roster.
    if (body.length > 4000 || ids.length > 30) {
      this.logger.warn('Delivery filter skipped: input limit');
      return ids;
    }

    try {
      const url = new URL(
        this.config.get('AGENT_ROOM_DELIVERY_MINILM_URL') ||
          'http://127.0.0.1:11543/classify',
      );
      if (
        !['http:', 'https:'].includes(url.protocol) ||
        !['127.0.0.1', '[::1]'].includes(url.hostname) ||
        url.username ||
        url.password ||
        url.search ||
        url.hash
      ) {
        this.logger.warn(
          'Delivery filter skipped: model endpoint must be loopback',
        );
        return ids;
      }

      const response = await fetch(url, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(1500),
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ scope: scope.role, text: content }),
      });
      if (!response.ok) {
        this.logger.warn(
          'Delivery filter skipped: classifier rejected request',
        );
        return ids;
      }
      const payload = await response.json();
      if (
        !payload ||
        Object.keys(payload).length !== 1 ||
        !['exclusive', 'unsure'].includes(payload.decision)
      ) {
        this.logger.warn(
          'Delivery filter skipped: invalid classifier response',
        );
        return ids;
      }
      if (payload.decision === 'unsure') return ids;

      const recipients = candidates.filter(({ role }) => role === scope.role);
      if (recipients.length < ids.length) {
        this.logger.debug(
          `Delivery filter withheld ${ids.length - recipients.length} recipient(s)`,
        );
      }
      return recipients.map(({ id }) => id);
    } catch {
      this.logger.warn(
        'Delivery filter skipped: classifier unavailable or response unreadable',
      );
      return ids;
    }
  }
}
