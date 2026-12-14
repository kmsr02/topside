import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { buildStandalone } from '../scripts/build-standalone.mjs';
import { validateSnapshot, createAnalyzer } from '../public/analysis.js';

test('단일 HTML에 모듈·사진·글꼴·수집 데이터를 외부 파일 없이 포함한다', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'topside-standalone-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const report = await buildStandalone(path.join(dir, 'TOPSIDE.html'));
  const html = await fs.readFile(report.file, 'utf8');
  const payload = JSON.parse(html.match(/<script id="standalone-payload" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(payload.format, 'topside-standalone-v1');
  assert.equal(Object.keys(payload.portraits).length, payload.catalog.length);
  for (const c of payload.catalog) {
    const data = payload.portraits[c.id]; assert.ok(data.startsWith('data:image/png;base64,'), c.name);
    assert.equal(Buffer.from(data.split(',')[1], 'base64').subarray(0, 8).toString('hex'), '89504e470d0a1a0a', c.name);
  }
  for (const s of payload.snapshots) {
    validateSnapshot(s);
    assert.ok(s.matches.length > 0);
    const analyzer = createAnalyzer(s, { pool: [s.champions[0].id] });
    assert.equal(analyzer.champions.length, s.champions.length);
  }
  for (const name of ['app.js','analysis.js','flow.js','champions.js']) {
    assert.ok(payload.modules[name]);
    for (const [, dependency] of payload.modules[name].matchAll(/from\s*['"]\.\/([^'"]+)['"]/g)) assert.ok(payload.modules[dependency], dependency);
  }
  const shell = html.replace(/<script id="standalone-payload"[^>]*>[\s\S]*?<\/script>/, '');
  assert.ok(!/<script[^>]+src=/.test(shell));
  assert.ok(!/<link[^>]+rel="stylesheet"/.test(shell));
  assert.ok(!/url\(\s*['"]?\/assets\//.test(shell));
  assert.ok(shell.includes('data:font/ttf;base64,'));
  const boot = shell.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
  const bootPath = path.join(dir, 'boot.mjs'); await fs.writeFile(bootPath, boot);
  const checked = spawnSync(process.execPath, ['--check', bootPath], { encoding: 'utf8' });
  assert.equal(checked.status, 0, checked.stderr);
  assert.ok(payload.modules['app.js'].includes("if (standalone)"));
  assert.ok(payload.assets.poppy.startsWith('data:image/png;base64,'));
});

test('내장 모듈을 서버 통신 없이 초기화하고 파일 저장소 제한 시 대체 저장을 사용한다', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'topside-offline-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const { file } = await buildStandalone(path.join(dir, 'TOPSIDE.html'));
  const html = await fs.readFile(file, 'utf8');
  const payload = JSON.parse(html.match(/<script id="standalone-payload" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  const keys = ['TOPSIDE_STANDALONE','document','window','location','localStorage','indexedDB','fetch'];
  const previous = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  t.after(() => { for (const [key, descriptor] of previous) descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key]; });
  const nodes = new Map(), persisted = new Map();
  const element = () => ({ innerHTML: '', textContent: '', dataset: {}, classList: { add() {}, remove() {} }, focus() {} });
  let requests = 0;
  globalThis.TOPSIDE_STANDALONE = payload;
  globalThis.document = { body: element(), title: '', querySelector(selector) { if (!nodes.has(selector)) nodes.set(selector, element()); return nodes.get(selector); }, querySelectorAll: () => [], addEventListener() {} };
  globalThis.window = { addEventListener() {} };
  globalThis.location = { hash: '' };
  globalThis.localStorage = { getItem: key => persisted.get(key) ?? null, setItem: (key, value) => persisted.set(key, value), removeItem: key => persisted.delete(key) };
  globalThis.indexedDB = { open() { throw Error('파일에서 IndexedDB 사용 불가'); } };
  globalThis.fetch = () => { requests++; throw Error('단일 파일은 외부 통신 없이 초기화되어야 합니다.'); };
  const urls = new Map();
  function moduleUrl(name) {
    if (urls.has(name)) return urls.get(name);
    const source = payload.modules[name].replace(/\bfrom\s*(['"])(\.\/[^'"]+)\1/g, (_match, _quote, relative) => 'from ' + JSON.stringify(moduleUrl(relative.slice(2))));
    const url = 'data:text/javascript;base64,' + Buffer.from(source).toString('base64'); urls.set(name, url); return url;
  }
  await import(moduleUrl('app.js'));
  for (let i = 0; i < 50 && !nodes.get('#main')?.innerHTML.includes('start-screen'); i++) await new Promise(resolve => setImmediate(resolve));
  assert.ok(nodes.get('#main').innerHTML.includes('단일 파일 배포판'));
  assert.ok(nodes.get('#main').innerHTML.includes('data:image/png;base64,'));
  assert.ok(nodes.get('#main').innerHTML.includes('저장 데이터로 시작하기'));
  assert.equal(nodes.get('#toast')?.textContent ?? '', '');
  assert.equal(requests, 0);
  assert.equal(JSON.parse(persisted.get('topside.standalone.snapshots')).length, payload.snapshots.length);
});
