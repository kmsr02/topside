// Explicit live test: request only ~25% of the recorded default-condition pairs.
// Reuse the target lists, never the old metrics. Keep the full dataset intact.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { Collector, planPairs } from '../lib/collector.mjs';
import { METRICS, pairKey, validateSnapshot } from '../public/analysis.js';
import { CollectorDiagnostics } from './support/collector-diagnostics.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const baseDir = path.join(root, '.data');
const args = process.argv.slice(2);
if (args.some(arg => !/^--concurrency=(32|64|128)$/.test(arg) && arg !== '--diagnostics') || args.filter(arg=>arg.startsWith('--concurrency=')).length>1) throw Error('Use --concurrency=32, 64, or 128, optionally --diagnostics');
const concurrency = Number(args.find(arg=>arg.startsWith('--concurrency='))?.split('=')[1] ?? 128);
const observer = args.includes('--diagnostics') ? new CollectorDiagnostics() : null;
const baseline = JSON.parse(await fs.readFile(path.join(baseDir, 'benchmark.json'), 'utf8'));
assert.equal(baseline.status, 'completed'); assert.equal(baseline.configuredConcurrency, 32);
const original = JSON.parse(await fs.readFile(path.join(baseDir, 'jobs', `${baseline.jobId}.json`), 'utf8'));
validateSnapshot(original.snapshot);
assert.equal(original.snapshot.condition.rankId, 2);
const all = planPairs(original.snapshot.lists).sort((x, y) => x.a - y.a || x.b - y.b);
assert.equal(all.length, baseline.plannedPairs);
const count = Math.ceil(all.length * .25);
const selected = Array.from({ length: count }, (_, i) => all[Math.floor(i * all.length / count)]);
const selectedKeys = new Set(selected.map(({ a, b }) => pairKey(a, b)));
assert.equal(selectedKeys.size, count);
const lists = Object.fromEntries(Object.entries(original.snapshot.lists).map(([own, opponents]) => [own,
  Object.fromEntries(Object.entries(opponents).filter(([enemy]) => selectedKeys.has(pairKey(Number(own), Number(enemy)))))
]));
assert.equal(planPairs(lists).length, count);
const dir = path.join(baseDir, 'benchmarks', `${concurrency}-quarter-${observer?'diagnostics-':''}${new Date().toISOString().replace(/[:.]/g, '-')}`);
await fs.mkdir(dir, { recursive: true });
await fs.copyFile(path.join(baseDir, 'meta.json'), path.join(dir, 'meta.json'));

