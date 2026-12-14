import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { setMaxListeners } from 'node:events';
import { RANKS, normalizeStats, pairKey } from '../public/analysis.js';

export const SOURCE = 'https://lol.ps';
export const BOOTSTRAP_META = {
  checkedAt: '2026-11-16T06:50:00Z', source: 'bundled', ranks: RANKS,
  versions: [{ id: 159, name: '26.22', patchDate: '2026-11-04' }, { id: 158, name: '26.21', patchDate: '2026-10-21' }, { id: 157, name: '26.20', patchDate: '2026-10-07' }],
};
export function parseVersions(html) {
  const block = html.match(/versionInfo:\[([\s\S]*?)\]/)?.[1];
  if (!block) throw Error('사이트의 패치 목록 형식이 바뀌었습니다.');
  const versions = [...block.matchAll(/versionId:(\d+),description:"([\d.]+)",patchDate:"([\d-]+)"/g)]
    .map(m => ({ id: Number(m[1]), name: m[2], patchDate: m[3] }));
  if (!versions.length) throw Error('사용 가능한 패치가 없습니다.');
  return versions.sort((a, b) => b.id - a.id).slice(0, 12);
}
export function normalizeChampions(rows) {
  if (!Array.isArray(rows)) throw Error('챔피언 티어 목록 응답이 올바르지 않습니다.');
  const seen = new Set();
  return rows.filter(r => Number(r.laneId) === 0 && [1, 2, 3, 4].includes(Number(r.opTier))).map(r => {
    const id = Number(r.championId), name = r.championInfo?.nameKr;
    if (!Number.isSafeInteger(id) || id <= 0 || typeof name !== 'string' || seen.has(id)) throw Error('챔피언 정보가 올바르지 않습니다.');
    seen.add(id);
    return { id, name, englishName: r.championInfo?.nameUs ?? '', tier: Number(r.opTier), pickRate: Number(r.pickRate) || 0, winRate: Number(r.winRate) || 0 };
  });
}
export function normalizeList(raw, eligible, self) {
  if (!raw || !Array.isArray(raw.counterChampionIdList) || !Array.isArray(raw.counterWinrateList) || !Array.isArray(raw.counterCountList)
    || raw.counterChampionIdList.length !== raw.counterWinrateList.length || raw.counterChampionIdList.length !== raw.counterCountList.length)
    throw Error('상대 목록 응답이 올바르지 않습니다.');
  const result = {};
  raw.counterChampionIdList.forEach((id, i) => {
    id = Number(id);
    const winRate = Number(raw.counterWinrateList[i]), count = Number(raw.counterCountList[i]);
    if (eligible.has(id) && id !== self && Number.isFinite(winRate) && winRate >= 0 && winRate <= 100 && count > 0)
      result[id] = { group: winRate < 50 ? 'difficult' : 'easy', winRate, count };
  });
  return result;
}
export function planPairs(lists) {
  const unique = new Map();
  for (const [own, opponents] of Object.entries(lists)) for (const enemy of Object.keys(opponents)) {
    const a = Math.min(Number(own), Number(enemy)), b = Math.max(Number(own), Number(enemy));
    unique.set(pairKey(a, b), { a, b });
  }
  return [...unique.values()];
}
export async function atomicJson(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.tmp`;
  await fs.writeFile(temp, JSON.stringify(value));
  await fs.rename(temp, file);
}

export class Collector {
  constructor({ dataDir, request = fetch, delayMs = 550, concurrency = 128, collectPortraits = true, sleep = (ms, signal) => delay(ms, undefined, { signal }) }) {
    if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 128) throw Error('동시 수집 수는 1~128여야 합니다.');
    this.dataDir = dataDir; this.request = request; this.delayMs = delayMs; this.sleep = sleep;
    this.collectPortraits = collectPortraits;
    this.concurrency = concurrency; this.currentConcurrency = concurrency;
    this.inFlight = 0; this.slotWaiters = new Set();
    this.remotePause = null; this.pauseUntil = 0; this.remoteFailure = null;
    this.jobs = new Map(); this.active = null; this.abort = null; this.meta = structuredClone(BOOTSTRAP_META);
  }
  async init() {
    await fs.mkdir(path.join(this.dataDir, 'jobs'), { recursive: true });
    await fs.mkdir(path.join(this.dataDir, 'portraits'), { recursive: true });
    try { const cached = JSON.parse(await fs.readFile(path.join(this.dataDir, 'meta.json'), 'utf8')); if (cached.versions?.length) this.meta = { ...cached, ranks: RANKS }; } catch {}
    for (const file of await fs.readdir(path.join(this.dataDir, 'jobs'))) {
      if (!/^[\w-]+\.json$/.test(file)) continue;
      try {
        const j = JSON.parse(await fs.readFile(path.join(this.dataDir, 'jobs', file), 'utf8'));
        if (['queued', 'running'].includes(j.status)) { j.status = 'interrupted'; j.message = '프로그램 종료로 중단됨 · 이어 수집 가능'; }
        if (j.id && j.snapshot?.schemaVersion === 1) this.jobs.set(j.id, j);
      } catch {}
    }
  }
  async remote(url, { json = true } = {}) {
    for (let attempt = 0; attempt < 3; attempt++) {
      await this.acquireRequest();
      const controller = new AbortController();
      const cancel = () => controller.abort();
      this.abort?.signal.addEventListener('abort', cancel, { once: true });
      const timer = setTimeout(cancel, 20000);
      let response;
      try {
        response = await this.request(url, { signal: controller.signal, headers: { Accept: json ? 'application/json' : 'text/html', 'User-Agent': 'TopsideLocal/1.0 (personal champion matchup analysis)' } });
        if (response.status === 401 || response.status === 403) {
          this.remoteFailure = Object.assign(new Error('사이트에서 접근을 제한했습니다. 수집을 중단했습니다.'), { fatal: true });
          await response.body?.cancel(); throw this.remoteFailure;
        }
        if (response.status === 429 || response.status >= 500) {
          if (response.status === 429) this.currentConcurrency = Math.max(1, Math.floor(this.currentConcurrency / 2));
          if (attempt < 2) {
            const retryAfter = response.headers.get('retry-after');
            const seconds = Number(retryAfter);
            const requestedWait = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - Date.now();
            const retry = Math.max(1500 * 2 ** attempt, Number.isFinite(requestedWait) ? requestedWait : 0);
            await response.body?.cancel(); await this.pauseRemote(retry); continue;
          }
          const error = Object.assign(new Error(`사이트 응답 ${response.status} · 잠시 후 이어 수집해 주세요.`), { fatal: response.status === 429 });
          if (error.fatal) this.remoteFailure = error;
          await response.body?.cancel(); throw error;
        }
        if (!response.ok) throw Error(`사이트 응답 ${response.status}`);
        const data = json ? await response.json() : await response.text();
        await this.wait(this.delayMs);
        return json ? data.data : data;
      } catch (e) {
        if (this.abort?.signal.aborted) throw Error('CANCELLED');
        if (e.name === 'AbortError') throw Error('사이트 응답 시간 초과');
        throw e;
      } finally {
        clearTimeout(timer); this.abort?.signal.removeEventListener('abort', cancel);
        this.inFlight--; this.wakeRequests();
      }
    }
  }
  async acquireRequest() {
    for (;;) {
      while (this.remotePause) await this.remotePause;
      if (this.abort?.signal.aborted) throw Error('CANCELLED');
      if (this.remoteFailure) throw this.remoteFailure;
      if (this.inFlight < this.currentConcurrency) { this.inFlight++; return; }
      await new Promise(resolve => {
        const signal = this.abort?.signal;
        const wake = () => {
          this.slotWaiters.delete(wake); signal?.removeEventListener('abort', wake); resolve();
        };
        this.slotWaiters.add(wake); signal?.addEventListener('abort', wake, { once: true });
      });
    }
  }
  wakeRequests() { for (const wake of [...this.slotWaiters]) wake(); }
  async wait(ms) {
    const signal = this.abort?.signal;
    if (!signal) return this.sleep(ms);
    if (signal.aborted) throw Error('CANCELLED');
    let cancel;
    const aborted = new Promise((_resolve, reject) => {
      cancel = () => reject(Error('CANCELLED'));
      signal.addEventListener('abort', cancel, { once: true });
    });
    try { await Promise.race([this.sleep(ms, signal), aborted]); }
    finally { signal.removeEventListener('abort', cancel); }
  }
  async pauseRemote(ms) {
    // Concurrent limits share the latest deadline instead of stacking delays.
    this.pauseUntil = Math.max(this.pauseUntil, Date.now() + ms);
    if (!this.remotePause) this.remotePause = (async () => {
      let deadline;
      do {
        deadline = this.pauseUntil;
        await this.wait(Math.max(0, deadline - Date.now()));
      } while (this.pauseUntil > deadline);
    })();
    const pause = this.remotePause;
    try { await pause; }
    finally { if (this.remotePause === pause) { this.remotePause = null; this.pauseUntil = 0; this.wakeRequests(); } }
  }
  async refreshMeta() {
    if (this.active) throw Error('수집을 마친 뒤 패치 목록을 갱신해 주세요.');
    this.remoteFailure = null;
    const html = await this.remote(`${SOURCE}/statistics`, { json: false });
    const next = { ranks: RANKS, versions: parseVersions(html), checkedAt: new Date().toISOString(), source: 'live', ...(this.meta.dataGeneration ? { dataGeneration: this.meta.dataGeneration } : {}) };
    await atomicJson(path.join(this.dataDir, 'meta.json'), next); this.meta = next; return next;
  }
  async portrait(id) {
    const file = path.join(this.dataDir, 'portraits', `${id}.webp`);
    try { await fs.access(file); return true; } catch {}
    if (this.abort?.signal.aborted) throw Error('CANCELLED');
    const response = await this.request(`https://cf-cdn.ps-analytics.org/lolps/assets/img/champion-portraits/${id}_60.webp`, { signal: AbortSignal.any([this.abort?.signal ?? new AbortController().signal, AbortSignal.timeout(15000)]) });
    if (!response.ok || !response.headers.get('content-type')?.startsWith('image/')) throw Error('초상화를 불러오지 못했습니다.');
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > 1024 * 1024 || bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP') throw Error('초상화 형식이 올바르지 않습니다.');
    await fs.writeFile(file, bytes); await this.wait(120); return true;
  }
  publicJob(j) {
    const pairDone = Object.keys(j.pairDone ?? {}).length;
    const finishing = this.active === j.id && !['running', 'queued'].includes(j.status);
    return { id: j.id, status: finishing ? 'running' : j.status, condition: j.snapshot.condition, createdAt: j.snapshot.createdAt, message: j.message,
      phase: j.phase, champions: j.snapshot.champions.length, listsDone: Object.keys(j.snapshot.lists).length,
      pairsDone: pairDone, pairsTotal: j.pairs?.length ?? 0, matches: j.snapshot.matches.length,
      failures: Object.keys(j.errors ?? {}).length, missing: Object.values(j.pairDone ?? {}).filter(v => v === 'missing').length,
      updatedAt: j.updatedAt };
  }
  list() { return [...this.jobs.values()].map(j => this.publicJob(j)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)); }
  async save(j) { j.updatedAt = new Date().toISOString(); await atomicJson(path.join(this.dataDir, 'jobs', `${j.id}.json`), j); }
  async start({ rankId, versionId }) {
    if (this.active) throw Error('이미 수집 중입니다.');
    if (!RANKS.some(r => r.id === rankId)) throw Error('지원하지 않는 랭크입니다.');
    const version = this.meta.versions.find(v => v.id === versionId);
    if (!version) throw Error('패치 목록에서 버전을 선택해 주세요.');
    const id = randomUUID(), createdAt = new Date().toISOString();
    const j = { id, status: 'queued', phase: 'champions', message: '수집 준비 중', errors: {}, pairDone: {}, pairs: [],
      snapshot: { schemaVersion: 1, ruleVersion: 1, id, createdAt, condition: { rankId, versionId, patch: version.name, regionId: 0, laneId: 0 }, champions: [], lists: {}, matches: [], failures: [] } };
    this.jobs.set(id, j); this.active = id; this.abort = new AbortController();
    setMaxListeners(this.concurrency * 4 + 4, this.abort.signal);
    this.currentConcurrency = this.concurrency;
    this.remoteFailure = null;
    await this.save(j); this.work(j).catch(e => { console.error('수집 기록 저장 실패:', e.message); this.active = null; });
    return this.publicJob(j);
  }
  async resume(id) {
    if (this.active) throw Error('이미 수집 중입니다.');
    const j = this.jobs.get(id);
    if (!j || ['completed', 'running', 'queued'].includes(j.status)) throw Error('이어 수집할 작업이 없습니다.');
    j.status = 'queued'; j.errors = {};
    // Valid matches and confirmed empty responses survive a retry; failed requests are retried.
    for (const [key, state] of Object.entries(j.pairDone)) if (state === 'error') delete j.pairDone[key];
    this.active = id; this.abort = new AbortController();
    setMaxListeners(this.concurrency * 4 + 4, this.abort.signal);
    this.currentConcurrency = this.concurrency;
    this.remoteFailure = null;
    await this.save(j); this.work(j).catch(e => { console.error('수집 기록 저장 실패:', e.message); this.active = null; });
    return this.publicJob(j);
  }
  cancel(id) { if (this.active !== id) throw Error('현재 수집 중인 작업이 아닙니다.'); this.abort.abort(); return { ok: true }; }
  async work(j) {
    const c = j.snapshot.condition;
    const query = `region=0&version=${c.versionId}&tier=${c.rankId}&lane=0`;
    j.status = 'running'; let consecutive = 0;
    try {
      if (!j.snapshot.champions.length) {
        j.phase = 'champions'; j.message = '탑 1~4티어 챔피언 확인 중'; await this.save(j);
        j.snapshot.champions = normalizeChampions(await this.remote(`${SOURCE}/api/statistics/tierlist.json?${query}`));
        if (!j.snapshot.champions.length) throw Error('이 조건에는 탑 1~4티어 데이터가 없습니다. 다른 랭크 또는 이전 패치를 선택해 주세요.');
      }
      const eligible = new Set(j.snapshot.champions.map(ch => ch.id));
      j.phase = 'portraits';
      for (const ch of this.collectPortraits ? j.snapshot.champions : []) {
        if (this.abort.signal.aborted) throw Error('CANCELLED');
        j.message = `${ch.name} · 초상화 저장 중`;
        try { await this.portrait(ch.id); delete j.errors[`portrait:${ch.id}`]; }
        catch (e) { if (this.abort.signal.aborted) throw Error('CANCELLED'); j.errors[`portrait:${ch.id}`] = e.message; }
        await this.save(j);
      }
      j.phase = 'lists';
      for (const ch of j.snapshot.champions) {
        if (j.snapshot.lists[ch.id]) continue;
        if (this.abort.signal.aborted) throw Error('CANCELLED');
        j.message = `${ch.name} · 상대 목록 수집 중`;
        try {
          j.snapshot.lists[ch.id] = normalizeList(await this.remote(`${SOURCE}/api/champ/${ch.id}/versus.json?${query}`), eligible, ch.id);
          consecutive = 0;
        } catch (e) {
          if (e.fatal || e.message === 'CANCELLED') throw e;
          j.errors[`list:${ch.id}`] = e.message;
          if (++consecutive >= 4) throw Error('사이트 응답 오류가 반복되어 중단했습니다. 잠시 후 이어 수집해 주세요.');
        }
        await this.save(j);
      }
      j.pairs = planPairs(j.snapshot.lists); j.phase = 'matches'; await this.save(j);
      const names = new Map(j.snapshot.champions.map(ch => [ch.id, ch.name]));
      const pending = j.pairs.filter(({ a, b }) => !j.pairDone[pairKey(a, b)]);
      let checkpoint = Object.keys(j.pairDone).length + 10;
      const collectPair = async ({ a, b }) => {
        const key = pairKey(a, b);
        j.message = `${names.get(a)} ↔ ${names.get(b)} · 네 지표 수집 중`;
        try {
          const raw = await this.remote(`${SOURCE}/api/versus/stats.json?${query}&champion1=${a}&champion2=${b}`);
          const match = normalizeStats(raw, a, b);
          if (match) { j.snapshot.matches.push(match); j.pairDone[key] = 'ok'; }
          else j.pairDone[key] = 'missing';
          consecutive = 0;
        } catch (e) {
          if (e.fatal || e.message === 'CANCELLED') throw e;
          j.errors[`pair:${key}`] = e.message; j.pairDone[key] = 'error';
          if (++consecutive >= 4) throw Error('사이트 응답 오류가 반복되어 중단했습니다. 잠시 후 이어 수집해 주세요.');
        }
      };
      for (let offset = 0; offset < pending.length; offset += this.concurrency) {
        if (this.abort.signal.aborted) throw Error('CANCELLED');
        // Drain the batch before checkpointing or reporting a terminal job.
        const outcomes = await Promise.allSettled(pending.slice(offset, offset + this.concurrency).map(collectPair));
        const failure = outcomes.find(result => result.status === 'rejected');
        if (failure) throw failure.reason;
        if (Object.keys(j.pairDone).length >= checkpoint) {
          await this.save(j); checkpoint = Object.keys(j.pairDone).length + 10;
        }
      }
      j.status = Object.keys(j.errors).length ? 'partial' : 'completed';
      j.message = j.status === 'completed' ? '수집 완료' : '일부 요청 실패 · 성공한 데이터는 저장했습니다';
    } catch (e) { j.status = e.message === 'CANCELLED' ? 'cancelled' : 'failed'; j.message = e.message === 'CANCELLED' ? '수집 중단 · 이어 수집 가능' : e.message; }
    finally {
      j.snapshot.failures = Object.entries(j.errors).map(([key, message]) => ({ key, message }));
      j.snapshot.status = j.status; j.snapshot.expectedPairs = j.pairs.length;
      j.snapshot.finishedAt = new Date().toISOString();
      await this.save(j); this.active = null; this.abort = null;
    }
  }
}
