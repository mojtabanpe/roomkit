/** Keys that must stay aligned with `adtrace/adtrace-events.json` and Android `AdtraceEventTracker`. */
export const ADTRACE_EVENT_KEYS = [
  'sign_up',
  'tenant_sign_up',
  'first_room_created',
  'purchase_started',
  'purchase',
  'landing_view',
  'cta_create_room',
  'cta_guest_join',
  'register_view',
  'register_submit',
] as const;

export type AdtraceEventKey = (typeof ADTRACE_EVENT_KEYS)[number];

const TOKEN_PATTERN = /^[a-z0-9]{6,32}$/i;

type TokenMap = Partial<Record<AdtraceEventKey, string>>;

/**
 * Default tokens (same as panel app #3186). Keep in sync with repo-root
 * `adtrace/adtrace-events.json`, which the Android build embeds.
 */
export const ADTRACE_EVENT_TOKEN_DEFAULTS: Record<AdtraceEventKey, string> = {
  sign_up: 'cfkk6t',
  tenant_sign_up: 'sm4oh9',
  first_room_created: '65cbzw',
  purchase_started: 'rxueu2',
  purchase: 'd0dv47',
  landing_view: 'o7mb3q',
  cta_create_room: '5he53n',
  cta_guest_join: '9ethpw',
  register_view: 'q7v270',
  register_submit: '8w9ddw',
};

function sanitizeToken(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return TOKEN_PATTERN.test(trimmed) ? trimmed : undefined;
}

/** File defaults from `ADTRACE_EVENT_TOKEN_DEFAULTS` (empty until Ads fills tokens). */
export function defaultAdtraceEventTokens(): TokenMap {
  const out: TokenMap = {};
  for (const key of ADTRACE_EVENT_KEYS) {
    const token = sanitizeToken(ADTRACE_EVENT_TOKEN_DEFAULTS[key]);
    if (token) out[key] = token;
  }
  return out;
}

/**
 * Optional `<meta name="roomkit-adtrace-events" content='{"sign_up":"..."}'>` overrides
 * file defaults for a deployment without rebuilding.
 */
export function resolveAdtraceEventTokens(doc: Document): TokenMap {
  const out = { ...defaultAdtraceEventTokens() };
  const el = doc.querySelector('meta[name="roomkit-adtrace-events"]');
  const raw = el?.getAttribute('content')?.trim();
  if (!raw) return out;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    for (const key of ADTRACE_EVENT_KEYS) {
      const token = sanitizeToken(parsed[key]);
      if (token) out[key] = token;
    }
  } catch {
    // Invalid JSON: keep file defaults only.
  }
  return out;
}

export interface AdtraceRevenue {
  revenue: number;
  currency: string;
}