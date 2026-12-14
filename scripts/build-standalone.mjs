import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BOOTSTRAP_META } from '../lib/collector.mjs';
import { validateSnapshot } from '../public/analysis.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = async name => (await fs.readFile(path.join(root, name), 'utf8')).replace(/^\uFEFF/, '');
const json = async name => JSON.parse(await read(name));
const dataUrl = async (name, mime) => `data:${mime};base64,${(await fs.readFile(path.join(root, name))).toString('base64')}`;
const escapeJson = value => JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

export async function buildStandalone(destination = path.join(root, 'dist', 'TOPSIDE.html')) {
  const catalog = await json('public/champion-catalog.json'), portraits = {}, modules = {};
  for (const c of catalog) portraits[c.id] = await dataUrl(`public/assets/champions/${c.id}.png`, 'image/png');
  for (const name of ['analysis.js', 'champions.js', 'flow.js', 'app.js']) modules[name] = await read(`public/${name}`);
  let meta = structuredClone(BOOTSTRAP_META);
  try { meta = { ...meta, ...await json('.data/meta.json') }; } catch {}
  delete meta.dataGeneration;
  const snapshotsByCondition = new Map();
  let files = []; try { files = await fs.readdir(path.join(root, '.data', 'jobs')); } catch {}
  for (const file of files.filter(f => /^[\w-]+\.json$/.test(f))) {
    const job = await json(`.data/jobs/${file}`);
    if (job.status !== 'completed' || job.snapshot?.sample) continue;
    const snapshot = validateSnapshot(job.snapshot), key = `${snapshot.condition.rankId}:${snapshot.condition.versionId}`;
    const previous = snapshotsByCondition.get(key);
    if (!previous || previous.createdAt < snapshot.createdAt) snapshotsByCondition.set(key, snapshot);
  }
  const sample = await json('research/ui-sample.json');
  const snapshots = [...snapshotsByCondition.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  if (!snapshots.length) snapshots.push(validateSnapshot(sample));
  for (const snapshot of snapshots) if (!meta.versions.some(v => v.id === snapshot.condition.versionId)) meta.versions.push({ id: snapshot.condition.versionId, name: snapshot.condition.patch, patchDate: snapshot.createdAt.slice(0, 10) });
  meta.versions.sort((a, b) => b.id - a.id);
  const payload = { format: 'topside-standalone-v1', builtAt: new Date().toISOString(), meta, catalog, portraits, modules, snapshots, sample, assets: { poppy: await dataUrl('public/assets/poppy.png', 'image/png') } };
  let css = `${await read('public/styles.css')}\n${await read('public/flow.css')}`;
  const refs = [...css.matchAll(/url\(\s*(['"]?)(\/assets\/[^)'"\s]+)\1\s*\)/g)];
  for (const match of refs) {
    const ext = path.extname(match[2]), mime = ext === '.ttf' ? 'font/ttf' : ext === '.png' ? 'image/png' : null;
    if (!mime) throw Error(`배포판에 포함할 수 없는 자산: ${match[2]}`);
    css = css.replace(match[0], `url("${await dataUrl(`public${match[2]}`, mime)}")`);
  }
  const favicon = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#176e68"/><text x="16" y="24" font-size="25" font-family="sans-serif" font-weight="bold" text-anchor="middle" fill="white">t</text></svg>').toString('base64');
  let html = await read('public/index.html');
  html = html.replace(/<link rel="stylesheet"[^>]*>/g, '').replace(/<script type="module" src="\/app\.js"><\/script>/, '');
  html = html.replace('</head>', `<link rel="icon" href="data:image/svg+xml;base64,${favicon}"><style>${css}</style></head>`);
  const boot = `
const payload = JSON.parse(document.getElementById('standalone-payload').textContent);
globalThis.TOPSIDE_STANDALONE = payload;
const urls = new Map();
function moduleUrl(name) {
  if (urls.has(name)) return urls.get(name);
  const source = payload.modules[name];
  if (!source) throw Error('배포판 모듈 누락: ' + name);
  const rewritten = source.replace(/\\bfrom\\s*(['"])(\\.\\/[^'"]+)\\1/g, (_match, _quote, relative) => 'from ' + JSON.stringify(moduleUrl(relative.slice(2))));
  const url = URL.createObjectURL(new Blob([rewritten], {type: 'text/javascript'}));
  urls.set(name, url); return url;
}
try { await import(moduleUrl('app.js')); }
catch(error) { document.getElementById('main').textContent = '파일을 열지 못했어요. 최신 Chrome 또는 Edge에서 다시 열어 주세요. ' + error.message; }
`;
  html = html.replace('</body>', `<script id="standalone-payload" type="application/json">${escapeJson(payload)}</script><script type="module">${boot}</script></body>`);
  await fs.mkdir(path.dirname(destination), { recursive: true });
  await fs.writeFile(destination, html, 'utf8');
  return { file: destination, bytes: Buffer.byteLength(html), portraits: catalog.length, datasets: snapshots.map(s => ({ patch: s.condition.patch, rankId: s.condition.rankId, champions: s.champions.length, matches: s.matches.length, sample: !!s.sample })) };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) console.log(JSON.stringify(await buildStandalone(), null, 2));
