// Explicit live benchmark. Run only when a fresh external collection is requested.
// Requires an empty jobs directory; it never deletes existing collection data.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '../server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.join(root, '.data');
const jobsDir = path.join(dataDir, 'jobs');
const files = await fs.readdir(jobsDir).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
if (files.some(file => file.endsWith('.json'))) throw Error('기존 수집 자료가 남아 있습니다. 별도로 폐기한 뒤 실행하세요.');

const startedAt = new Date().toISOString(), start = performance.now();
const stats = { tierlist: 0, lists: 0, matches: 0, portraits: 0, other: 0, statuses: {}, peakHttpRequests: 0, requestErrors: 0 };
let inFlight = 0, matchesStart = null;
const request = async (input, init) => {
  const url = new URL(input);
  const kind = url.pathname.includes('tierlist') ? 'tierlist' : url.pathname.endsWith('/versus.json') ? 'lists' : url.pathname.endsWith('/stats.json') ? 'matches' : url.hostname === 'cf-cdn.ps-analytics.org' ? 'portraits' : 'other';
  stats[kind]++;
  if (kind === 'matches' && matchesStart === null) matchesStart = performance.now();
  inFlight++; stats.peakHttpRequests = Math.max(stats.peakHttpRequests, inFlight);
  try {
    const response = await fetch(input, init);
    stats.statuses[response.status] = (stats.statuses[response.status] ?? 0) + 1;
    return response;
  } catch (error) { stats.requestErrors++; throw error; }
  finally { inFlight--; }
};
const { server, collector } = await createServer({ dataDir, collectorOptions: { request, collectPortraits: false } });
await new Promise((resolve, reject) => { server.once('error', reject); server.listen(8765, '127.0.0.1', resolve); });
const condition = { rankId: 2, versionId: collector.meta.versions[0].id };
const publicJob = await collector.start(condition);
console.log(JSON.stringify({ event: 'started', condition: publicJob.condition, concurrency: collector.concurrency, portraits: false }));
const timer = setInterval(() => {
  const job = collector.jobs.get(publicJob.id);
  console.log(JSON.stringify({ event: 'progress', seconds: Math.round((performance.now() - start) / 1000), ...collector.publicJob(job), concurrency: collector.currentConcurrency, inFlight: collector.inFlight }));
}, 5000);
while (collector.active) await new Promise(resolve => setTimeout(resolve, 250));
clearInterval(timer);
const job = collector.jobs.get(publicJob.id), end = performance.now();
const report = {
  startedAt, finishedAt: new Date().toISOString(), jobId: job.id, condition: job.snapshot.condition,
  status: job.status, message: job.message,
  totalSeconds: Number(((end - start) / 1000).toFixed(3)),
  matchupSeconds: matchesStart === null ? null : Number(((end - matchesStart) / 1000).toFixed(3)),
  configuredConcurrency: collector.concurrency, finalConcurrency: collector.currentConcurrency,
  champions: job.snapshot.champions.length, plannedPairs: job.pairs.length,
  completedPairs: Object.keys(job.pairDone).length, savedMatches: job.snapshot.matches.length,
  missing: Object.values(job.pairDone).filter(state => state === 'missing').length,
  failures: job.snapshot.failures, requests: stats,
};
await fs.writeFile(path.join(dataDir, 'benchmark.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ event: 'finished', ...report }));
console.log('TOPSIDE remains available at http://localhost:8765');
let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
  if (stopping) return; stopping = true;
  if (collector.active) collector.cancel(collector.active);
  server.close(); setTimeout(() => process.exit(), 1500).unref();
});
