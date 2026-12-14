import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { METRICS, classify, normalizeStats, createAnalyzer, validateSnapshot } from '../public/analysis.js';

const champions = [1, 2, 3, 4, 5, 6].map(id => ({ id, name: `챔피언${id}`, tier: 1, pickRate: 2 }));
function match(a, b, score) {
  const raw = { count: 100, winRate: 50 };
  METRICS.forEach((m, i) => { raw[`${m.key}1`] = i < 2 && Math.abs(score) === 2 ? m.threshold * Math.sign(score) : 0; raw[`${m.key}2`] = 0; });
  return normalizeStats(raw, a, b);
}
function fixture() {
  return { schemaVersion: 1, id: 'fixture', createdAt: '2026-11-16T00:00:00Z', condition: { rankId: 2, versionId: 159, patch: '26.22' }, champions,
    lists: { 1: { 2: { group: 'difficult' }, 3: { group: 'difficult' }, 6: { group: 'easy' } }, 4: { 2: { group: 'easy' }, 3: { group: 'easy' } }, 5: { 2: { group: 'easy' }, 3: { group: 'easy' } } },
    matches: [match(1, 2, -2), match(1, 3, -1), match(1, 6, 1), match(4, 2, 2), match(4, 3, 1), match(5, 2, 1), match(5, 3, 2)] };
}
test('원본 기준치 바로 아래·경계·위, 양 방향에서 반올림 없이 판정', () => {
  for (const metric of METRICS) for (const sign of [1, -1]) for (const offset of [-1e-7, 0, 1e-7]) {
    const m = match(1, 2, 0); m.metrics[metric.key] = { a: sign * (metric.threshold + offset), b: 0 };
    const r = classify(m, 1).metrics.find(x => x.key === metric.key);
    assert.equal(r.direction, offset < 0 ? 0 : sign, `${metric.key}: ${sign}, ${offset}`);
  }
});
test('양측 각각 두 기준을 넘으면 혼합 상성으로 보류', () => {
  const m = match(1, 2, 2);
  for (const spec of METRICS.slice(2)) m.metrics[spec.key].a = -spec.threshold;
  const r = classify(m, 1, 'easy'); assert.equal(r.score, null); assert.equal(r.favorable, 2); assert.equal(r.unfavorable, 2);
});
test('누락된 지표는 숫자 0이나 반반으로 대체하지 않는다', () => {
  const m = match(1, 2, 2); m.metrics.csAt15Min.a = null;
  assert.equal(classify(m, 1, 'easy').score, null);
  assert.equal(normalizeStats({ count: 0 }, 1, 2), null);
  assert.equal(classify(null, 1, 'easy').score, null);
});
test('기준 미충족 또는 한 항목 충족이면 원본 목록으로 근소 분류', () => {
  const m = match(1, 2, 0); m.metrics.soloKillBefore15Min.a = 3;
  assert.equal(classify(m, 1, 'easy').score, 1);
  assert.equal(classify(m, 1, 'difficult').score, -1);
  assert.equal(classify(m, 1).score, null);
});
test('수집 방향을 뒤집으면 유불리와 원본 수치도 반대로 적용', () => {
  const m = match(2, 1, 2);
  assert.equal(classify(m, 1).score, -2);
  assert.equal(classify(m, 2).score, 2);
});
test('실제 확인한 세 상성이 계획의 결과와 일치', async () => {
  for (const [file, expected] of [['singed', -2], ['volibear', 2], ['garen', -2]]) {
    const raw = JSON.parse((await fs.readFile(new URL(`../research/sample-jax-${file}.json`, import.meta.url), 'utf8')).replace(/^\uFEFF/, '')).data;
    assert.equal(classify(normalizeStats(raw, 24, 27), 24).score, expected);
  }
});
test('내 챔피언 전체가 약세인 경우만 확정 취약으로 잡는다', () => {
  let a = createAnalyzer(fixture(), { pool: [1] });
  assert.equal(a.threats().find(t => t.enemy.id === 2).state, 'severe');
  assert.equal(a.threats().find(t => t.enemy.id === 3).state, 'slight');
  a = createAnalyzer(fixture(), { pool: [1, 4] });
  assert.equal(a.threats().find(t => t.enemy.id === 2).state, 'covered');
  assert.equal(a.threats().find(t => t.enemy.id === 3).state, 'covered');
});
test('풀의 미확인 상성이 있으면 매우 약세로 단정하지 않는다', () => {
  const a = createAnalyzer(fixture(), { pool: [1, 6] });
  assert.equal(a.threats().find(t => t.enemy.id === 2).state, 'unknown');
  assert.equal(a.threats().find(t => t.enemy.id === 4).state, 'unknown');
  assert.equal(createAnalyzer(fixture(), { pool: [] }).threats().length, 0);
});
test('종합 추천은 신규 커버리지·매우 약세 보완·매우 강세를 계산한다', () => {
  const a = createAnalyzer(fixture(), { pool: [1] });
  const recommendations = a.recommend();
  const four = recommendations.find(r => r.candidate.id === 4);
  assert.equal(four.covered.length, 2); assert.equal(four.severeCovered.length, 1); assert.equal(four.strong.length, 1); assert.equal(four.score, 90);
  assert.ok(!recommendations.some(r => r.candidate.id === 1));
  assert.equal(a.recommend([4]).find(r => r.candidate.id === 5).covered.length, 0);
  assert.equal(a.recommend([], 'severe')[0].severeCovered.length, 1);
});
test('매우 약세 목표가 없으면 가중치 분모를 조정한다', () => {
  const a = createAnalyzer(fixture(), { pool: [1], enemyOverrides: { 2: { action: 'exclude' } } });
  const r = a.recommend().find(r => r.candidate.id === 5);
  assert.equal(r.score, 100);
});
test('개인 보정과 강제 추가·제외가 원본을 변경하지 않는다', () => {
  const snapshot = fixture(), original = JSON.stringify(snapshot);
  const settings = { pool: [1], pairOverrides: { '1:2': { score: 1, note: '개인 경험' } }, enemyOverrides: { 6: { action: 'include', severity: -2 }, 3: { action: 'exclude' } } };
  const a = createAnalyzer(snapshot, settings);
  assert.equal(a.threats().find(t => t.enemy.id === 2).state, 'covered');
  assert.equal(a.threats().find(t => t.enemy.id === 6).state, 'severe');
  assert.equal(a.threats().find(t => t.enemy.id === 3).state, 'excluded');
  assert.equal(createAnalyzer(snapshot, settings, false).relation(1, 2).score, -2);
  assert.equal(JSON.stringify(snapshot), original);
});
test('백업의 5티어·잘못된 지표 거부', () => {
  assert.equal(validateSnapshot(fixture()).id, 'fixture');
  const bad = fixture(); bad.champions[0] = { ...bad.champions[0], tier: 5 };
  assert.throws(() => validateSnapshot(bad));
  const corrupt = fixture(); corrupt.matches[0].metrics.csAt15Min.a = '10'; assert.throws(() => validateSnapshot(corrupt));
});
