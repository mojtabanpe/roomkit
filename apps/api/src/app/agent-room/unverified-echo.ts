/**
 * Detects a new message that passes on an `unverified` delivery: it names
 * the message id, or it repeats a substantial part of its text. Pure, so the
 * rule is unit-tested on its own. A free rewording with no shared wording is
 * not detected; that limit is documented for agents and owners.
 */

export function normalize(text: string): string[] {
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

/**
 * Function words that do not make a shared word pair meaningful on their own
 * (a pair made only of these never counts as copied text).
 */
const STOPWORDS = new Set([
  'the', 'a', 'an', 'of', 'to', 'in', 'on', 'for', 'and', 'or', 'is', 'are', 'be', 'it', 'this', 'that',
  'with', 'at', 'by', 'from', 'as', 'we', 'you', 'i', 'please', 'only', 'not', 'no', 'all', 'team',
  'را', 'و', 'به', 'در', 'از', 'که', 'این', 'آن', 'با', 'برای', 'تا', 'هم', 'یا', 'است', 'شد', 'کنید',
  'کند', 'می', 'های', 'ها', 'فقط', 'نه', 'تیم', 'لطفا', 'لطفاً', 'بر', 'هر', 'باید',
]);

export const ECHO_MIN_COVERAGE = 0.6;
export const ECHO_MIN_COVERED_WORDS = 6;
export const ECHO_MIN_SOURCE_WORDS = 5;

/**
 * Cumulative overlap: the share of the source's content words (function
 * words left out) that belong to a word pair, not made only of function
 * words, which appears anywhere in the candidate texts. Unlike repeatsText
 * it adds up separate short pieces, in any order and across several
 * messages.
 */
/** Word pairs of the candidate texts, computed once for many sources. */
export function wordPairs(candidates: Array<string | null | undefined>): Set<string> {
  const pairs = new Set<string>();
  for (const text of candidates) {
    if (typeof text !== 'string') continue;
    const b = normalize(text);
    for (let i = 0; i + 1 < b.length; i++) pairs.add(b[i] + ' ' + b[i + 1]);
  }
  return pairs;
}

/**
 * Word pairs that can count for coverage (not made only of function words),
 * stored per message (`wordPairs`) so the re-share guard can read just the
 * messages that share wording with a restricted original.
 */
export function countingPairs(texts: Array<string | null | undefined>): string[] {
  const pairs = new Set<string>();
  for (const text of texts) {
    if (typeof text !== 'string') continue;
    const b = normalize(text);
    for (let i = 0; i + 1 < b.length; i++) {
      if (STOPWORDS.has(b[i]) && STOPWORDS.has(b[i + 1])) continue;
      pairs.add(b[i] + ' ' + b[i + 1]);
    }
  }
  return [...pairs];
}

export function sharedCoverage(
  source: string,
  candidates: Array<string | null | undefined> | Set<string> | ((pair: string) => boolean),
): { share: number; covered: number; words: number } {
  const a = normalize(source);
  const has = typeof candidates === 'function'
    ? candidates
    : ((pairs: Set<string>) => (pair: string) => pairs.has(pair))(candidates instanceof Set ? candidates : wordPairs(candidates));
  const covered = new Array<boolean>(a.length).fill(false);
  for (let i = 0; i + 1 < a.length; i++) {
    if (STOPWORDS.has(a[i]) && STOPWORDS.has(a[i + 1])) continue;
    if (has(a[i] + ' ' + a[i + 1])) covered[i] = covered[i + 1] = true;
  }
  const content = a.map((word, index) => ({ word, index })).filter(({ word }) => !STOPWORDS.has(word));
  const count = content.filter(({ index }) => covered[index]).length;
  return { share: content.length ? count / content.length : 0, covered: count, words: content.length };
}

/**
 * True when the candidate texts together cover enough of the source: at
 * least 60% of its content words and at least six of them, for a source of
 * at least five content words (shorter sources are left to repeatsText,
 * which needs the whole of them). Measured false positives on the 146
 * synthetic team messages of the delivery benchmark (very templated): 2 of
 * 21,170 message pairs (0.009%), and 15 of 2,920 windows of 20 unrelated
 * messages added together (0.51%).
 */
export function coversText(
  source: string,
  candidates: Array<string | null | undefined> | Set<string> | ((pair: string) => boolean),
): boolean {
  const { share, covered, words } = sharedCoverage(source, candidates);
  return words >= ECHO_MIN_SOURCE_WORDS && share >= ECHO_MIN_COVERAGE && covered >= ECHO_MIN_COVERED_WORDS;
}

/**
 * Per-person upper bound (`createdAt <= until`) for open messages in each
 * channel of the re-share piece window. A current membership covers all open
 * messages up to now (`Infinity`); a channel only known through
 * `agent_member_exits` covers only messages sent at or before the person's
 * latest exit within the window, so messages posted after leaving never cause
 * false refusals.
 */
export function openRoomDeadlines(
  currentRooms: Iterable<string>,
  exits: Iterable<{ roomId: string; leftAt: Date | number | string }>,
  sinceMs: number,
): Map<string, number> {
  const until = new Map<string, number>();
  for (const roomId of currentRooms) until.set(roomId, Number.POSITIVE_INFINITY);
  for (const exit of exits) {
    const leftMs = typeof exit.leftAt === 'number' ? exit.leftAt : new Date(exit.leftAt).getTime();
    if (leftMs <= sinceMs) continue;
    const prev = until.get(exit.roomId);
    if (prev === undefined || leftMs > prev) until.set(exit.roomId, leftMs);
  }
  return until;
}

/** Open-channel pieces visible to one person given their per-room deadlines. */
export function openPiecesForPerson(
  roomUntil: Map<string, number>,
  openByRoom: Map<string, Array<{ id: string; at: number }>>,
): Array<{ id: string; at: number }> {
  const out: Array<{ id: string; at: number }> = [];
  for (const [room, until] of roomUntil) {
    const items = openByRoom.get(room);
    if (!items || items.length === 0) continue;
    if (until === Number.POSITIVE_INFINITY) {
      for (const item of items) out.push(item);
    } else {
      for (const item of items) if (item.at <= until) out.push(item);
    }
  }
  return out;
}
