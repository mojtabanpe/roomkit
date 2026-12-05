import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import Module from 'node:module';
import { resolve } from 'node:path';
import ts from 'typescript';

const [engine, endpoint, processId, datasetArg] = process.argv.slice(2);
assert(['qwen', 'minilm'].includes(engine), 'Choose qwen or minilm');
const url = new URL(endpoint);
assert(
  url.protocol === 'http:' &&
    url.hostname === '127.0.0.1' &&
    !url.username &&
    !url.password,
);
assert(
  /^\d+$/.test(processId),
  'Provide the inference process PID to measure its RSS',
);
const file = 'apps/api/src/app/agent-room/message-delivery.service.ts';
const source =
  engine === 'qwen'
    ? execFileSync('git', ['show', 'ae9bc49a722796968f5a7f58dd37dda365404d37:' + file], { encoding: 'utf8' })
    : readFileSync(file, 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    experimentalDecorators: true,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;
const mod = new Module(resolve(file));
mod.paths = Module._nodeModulePaths(process.cwd());
mod._compile(compiled, mod.id);
const { Logger } = mod.require('@nestjs/common');
Logger.overrideLogger(false);

let bridge;
let modelCalls = 0;
let modelErrors = 0;
let modelEndpoint = endpoint;
if (engine === 'qwen') {
  bridge = createServer(async (req, res) => {
    const data = [];
    for await (const chunk of req) data.push(chunk);
    try {
      const input = JSON.parse(Buffer.concat(data));
      const response = await actualFetch(url, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(19_800),
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          messages: input.messages,
          temperature: input.options.temperature,
          seed: 42,
          max_tokens: 140,
          response_format: {
            type: 'json_schema',
            json_schema: {
              name: 'verdict',
              strict: true,
              schema: input.format,
            },
          },
        }),
      });
      if (!response.ok) throw new Error('inference failed');
      const payload = await response.json();
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ message: payload.choices[0].message }));
    } catch {
      res.writeHead(503).end();
    }
  });
  await new Promise((resolve) => bridge.listen(0, '127.0.0.1', resolve));
  modelEndpoint = 'http://127.0.0.1:' + bridge.address().port;
}

const actualFetch = globalThis.fetch;
globalThis.fetch = async (...args) => {
  modelCalls++;
  try {
    const result = await actualFetch(...args);
    if (!result.ok) modelErrors++;
    return result;
  } catch (error) {
    modelErrors++;
    throw error;
  }
};
const service = new mod.exports.MessageDeliveryService({
  get(key) {
    if (key === 'AGENT_ROOM_DELIVERY_FILTER') return 'true';
    if (
      key === 'AGENT_ROOM_DELIVERY_MODEL_URL' ||
      key === 'AGENT_ROOM_DELIVERY_MINILM_URL'
    )
      return modelEndpoint;
  },
});
const rss = (key) =>
  Number(
    readFileSync('/proc/' + processId + '/status', 'utf8').match(
      new RegExp('^' + key + ':\\s+(\\d+)', 'm'),
    )[1],
  );
const score = (values) => {
  const valuesSorted = values.toSorted((a, b) => a - b);
  return Object.fromEntries(
    [50, 95].map((p) => [
      'p' + p,
      +valuesSorted[Math.ceil((valuesSorted.length * p) / 100) - 1].toFixed(2),
    ]),
  );
};
async function apply(role, body, addressed) {
  const other = role === 'backend' ? 'frontend' : 'backend';
  const candidates = [
    { id: 'target', role },
    { id: 'other', role: other },
  ];
  const keep =
    engine === 'qwen'
      ? await service.filter(body, 'status', addressed, candidates)
      : await service.filter(body, addressed, candidates);
  assert(
    keep.includes('target') &&
      keep.every((id) => ['target', 'other'].includes(id)),
  );
  return keep.includes('other') ? 'keep' : 'withhold';
}
try {
  await apply(
    'frontend',
    'Frontend only: trim three pixels from the button padding.',
    false,
  );
  const readyRssKiB = rss('VmRSS');
  modelCalls = 0;
  modelErrors = 0;
  const rows = [];
  const datasetPath = datasetArg
    ? resolve(datasetArg)
    : new URL('./evaluation.tsv', import.meta.url);
  for (const line of readFileSync(datasetPath, 'utf8')
    .trim()
    .split('\n')
    .slice(1)) {
    const [id, lang, role, kind, expected, body] = line.split('\t');
    const before = modelCalls;
    const start = performance.now();
    const actual = await apply(role, body, kind === 'mention');
    rows.push({
      id,
      lang,
      kind,
      expected,
      actual,
      invoked: modelCalls > before,
      ms: +(performance.now() - start).toFixed(2),
    });
    process.stderr.write(id + ' ' + actual + '\n');
  }
  console.log(
    JSON.stringify(
      {
        engine,
        readyRssKiB,
        peakRssKiB: rss('VmHWM'),
        modelCalls,
        modelErrors,
        falseWithholds: rows.filter(
          (row) => row.expected === 'keep' && row.actual === 'withhold',
        ).length,
        eligibleWithholds: rows.filter(
          (row) => row.expected === 'withhold' && row.actual === 'withhold',
        ).length,
        endToEndMs: score(rows.map((row) => row.ms)),
        modelPathMs: score(
          rows.filter((row) => row.invoked).map((row) => row.ms),
        ),
        rows,
      },
      null,
      2,
    ),
  );
} finally {
  if (bridge) {
    bridge.closeAllConnections();
    await new Promise((resolve) => bridge.close(resolve));
  }
}
