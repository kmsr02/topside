import { METRICS, LABELS, RANKS, createAnalyzer, validateSnapshot, directionalKey } from './analysis.js';
import { setChampionCatalog, matchesChampion, tierBadge, championPortraitUrl, championFace } from './champions.js';
import { startScreen, poolScreen, poolChoices, championTile, summaryScreen, workbenchNav, stepNumber, arrow, uiIcon } from './flow.js';

const $ = s => document.querySelector(s);
const standalone = globalThis.TOPSIDE_STANDALONE ?? null;
const storageKey = key => `${standalone ? 'topside.standalone' : 'topside'}.${key}`;
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (v, digits = 1) => Number.isFinite(v) ? v.toLocaleString('ko-KR', { maximumFractionDigits: digits }) : '—';
const stamp = date => date ? new Date(date).toLocaleString('ko-KR', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
const rankName = id => RANKS.find(r => r.id === id)?.name ?? '알 수 없음';
const icons = {
  overview: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  pool: '<circle cx="9" cy="8" r="3"/><path d="M3 21v-2a6 6 0 0 1 12 0v2M17 5a3 3 0 0 1 0 6M21 21v-2a6 6 0 0 0-4-5"/>',
  threats: '<path d="m12 3 10 18H2L12 3Z"/><path d="M12 9v5M12 17h.01"/>',
  recommendations: '<path d="m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5L12 3Z"/>',
  matrix: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18"/>',
  settings: '<path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="3"/><circle cx="16" cy="17" r="3"/>'
};
const icon = key => `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">${icons[key] ?? icons.overview}</svg>`;
const views = { overview: '데이터 선택', pool: '내 챔피언 폭', summary: '빈틈 살펴보기', threats: '취약 상대', recommendations: '연습 추천', matrix: '상성표', settings: '개인 보정 · 설정' };
const defaults = { pool: [], enemyOverrides: {}, pairOverrides: {}, weights: { breadth: 50, severe: 30, strong: 20 }, activeSnapshotId: null, personal: true };
function loadSettings() {
  try { return cleanSettings(JSON.parse(localStorage.getItem(storageKey('settings')) ?? '{}')); }
  catch { return structuredClone(defaults); }
}
function cleanSettings(input) {
  const s = structuredClone(defaults);
  if (!input || typeof input !== 'object') return s;
  s.pool = [...new Set((Array.isArray(input.pool) ? input.pool : []).filter(id => Number.isSafeInteger(id) && id > 0))].slice(0, 250);
  s.activeSnapshotId = typeof input.activeSnapshotId === 'string' ? input.activeSnapshotId : null;
  s.personal = input.personal !== false;
  for (const [id, o] of Object.entries(input.enemyOverrides ?? {})) if (/^\d+$/.test(id) && ['include', 'exclude'].includes(o?.action)) s.enemyOverrides[id] = { action: o.action, severity: o.severity === -2 ? -2 : -1, note: String(o.note ?? '').slice(0, 240) };
  for (const [key, o] of Object.entries(input.pairOverrides ?? {})) if (/^\d+:\d+$/.test(key) && [-2, -1, 1, 2].includes(o?.score)) s.pairOverrides[key] = { score: o.score, note: String(o.note ?? '').slice(0, 240) };
  for (const key of ['breadth', 'severe', 'strong']) { const n = Number(input.weights?.[key]); if (Number.isFinite(n) && n >= 0 && n <= 100) s.weights[key] = n; }
  if (!Object.values(s.weights).some(Boolean)) s.weights = defaults.weights;
  return s;
}
const state = { settings: loadSettings(), snapshots: [], snapshot: null, db: null, meta: null, jobs: [], loading: true, view: 'overview', query: '', tier: 'all', poolOrder: 'name', threatTier: 'all', setupRank: 2, setupVersions: [], pendingChampions: [], threatTab: 'severe', sort: 'overall', selected: [], job: null, batch: null, busy: false, detailId: null, detailTab: 'weak', match: null };
function persist() { try { localStorage.setItem(storageKey('settings'), JSON.stringify(state.settings)); } catch { toast('설정을 저장하지 못했습니다. 저장 공간을 확인해 주세요.'); } }
function persistBatch() { try { state.batch ? localStorage.setItem(storageKey('batch'), JSON.stringify(state.batch)) : localStorage.removeItem(storageKey('batch')); } catch {} }
let toastTimer;
function toast(message) { $('#toast').textContent = message; $('#toast').classList.add('visible'); clearTimeout(toastTimer); toastTimer = setTimeout(() => $('#toast').classList.remove('visible'), 4200); }
async function api(url, data) {
  if (standalone) {
    if (url === '/api/meta') return structuredClone(standalone.meta);
    if (url === '/api/jobs') return [];
    if (url === '/champion-catalog.json') return structuredClone(standalone.catalog);
    if (url === '/api/sample') return structuredClone(standalone.sample);
    throw Error('새 데이터는 로컬 수집 도구에서 수집한 JSON 백업을 가져와 주세요.');
  }
  const res = await fetch(url, data === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Topside-Token': state.meta?.token ?? '' }, body: JSON.stringify(data) });
  const value = await res.json(); if (!res.ok) throw Error(value.error ?? '요청 실패'); return value;
}
function openDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(standalone ? 'topside-standalone' : 'topside', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('snapshots', { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result); request.onerror = () => reject(Error('브라우저 저장소를 열 수 없습니다. 일반 브라우저 창에서 실행해 주세요.'));
  });
}
function storage(mode, action) {
  if (standalone && !state.db) {
    const store = {
      getAll: () => ({ result: structuredClone(state.memorySnapshots) }),
      put: value => { state.memorySnapshots = [...state.memorySnapshots.filter(s => s.id !== value.id), structuredClone(value)]; return { result: value.id }; },
      clear: () => { state.memorySnapshots = []; return { result: undefined }; },
    };
    const result = action(store).result;
    if (mode === 'readwrite') {
      try { localStorage.setItem(storageKey('snapshots'), JSON.stringify(state.memorySnapshots)); }
      catch { toast('이 브라우저에서는 자동 저장이 제한됩니다. 설정에서 JSON 백업을 내보내 주세요.'); }
    }
    return Promise.resolve(result);
  }
  return new Promise((resolve, reject) => {
    const tx = state.db.transaction('snapshots', mode), req = action(tx.objectStore('snapshots'));
    tx.oncomplete = () => resolve(req.result); tx.onerror = () => reject(Error('데이터 저장 실패 · 브라우저 저장 공간을 확인해 주세요.')); tx.onabort = tx.onerror;
  });
}
async function saveSnapshot(snapshot, activate = true) {
  validateSnapshot(snapshot); await storage('readwrite', store => store.put(snapshot));
  state.snapshots = (await storage('readonly', store => store.getAll())).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  if (activate) { state.settings.activeSnapshotId = snapshot.id; state.snapshot = snapshot; state.selected = []; persist(); }
}
const analyzer = () => createAnalyzer(state.snapshot ?? { champions: state.pendingChampions }, state.settings, state.settings.personal);
const scoreClass = score => score === 2 ? 'very-positive' : score === 1 ? 'slight-positive' : score === -2 ? 'very-negative' : score === -1 ? 'slight-negative' : 'unknown';
function badge(score, custom = false) { return `<span class="badge ${scoreClass(score)}">${esc(LABELS[score] ?? '확인 필요')}${custom ? ' · 개인' : ''}</span>`; }
function portrait(c, size = '', action = 'champion') {
  if (!c) return '';
  return `<button class="portrait ${size}" data-action="${action}" data-id="${c.id}" aria-label="${esc(c.name)} 상성 보기" title="${esc(c.name)} 상성 보기"><span class="portrait-fallback">${esc(c.name.slice(0, 1))}</span><img src="${championPortraitUrl(c.id)}" alt="${esc(c.name)}" loading="lazy">${stepNumber(state.view)>=3?tierBadge(c.tier):''}</button>`;
}
function empty(title, text, action = '') { return `<div class="empty"><div class="empty-symbol">${icon('matrix')}</div><h3>${title}</h3><p>${text}</p>${action}</div>`; }
function datasetBar() {
  return `<div class="dataset-bar"><div><span class="live-dot"></span><span>${state.snapshot?.sample ? `검증 표본 · ${state.snapshot.matches.length}개 상성만 포함` : state.snapshot && state.snapshot.status !== 'completed' ? '부분 수집 데이터' : '분석 데이터'}</span><select id="dataset-select" aria-label="분석할 저장 데이터"><option value="" ${!state.snapshot ? 'selected' : ''} disabled>수집한 데이터가 없습니다</option>${state.snapshots.map(s => `<option value="${esc(s.id)}" ${s.id === state.snapshot?.id ? 'selected' : ''}>${esc(s.condition.patch)} · ${rankName(s.condition.rankId)}${s.sample ? ' · 검증 표본' : s.status !== 'completed' ? ' · 부분 수집' : ''} · ${stamp(s.createdAt)}</option>`).join('')}</select></div><label class="switch-label"><input id="personal-toggle" type="checkbox" ${state.settings.personal ? 'checked' : ''}> 개인 보정 적용</label></div>`;
}
function progressPanel() {
  if (!state.job) return '';
  if (state.job.status === 'completed') return '';
  const j = state.job, total = j.pairsTotal || j.champions || 1;
  const value = j.phase === 'matches' ? j.pairsDone : j.phase === 'lists' ? j.listsDone : 0;
  const active = ['running', 'queued'].includes(j.status);
  return `<section class="collection-progress" aria-live="polite"><div><span class="${active ? 'spinner' : 'live-dot'}"></span><strong>${esc(j.message)}</strong><small>${esc(j.condition.patch)} · ${rankName(j.condition.rankId)}${state.batch?.remaining?.length ? ` · 이후 ${state.batch.remaining.length}개 패치` : ''}</small></div><progress value="${value}" max="${total}" aria-label="수집 진행률"></progress><div class="progress-caption"><span>상대 목록 ${j.listsDone}/${j.champions} · 상성 ${j.pairsDone}/${j.pairsTotal} · 표본 없음 ${j.missing ?? 0} · 실패 ${j.failures}</span>${active ? '<button class="text-button danger" data-action="cancel-collect">수집 중단</button>' : '<button class="text-button" data-action="dismiss-progress">닫기</button>'}</div></section>`;
}
function heading(kicker, title, description, aside = '') { return `<div class="page-heading"><div><h1>${title}</h1><p>${description}</p></div>${aside}</div>`; }
function threatView(a) {
  const rows = a.threats().filter(t => state.threatTier === 'all' || t.enemy.tier === Number(state.threatTier)), counts = Object.fromEntries(['severe', 'slight', 'unknown', 'excluded'].map(k => [k, rows.filter(t => t.state === k).length]));
  const filtered = rows.filter(t => t.state === state.threatTab);
  return `${heading('BLIND SPOTS', '어떤 상대를 준비할까요?', '1티어 상대부터 살펴보고, 내 경험에 맞게 취약 상대를 조정하세요.')}<div class="tier-quick-filter" role="group" aria-label="상대 챔피언 티어">${[['all','전체 상대'],['1','1티어 상대'],['2','2티어'],['3','3티어'],['4','4티어']].map(([value,label])=>`<button data-action="threat-tier" data-tier="${value}" aria-pressed="${state.threatTier===value}">${label}</button>`).join('')}</div><div class="tabs">${[['severe', '매우 약세'], ['slight', '근소 약세'], ['unknown', '확인 필요'], ['excluded', '내가 제외한 상대']].map(([k, label]) => `<button class="tab ${state.threatTab === k ? 'active' : ''}" data-action="threat-tab" data-tab="${k}">${label}<span>${counts[k]}</span></button>`).join('')}</div><section class="panel">${filtered.map(t => `<article class="threat-row"><div class="enemy-title">${portrait(t.enemy, 'large')}<div><h3>${esc(t.enemy.name)}</h3><small>${t.custom ? '개인 보정 적용' : `${t.enemy.tier}티어 · 픽률 ${fmt(t.enemy.pickRate, 2)}%`}</small></div></div><div class="pool-matchups">${t.entries.map(r => `<button class="mini-match ${scoreClass(r.score)}" data-action="match" data-a="${r.champion.id}" data-b="${t.enemy.id}" title="${esc(r.champion.name)} 상대 지표 보기">${championFace(r.champion)}<span class="mini-match-label">${esc(r.champion.name)}<small>${LABELS[r.score] ?? '확인 필요'}</small></span></button>`).join('')}</div><div class="row-actions">${t.severity ? badge(t.severity) : `<span class="badge unknown">${state.threatTab === 'excluded' ? '직접 제외' : '데이터 부족'}</span>`}<button class="text-button" data-action="${state.threatTab === 'excluded' ? 'restore-enemy' : 'exclude-enemy'}" data-id="${t.enemy.id}">${state.threatTab === 'excluded' ? '제외 해제' : '나는 상대할 수 있음'}</button></div></article>`).join('') || empty(!a.pool.length ? '내 챔피언 폭을 먼저 등록해 주세요' : '이 목록에 해당하는 상대가 없습니다', !a.pool.length ? '챔피언 폭을 선택하면 전체 취약점을 계산합니다.' : '다른 탭을 살펴보거나 경험상 어려운 상대를 직접 추가하세요.')}<div class="inline-form"><div><strong>통계와 달리, 나는 이 상대가 어렵다면</strong><p>직접 추가한 상대도 연습 추천의 목표에 포함됩니다.</p></div><select id="force-enemy" aria-label="취약 상대로 추가할 챔피언"><option value="">상대 선택</option>${a.champions.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select><select id="force-severity" aria-label="추가할 약세 정도"><option value="-1">근소 약세</option><option value="-2">매우 약세</option></select><button class="button secondary" data-action="include-enemy">취약 상대 추가</button></div></section>`;
}
function recommendationView(a) {
  const targets = a.threats().filter(t => t.severity), rows = a.recommend(state.selected, state.sort);
  const remaining = targets.filter(t => !state.selected.some(id => a.relation(id, t.enemy.id).score > 0));
  return `${heading('NEXT TO MASTER', '연습할 다음 한 수', '현재 챔피언 폭이 놓치는 상대를 새롭게 커버하는 챔피언을 찾습니다.')}<section class="plan-banner"><div><h2>취약 상대 ${targets.length}명 <span>→</span> ${remaining.length}명</h2><p>연습 후보를 담으면 남은 취약 상대에 맞춰 추천을 다시 계산합니다.</p></div><div class="practice-slots">${state.selected.map(id => `<div class="practice-pick">${portrait(a.byId.get(id))}<span class="practice-pick-name">${esc(a.byId.get(id)?.name)}</span><button class="remove-chip" data-action="practice-remove" data-id="${id}" aria-label="${esc(a.byId.get(id)?.name)} 연습 후보에서 제거">${uiIcon('close')}</button></div>`).join('') || '<span>아직 담은 챔피언이 없어요</span>'}</div></section><div class="toolbar"><div class="segmented">${[['overall', '종합 추천순'], ['breadth', '넓은 커버리지순'], ['severe', '매우 약세 보완순']].map(([k, label]) => `<button data-action="sort" data-sort="${k}" class="${state.sort === k ? 'active' : ''}">${label}</button>`).join('')}</div><span class="toolbar-caption">근소 강세 이상이면 커버 성공</span></div><div class="recommendation-grid">${targets.length && a.pool.length ? rows.filter(r => r.covered.length > 0).map((r, i) => `<article class="recommendation-card"><div class="rec-top"><span class="rank-number">${String(i + 1).padStart(2, '0')}</span><span class="tier-label">${r.candidate.tier} TIER</span></div><div class="rec-champion">${portrait(r.candidate, 'large')}<div><h2>${esc(r.candidate.name)}</h2><span>종합 점수 <strong class="mint">${fmt(r.score)}</strong> / 100</span></div></div><div class="rec-stats"><div><strong>${r.covered.length}<small> / ${r.total}</small></strong><span>넓은 커버리지</span></div><div><strong>${r.severeCovered.length}</strong><span>매우 약세 보완</span></div><div><strong>${r.strong.length}</strong><span>매우 강세 대응</span></div></div><div class="coverage-track"><progress value="${r.covered.length}" max="${r.total || 1}" aria-label="취약 상대 커버리지"></progress></div><div class="covered-enemies"><small>새로 커버하는 상대</small><div>${r.covered.map(t => `<button class="enemy-chip ${scoreClass(t.relation.score)}" data-action="match" data-a="${r.candidate.id}" data-b="${t.enemy.id}">${championFace(t.enemy, 'tiny')}<span>${esc(t.enemy.name)}</span>${t.relation.score === 2 ? uiIcon('external') : ''}</button>`).join('')}</div></div><p class="data-confidence">판정 가능 ${r.known}/${r.total} · 추가 후 취약 ${r.remaining}명${r.known < r.total ? ' · 미확인 상성 포함' : ''}</p><button class="button secondary full" data-action="practice-add" data-id="${r.candidate.id}">${uiIcon('plus')} 연습 후보에 담기</button></article>`).join('') : ''}</div>${!a.pool.length ? empty('내 챔피언을 먼저 알려 주세요', '챔피언 폭을 등록한 뒤 추천을 확인할 수 있습니다.') : !targets.length ? empty('확인된 취약 상대가 없습니다', '확인 필요 목록을 살펴보거나 경험상 어려운 상대를 추가해 주세요.') : !remaining.length ? empty('선택한 후보로 모두 커버할 수 있어요', '연습 후보를 내 챔피언 폭에 반영할 수 있습니다.', '<button class="button primary" data-action="commit-practice">선택한 후보를 내 챔피언 폭에 추가</button>') : !rows.some(r => r.covered.length > 0) ? empty('현재 데이터로 추천할 대응 픽이 없습니다', '미확인 상성은 커버 성공으로 세지 않습니다. 다른 랭크나 이전 패치 데이터를 확인해 보세요.') : ''}<div class="formula-note"><strong>추천 점수의 기준</strong><span>넓은 커버리지 ${state.settings.weights.breadth} · 매우 약세 보완 ${state.settings.weights.severe} · 매우 강세 대응 ${state.settings.weights.strong}</span><p>각 비율에 가중치를 적용합니다. 매우 약세 상대가 없으면 해당 항목을 제외하고 나머지 비율을 조정합니다.</p></div>`;
}
function matrixView(a) {
  const rows = a.pool.map(id => a.byId.get(id)), enemies = a.champions.filter(c => matchesChampion(c, state.query));
  return `${heading('MATCHUP MATRIX', '한눈에 보는 상성표', '초상화는 챔피언의 전체 상성, 색상 셀은 해당 상대의 지표를 엽니다.')}<div class="toolbar"><input id="champion-search" type="search" placeholder="상대 챔피언 검색" aria-label="상대 챔피언 검색" value="${esc(state.query)}"><div class="legend">${[2, 1, -1, -2].map(s => badge(s)).join('')}</div></div>${rows.length ? `<div class="matrix-scroll"><table class="matrix"><thead><tr><th>내 픽 / 상대</th>${enemies.map(c => `<th>${portrait(c, 'small')}<span>${esc(c.name)}</span></th>`).join('')}</tr></thead><tbody>${rows.map(c => `<tr><th>${portrait(c, 'small')}<span>${esc(c.name)}</span></th>${enemies.map(enemy => { const r = a.relation(c.id, enemy.id); return `<td>${c.id === enemy.id ? '<span class="mirror-cell">—</span>' : `<button class="matrix-cell ${scoreClass(r.score)}" data-action="match" data-a="${c.id}" data-b="${enemy.id}" aria-label="${esc(c.name)} 대 ${esc(enemy.name)}: ${LABELS[r.score] ?? r.reason}">${r.score === null ? '?' : r.score > 0 ? `+${r.score}` : r.score}${r.custom ? '•' : ''}</button>`}</td>`; }).join('')}</tr>`).join('')}</tbody></table></div>` : empty('내 챔피언 폭이 비어 있습니다', '내 챔피언 폭에서 챔피언을 선택하세요.')}`;
}
function settingsView(a) {
  const overrides = Object.entries(state.settings.enemyOverrides), pairs = Object.entries(state.settings.pairOverrides);
  return `${heading('MAKE IT YOURS', '개인 보정 · 설정', '원본 통계는 보존하고, 내 경험만 별도로 적용합니다.')}<div class="two-column"><section class="panel"><h2>직접 추가·제외한 상대</h2>${overrides.map(([id, o]) => `<div class="override-row">${championFace(a.byId.get(Number(id)))}<span>${esc(a.byId.get(Number(id))?.name ?? `챔피언 #${id}`)}</span>${o.action === 'exclude' ? '<span class="badge unknown">제외</span>' : badge(o.severity)}<button class="text-button" data-action="restore-enemy" data-id="${id}">원복</button><small>${esc(o.note)}</small></div>`).join('') || '<p class="muted">추가·제외한 상대가 없습니다.</p>'}</section><section class="panel"><h2>개별 상성 보정</h2>${pairs.map(([key, o]) => { const [own, enemy] = key.split(':').map(Number); return `<div class="override-row"><span class="override-pair">${championFace(a.byId.get(own))}<span>${esc(a.byId.get(own)?.name ?? `#${own}`)}</span><span aria-hidden="true">→</span>${championFace(a.byId.get(enemy))}<span>${esc(a.byId.get(enemy)?.name ?? `#${enemy}`)}</span></span>${badge(o.score)}<button class="text-button" data-action="reset-pair" data-key="${key}">원복</button><small>${esc(o.note)}</small></div>`; }).join('') || '<p class="muted">상성표의 셀을 눌러 개인 상성을 지정할 수 있습니다.</p>'}</section></div><section class="panel"><h2>추천 가중치</h2><p class="muted">세 항목의 상대적인 중요도를 조절합니다. 합계가 100일 필요는 없습니다.</p><div class="weights-form">${[['breadth', '넓은 커버리지'], ['severe', '매우 약세 보완'], ['strong', '매우 강세 대응']].map(([key, label]) => `<label>${label}<input type="number" min="0" max="100" value="${state.settings.weights[key]}" id="weight-${key}"></label>`).join('')}<button class="button secondary" data-action="save-weights">가중치 저장</button></div></section><section class="panel"><div class="section-header"><div><h2>백업과 복원</h2><p class="muted">브라우저 저장 데이터를 다른 PC나 브라우저로 옮길 수 있습니다. ${standalone ? '초상화는 이 HTML 파일 안에 함께 들어 있습니다.' : '초상화는 수집 도구의 로컬 폴더에 보관됩니다.'}</p></div><div class="button-group"><button class="button secondary" data-action="export">JSON 내보내기</button><button class="button subtle" data-action="import">백업 가져오기</button><button class="text-button" data-action="sample">검증 표본 열기</button></div></div></section><section class="panel"><h2>이 PC의 수집 이력</h2><p class="muted">브라우저 저장소를 지워도 로컬 수집 이력에서 데이터를 다시 불러올 수 있습니다.</p><div id="job-history">${state.jobs.map(j => `<div class="history-row"><div><strong>${esc(j.condition.patch)} · ${rankName(j.condition.rankId)}</strong><small>${stamp(j.createdAt)} · ${j.matches}개 상성 · ${esc(j.message)}</small></div>${['running', 'queued'].includes(j.status) ? '<span class="badge unknown">수집 중</span>' : `<div class="button-group"><button class="text-button" data-action="restore-job" data-id="${j.id}">브라우저로 불러오기</button>${j.status !== 'completed' ? `<button class="text-button mint" data-action="resume-job" data-id="${j.id}">이어 수집</button>` : ''}</div>`}</div>`).join('') || '<p class="muted">아직 수집 이력이 없습니다.</p>'}</div></section><div class="info-note">판정 기준: 솔로킬 0.4회 · CS 10개 · 경험치 200 · 포탑 방패 0.4개. 원본 수치의 차이를 사용하며 화면의 강조 여부는 무시합니다. 데이터 수집은 버튼을 누를 때만 시작합니다.</div>`;
}
function render() {
  const paneScroll = ['.roster-grid', '.selected-grid'].map(selector => [selector, $(selector)?.scrollTop ?? 0]);
  const a = analyzer(), step = stepNumber(state.view);
  document.body.dataset.step = String(step);
  if (state.loading) { $('#main').innerHTML = '<div class="boot-loading" role="status">저장된 챔피언 노트를 불러오고 있어요.</div>'; return; }
  const content = step === 1 ? startScreen(state, RANKS) : step === 2 ? poolScreen(state, a) : step === 3 ? summaryScreen(state, a)
    : workbenchNav(state.view) + datasetBar() + ({ threats: threatView, recommendations: recommendationView, matrix: matrixView, settings: settingsView }[state.view] ?? threatView)(a);
  $('#main').innerHTML = `<div id="collection-progress-slot">${progressPanel()}</div>` + content;
  if (step === 2) for (const [selector, top] of paneScroll) if ($(selector)) $(selector).scrollTop = top;
  document.title = `${views[state.view]} · TOPSIDE`;
}
function navigate(view) {
  if (view === 'collect') return showCollect();
  if (!views[view]) return;
  if (['summary','threats','recommendations','matrix'].includes(view) && (!state.snapshot || !analyzer().pool.length)) {
    view = 'pool'; toast('데이터가 준비되면 챔피언을 한 명 이상 선택해 주세요.');
  }
  state.view = view; state.query = ''; state.tier = 'all';
  if (location.hash.slice(1) !== view) location.hash = view;
  render(); window.scrollTo({ top: 0, behavior: 'instant' }); $('#main').focus({ preventScroll: true });
}
function togglePool(id, selected) {
  const a = analyzer();
  if (!a.byId.has(id)) return;
  const add = selected ?? !state.settings.pool.includes(id);
  state.settings.pool = add ? [...new Set([...state.settings.pool,id])] : state.settings.pool.filter(x=>x!==id);
  state.selected = state.selected.filter(x=>x!==id); persist(); render();
  const label = `${a.byId.get(id).name} ${add?'추가':'제외'} · 내 챔피언 ${analyzer().pool.length}명`;
  $('#selection-status').textContent = label;
  if ($('#detail-dialog').open) showChampion(state.detailId);
}
function showOpponent(id) {
  const a = analyzer(), row = a.threats().find(t=>t.enemy.id===id);
  if (!row) return;
  $('#detail-content').innerHTML = `<div class="modal-heading"><div class="champion-detail-title">${portrait(row.enemy,'large')}<h2>${esc(row.enemy.name)} 상대하기</h2></div><button class="close-button" data-action="close-dialog" aria-label="닫기">${uiIcon('close')}</button></div><p class="muted">내 챔피언으로 이 상대를 만났을 때의 상성이에요.</p><div class="opponent-picks">${row.entries.map(entry=>`<div class="opponent-pick ${scoreClass(entry.score)}">${portrait(entry.champion)}<strong>${esc(entry.champion.name)}</strong>${badge(entry.score,entry.custom)}<button class="text-button" data-action="match" data-a="${entry.champion.id}" data-b="${id}">지표 보기</button></div>`).join('') || '<p>같은 챔피언 간 상성은 분석하지 않아요.</p>'}</div>${row.state==='unknown'?'<p class="info-note">아직 판정할 수 없는 대응이 있어 무난 영역에 배치했어요. 반반 상성이 확인된 것은 아니에요.</p>':''}`;
  if (!$('#detail-dialog').open) $('#detail-dialog').showModal();
}
function showCollect() {
  if (standalone) {
    $('#collect-content').innerHTML = `<div class="modal-heading"><h2>새 데이터 가져오기</h2><button class="close-button" data-action="close-dialog" aria-label="닫기">${uiIcon('close')}</button></div><p class="muted">이 파일은 서버 없이 사용할 수 있는 분석 배포판이에요. 새 랭크·패치 데이터는 로컬 수집 도구에서 수집한 뒤 JSON 백업으로 가져오세요.</p><ol class="offline-steps"><li>로컬 도구의 start.cmd를 실행하고 데이터를 수집해요.</li><li>설정에서 JSON 내보내기를 선택해요.</li><li>이 화면에서 백업을 가져오면 분석 데이터가 추가돼요.</li></ol><button class="button primary full" data-action="import">JSON 백업 가져오기</button><p class="form-help">기존 데이터, 초상화, 개인 보정과 연습 추천은 인터넷 연결 없이 사용할 수 있어요.</p>`;
    if (!$('#collect-dialog').open) $('#collect-dialog').showModal();
    return;
  }
  const meta = state.meta;
  $('#collect-content').innerHTML = `<div class="modal-heading"><div><h2>데이터 수집</h2></div><button class="close-button" data-action="close-dialog" aria-label="닫기">${uiIcon('close')}</button></div><p class="muted">조회할 랭크와 패치를 골라 주세요.<br>시작 버튼을 누르기 전에는 상성 데이터를 수집하지 않습니다.</p><form id="collect-form"><label class="form-label">플레이어 랭크<select name="rankId">${RANKS.map(r => `<option value="${r.id}" ${r.id === (state.snapshot?.condition.rankId ?? 2) ? 'selected' : ''}>${r.name}</option>`).join('')}</select></label><div class="form-label patch-label"><span>패치 <small>여러 패치를 각각 저장합니다</small></span><button type="button" class="text-button" data-action="refresh-meta">패치 목록 갱신 ${uiIcon('refresh')}</button></div><div class="patch-options">${(meta?.versions ?? []).map((v, i) => `<label><input type="checkbox" name="versionId" value="${v.id}" ${i === 0 ? 'checked' : ''}><div><strong>${esc(v.name)}</strong><small>${i === 0 ? '최신 패치' : i === 1 ? '이전 패치' : '이전 버전'} · ${esc(v.patchDate)}</small></div>${i === 0 ? '<span class="count-pill">LATEST</span>' : ''}</label>`).join('')}</div><p class="form-help">패치 초기에는 이전 패치도 함께 선택하세요. 서로 다른 패치의 지표를 합산하지 않으며, 수집 후 분석 기준을 전환할 수 있습니다.</p><p class="form-help">패치 목록 확인: ${stamp(meta?.checkedAt)}${meta?.source === 'bundled' ? ' · 기본 목록, 필요하면 갱신하세요' : ''}</p><div class="collection-explain"><strong>수집 범위</strong><p>한국 · 탑 1~4티어 · 챔피언 초상화 · 상대 목록과 네 지표<br>수집은 순차 진행되며, 중단 후 이어갈 수 있습니다.</p></div><button class="button primary full" type="submit" ${state.busy || state.job && ['running', 'queued'].includes(state.job.status) ? 'disabled' : ''}>${state.job && ['running', 'queued'].includes(state.job.status) ? '현재 수집 중입니다' : '선택한 데이터 수집 시작'} ${uiIcon('down')}</button></form>`;
  if (!$('#collect-dialog').open) $('#collect-dialog').showModal();
}
function showChampion(id, tab = state.detailTab) {
  const a = analyzer(), c = a.byId.get(id); if (!c) return;
  state.detailId = id; state.detailTab = tab;
  const relations = a.champions.filter(enemy => enemy.id !== id).map(enemy => ({ enemy, ...a.relation(id, enemy.id) }));
  const groups = { weak: relations.filter(r => r.score < 0).sort((x, y) => x.score - y.score), strong: relations.filter(r => r.score > 0).sort((x, y) => y.score - x.score), unknown: relations.filter(r => r.score === null) };
  $('#detail-content').innerHTML = `<div class="modal-heading"><div class="champion-detail-title">${portrait(c, 'large')}<div><h2>${esc(c.name)}</h2><small>${esc(state.snapshot.condition.patch)} · ${rankName(state.snapshot.condition.rankId)}</small></div></div><button class="close-button" data-action="close-dialog" aria-label="닫기">${uiIcon('close')}</button></div><div class="detail-intro"><p>상대의 ‘지표 보기’ 버튼으로 근거를 확인하세요.<br>초상화 자체를 누르면 그 챔피언의 상성 목록으로 이동합니다.</p><button class="button secondary" data-action="toggle-pool" data-id="${id}">${a.pool.includes(id) ? uiIcon('check')+' 챔피언 폭에서 제거' : uiIcon('plus')+' 내 챔피언 폭에 추가'}</button></div><div class="tabs">${[['weak', '약세 상대'], ['strong', '강세 상대'], ['unknown', '확인 필요']].map(([key, name]) => `<button class="tab ${key === tab ? 'active' : ''}" data-action="detail-tab" data-tab="${key}">${name}<span>${groups[key].length}</span></button>`).join('')}</div><div class="opponent-grid">${groups[tab].map(r => `<article class="opponent-card ${scoreClass(r.score)}">${portrait(r.enemy)}<strong>${esc(r.enemy.name)}</strong>${badge(r.score, r.custom)}<button class="metric-link" data-action="match" data-a="${id}" data-b="${r.enemy.id}" aria-label="${esc(c.name)} 대 ${esc(r.enemy.name)} 지표 보기">지표 보기 ${uiIcon('external')}</button></article>`).join('')}</div>${groups[tab].length ? '' : empty('해당하는 상대가 없습니다', '다른 분류를 선택해 보세요.')}<p class="form-help">네 지표 중 같은 방향으로 기준 2개 이상 충족 시 ‘매우’로 분류합니다. 모든 값은 ${esc(c.name)} 기준입니다.</p>`;
  if (!$('#detail-dialog').open) $('#detail-dialog').showModal();
}
function showMatch(own, enemy) {
  const a = analyzer(), c = a.byId.get(own), d = a.byId.get(enemy); if (!c || !d || own === enemy) return;
  state.match = { own, enemy };
  const r = a.relation(own, enemy), list = state.snapshot.lists?.[own]?.[enemy];
  const override = state.settings.pairOverrides[directionalKey(own, enemy)];
  $('#match-content').innerHTML = `<div class="modal-heading"><div><h2>상성의 근거</h2></div><button class="close-button" data-action="close-dialog" aria-label="닫기">${uiIcon('close')}</button></div><div class="match-versus"><div>${portrait(c, 'large')}<strong>${esc(c.name)}</strong></div><div><span>VS</span>${badge(r.score, r.custom)}<small>${esc(r.reason)}</small></div><div>${portrait(d, 'large')}<strong>${esc(d.name)}</strong></div></div><div class="match-meta">${esc(state.snapshot.condition.patch)} · ${rankName(state.snapshot.condition.rankId)} · 표본 ${fmt(r.count, 0)}판${r.count && r.count < 50 ? ' · 적은 표본' : ''}</div><div class="metric-color-legend"><span><i class="legend-positive"></i>내 챔피언에게 유리</span><span><i class="legend-negative"></i>내 챔피언에게 불리</span><span>진한 색: 기준 충족 · 옅은 색: 기준 미충족</span></div><div class="metric-table-scroll"><table class="metric-table"><thead><tr><th>지표 / 기준</th><th><span class="metric-champion-heading">${championFace(c)}<span>${esc(c.name)}</span></span></th><th><span class="metric-champion-heading">${championFace(d)}<span>${esc(d.name)}</span></span></th><th>차이</th><th>충족</th></tr></thead><tbody>${METRICS.map(m => { const metric = r.metrics.find(x => x.key === m.key); const dir = metric?.direction; const tone = metric?.delta > 0 ? 1 : metric?.delta < 0 ? -1 : 0; const emphasis = Math.abs(dir ?? 0) === 1 ? 2 : 1; const ownTone = tone ? scoreClass(tone * emphasis) : 'unknown'; const enemyTone = tone ? scoreClass(-tone * emphasis) : 'unknown'; return `<tr class="metric-row ${tone > 0 ? 'metric-row-positive' : tone < 0 ? 'metric-row-negative' : 'metric-row-neutral'}"><th>${m.label}<small>차이 ${m.threshold}${m.unit} 이상</small></th><td class="metric-reading ${ownTone}">${fmt(metric?.own, 4)}</td><td class="metric-reading ${enemyTone}">${fmt(metric?.opponent, 4)}</td><td class="metric-difference ${ownTone}">${metric?.delta > 0 ? '+' : ''}${fmt(metric?.delta, 4)}</td><td>${dir === 1 ? '<span class="badge very-positive">유리</span>' : dir === -1 ? '<span class="badge very-negative">불리</span>' : `<span class="muted">${dir === null || dir === undefined ? '자료 없음' : '미충족'}</span>`}</td></tr>`; }).join('')}</tbody></table></div><p class="form-help">표시값은 소수점 4자리까지 표시합니다. 판정은 반올림 전 원본 수치로 계산합니다.<br>사이트 목록: ${list ? list.group === 'easy' ? '상대하기 쉬움' : '상대하기 어려움' : '해당 방향의 목록 데이터 없음'} · 유리 ${r.favorable ?? 0}개 / 불리 ${r.unfavorable ?? 0}개 충족</p><a class="source-link" href="https://lol.ps/versus?region=0&version=${state.snapshot.condition.versionId}&tier=${state.snapshot.condition.rankId}&lane=0&champion1=${own}&champion2=${enemy}" target="_blank" rel="noopener noreferrer">lol.ps에서 원본 보기 ${uiIcon('external')}</a><section class="personal-match"><h3>내 경험으로 보정하기</h3><p class="muted">${esc(c.name)}로 ${esc(d.name)}를 상대할 때만 적용합니다.</p><div class="inline-inputs"><select id="pair-score" aria-label="개인 상성 선택"><option value="">통계 기준 사용</option>${[2, 1, -1, -2].map(s => `<option value="${s}" ${override?.score === s ? 'selected' : ''}>${LABELS[s]}</option>`).join('')}</select><input id="pair-note" placeholder="메모 (선택)" aria-label="개인 상성 메모" maxlength="240" value="${esc(override?.note ?? '')}"><button class="button secondary" data-action="save-pair">보정 저장</button></div></section>`;
  if (!$('#match-dialog').open) $('#match-dialog').showModal();
}
async function beginCollection(rankId, versions) {
  state.busy = true;
  try {
    const [first, ...remaining] = versions;
    state.batch = { rankId, remaining, jobId: null, stop: false };
    const j = await api('/api/jobs', { rankId, versionId: first });
    state.job = j; state.batch.jobId = j.id; state.pendingChampions = []; persistBatch();
    $('#collect-dialog').close(); render(); toast('데이터 수집을 시작했습니다. 다른 화면을 이용해도 계속 진행됩니다.'); pollJob();
  } finally { state.busy = false; }
}
let polling = false;
async function pollJob() {
  if (polling) return; polling = true;
  try {
    while (state.job && state.batch) {
      const j = await api(`/api/jobs/${state.batch.jobId}`); state.job = j;
      if (j.champions && !state.snapshot && state.pendingChampions.length !== j.champions) { state.pendingChampions = await api(`/api/jobs/${j.id}/roster`); render(); }
      const slot = $('#collection-progress-slot'); if (slot) slot.innerHTML = progressPanel();
      if (!['running', 'queued'].includes(j.status)) {
        const snapshot = await api(`/api/jobs/${j.id}/result`);
        if (snapshot.champions.length) await saveSnapshot(snapshot);
        state.jobs = await api('/api/jobs');
        if (j.status === 'completed' && state.batch.remaining.length && !state.batch.stop) {
          const versionId = state.batch.remaining.shift();
          const next = await api('/api/jobs', { rankId: state.batch.rankId, versionId });
          state.job = next; state.batch.jobId = next.id; persistBatch(); render(); continue;
        }
        state.batch = null; persistBatch(); render();
        toast(j.status === 'completed' ? '선택한 데이터 수집을 마치고 브라우저에 저장했습니다.' : j.message); break;
      }
      await new Promise(r => setTimeout(r, 1200));
    }
  } catch (e) { toast(`수집 상태 확인 실패: ${e.message} · 설정의 수집 이력에서 다시 확인해 주세요.`); }
  finally { polling = false; }
}
async function importBackup(file) {
  if (!file) return; if (file.size > 25 * 1024 * 1024) throw Error('25MB 이하의 백업을 선택해 주세요.');
  const data = JSON.parse(await file.text());
  if (data.format !== 'topside-backup-v1' || !Array.isArray(data.snapshots) || data.snapshots.length > 100) throw Error('TOPSIDE 백업 파일이 아닙니다.');
  const snapshots = data.snapshots.map(validateSnapshot);
  const settings = cleanSettings(data.settings);
  for (const s of snapshots) await saveSnapshot(s, false);
  state.settings = settings; state.snapshot = state.snapshots.find(s => s.id === settings.activeSnapshotId) ?? state.snapshots[0] ?? null;
  if (standalone) {
    for (const snapshot of state.snapshots) if (!state.meta.versions.some(v => v.id === snapshot.condition.versionId)) state.meta.versions.push({ id: snapshot.condition.versionId, name: snapshot.condition.patch, patchDate: snapshot.createdAt.slice(0, 10) });
    state.meta.versions.sort((a, b) => b.id - a.id);
    state.setupRank = state.snapshot?.condition.rankId ?? state.setupRank;
    state.setupVersions = [state.snapshot?.condition.versionId].filter(Boolean);
    if ($('#collect-dialog').open) $('#collect-dialog').close();
  }
  persist(); state.selected = []; render(); toast('백업을 가져왔습니다. 개인 설정도 복원했습니다.');
}

document.addEventListener('error', event => { if (event.target instanceof HTMLImageElement) { event.target.hidden = true; } }, true);
document.addEventListener('load', event => { if (event.target instanceof HTMLImageElement) event.target.parentElement.classList.add('image-ready'); }, true);
document.addEventListener('click', async event => {
  const button = event.target.closest('[data-action]'); if (!button || button.disabled) return;
  const action = button.dataset.action, id = Number(button.dataset.id);
  try {
    if (action === 'navigate') return navigate(button.dataset.view);
    if (action === 'collect') return showCollect();
    if (action === 'pool-order') { state.poolOrder = button.dataset.order; if ($('.roster-grid')) $('.roster-grid').scrollTop = 0; render(); return; }
    if (action === 'threat-tier') { state.threatTier = button.dataset.tier; render(); return; }
    if (action === 'opponent') return showOpponent(id);
    if (action === 'use-current') return navigate(analyzer().pool.length ? 'summary' : 'pool');
    if (action === 'refresh-start-meta') {
      button.disabled = true;
      try { state.meta = await api('/api/meta/refresh', {}); render(); toast('최신 패치 목록을 확인했어요.'); }
      finally { button.disabled = false; }
      return;
    }
    if (action === 'close-dialog') { button.closest('dialog').close(); return; }
    if (action === 'champion') { if ($('#match-dialog').open) $('#match-dialog').close(); return showChampion(id); }
    if (action === 'detail-tab') return showChampion(state.detailId, button.dataset.tab);
    if (action === 'match') return showMatch(Number(button.dataset.a), Number(button.dataset.b));
    if (action === 'toggle-pool') return togglePool(id);
    if (action === 'threat-tab') { state.threatTab = button.dataset.tab; render(); return; }
    if (action === 'sort') { state.sort = button.dataset.sort; render(); return; }
    if (action === 'practice-add') { if (!state.selected.includes(id)) state.selected.push(id); render(); return; }
    if (action === 'practice-remove') { state.selected = state.selected.filter(x => x !== id); render(); return; }
    if (action === 'commit-practice') { state.settings.pool = [...new Set([...state.settings.pool, ...state.selected])]; state.selected = []; persist(); render(); toast('내 챔피언 폭에 반영했습니다.'); return; }
    if (action === 'exclude-enemy') { state.settings.enemyOverrides[id] = { action: 'exclude', note: '' }; persist(); render(); return; }
    if (action === 'restore-enemy') { delete state.settings.enemyOverrides[id]; persist(); render(); return; }
    if (action === 'include-enemy') {
      const enemy = Number($('#force-enemy').value); if (!enemy) return toast('추가할 상대를 선택해 주세요.');
      state.settings.enemyOverrides[enemy] = { action: 'include', severity: Number($('#force-severity').value), note: '' }; state.settings.personal = true;
      persist(); render(); toast('취약 상대로 추가했습니다.'); return;
    }
    if (action === 'save-pair') {
      const key = directionalKey(state.match.own, state.match.enemy), score = $('#pair-score').value;
      if (score) state.settings.pairOverrides[key] = { score: Number(score), note: $('#pair-note').value.trim() }; else delete state.settings.pairOverrides[key];
      state.settings.personal = true; persist(); render();
      if ($('#detail-dialog').open) showChampion(state.detailId); showMatch(state.match.own, state.match.enemy); toast('개인 상성 보정을 저장했습니다.'); return;
    }
    if (action === 'reset-pair') { delete state.settings.pairOverrides[button.dataset.key]; persist(); render(); return; }
    if (action === 'save-weights') {
      const w = Object.fromEntries(['breadth', 'severe', 'strong'].map(key => [key, Number($(`#weight-${key}`).value)]));
      if (Object.values(w).some(x => !Number.isFinite(x) || x < 0 || x > 100) || !Object.values(w).some(Boolean)) return toast('0~100 사이의 가중치를 입력하고 하나 이상을 0보다 크게 설정하세요.');
      state.settings.weights = w; persist(); render(); toast('추천 가중치를 저장했습니다.'); return;
    }
    if (action === 'refresh-meta') { button.disabled = true; button.textContent = '목록 확인 중…'; try { state.meta = await api('/api/meta/refresh', {}); showCollect(); toast('최신 패치 목록을 확인했습니다.'); } catch (e) { button.disabled = false; button.innerHTML = '패치 목록 갱신 ' + uiIcon('refresh'); throw e; } return; }
    if (action === 'cancel-collect') {
      if (!state.batch || !state.job) return;
      state.batch.stop = true; state.batch.remaining = []; persistBatch(); await api(`/api/jobs/${state.job.id}/cancel`, {});
      toast('중단 요청을 보냈습니다. 수집한 데이터는 유지합니다.'); return;
    }
    if (action === 'dismiss-progress') { state.job = null; render(); return; }
    if (action === 'resume-job') {
      const j = await api(`/api/jobs/${button.dataset.id}/resume`, {}); state.job = j;
      state.batch = { rankId: j.condition.rankId, remaining: [], jobId: j.id, stop: false }; persistBatch(); render(); pollJob(); return;
    }
    if (action === 'restore-job') { await saveSnapshot(await api(`/api/jobs/${button.dataset.id}/result`)); render(); toast('수집 데이터를 브라우저로 불러왔습니다.'); return; }
    if (action === 'sample') { await saveSnapshot(await api('/api/sample')); if (!state.settings.pool.length) state.settings.pool = [24]; persist(); render(); toast('일부 챔피언만 담은 실제 검증 표본입니다. 전체 분석을 위해서는 데이터를 수집해 주세요.'); return; }
    if (action === 'export') {
      const content = { format: 'topside-backup-v1', exportedAt: new Date().toISOString(), settings: state.settings, snapshots: state.snapshots };
      const url = URL.createObjectURL(new Blob([JSON.stringify(content, null, 2)], { type: 'application/json' }));
      const a = document.createElement('a'); a.href = url; a.download = `topside-backup-${new Date().toISOString().slice(0, 10)}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); toast('백업 파일을 내보냈습니다.'); return;
    }
    if (action === 'import') $('#import-file').click();
  } catch (e) { toast(e.message); }
});
document.addEventListener('submit', async event => {
  if (event.target.id === 'start-form') {
    event.preventDefault();
    if (state.busy || !state.meta) return;
    const form = new FormData(event.target), versions = form.getAll('versionId').map(Number), rankId = Number(form.get('rankId'));
    if (!versions.length) return toast('분석할 패치를 하나 이상 골라 주세요.');
    state.setupRank = rankId; state.setupVersions = versions;
    const saved = versions.map(versionId=>state.snapshots.find(s=>s.condition.rankId===rankId && s.condition.versionId===versionId && s.status==='completed' && !s.sample));
    if (saved.every(Boolean)) { state.snapshot = saved[0]; state.settings.activeSnapshotId = saved[0].id; state.selected = []; persist(); return navigate('pool'); }
    if (standalone) { toast('선택한 조건의 저장 데이터가 없어요. JSON 백업을 가져오거나 저장된 조건을 선택해 주세요.'); showCollect(); return; }
    if (state.job && ['running','queued'].includes(state.job.status)) {
      if (state.job.condition.rankId!==rankId || !versions.includes(state.job.condition.versionId)) return toast('다른 조건의 데이터를 수집 중이에요. 수집을 마치거나 중단한 뒤 다시 선택해 주세요.');
      return navigate('pool');
    }
    const previous = state.snapshot;
    try { state.snapshot = null; await beginCollection(rankId,versions); navigate('pool'); }
    catch (error) { state.snapshot = previous; state.batch = null; persistBatch(); render(); toast(error.message); }
    return;
  }
  if (event.target.id !== 'collect-form') return; event.preventDefault(); if (state.busy) return;
  const form = new FormData(event.target), versions = form.getAll('versionId').map(Number);
  if (!versions.length) return toast('수집할 패치를 하나 이상 선택해 주세요.');
  const submit = event.target.querySelector('[type="submit"]'); submit.disabled = true;
  try { await beginCollection(Number(form.get('rankId')), versions); }
  catch (e) { state.batch = null; persistBatch(); submit.disabled = false; toast(e.message); }
});
document.addEventListener('change', async event => {
  try {
    if (event.target.closest('#start-form')) {
      const form = new FormData($('#start-form')); state.setupRank = Number(form.get('rankId')); state.setupVersions = form.getAll('versionId').map(Number);
    }
    if (event.target.id === 'dataset-select') { state.snapshot = state.snapshots.find(s => s.id === event.target.value); state.settings.activeSnapshotId = state.snapshot.id; state.selected = []; persist(); render(); }
    if (event.target.id === 'personal-toggle') { state.settings.personal = event.target.checked; persist(); render(); }
    if (event.target.id === 'tier-filter') { state.tier = event.target.value; render(); }
    if (event.target.id === 'import-file') { await importBackup(event.target.files[0]); event.target.value = ''; }
  } catch (e) { toast(e.message); }
});
function updateSearch(event) {
  if (event.target.id !== 'champion-search' || event.isComposing || state.query === event.target.value) return;
  state.query = event.target.value;
  if (state.view === 'pool') {
    const a=analyzer(), choices=poolChoices(state,a);
    $('.roster-grid').innerHTML=choices.map(c=>championTile(c,{draggable:true})).join('');
    $('.roster-grid').scrollTop=0;
    $('.roster-caption>span').textContent=`${choices.length}명`;
    let empty=$('.roster-dropzone .list-empty');
    if (!empty) { empty=document.createElement('p'); empty.className='list-empty'; $('.roster-dropzone').append(empty); }
    empty.hidden=choices.length>0;
    empty.textContent=!a.champions.length?'선택한 조건의 챔피언 목록을 준비하고 있어요.':state.query?'검색 결과가 없어요. 다른 이름으로 찾아보세요.':'목록의 챔피언을 모두 담았어요.';
  } else if (state.view === 'matrix') {
    const template=document.createElement('template'); template.innerHTML=matrixView(analyzer());
    const matrix=template.content.querySelector('.matrix-scroll');
    if (matrix && $('.matrix-scroll')) $('.matrix-scroll').replaceWith(matrix);
  }
}
document.addEventListener('input', updateSearch);
document.addEventListener('compositionend', updateSearch);
window.addEventListener('hashchange', () => { const view = location.hash.slice(1); if (views[view] && state.view !== view) navigate(view); });
let pointerDrag = null, ignoreClickUntil = 0, lastDraggedId = null;
function clearPointerDrag() {
  if (!pointerDrag) return;
  const drag=pointerDrag; pointerDrag=null;
  cancelAnimationFrame(drag.scrollFrame);
  drag.ghost?.remove();
  if (drag.active) { lastDraggedId=drag.id; ignoreClickUntil=Date.now()+250; }
  document.body.classList.remove('champion-dragging');
  document.querySelectorAll('.drop-active,.dragging').forEach(el=>el.classList.remove('drop-active','dragging'));
  return drag;
}
function scrollWhileDragging() {
  const drag=pointerDrag;
  if (!drag?.active) return;
  const grid=drag.zone?.querySelector('.six-grid');
  const pane=grid && getComputedStyle(grid).overflowY==='auto' ? grid : null;
  const bounds=pane?.getBoundingClientRect() ?? {top:0,bottom:innerHeight};
  const edge=Math.min(60,(bounds.bottom-bounds.top)/4), y=drag.latestY;
  const speed=y<bounds.top+edge?-Math.ceil((bounds.top+edge-y)/4):y>bounds.bottom-edge?Math.ceil((y-bounds.bottom+edge)/4):0;
  if (speed) (pane ?? window).scrollBy(0,Math.max(-22,Math.min(22,speed)));
  drag.scrollFrame=requestAnimationFrame(scrollWhileDragging);
}
document.addEventListener('pointerdown', event=>{
  const tile=event.target.closest('[data-drag-origin]');
  if (!tile || event.button!==0 || event.pointerType==='touch') return;
  pointerDrag={id:Number(tile.dataset.id),origin:tile.dataset.dragOrigin,tile,x:event.clientX,y:event.clientY,latestY:event.clientY,pointerId:event.pointerId,active:false,ghost:null,zone:null,scrollFrame:0};
  tile.setPointerCapture(event.pointerId);
});
document.addEventListener('dragstart', event=>{ if (event.target.closest('[data-drag-origin]')) event.preventDefault(); });
document.addEventListener('pointermove', event=>{
  const drag=pointerDrag;
  if (!drag || event.pointerId!==drag.pointerId) return;
  drag.latestY=event.clientY;
  if (!drag.active && Math.hypot(event.clientX-drag.x,event.clientY-drag.y)<7) return;
  event.preventDefault();
  if (!drag.active) {
    drag.active=true; drag.ghost=drag.tile.cloneNode(true);
    drag.ghost.classList.add('drag-ghost'); drag.ghost.removeAttribute('data-action'); drag.ghost.removeAttribute('data-drag-origin'); drag.ghost.setAttribute('aria-hidden','true'); drag.ghost.tabIndex=-1;
    drag.ghost.style.width=`${drag.tile.getBoundingClientRect().width}px`; document.body.append(drag.ghost);
    drag.tile.classList.add('dragging'); document.body.classList.add('champion-dragging');
    drag.scrollFrame=requestAnimationFrame(scrollWhileDragging);
  }
  drag.ghost.style.left=`${event.clientX+12}px`; drag.ghost.style.top=`${event.clientY-25}px`;
  drag.zone=document.elementFromPoint(event.clientX,event.clientY)?.closest('[data-drop]') ?? null;
  document.querySelectorAll('.drop-active').forEach(el=>{if(el!==drag.zone)el.classList.remove('drop-active');});
  if (drag.zone && drag.zone.dataset.drop!==drag.origin) drag.zone.classList.add('drop-active');
});
document.addEventListener('pointerup', event=>{
  if (!pointerDrag || event.pointerId!==pointerDrag.pointerId) return;
  const zone=document.elementFromPoint(event.clientX,event.clientY)?.closest('[data-drop]');
  const drag=clearPointerDrag();
  if (drag.active && zone && zone.dataset.drop!==drag.origin) togglePool(drag.id,zone.dataset.drop==='pool');
});
document.addEventListener('pointercancel',clearPointerDrag);
window.addEventListener('blur',clearPointerDrag);
document.addEventListener('click',event=>{if(Date.now()<ignoreClickUntil && event.target.closest('[data-drag-origin]')?.dataset.id===String(lastDraggedId)){event.stopImmediatePropagation();event.preventDefault();}},true);
for (const dialog of document.querySelectorAll('dialog')) dialog.addEventListener('click', e => { if (e.target === dialog) { const rect = dialog.getBoundingClientRect(); if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) dialog.close(); } });

async function init() {
  state.view = views[location.hash.slice(1)] ? location.hash.slice(1) : 'overview';
  render();
  try {
    try { state.db = await openDB(); }
    catch (e) {
      if (!standalone) throw e;
      try { state.memorySnapshots = JSON.parse(localStorage.getItem(storageKey('snapshots')) ?? '[]').map(validateSnapshot); }
      catch { state.memorySnapshots = []; }
    }
    state.snapshots = (await storage('readonly', store => store.getAll())).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (standalone) {
      for (const snapshot of standalone.snapshots) if (!state.snapshots.some(s => s.id === snapshot.id)) await saveSnapshot(snapshot, false);
      document.body.classList.add('standalone-mode');
      const footer = document.querySelector('footer>span'); if (footer) footer.textContent = '단일 파일 · 내 브라우저에 저장되는 챔피언 노트';
    }
    state.snapshot = state.snapshots.find(s => s.id === state.settings.activeSnapshotId) ?? state.snapshots[0] ?? null;
    state.meta = await api('/api/meta'); state.jobs = await api('/api/jobs');
    if (state.meta.dataGeneration && localStorage.getItem('topside.dataGeneration') !== state.meta.dataGeneration) {
      await storage('readwrite', store => store.clear());
      state.snapshots = []; state.snapshot = null; state.settings.activeSnapshotId = null;
      state.batch = null; persist(); persistBatch();
      localStorage.setItem('topside.dataGeneration', state.meta.dataGeneration);
      const fresh = state.jobs.find(job => job.status === 'completed');
      if (fresh) await saveSnapshot(await api(`/api/jobs/${fresh.id}/result`));
    }
    state.setupRank = state.snapshot?.condition.rankId ?? 2;
    state.setupVersions = [state.snapshot?.condition.versionId ?? state.meta.versions[0]?.id].filter(Boolean);
    try { setChampionCatalog(await api('/champion-catalog.json')); } catch { /* Provider names and Korean keyboard aliases still work offline. */ }
    const active = state.jobs.find(j => ['running', 'queued'].includes(j.status));
    try { const saved = JSON.parse(localStorage.getItem(storageKey('batch'))); if (saved?.jobId && state.jobs.some(j => j.id === saved.jobId)) state.batch = saved; } catch {}
    if (active) { state.job = active; if (state.batch?.jobId !== active.id) state.batch = { rankId: active.condition.rankId, remaining: [], jobId: active.id, stop: false }; }
    else if (state.batch) state.job = state.jobs.find(j => j.id === state.batch.jobId);
    if (['summary','threats','recommendations','matrix'].includes(state.view) && (!state.snapshot || !analyzer().pool.length)) state.view='pool';
    state.loading = false;
    render(); if (state.batch && state.job) pollJob();
  } catch (e) { state.loading = false; render(); toast(`${e.message} · ${standalone ? '배포 파일을 다시 열거나 JSON 백업으로 복원해 주세요.' : 'start.cmd로 실행한 주소에서 열어 주세요.'}`); }
}
init();
