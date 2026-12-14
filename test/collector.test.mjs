import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Collector, parseVersions, normalizeChampions, normalizeList, planPairs } from '../lib/collector.mjs';
import { createServer } from '../server.mjs';
import { METRICS } from '../public/analysis.js';

const row = (id, tier = 1) => ({ championId: id, opTier: tier, laneId: 0, championInfo: { nameKr: `챔피언${id}` }, pickRate: '2.4' });
async function untilDone(c) { for (let i = 0; i < 500 && c.active; i++) await new Promise(r => setTimeout(r, 3)); assert.equal(c.active, null); }
function fakeSource(calls, failPair = false) {
  return async url => {
    calls.push(url);
    if (url.includes('champion-portraits')) return new Response(Buffer.from('RIFF0000WEBP'), { headers: { 'Content-Type': 'image/webp' } });
    if (url.includes('tierlist')) return Response.json({ data: [row(1), row(2, 4), row(3, 5), row(4, 2)] });
    if (url.includes('/versus.json')) return Response.json({ data: { counterChampionIdList: [1, 2, 3, 4], counterWinrateList: [40, 60, 50, 50], counterCountList: [100, 100, 100, 100] } });
    if (url.includes('/stats.json')) {
      if (failPair) return new Response('restricted', { status: 403 });
      return Response.json({ data: Object.assign({ count: 120, winRate: 51 }, ...METRICS.map(m => ({ [`${m.key}1`]: 0, [`${m.key}2`]: m.threshold }))) });
    }
    throw Error(`Unexpected remote URL ${url}`);
  };
}
test('패치 메타데이터에서 동적으로 현재·이전 패치를 읽는다', async () => {
  const html = await fs.readFile(new URL('../research/lolps-versus-jax-singed.html', import.meta.url), 'utf8');
  const versions = parseVersions(html); assert.deepEqual(versions.map(v => v.id), [159, 158, 157]);
  assert.throws(() => parseVersions('<html>changed</html>'));
});
test('챔피언 티어와 플레이어 랭크를 혼동하지 않고 5티어를 제외', () => {
  assert.deepEqual(normalizeChampions([row(1), row(2, 4), row(3, 5)]).map(c => c.id), [1, 2]);
  const list = normalizeList({ counterChampionIdList: [1, 2, 3, 4], counterWinrateList: [40, 50, 51, 40], counterCountList: [100, 100, 100, 100] }, new Set([1, 2, 3]), 1);
  assert.equal(list[2].group, 'easy'); assert.equal(list[3].group, 'easy'); assert.ok(!list[4]);
  assert.equal(planPairs({ 1: { 2: {} }, 2: { 1: {} } }).length, 1);
});
test('기동만으로 외부 수집하지 않고, 요청 시 이전 패치·다이아+와 초상화를 수집한다', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'topside-test-')); t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const calls = [], c = new Collector({ dataDir: dir, request: fakeSource(calls), sleep: async () => {}, delayMs: 0 });
  await c.init(); assert.equal(calls.length, 0);
  const j = await c.start({ rankId: 13, versionId: 158 }); await untilDone(c);
  const result = c.jobs.get(j.id); assert.equal(result.status, 'completed');
  assert.equal(result.snapshot.champions.length, 3); assert.equal(result.snapshot.matches.length, 3);
  assert.ok(calls.filter(url => url.includes('/api/')).every(url => url.includes('version=158') && url.includes('tier=13')));
  assert.equal(calls.filter(url => url.includes('/stats.json')).length, 3);
  assert.equal((await fs.readdir(path.join(dir, 'portraits'))).length, 3);
  const restart = new Collector({ dataDir: dir, request: fakeSource([]) }); await restart.init(); assert.equal(restart.jobs.get(j.id).snapshot.matches.length, 3);
});
test('접근 거부 시 즉시 중단하고 기존 성공 목록을 이어 수집에 재사용한다', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'topside-test-')); t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const calls = [], c = new Collector({ dataDir: dir, request: fakeSource(calls, true), concurrency: 2, sleep: async () => {}, delayMs: 0 }); await c.init();
  const j = await c.start({ rankId: 3, versionId: 159 }); await untilDone(c);
  assert.equal(c.jobs.get(j.id).status, 'failed'); assert.equal(calls.filter(url => url.includes('/stats.json')).length, 2);
  const retryCalls = []; c.request = fakeSource(retryCalls); await c.resume(j.id); await untilDone(c);
  assert.equal(c.jobs.get(j.id).status, 'completed'); assert.ok(!retryCalls.some(url => url.includes('/versus.json')));
});
test('응답 지연 중 취소·동시 수집 거부·재시작 체크포인트 복원', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'topside-test-')); t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const c = new Collector({ dataDir: dir, request: async (_url, { signal }) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))), sleep: async () => {}, delayMs: 0 });
  await c.init(); const j = await c.start({ rankId: 2, versionId: 159 });
  await assert.rejects(c.start({ rankId: 2, versionId: 159 }), /이미/);
  c.cancel(j.id); await untilDone(c); assert.equal(c.jobs.get(j.id).status, 'cancelled');
  const file = path.join(dir, 'jobs', `${j.id}.json`), data = JSON.parse(await fs.readFile(file)); data.status = 'running'; await fs.writeFile(file, JSON.stringify(data));
  const restarted = new Collector({ dataDir: dir }); await restarted.init(); assert.equal(restarted.jobs.get(j.id).status, 'interrupted');
});

