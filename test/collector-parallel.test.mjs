import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Collector } from '../lib/collector.mjs';
import { METRICS, pairKey } from '../public/analysis.js';

const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};
async function until(predicate) {
  for (let i = 0; i < 500 && !predicate(); i++) await new Promise(resolve => setTimeout(resolve, 3));
  assert.ok(predicate(), 'condition did not settle');
}
const stats = () => Response.json({ data: Object.assign({ count: 120, winRate: 51 }, ...METRICS.map(m => ({ [`${m.key}1`]: 0, [`${m.key}2`]: m.threshold }))) });
async function fixture(t, request, { count = 3, ...options } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'topside-parallel-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const ids = Array.from({ length: count }, (_, i) => i + 1);
  const collector = new Collector({ dataDir: dir, sleep: async () => {}, delayMs: 0, concurrency: 2, ...options, request: async (url, init) => {
    if (url.includes('tierlist')) return Response.json({ data: ids.map(id => ({ championId: id, opTier: 1, laneId: 0, championInfo: { nameKr: `챔피언${id}` } })) });
    if (url.includes('champion-portraits')) return new Response(Buffer.from('RIFF0000WEBP'), { headers: { 'Content-Type': 'image/webp' } });
    if (url.includes('/versus.json')) return Response.json({ data: { counterChampionIdList: ids, counterWinrateList: ids.map(() => 50), counterCountList: ids.map(() => 100) } });
    return request(url, init);
  } });
  await collector.init();
  const job = await collector.start({ rankId: 2, versionId: 159 });
  return { collector, job, dir, file: path.join(dir, 'jobs', `${job.id}.json`) };
}

test('상성을 최대 2건 동시에 수집하고 체크포인트 저장은 겹치지 않는다', async t => {
  let active = 0, peak = 0, saving = 0, peakSaving = 0;
  const calls = [];
  const { collector, job, file } = await fixture(t, async url => {
    calls.push(url); active++; peak = Math.max(peak, active);
    await new Promise(resolve => setTimeout(resolve, 6));
    active--; return stats();
  }, { count: 6 });
  const save = collector.save.bind(collector);
  collector.save = async j => {
    saving++; peakSaving = Math.max(peakSaving, saving);
    try { await new Promise(resolve => setTimeout(resolve, 3)); await save(j); } finally { saving--; }
  };
  await until(() => collector.active === null);
  const stored = JSON.parse(await fs.readFile(file, 'utf8'));
  assert.equal(peak, 2); assert.equal(peakSaving, 1);
  assert.equal(calls.length, 15); assert.equal(new Set(calls).size, 15);
  assert.equal(stored.status, 'completed'); assert.equal(stored.snapshot.matches.length, 15);
  assert.equal(Object.keys(stored.pairDone).length, 15);
  assert.equal(collector.jobs.get(job.id).snapshot.matches.length, 15);
});

test('접근 거부 후 새 요청을 멈추고 진행 중인 성공 응답까지 저장한 뒤 이어 수집한다', async t => {
  const held = deferred(); let calls = 0;
  const { collector, job, file } = await fixture(t, async () => {
    calls++;
    if (calls === 1) return new Response('restricted', { status: 403 });
    await held.promise; return stats();
  });
  await until(() => !!collector.remoteFailure);
  assert.equal(calls, 2); assert.equal(collector.active, job.id);
  assert.equal(collector.jobs.get(job.id).status, 'running');
  held.resolve(); await until(() => collector.active === null);
  const failed = JSON.parse(await fs.readFile(file, 'utf8'));
  assert.equal(failed.status, 'failed'); assert.equal(failed.snapshot.matches.length, 1);
  const successfulPair = Object.keys(failed.pairDone)[0], resumed = [];
  collector.request = async url => { resumed.push(url); return stats(); };
  await collector.resume(job.id); await until(() => collector.active === null);
  const done = JSON.parse(await fs.readFile(file, 'utf8'));
  assert.equal(done.status, 'completed'); assert.equal(done.snapshot.matches.length, 3);
  assert.equal(new Set(done.snapshot.matches.map(m => pairKey(m.a, m.b))).size, 3);
  assert.equal(resumed.length, 2);
  assert.ok(!resumed.some(url => {
    const u = new URL(url); return pairKey(Number(u.searchParams.get('champion1')), Number(u.searchParams.get('champion2'))) === successfulPair;
  }));
});

test('병렬 요청 중 취소하면 두 요청을 정리하고 다음 작업을 시작하지 않는다', async t => {
  let started = 0, aborted = 0;
  const { collector, job, file } = await fixture(t, async (_url, { signal }) => {
    started++;
    return new Promise((_resolve, reject) => signal.addEventListener('abort', () => {
      aborted++; reject(new DOMException('aborted', 'AbortError'));
    }, { once: true }));
  });
  await until(() => started === 2); collector.cancel(job.id);
  await until(() => collector.active === null);
  const stored = JSON.parse(await fs.readFile(file, 'utf8'));
  assert.equal(started, 2); assert.equal(aborted, 2);
  assert.equal(stored.status, 'cancelled'); assert.equal(stored.snapshot.matches.length, 0);
});

