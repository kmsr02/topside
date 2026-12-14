export const RULE_VERSION = 1;
export const METRICS = [
  { key: 'soloKillBefore15Min', label: '15분 전 솔로킬', threshold: .4, unit: '회' },
  { key: 'csAt15Min', label: '15분 CS', threshold: 10, unit: '개' },
  { key: 'xpAt15Min', label: '15분 경험치', threshold: 200, unit: '' },
  { key: 'turretPlatesTaken', label: '포탑 방패', threshold: .4, unit: '개' },
];
export const LABELS = { 2: '매우 강세', 1: '근소 강세', '-1': '근소 약세', '-2': '매우 약세' };
export const RANKS = [{ id: 2, name: '에메랄드+' }, { id: 13, name: '다이아+' }, { id: 3, name: '마스터+' }];
export const pairKey = (a, b) => `${Math.min(a, b)}:${Math.max(a, b)}`;
export const directionalKey = (a, b) => `${a}:${b}`;
const number = v => typeof v === 'number' && Number.isFinite(v);

export function normalizeStats(raw, a, b) {
  if (!raw || !number(raw.count) || raw.count <= 0) return null;
  const metrics = {};
  for (const m of METRICS) {
    const x = raw[`${m.key}1`], y = raw[`${m.key}2`];
    metrics[m.key] = { a: number(x) ? x : null, b: number(y) ? y : null };
  }
  return { a, b, count: raw.count, winRateA: number(raw.winRate) ? raw.winRate : null, metrics, fetchedAt: new Date().toISOString() };
}

export function classify(match, championId, group) {
  if (!match) return { score: null, reason: '상성 데이터 없음', metrics: [], favorable: 0, unfavorable: 0 };
  const reverse = championId === match.b;
  if (championId !== match.a && !reverse) return { score: null, reason: '상성 방향 불일치', metrics: [] };
  const metrics = METRICS.map(m => {
    const v = match.metrics?.[m.key];
    const own = reverse ? v?.b : v?.a, opponent = reverse ? v?.a : v?.b;
    const delta = number(own) && number(opponent) ? own - opponent : null;
    const direction = delta === null ? null : delta >= m.threshold ? 1 : delta <= -m.threshold ? -1 : 0;
    return { ...m, own: own ?? null, opponent: opponent ?? null, delta, direction };
  });
  const favorable = metrics.filter(m => m.direction === 1).length;
  const unfavorable = metrics.filter(m => m.direction === -1).length;
  const incomplete = metrics.some(m => m.direction === null);
  let score = null, reason;
  if (incomplete) reason = '일부 지표 누락';
  else if (favorable >= 2 && unfavorable >= 2) reason = '양측 기준 2개 충족 · 혼합 상성';
  else if (favorable >= 2) { score = 2; reason = `유리한 기준 ${favorable}개 충족`; }
  else if (unfavorable >= 2) { score = -2; reason = `불리한 기준 ${unfavorable}개 충족`; }
  else if (group === 'easy') { score = 1; reason = 'lol.ps 상대하기 쉬움 목록'; }
  else if (group === 'difficult') { score = -1; reason = 'lol.ps 상대하기 어려움 목록'; }
  else reason = '쉬움·어려움 목록에 없는 상대';
  return { score, reason, metrics, favorable, unfavorable, count: match.count };
}

