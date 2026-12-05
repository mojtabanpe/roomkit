import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  combine,
  cueVeto,
  detectScope,
  Outcome,
  QWEN_SCHEMA,
  qwenMessages,
  readMiniLmVerdict,
  readQwenVerdicts,
  ScopeInfo,
  Verdict,
} from './delivery-vote';

interface Candidate {
  id: string;
  role: string;
}

export interface DeliveryDecision {
  /** Every member that receives the message (normal and unverified). */
  recipients: string[];
  /** Subset of recipients whose delivery is tagged `unverified`. */
  unverified: string[];
}

/** Operational reason codes only; message text is never logged. */
type VoteLog = {
  minilm: Verdict;
  qwen: Verdict;
  qwenStatus: 'ok' | 'timeout' | 'error' | 'skipped';
  veto: string | null;
  withheld: number;
  unverified: number;
};

const DEFAULT_MINILM_URL = 'http://127.0.0.1:11543/classify';
const DEFAULT_QWEN_URL = 'http://127.0.0.1:11542/v1/chat/completions';

/**
 * Server-side two-model delivery vote (MiniLM + Qwen2.5 3B, both local).
 * Only messages with an exclusive role heading reach the models; mentions,
 * broadcasts and unscoped messages are delivered without waiting. Both models
 * run in parallel with their own time limit. A recipient is withheld only
 * when both say "withhold" and no deterministic cue objects; disagreement,
 * "unsure", errors and timeouts deliver with the `unverified` tag.
 */
@Injectable()
export class MessageDeliveryService implements OnModuleInit {
  private readonly logger = new Logger(MessageDeliveryService.name);

  constructor(private readonly config: ConfigService) {}

  get enabled(): boolean {
    return this.config.get('AGENT_ROOM_DELIVERY_FILTER') === 'true';
  }

  private get qwenTimeoutMs(): number {
    const raw = Number.parseInt(this.config.get<string>('AGENT_ROOM_DELIVERY_QWEN_TIMEOUT_MS') ?? '', 10);
    return Number.isFinite(raw) && raw >= 500 && raw <= 60_000 ? raw : 12_000;
  }

  private get minilmTimeoutMs(): number {
    const raw = Number.parseInt(this.config.get<string>('AGENT_ROOM_DELIVERY_MINILM_TIMEOUT_MS') ?? '', 10);
    return Number.isFinite(raw) && raw >= 200 && raw <= 10_000 ? raw : 1500;
  }

  onModuleInit(): void {
    if (!this.enabled) return;
    // Caches the shared prompt prefix so the first real vote is not slowed by
    // it. The result is ignored; failures only mean a cold first vote.
    void this.askQwen({ role: 'frontend', content: 'warm-up' }).catch(() => undefined);
  }

  /** Backwards-compatible view: every recipient (normal + unverified). */
  async filter(body: string, addressed: boolean, candidates: Candidate[]) {
    return (await this.decide(body, addressed, candidates)).recipients;
  }

  async decide(body: string, addressed: boolean, candidates: Candidate[]): Promise<DeliveryDecision> {
    const ids = candidates.map(({ id }) => id);
    const everyone = { recipients: ids, unverified: [] };
    if (!this.enabled || ids.length === 0 || addressed) return everyone;

    const scope = detectScope(body, candidates.map(({ role }) => role));
    if (!scope) return everyone;

    const outside = candidates.filter(({ role }) => role !== scope.role);
    if (outside.length === 0) return everyone;
    const otherRoles = [...new Set(outside.map(({ role }) => role))];
    const veto = cueVeto(scope.content);

    let minilm: Verdict = 'unsure';
    let qwen: Record<string, Verdict> = readQwenVerdicts(null, otherRoles);
    let qwenStatus: VoteLog['qwenStatus'] = 'skipped';
    if (body.length <= 4000 && ids.length <= 30) {
      const [m, q] = await Promise.all([
        this.askMiniLm(scope),
        this.askQwen(scope).then(
          (payload) => ({ payload, status: 'ok' as const }),
          (error: unknown) => ({
            payload: null,
            status: (error as Error)?.name === 'TimeoutError' ? ('timeout' as const) : ('error' as const),
          }),
        ),
      ]);
      minilm = m;
      qwen = readQwenVerdicts(q.payload, otherRoles);
      qwenStatus = q.status;
    }

    const outcomes = new Map<string, Outcome>();
    for (const candidate of outside) {
      outcomes.set(candidate.id, combine(minilm, qwen[candidate.role] ?? 'unsure', veto));
    }
    const recipients = candidates
      .filter(({ id }) => outcomes.get(id) !== 'withhold')
      .map(({ id }) => id);
    const unverified = candidates
      .filter(({ id }) => outcomes.get(id) === 'unverified')
      .map(({ id }) => id);

    const log: VoteLog = {
      minilm,
      qwen: Object.values(qwen)[0] ?? 'unsure',
      qwenStatus,
      veto,
      withheld: ids.length - recipients.length,
      unverified: unverified.length,
    };
    this.logger.log(`Delivery vote ${JSON.stringify(log)}`);
    return { recipients, unverified };
  }

  private loopbackUrl(raw: string | undefined, fallback: string): URL | null {
    try {
      const url = new URL(raw || fallback);
      if (
        !['http:', 'https:'].includes(url.protocol) ||
        !['127.0.0.1', '[::1]'].includes(url.hostname) ||
        url.username || url.password || url.search || url.hash
      ) {
        return null;
      }
      return url;
    } catch {
      return null;
    }
  }

  private async askMiniLm(scope: ScopeInfo): Promise<Verdict> {
    const url = this.loopbackUrl(this.config.get('AGENT_ROOM_DELIVERY_MINILM_URL'), DEFAULT_MINILM_URL);
    if (!url) {
      this.logger.warn('Delivery vote: MiniLM endpoint must be loopback');
      return 'unsure';
    }
    try {
      const response = await fetch(url, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(this.minilmTimeoutMs),
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ scope: scope.role, text: scope.content }),
      });
      if (!response.ok) return 'unsure';
      return readMiniLmVerdict(await response.json());
    } catch {
      return 'unsure';
    }
  }

  private async askQwen(scope: ScopeInfo): Promise<unknown> {
    const url = this.loopbackUrl(this.config.get('AGENT_ROOM_DELIVERY_QWEN_URL'), DEFAULT_QWEN_URL);
    if (!url) throw new Error('Qwen endpoint must be loopback');
    const response = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(this.qwenTimeoutMs),
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: this.config.get('AGENT_ROOM_DELIVERY_QWEN_MODEL') || 'qwen2.5-3b',
        temperature: 0,
        seed: 7,
        max_tokens: 16,
        response_format: {
          type: 'json_schema',
          json_schema: { name: 'delivery', strict: true, schema: QWEN_SCHEMA },
        },
        messages: qwenMessages(scope),
      }),
    });
    if (!response.ok) throw new Error(`Qwen HTTP ${response.status}`);
    return response.json();
  }
}
