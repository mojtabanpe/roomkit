/**
 * Detects a new message that passes on an `unverified` delivery: it names
 * the message id, or it repeats a substantial part of its text. Pure, so the
 * rule is unit-tested on its own. A free rewording with no shared wording is
 * not detected; that limit is documented for agents and owners.
 */

function normalize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[‌‏‎]/g, ' ')
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[ًٌٍَُِّْ]/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

function ngrams(tokens: string[], n: number): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i + n <= tokens.length; i++) out.add(tokens.slice(i, i + n).join(' '));
  return out;
}

/** Longest run of consecutive source tokens that also appears in order in the candidate. */
function longestSharedRun(source: string[], candidate: string[]): number {
  let best = 0;
  const previous = new Array<number>(candidate.length + 1).fill(0);
  for (let i = 1; i <= source.length; i++) {
    let diagonal = 0;
    for (let j = 1; j <= candidate.length; j++) {
      const saved = previous[j];
      previous[j] = source[i - 1] === candidate[j - 1] ? diagonal + 1 : 0;
      if (previous[j] > best) best = previous[j];
      diagonal = saved;
    }
  }
  return best;
}

export const ECHO_MIN_RUN = 6;
export const ECHO_MIN_TRIGRAM_SHARE = 0.5;

/**
 * True when `candidate` substantially repeats `source`: a run of at least six
 * consecutive words, half of the source's word trigrams, or (for a source of
 * fewer than six words) the whole source text.
 */
export function repeatsText(source: string, candidate: string): boolean {
  const a = normalize(source);
  const b = normalize(candidate);
  if (a.length === 0 || b.length === 0) return false;
  if (a.length < ECHO_MIN_RUN) {
    return a.length >= 2 && longestSharedRun(a, b) === a.length;
  }
  if (longestSharedRun(a, b) >= ECHO_MIN_RUN) return true;
  const sourceTrigrams = ngrams(a, 3);
  const candidateTrigrams = ngrams(b, 3);
  let shared = 0;
  for (const gram of sourceTrigrams) if (candidateTrigrams.has(gram)) shared++;
  return sourceTrigrams.size > 0 && shared / sourceTrigrams.size >= ECHO_MIN_TRIGRAM_SHARE;
}

export function referencesMessage(id: string, texts: Array<string | null | undefined>): boolean {
  const needle = id.toLowerCase();
  return texts.some((text) => typeof text === 'string' && text.toLowerCase().includes(needle));
}