test('상대 지표 전용 수집은 초상화를 요청하지 않는다', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'topside-stats-only-')); t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const calls = [], collector = new Collector({ dataDir: dir, request: fakeSource(calls), collectPortraits: false, sleep: async () => {}, delayMs: 0 });
  await collector.init();
  const job = await collector.start({ rankId: 2, versionId: 159 }); await untilDone(collector);
  assert.equal(collector.jobs.get(job.id).status, 'completed');
  assert.equal(collector.jobs.get(job.id).snapshot.matches.length, 3);
  assert.ok(!calls.some(url => url.includes('champion-portraits')));
  assert.equal((await fs.readdir(path.join(dir, 'portraits'))).length, 0);
});
test('로컬 서버는 외부 수집 없는 초기화와 요청 보호·정적 파일 제한을 제공', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'topside-http-')); t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const calls = [], { server, collector } = await createServer({ dataDir: dir, collectorOptions: { request: fakeSource(calls), sleep: async () => {}, delayMs: 0 } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { if (collector.active) { collector.cancel(collector.active); await untilDone(collector); } await new Promise(resolve => server.close(resolve)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(base)).status, 200);
  const meta = await (await fetch(`${base}/api/meta`)).json(); assert.equal(calls.length, 0);
  assert.equal((await fetch(`${base}/api/jobs`, { method: 'POST', body: '{}' })).status, 403);
  assert.equal((await fetch(`${base}/api/jobs`, { method: 'POST', headers: { 'X-Topside-Token': meta.token, Origin: 'https://example.com' }, body: '{}' })).status, 403);
  assert.equal((await fetch(`${base}/.data/meta.json`)).status, 404);
  assert.equal((await fetch(`${base}/assets/champions/516.png`)).headers.get('content-type'), 'image/png');
  assert.equal((await fetch(`${base}/assets/fonts/Gaegu-Bold.ttf`)).headers.get('content-type'), 'font/ttf');
  assert.equal((await fetch(`${base}/assets/../.data/meta.json`)).status, 404);
  assert.equal((await fetch(`${base}/flow.js`)).status, 200);
  assert.equal((await fetch(`${base}/champion-catalog.json`)).status, 200);
  const response = await fetch(`${base}/api/jobs`, { method: 'POST', headers: { 'X-Topside-Token': meta.token }, body: JSON.stringify({ rankId: 2, versionId: 159 }) });
  assert.equal(response.status, 202); await untilDone(collector);
  const job=await response.json();
  const roster=await (await fetch(`${base}/api/jobs/${job.id}/roster`)).json();
  assert.equal(roster.length,3);
});
