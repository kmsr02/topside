// Isolated browser QA: replay the six verified matches without contacting LOL.PS.
// This server is for testing only and never writes the real workspace's settings.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createServer } from '../server.mjs';
import { METRICS } from '../public/analysis.js';
import { normalizeChampions } from '../lib/collector.mjs';

const root = new URL('../', import.meta.url);
const sample = JSON.parse(await fs.readFile(new URL('research/ui-sample.json', root), 'utf8'));
const tierlist = JSON.parse(await fs.readFile(new URL('research/sample-tierlist.json', root), 'utf8'));
const champions = normalizeChampions(tierlist.data);
const read = async p => (await fs.readFile(new URL(p, root), 'utf8')).replace(/^\uFEFF/, '');
const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'topside-ui-'));
const request = async input => {
  const url = new URL(input);
  if (url.hostname === 'cf-cdn.ps-analytics.org') {
    const id = url.pathname.match(/(\d+)_60\.webp$/)[1];
    // The collector validates WebP bytes. Its replay cache is not used for UI
    // portraits; the UI serves each champion's own bundled official PNG.
    const replayId = [24,27,86,106].includes(Number(id)) ? id : 24;
    return new Response(await fs.readFile(new URL(`.data/portraits/${replayId}.webp`, root)), { headers: { 'Content-Type': 'image/webp' } });
  }
  if (url.pathname === '/statistics') return new Response(await read('research/lolps-versus-jax-singed.html'));
  if (url.pathname.includes('tierlist')) return Response.json({ data: champions.map(c => ({ championId: c.id, laneId: 0, opTier: c.tier, pickRate: c.pickRate, championInfo: { nameKr: c.name, nameUs:c.englishName } })) });
  if (url.pathname.endsWith('/versus.json')) {
    const id = url.pathname.match(/champ\/(\d+)/)[1], list = sample.lists[id] ?? {};
    return Response.json({ data: { counterChampionIdList: Object.keys(list).map(Number), counterWinrateList: Object.values(list).map(o => o.winRate), counterCountList: Object.values(list).map(o => o.count) } });
  }
  if (url.pathname.endsWith('/stats.json')) {
    const own = Number(url.searchParams.get('champion1')), enemy = Number(url.searchParams.get('champion2'));
    const m = sample.matches.find(m => m.a === own && m.b === enemy || m.b === own && m.a === enemy), flip = m?.a !== own;
    const data = m ? { count: m.count, winRate: flip ? 100 - m.winRateA : m.winRateA } : null;
    if (m) for (const spec of METRICS) { data[`${spec.key}1`] = m.metrics[spec.key][flip ? 'b' : 'a']; data[`${spec.key}2`] = m.metrics[spec.key][flip ? 'a' : 'b']; }
    return Response.json({ data });
  }
  throw Error('Unexpected replay request');
};
const { server, collector } = await createServer({ dataDir, collectorOptions: { request, delayMs: 20, sleep: ms => new Promise(r => setTimeout(r, Math.min(ms, 20))) } });
const start=collector.start.bind(collector);
collector.start=async args=>{const job=await start(args);collector.jobs.get(job.id).snapshot.sample=true;return job;};
server.listen(8766, '127.0.0.1', () => console.log('Isolated UI test: http://localhost:8766'));
process.on('SIGINT', () => server.close(() => process.exit()));
