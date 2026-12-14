import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { setChampionCatalog, matchesChampion, koreanKeyboard, sortChampions, coverageGroups, tierBadge } from '../public/champions.js';
import { createAnalyzer } from '../public/analysis.js';

const catalog = JSON.parse(await fs.readFile(new URL('../public/champion-catalog.json',import.meta.url),'utf8'));
setChampionCatalog(catalog);
test('실제 챔피언 173명의 한글·영문·키보드 오타 별칭과 공백을 검색한다', () => {
  for (const c of catalog) {
    const saved = { id:c.id, name:c.name };
    assert.ok(matchesChampion(saved,c.name),c.name);
    assert.ok(matchesChampion(saved,c.englishName.toUpperCase()),c.englishName);
    assert.ok(matchesChampion(saved,koreanKeyboard(c.name)),c.name+' 영타');
    assert.ok(matchesChampion(saved,Array.from(c.name).join(' ')),c.name+' 공백');
  }
  const ornn = { id:516, name:'오른' }, lee = { id:64, name:'리 신' };
  assert.ok(matchesChampion(ornn,'dhfms'));
  assert.ok(matchesChampion(ornn,'Ornn'));
  for (const q of ['리신','리 신','리  신','LeeSin','lee sin','fltls']) assert.ok(matchesChampion(lee,q),q);
  assert.ok(matchesChampion(ornn,'  '));
  assert.equal(matchesChampion(ornn,'jax'),false);
});
test('가나다·티어 정렬의 동률은 가나다순이며 원본 목록을 바꾸지 않는다', () => {
  const records=[{id:24,name:'잭스',tier:1},{id:86,name:'가렌',tier:3},{id:27,name:'신지드',tier:1}];
  assert.deepEqual(sortChampions(records).map(c=>c.name),['가렌','신지드','잭스']);
  assert.deepEqual(sortChampions(records,'tier').map(c=>c.name),['신지드','잭스','가렌']);
  assert.equal(records[0].id,24);
});
test('데이터 부족은 무난 영역에만 배치하고 취약 판정·추천에서 커버 성공으로 추정하지 않는다', async () => {
  const sample=JSON.parse(await fs.readFile(new URL('../research/ui-sample.json',import.meta.url),'utf8'));
  sample.champions.push({id:516,name:'오른',tier:4});
  const a=createAnalyzer(sample,{pool:[24]}), groups=coverageGroups(a);
  assert.deepEqual([...groups.keys()],[-2,-1,0,1,2]);
  const unknown=groups.get(0).find(r=>r.enemy.id===516);
  assert.equal(unknown.state,'unknown');
  assert.equal(unknown.best,null);
  assert.equal(a.relation(24,516).score,null);
  assert.ok(groups.get(-2).some(r=>r.enemy.id===27));
  assert.ok(groups.get(2).some(r=>r.enemy.id===106));
  assert.equal([...groups.values()].flat().length,sample.champions.length);
  assert.ok(a.recommend().every(r=>!r.covered.some(row=>row.enemy.id===516)));
});
test('개인 제외는 무난 영역으로 옮기고 개인 추가는 약세 영역에 반영한다', async () => {
  const sample=JSON.parse(await fs.readFile(new URL('../research/ui-sample.json',import.meta.url),'utf8'));
  const a=createAnalyzer(sample,{pool:[24],enemyOverrides:{27:{action:'exclude'},106:{action:'include',severity:-1}}});
  const groups=coverageGroups(a);
  assert.equal(groups.get(0).find(r=>r.enemy.id===27).state,'excluded');
  assert.ok(groups.get(-1).some(r=>r.enemy.id===106));
});
test('LOL.PS 배지의 티어별 원본 색상과 접근 가능한 이름을 보존한다', () => {
  for(const [tier,color] of [[1,'#EB5757'],[2,'#F97C49'],[3,'#FAB519'],[4,'#00B480']]) {
    assert.ok(tierBadge(tier).includes(color));
    assert.ok(tierBadge(tier).includes(`aria-label="${tier}티어"`));
  }
  assert.equal(tierBadge(undefined),'');
});
