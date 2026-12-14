import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createServer } from '../server.mjs';
import { championPortraitUrl, CHAMPION_PORTRAIT_VERSION } from '../public/champions.js';
import { championTile } from '../public/flow.js';

test('모든 챔피언의 목록·선택 초상화를 외부 요청 없이 각자의 저장된 PNG로 제공한다', async t => {
  const catalog = JSON.parse(await fs.readFile(new URL('../public/champion-catalog.json', import.meta.url), 'utf8'));
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'topside-portraits-'));
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  let remoteRequests = 0;
  const { server } = await createServer({ dataDir, collectorOptions: { request: async () => { remoteRequests++; throw Error('초상화에 외부 통신이 필요하면 안 됩니다.'); } } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const uniquePortraits = new Set();
  for (const champion of catalog) {
    const url = championPortraitUrl(champion.id);
    assert.ok(url.endsWith(`?v=${CHAMPION_PORTRAIT_VERSION}`));
    for (const selected of [false, true]) assert.ok(championTile(champion, { selected }).includes(`src="${url}"`), champion.name);
    const expected = await fs.readFile(new URL(`../public/assets/champions/${champion.id}.png`, import.meta.url));
    assert.equal(expected.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', champion.name);
    assert.equal(expected.readUInt32BE(16), expected.readUInt32BE(20), champion.name);
    const response = await fetch(base + url);
    assert.equal(response.status, 200, champion.name);
    assert.equal(response.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), expected, champion.name);
    uniquePortraits.add(expected.toString('base64'));
  }
  assert.equal(uniquePortraits.size, catalog.length, '각 챔피언이 서로 다른 초상화를 사용해야 합니다.');
  assert.equal(remoteRequests, 0);
});
