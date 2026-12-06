import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  combineForRole,
  cueVeto,
  detectScope,
  miniLmForRole,
  Outcome,
  qwenMessages,
  qwenMode,
  qwenSchema,
  readMiniLmVerdict,
  readQwenVerdicts,
  requestedRoles,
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
  qwen: Record<string, Verdict>;
  qwenStatus: 'ok' | 'timeout' | 'error' | 'skipped';
  structured: boolean;
  veto: string | null;
  withheld: number;
  unverified: number;
};

const DEFAULT_MINILM_URL = 'http://127.0.0.1:11543/classify';
const DEFAULT_QWEN_URL = 'http://127.0.0.1:11542/v1/chat/completions';

/**
 * Server-side two-model delivery vote (MiniLM + Qwen2.5 3B, both local).
 * Only messages with a delivery restriction reach the models: an "only X"
 * heading or phrase, or a role named with an exclusion, restriction, or
 * negation cue. Mentions and unrestricted messages are delivered without
 * waiting. Both models run in parallel with their own time limit; Qwen gives
 * a separate verdict per voted role in one structured call. A recipient is
 * withheld only when both say "withhold" for its role and no deterministic
 * cue objects; disagreement, "unsure", errors and timeouts deliver with the
 * `unverified` tag.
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
    // Both prompt prefixes (single verdict, per-role) are warmed, one after
    // the other, so neither mode pays the cold prefix on its first real vote.
    void this.askQwen(
      { role: 'frontend', content: 'warm-up', excluded: [], mentioned: [], voteRoles: ['backend'] },
    )
      .catch(() => undefined)
      .then(() =>
        this.askQwen({ role: 'frontend', content: 'warm-up', excluded: ['backend'], mentioned: [], voteRoles: ['backend'] }),
      )
      .catch(() => undefined);
  }

  /** Backwards-compatible view: every recipient (normal + unverified). */
  async filter(body: string, addressed: boolean, candidates: Candidate[]) {
    return (await this.decide(body, addressed, candidates)).recipients;
  }

  /**
   * `structured`: the sender chose the audience and the server already
   * removed every role outside it, so `candidates` are only allowed roles.
   * Only a contradiction between the text and that selection is looked for;
   * a contradicting role is delivered tagged `unverified`, never withheld,
   * and a role the server removed is never added back.
   *
   * An explicit contradiction is decided by rules, without a model, with or
   * without mentions or @all, and whether or not the model filter is on:
   * - the text excludes a selected role («فرانت‌اند نبیند», "not for X",
   *   "except X") -> that role is unverified;
   * - the text declares a single scope («فقط بک‌اند», "QA only") and a
   *   selected role is neither that scope nor explicitly asked to act
   *   (requestedRoles: "Frontend should…", «فرانت‌اند لطفاً…»; a bare, past,
   *   declarative or quoted mention does not count) -> unverified.
   * `channelRoles` lets the rules see a scope role that is not a candidate
   * (for example "QA only" sent to frontend). Only a restriction cue with no
   * declared or excluded role still goes to the models (not when addressed).
   */
  async decide(
    body: string,
    addressed: boolean,
    candidates: Candidate[],
    { structured = false, channelRoles = [] }: { structured?: boolean; channelRoles?: string[] } = {},
  ): Promise<DeliveryDecision> {
    const ids = candidates.map(({ id }) => id);
    const everyone = { recipients: ids, unverified: [] };
    if (structured && ids.length > 0) {
      const roles = [...new Set([...channelRoles, ...candidates.map(({ role }) => role)].map((r) => r.trim().toLowerCase()))];
      const scope = detectScope(body, roles);
      if (scope && (scope.role || scope.excluded.length > 0)) {
        // Only an explicit request for that role to act is not a
        // contradiction; a bare, past, declarative or quoted mention is.
        const requested = requestedRoles(body, roles);
        const unverified = candidates
          .filter(({ role }) =>
            scope.excluded.includes(role) ||
            (scope.role !== null && role !== scope.role && !requested.includes(role)))
          .map(({ id }) => id);
        this.logger.log(`Delivery vote ${JSON.stringify({ structured: true, rule: 'explicit', unverified: unverified.length })}`);
        return { recipients: ids, unverified };
      }
    }
    if (!this.enabled || ids.length === 0 || addressed) return everyone;

    const scope = detectScope(body, [...new Set(candidates.map(({ role }) => role))]);
    if (!scope) return everyone;

    const outside = candidates.filter(({ role }) => scope.voteRoles.includes(role));
    if (outside.length === 0) return everyone;
    const otherRoles = [...new Set(outside.map(({ role }) => role))];
    scope.voteRoles = otherRoles;
    const veto = cueVeto(scope.content);

    let minilm: Verdict = 'unsure';
    let qwen: Record<string, Verdict> = readQwenVerdicts(null, otherRoles);
    let qwenStatus: VoteLog['qwenStatus'] = 'skipped';
    if (body.length <= 4000 && ids.length <= 30) {
      const [m, q] = await Promise.all([
        scope.role ? this.askMiniLm(scope) : Promise.resolve<Verdict>('unsure'),
        this.askQwen(scope).then(
          (payload) => ({ payload, status: 'ok' as const }),
          (error: unknown) => ({
            payload: null,
            status: (error as Error)?.name === 'TimeoutError' ? ('timeout' as const) : ('error' as const),
          }),
        ),
      ]);
      minilm = m;
      qwen = readQwenVerdicts(q.payload, otherRoles, qwenMode(scope));
      qwenStatus = q.status;
    }

    const outcomes = new Map<string, Outcome>();
    for (const candidate of outside) {
      const outcome = combineForRole(
        miniLmForRole(minilm, scope, candidate.role),
        qwen[candidate.role] ?? 'unsure',
        veto,
        scope.excluded.includes(candidate.role),
      );
      // With a structured audience the selection decides; a text that
      // contradicts it only tags the delivery for the owner.
      outcomes.set(candidate.id, structured && outcome === 'withhold' ? 'unverified' : outcome);
    }
    const recipients = candidates
      .filter(({ id }) => outcomes.get(id) !== 'withhold')
      .map(({ id }) => id);
    const unverified = candidates
      .filter(({ id }) => outcomes.get(id) === 'unverified')
      .map(({ id }) => id);

    const log: VoteLog = {
      minilm,
      qwen,
      qwenStatus,
      veto,
      structured,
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
        body: JSON.stringify({ scope: scope.role, text: scope.taskText ?? scope.content }),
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
        max_tokens: qwenMode(scope) === 'single' ? 16 : 24 + 14 * scope.voteRoles.length,
        response_format: {
          type: 'json_schema',
          json_schema: { name: 'delivery', strict: true, schema: qwenSchema(scope.voteRoles, qwenMode(scope)) },
        },
        messages: qwenMessages(scope),
      }),
    });
    if (!response.ok) throw new Error(`Qwen HTTP ${response.status}`);
    return response.json();
  }
}