const attempts = [], responses = [], errors = [];
let active = 0, peak = 0;
const round = value => Number(value.toFixed(3));
const expectedSeconds = baseline.matchupSeconds * Math.ceil(count / concurrency) / Math.ceil(all.length / 32);
const expectedLinearSeconds = baseline.matchupSeconds * count / all.length * 32 / concurrency;
const request = async (input, init) => {
  const url = new URL(input);
  assert.equal(url.hostname, 'lol.ps');
  assert.equal(url.pathname, '/api/versus/stats.json', 'Only matchup metric requests are allowed');
  const key = pairKey(Number(url.searchParams.get('champion1')), Number(url.searchParams.get('champion2')));
  assert.ok(selectedKeys.has(key), 'A request escaped the 25% sample');
  assert.equal(url.searchParams.get('tier'), String(original.snapshot.condition.rankId));
  assert.equal(url.searchParams.get('version'), String(original.snapshot.condition.versionId));
  attempts.push(key); const started = performance.now(); active++; peak = Math.max(peak, active);
  const execute = async () => { try {
    const response = await fetch(input, init);
    const headersMs = performance.now() - started;
    const bytes = await response.arrayBuffer();
    responses.push({ pair: key, status: response.status, headersMs: round(headersMs), bodyMs: round(performance.now() - started), retryAfter: response.headers.get('retry-after') });
    return new Response([204, 205, 304].includes(response.status) ? null : bytes, { status: response.status, headers: response.headers });
  } catch (error) {
    errors.push({ pair: key, name: error.name, message: error.message, elapsedMs: round(performance.now() - started) });
    throw error;
  } finally { active--; } };
  return observer ? observer.trace(key, execute) : execute();
};
const collector = new Collector({ dataDir: dir, collectPortraits: false, concurrency, request });
await collector.init();
const id = randomUUID(), createdAt = new Date().toISOString();
const seed = { id, status: 'interrupted', phase: 'matches', message: '25% benchmark', errors: {}, pairDone: {}, pairs: [], snapshot: {
  schemaVersion: 1, ruleVersion: original.snapshot.ruleVersion, id, createdAt,
  condition: structuredClone(original.snapshot.condition), champions: structuredClone(original.snapshot.champions),
  lists, matches: [], failures: [], sample: true,
} };
collector.jobs.set(id, seed);
const startedAt = new Date().toISOString(), start = performance.now();
console.log(JSON.stringify({ event: 'estimate', concurrency: collector.concurrency, targetPairs: count, totalPairs: all.length, expectedSeconds: round(expectedSeconds), expectedLinearSeconds: round(expectedLinearSeconds), prerequisiteRequests: 0 }));
const stop = () => { if (collector.active) collector.cancel(collector.active); };
process.once('SIGINT', stop); process.once('SIGTERM', stop);
observer?.start();
await collector.resume(id);
const timer = setInterval(() => console.log(JSON.stringify({ event: 'progress', seconds: round((performance.now() - start) / 1000), completed: Object.keys(seed.pairDone).length, target: count, concurrency: collector.currentConcurrency, inFlight: collector.inFlight })), 3000);
while (collector.active) await new Promise(resolve => setTimeout(resolve, 25));
clearInterval(timer); process.removeListener('SIGINT', stop); process.removeListener('SIGTERM', stop);
const actualSeconds = (performance.now() - start) / 1000;
const diagnostics = observer?.stop();
const latencies = responses.map(response => response.bodyMs).sort((a, b) => a - b);
const percentile = fraction => latencies.length ? latencies[Math.ceil(latencies.length * fraction) - 1] : null;
const snapshot = validateSnapshot(seed.snapshot);
const savedKeys = snapshot.matches.map(match => pairKey(match.a, match.b));
const incomplete = snapshot.matches.filter(match => METRICS.some(metric => !Number.isFinite(match.metrics[metric.key]?.a) || !Number.isFinite(match.metrics[metric.key]?.b))).length;
const report = {
  startedAt, finishedAt: new Date().toISOString(), condition: snapshot.condition,
  status: seed.status, message: seed.message, testOnly: true,
  fullPairs: all.length, samplePairs: count, samplePercent: round(count / all.length * 100),
  configuredConcurrency: collector.concurrency, finalConcurrency: collector.currentConcurrency, peakHttpRequests: peak,
  estimate: { basis: 'Prior 32-request full run, scaled by number of fixed-size batches', baselineSeconds: baseline.matchupSeconds, baselinePairs: all.length, expectedSeconds: round(expectedSeconds), idealLinearSeconds: round(expectedLinearSeconds) },
  actualSeconds: round(actualSeconds), differenceSeconds: round(actualSeconds - expectedSeconds), differencePercent: round((actualSeconds / expectedSeconds - 1) * 100),
  httpLatencyMs: { excludesArtificialWait: true, includesBody: true, average: latencies.length ? round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : null, p50: percentile(.5), p95: percentile(.95), max: latencies.at(-1) ?? null },
  statuses: responses.reduce((counts, response) => { counts[response.status] = (counts[response.status] ?? 0) + 1; return counts; }, {}),
  attemptCount: attempts.length, uniqueRequestedPairs: new Set(attempts).size, retries: attempts.length - new Set(attempts).size,
  errors, timeouts: errors.filter(error => ['AbortError', 'TimeoutError'].includes(error.name)).length,
  requestLimitResponses: responses.filter(response => response.status === 429).length,
  accessDeniedResponses: responses.filter(response => [401, 403].includes(response.status)).length,
  savedMatches: savedKeys.length, duplicateSavedPairs: savedKeys.length - new Set(savedKeys).size,
  incompleteMetricPairs: incomplete, missing: Object.values(seed.pairDone).filter(state => state === 'missing').length,
  failures: seed.snapshot.failures, prerequisiteRequests: 0,
  limitation: 'One run per setting, performed at different times; network/server load and cache state are not controlled. Recorded HTTP latency includes connection establishment and response body, but excludes the fixed 550ms wait.',
};
if (diagnostics) {
  const {resources,requests,connections,...summary}=diagnostics;
  report.diagnostics=summary;
  await fs.writeFile(path.join(dir,'diagnostics.json'),JSON.stringify(diagnostics,null,2));
}
await fs.writeFile(path.join(dir, 'report.json'), JSON.stringify(report, null, 2));
await fs.writeFile(path.join(dir, 'requests.json'), JSON.stringify({ selectedPairs: selected, responses, errors }, null, 2));
console.log(JSON.stringify({ event: 'finished', reportPath: path.join(dir, 'report.json'), ...report }));
assert.equal(attempts.length <= count * 3, true);
assert.equal(peak <= concurrency, true);
assert.equal(savedKeys.length <= count, true);
assert.equal(report.duplicateSavedPairs, 0);
if (seed.status !== 'completed' || savedKeys.length !== count || incomplete) process.exitCode = 1;
