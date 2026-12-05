#!/usr/bin/env node
/**
 * Offline evaluation of the server-side two-model delivery vote.
 *
 * Uses the exact rules the API uses (apps/api/src/app/agent-room/delivery-vote.ts,
 * bundled on the fly with esbuild) against the local MiniLM endpoint
 * (/classify, port 11543) and the local Qwen2.5 3B llama-server
 * (/v1/chat/completions, port 11542).
 *
 *   node tools/agent-delivery-model/benchmark/vote.mjs <file.tsv> [more.tsv] [--json out.json]
 *
 * TSV columns: id, lang, role, kind, expected (keep|withhold), body.
 * Per row, the voted roles are those the API votes on (every role outside an
 * "only X" scope, or the excluded / named roles of a restricting text); each
 * gets its own Qwen verdict from one structured call. Reported:
 *   bothWithheldRequired  keep rows where a recipient was withheld (target 0)
 *   unverified            rows where at least one recipient got `unverified`
 *   coverage              withhold rows where every voted role was withheld
 */
import { build } from 'esbuild';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../..');
const minilmUrl = process.env.MINILM_URL || 'http://127.0.0.1:11543/classify';
const qwenUrl = process.env.QWEN_URL || 'http://127.0.0.1:11542/v1/chat/completions';
const qwenTimeoutMs = Number(process.env.QWEN_TIMEOUT_MS || 15000);

const args = process.argv.slice(2);
const jsonIndex = args.indexOf('--json');
const jsonOut = jsonIndex >= 0 ? args[jsonIndex + 1] : null;
const files = args.filter((arg, index) => arg.endsWith('.tsv') && (jsonIndex < 0 || index !== jsonIndex + 1));

const dir = await mkdtemp(join(tmpdir(), 'roomkit-vote-'));
const bundle = join(dir, 'delivery-vote.mjs');
await build({
  entryPoints: [join(repo, 'apps/api/src/app/agent-room/delivery-vote.ts')],
  outfile: bundle,
  format: 'esm',
  platform: 'node',
  bundle: true,
  logLevel: 'error',
});
const vote = await import(pathToFileURL(bundle).href);
await rm(dir, { recursive: true, force: true });

const ROLES = Object.keys(vote.ROLE_CUES);

async function minilm(scope) {
  try {
    const response = await fetch(minilmUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ scope: scope.role, text: scope.taskText ?? scope.content }),
      signal: AbortSignal.timeout(1500),
    });
    if (!response.ok) return 'unsure';
    return vote.readMiniLmVerdict(await response.json());
  } catch {
    return 'unsure';
  }
}

async function qwen(scope, otherRoles = scope.voteRoles) {
  const started = Date.now();
  try {
    const response = await fetch(qwenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        temperature: 0,
        seed: 7,
        max_tokens: vote.qwenMode(scope) === 'single' ? 16 : 24 + 14 * otherRoles.length,
        response_format: {
          type: 'json_schema',
          json_schema: { name: 'delivery', strict: true, schema: vote.qwenSchema(otherRoles, vote.qwenMode(scope)) },
        },
        messages: vote.qwenMessages(scope, otherRoles),
      }),
      signal: AbortSignal.timeout(qwenTimeoutMs),
    });
    const verdicts = response.ok
      ? vote.readQwenVerdicts(await response.json(), otherRoles, vote.qwenMode(scope))
      : vote.readQwenVerdicts(null, otherRoles);
    return { verdicts, ms: Date.now() - started, error: response.ok ? null : `HTTP ${response.status}` };
  } catch (error) {
    return {
      verdicts: vote.readQwenVerdicts(null, otherRoles),
      ms: Date.now() - started,
      error: error?.name === 'TimeoutError' ? 'timeout' : 'error',
    };
  }
}

function parseTsv(text) {
  const [header, ...lines] = text.trim().split('\n');
  const keys = header.split('\t');
  return lines.filter(Boolean).map((line) => {
    const cells = line.split('\t');
    return Object.fromEntries(keys.map((key, index) => [key, cells[index]]));
  });
}

const pct = (values, p) => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
};

// The API sends the same two warm-ups (single and per-role prompt) at
// start-up so both prompt prefixes are cached; they are not counted.
await qwen({ role: 'frontend', content: 'warm-up', excluded: [], mentioned: [], voteRoles: ['backend'] });
await qwen({ role: 'frontend', content: 'warm-up', excluded: ['backend'], mentioned: [], voteRoles: ['backend'] });

const report = { minilmUrl, qwenUrl, qwenTimeoutMs, sets: [] };
for (const file of files) {
  const rows = parseTsv(await readFile(file, 'utf8'));
  const results = [];
  for (const row of rows) {
    // Like the API: a message with an @mention is addressed and never voted on.
    const scope = /(?:^|\s)@[\p{L}\p{N}_\-\u200c]+/u.test(row.body) ? null : vote.detectScope(row.body, ROLES);
    let outcomes = {};
    let detail = { invoked: false };
    if (scope) {
      const otherRoles = scope.voteRoles;
      const veto = vote.cueVeto(scope.content);
      const [m, q] = await Promise.all([scope.role ? minilm(scope) : 'unsure', qwen(scope, otherRoles)]);
      outcomes = Object.fromEntries(
        otherRoles.map((role) => [role, vote.combineForRole(vote.miniLmForRole(m, scope, role), q.verdicts[role], veto, scope.excluded.includes(role))]),
      );
      detail = { invoked: true, mode: vote.qwenMode(scope), scope: scope.role, voteRoles: otherRoles, veto, minilm: m, qwen: q.verdicts, qwenMs: q.ms, qwenError: q.error };
    }
    const values = Object.values(outcomes);
    const anyWithheld = values.includes('withhold');
    const allWithheld = values.length > 0 && values.every((value) => value === 'withhold');
    const anyUnverified = values.includes('unverified');
    const actual = allWithheld ? 'withhold' : anyWithheld ? 'partial-withhold' : anyUnverified ? 'unverified' : 'deliver';
    results.push({ id: row.id, lang: row.lang, kind: row.kind, expected: row.expected, actual, ...detail });
    process.stderr.write(`${row.id}\t${row.expected}\t${actual}\t${detail.minilm ?? '-'}\t${JSON.stringify(detail.qwen ?? {})}\t${detail.veto ?? ''}\t${detail.qwenMs ?? ''}\n`);
  }
  const keep = results.filter((r) => r.expected === 'keep');
  const withhold = results.filter((r) => r.expected === 'withhold');
  const qwenMs = results.filter((r) => r.invoked).map((r) => r.qwenMs);
  report.sets.push({
    file,
    rows: results.length,
    required: keep.length,
    bothWithheldRequired: keep.filter((r) => r.actual.includes('withhold')).length,
    unverified: results.filter((r) => r.actual === 'unverified').length,
    unverifiedRequired: keep.filter((r) => r.actual === 'unverified').length,
    unverifiedWithholdable: withhold.filter((r) => r.actual === 'unverified').length,
    coverage: `${withhold.filter((r) => r.actual === 'withhold').length}/${withhold.length}`,
    qwenErrors: results.filter((r) => r.qwenError).length,
    qwenMs: { p50: pct(qwenMs, 50), p95: pct(qwenMs, 95), max: pct(qwenMs, 100) },
    results,
  });
}
const summary = report.sets.map(({ results, ...rest }) => rest);
console.log(JSON.stringify(summary, null, 2));
if (jsonOut) await writeFile(jsonOut, JSON.stringify(report, null, 2));