export function createAnalyzer(snapshot, settings = {}, personal = true) {
  const matches = new Map((snapshot?.matches ?? []).map(m => [pairKey(m.a, m.b), m]));
  const champions = snapshot?.champions ?? [];
  const byId = new Map(champions.map(c => [c.id, c]));
  const pool = [...new Set(settings.pool ?? [])].filter(id => byId.has(id));
  function relation(a, b) {
    if (a === b) return { score: null, reason: '동일 챔피언 제외', metrics: [] };
    const group = snapshot?.lists?.[a]?.[b]?.group;
    const raw = classify(matches.get(pairKey(a, b)), a, group);
    const override = personal ? settings.pairOverrides?.[directionalKey(a, b)] : null;
    if (override && [-2, -1, 1, 2].includes(override.score))
      return { ...raw, rawScore: raw.score, score: override.score, custom: true, reason: override.note || '개인 상성 보정' };
    return raw;
  }
  function threats() {
    if (!pool.length) return [];
    return champions.map(enemy => {
      const entries = pool.filter(id => id !== enemy.id).map(id => ({ champion: byId.get(id), ...relation(id, enemy.id) }));
      const known = entries.filter(r => r.score !== null).sort((a, b) => b.score - a.score);
      const best = known[0] ?? null;
      const custom = personal ? settings.enemyOverrides?.[enemy.id] : null;
      let state = !entries.length ? 'mirror' : best?.score > 0 ? 'covered' : entries.some(r => r.score === null) ? 'unknown' : best?.score === -2 ? 'severe' : 'slight';
      if (custom?.action === 'exclude') state = 'excluded';
      if (custom?.action === 'include') state = custom.severity === -2 ? 'severe' : 'slight';
      return { enemy, entries, best, state, custom, severity: state === 'severe' ? -2 : state === 'slight' ? -1 : null };
    });
  }
  function recommend(selected = [], sort = 'overall') {
    const targets = threats().filter(t => t.state === 'severe' || t.state === 'slight');
    const remaining = targets.filter(t => !selected.some(id => relation(id, t.enemy.id).score > 0));
    const severe = remaining.filter(t => t.state === 'severe');
    const weights = settings.weights ?? { breadth: 50, severe: 30, strong: 20 };
    const availableWeight = Number(weights.breadth) + (severe.length ? Number(weights.severe) : 0) + Number(weights.strong);
    return champions.filter(c => !pool.includes(c.id) && !selected.includes(c.id)).map(candidate => {
      const evaluations = remaining.map(t => ({ ...t, relation: relation(candidate.id, t.enemy.id) }));
      const covered = evaluations.filter(t => t.relation.score > 0);
      const severeCovered = covered.filter(t => t.state === 'severe');
      const strong = covered.filter(t => t.relation.score === 2);
      const known = evaluations.filter(t => t.relation.score !== null).length;
      const numerator = (remaining.length ? covered.length / remaining.length * weights.breadth : 0)
        + (severe.length ? severeCovered.length / severe.length * weights.severe : 0)
        + (remaining.length ? strong.length / remaining.length * weights.strong : 0);
      return { candidate, covered, severeCovered, strong, known, total: remaining.length,
        remaining: remaining.length - covered.length, score: availableWeight ? 100 * numerator / availableWeight : 0 };
    }).sort((a, b) => {
      if (sort === 'breadth') return b.covered.length - a.covered.length || b.score - a.score || b.known - a.known || a.candidate.name.localeCompare(b.candidate.name, 'ko');
      if (sort === 'severe') return b.severeCovered.length - a.severeCovered.length || b.strong.length - a.strong.length || b.score - a.score || b.known - a.known;
      return b.score - a.score || b.covered.length - a.covered.length || b.known - a.known || a.candidate.name.localeCompare(b.candidate.name, 'ko');
    });
  }
  return { champions, byId, pool, relation, threats, recommend };
}

export function validateSnapshot(value) {
  if (!value || value.schemaVersion !== 1 || typeof value.id !== 'string' || value.id.length > 120) throw Error('지원하지 않는 데이터 형식입니다.');
  if (typeof value.createdAt !== 'string' || !Number.isFinite(Date.parse(value.createdAt))) throw Error('데이터 수집 시각이 올바르지 않습니다.');
  if (!value.condition || ![2, 13, 3].includes(value.condition.rankId) || !Number.isSafeInteger(value.condition.versionId) || value.condition.versionId <= 0 || typeof value.condition.patch !== 'string' || !/^\d+\.\d+$/.test(value.condition.patch)) throw Error('조회 조건이 올바르지 않습니다.');
  if (!Array.isArray(value.champions) || value.champions.length > 250 || !Array.isArray(value.matches) || value.matches.length > 32000) throw Error('챔피언·상성 데이터가 올바르지 않습니다.');
  const ids = new Set();
  for (const c of value.champions) {
    if (!Number.isSafeInteger(c.id) || c.id <= 0 || ids.has(c.id) || typeof c.name !== 'string' || c.name.length > 80 || ![1, 2, 3, 4].includes(c.tier)) throw Error('챔피언 목록이 올바르지 않습니다.');
    ids.add(c.id);
  }
  const pairs = new Set();
  for (const m of value.matches) {
    if (!ids.has(m.a) || !ids.has(m.b) || m.a === m.b || !number(m.count) || m.count <= 0) throw Error('상성 표본이 올바르지 않습니다.');
    const key = pairKey(m.a, m.b); if (pairs.has(key)) throw Error('중복된 상성 데이터입니다.'); pairs.add(key);
    for (const spec of METRICS) for (const side of ['a', 'b']) {
      const x = m.metrics?.[spec.key]?.[side];
      if (x !== null && !number(x)) throw Error('지표 값이 올바르지 않습니다.');
    }
  }
  return value;
}