test('429 Retry-After 동안 다른 요청 경로도 함께 대기한다', async () => {
  const held = deferred(), sleeps = [], calls = [];
  const collector = new Collector({ dataDir: '.', delayMs: 0, sleep: async ms => {
    sleeps.push(ms); if (ms > 0) await held.promise;
  }, request: async url => {
    calls.push(url);
    if (calls.length === 1) return new Response('limited', { status: 429, headers: { 'Retry-After': '60' } });
    return Response.json({ data: { ok: true } });
  } });
  const first = collector.remote('https://example.test/limited');
  await until(() => sleeps.length > 0);
  const second = collector.remote('https://example.test/other');
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.deepEqual(calls, ['https://example.test/limited']); assert.equal(sleeps[0], 60000);
  held.resolve();
  assert.deepEqual(await Promise.all([first, second]), [{ ok: true }, { ok: true }]);
  assert.equal(calls.length, 3);
});

test('긴 공동 대기 중에도 취소하면 즉시 정리하고 성공 결과를 보존한다', async t => {
  const held = deferred(); let waiting = false, calls = 0;
  const { collector, job, file } = await fixture(t, async () => {
    calls++;
    if (calls === 1) return new Response('limited', { status: 429, headers: { 'Retry-After': '60' } });
    return stats();
  }, { sleep: async ms => { if (ms >= 1500) { waiting = true; await held.promise; } } });
  await until(() => waiting && collector.jobs.get(job.id).snapshot.matches.length === 1);
  collector.cancel(job.id); await until(() => collector.active === null);
  const stored = JSON.parse(await fs.readFile(file, 'utf8'));
  assert.equal(stored.status, 'cancelled'); assert.equal(stored.snapshot.matches.length, 1);
  assert.equal(calls, 2); assert.equal(collector.remotePause, null);
  held.resolve();
});

test('32건 설정은 45개 상성을 중복 없이 모두 저장한다', async t => {
  let active = 0, peak = 0;
  const calls = [];
  const { collector, file } = await fixture(t, async url => {
    calls.push(url); active++; peak = Math.max(peak, active);
    await new Promise(resolve => setTimeout(resolve, 8));
    active--; return stats();
  }, { count: 10, concurrency: 32 });
  await until(() => collector.active === null);
  const stored = JSON.parse(await fs.readFile(file, 'utf8'));
  assert.equal(collector.concurrency, 32); assert.equal(peak, 32);
  assert.equal(calls.length, 45); assert.equal(new Set(calls).size, 45);
  assert.equal(stored.status, 'completed'); assert.equal(stored.snapshot.matches.length, 45);
  assert.equal(collector.inFlight, 0); assert.equal(collector.slotWaiters.size, 0);
});

test('64건 설정은 66개 상성을 상한 내에서 수집한다', async t => {
  let active = 0, peak = 0;
  const calls = [];
  const { collector, file } = await fixture(t, async url => {
    calls.push(url); active++; peak = Math.max(peak, active);
    await new Promise(resolve => setTimeout(resolve, 8));
    active--; return stats();
  }, { count: 12, concurrency: 64 });
  await until(() => collector.active === null);
  const stored = JSON.parse(await fs.readFile(file, 'utf8'));
  assert.equal(collector.concurrency, 64); assert.equal(peak, 64);
  assert.equal(calls.length, 66); assert.equal(new Set(calls).size, 66);
  assert.equal(stored.status, 'completed'); assert.equal(stored.snapshot.matches.length, 66);
  assert.equal(collector.inFlight, 0); assert.equal(collector.slotWaiters.size, 0);
});

test('기본 설정은 최대 128건이며 136개 상성을 상한 내에서 수집한다', async t => {
  let active = 0, peak = 0;
  const calls = [];
  const { collector, file } = await fixture(t, async url => {
    calls.push(url); active++; peak = Math.max(peak, active);
    await new Promise(resolve => setTimeout(resolve, 8));
    active--; return stats();
  }, { count: 17, concurrency: undefined });
  await until(() => collector.active === null);
  const stored = JSON.parse(await fs.readFile(file, 'utf8'));
  assert.equal(collector.concurrency, 128); assert.equal(peak, 128);
  assert.equal(calls.length, 136); assert.equal(new Set(calls).size, 136);
  assert.equal(stored.status, 'completed'); assert.equal(stored.snapshot.matches.length, 136);
  assert.equal(collector.inFlight, 0); assert.equal(collector.slotWaiters.size, 0);
});

test('32개 요청이 동시에 제한돼도 대기를 합치고 재시도 동시 수를 낮춘다', async t => {
  const cooldown = deferred(), retries = deferred();
  let calls = 0, waiting = false, retryStarted = 0, retryActive = 0, retryPeak = 0, pauses = 0;
  const { collector, file } = await fixture(t, async () => {
    calls++;
    if (calls <= 32) return new Response('limited', { status: 429, headers: { 'Retry-After': '60' } });
    retryStarted++; retryActive++; retryPeak = Math.max(retryPeak, retryActive);
    await retries.promise; retryActive--; return stats();
  }, { count: 10, concurrency: 32, sleep: async ms => {
    if (ms >= 1500) { waiting = true; pauses++; await cooldown.promise; }
  } });
  await until(() => waiting && calls === 32 && collector.currentConcurrency === 1);
  cooldown.resolve(); await until(() => retryStarted > 0);
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(retryStarted, 1); assert.equal(retryPeak, 1);
  retries.resolve(); await until(() => collector.active === null);
  const stored = JSON.parse(await fs.readFile(file, 'utf8'));
  assert.equal(stored.status, 'completed'); assert.equal(stored.snapshot.matches.length, 45);
  assert.ok(pauses < 32, 'simultaneous backoffs must coalesce');
  assert.equal(collector.inFlight, 0); assert.equal(collector.slotWaiters.size, 0);
});
