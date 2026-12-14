// Search aliases use official Riot names; the Korean keyboard form is derived,
// so new champions do not need a hand-maintained list of common typing mistakes.
let catalogById = new Map();
export function setChampionCatalog(records) { catalogById = new Map(records.map(c => [c.id, c])); }
// All champion views share the bundled portraits; the version refreshes cached images.
export const CHAMPION_PORTRAIT_VERSION = '16.22.1';
export const championPortraitUrl = id => globalThis.TOPSIDE_STANDALONE?.portraits?.[id] ?? `/assets/champions/${encodeURIComponent(id)}.png?v=${CHAMPION_PORTRAIT_VERSION}`;
// Inline portraits can sit inside a matchup button without nesting buttons.
export function championFace(champion, size = 'small') {
  if (!champion) return '';
  const initial = String(champion.name ?? '').slice(0, 1).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  return `<span class="champion-face face-${size}" aria-hidden="true"><span class="portrait-fallback">${initial}</span><img src="${championPortraitUrl(champion.id)}" alt="" loading="lazy" draggable="false"></span>`;
}
export const normalizeSearch = value => String(value ?? '').normalize('NFKC').replace(/[\s\p{P}\p{S}]/gu, '').toLowerCase();
const initial = ['r','R','s','e','E','f','a','q','Q','t','T','d','w','W','c','z','x','v','g'];
const medial = ['k','o','i','O','j','p','u','P','h','hk','ho','hl','y','n','nj','np','nl','b','m','ml','l'];
const final = ['', 'r','rr','rt','s','sw','sg','e','f','fr','fa','fq','ft','fx','fv','fg','a','q','qt','t','T','d','w','c','z','x','v','g'];
const jamo = Object.fromEntries([...Array.from('ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ').map((c,i)=>[c,initial[i]]), ...Array.from('ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ').map((c,i)=>[c,medial[i]])]);
export function koreanKeyboard(value) {
  return Array.from(String(value)).map(c => {
    const syllable = c.charCodeAt(0) - 0xac00;
    return syllable >= 0 && syllable < 11172 ? initial[Math.floor(syllable / 588)] + medial[Math.floor(syllable % 588 / 28)] + final[syllable % 28] : jamo[c] ?? c;
  }).join('');
}
export function matchesChampion(champion, query) {
  const needle = normalizeSearch(query);
  if (!needle) return true;
  const official = catalogById.get(champion.id);
  return [champion.name, champion.englishName, official?.name, official?.englishName, official?.key, koreanKeyboard(champion.name), official && koreanKeyboard(official.name)]
    .some(alias => alias && normalizeSearch(alias).includes(needle));
}
export function sortChampions(champions, order = 'name') {
  return [...champions].sort((a,b) => (order === 'tier' ? a.tier - b.tier : 0) || a.name.localeCompare(b.name, 'ko') || a.id - b.id);
}
export function coverageGroup(row) {
  if (row.state === 'severe') return -2;
  if (row.state === 'slight') return -1;
  if (row.state === 'covered') return row.best?.score === 2 ? 2 : 1;
  return 0;
}
export function coverageGroups(analyzer) {
  const groups = new Map([-2,-1,0,1,2].map(score => [score,[]]));
  for (const row of analyzer.threats()) groups.get(coverageGroup(row)).push(row);
  for (const rows of groups.values()) rows.sort((a,b)=>a.enemy.tier-b.enemy.tier || a.enemy.name.localeCompare(b.enemy.name,'ko'));
  return groups;
}

// LOL.PS's original 18×20 SVG shield and numeral paths (tiers 1–4).
const shield = 'M8.99423 0L18 5V15H17.9885L13.6703 19.1667V17.3556L8.99423 20L4.3297 17.3556V19.1667L0 15V5L8.99423 0Z';
const numerals = {
  1: 'M10.5181 4.46666V12.9555H12.3077V14.4444H6.60403V12.9555H8.62455V7.53333L8.68228 6.66666L6.98504 8.14444L5.88818 6.94444L8.89011 4.46666H10.5181Z',
  2: 'M9.21353 4.31112C9.66639 4.30796 10.1162 4.38325 10.5413 4.53336C10.9243 4.65533 11.275 4.85627 11.5689 5.12221C11.8601 5.37642 12.0922 5.68689 12.2501 6.03333C12.4154 6.40535 12.498 6.80654 12.4926 7.21111C12.4816 7.55324 12.4114 7.89124 12.2848 8.21113C12.1623 8.5377 12.0035 8.85058 11.8114 9.14443C11.6099 9.44201 11.3902 9.72773 11.1533 10C10.907 10.2667 10.6529 10.5333 10.3912 10.8L8.24372 12.8777C8.42155 12.8329 8.6031 12.8032 8.78634 12.7889H9.27132H12.5965V14.4667H5.38037V13.3556L8.84413 10.0223C9.30618 9.59176 9.72373 9.11915 10.091 8.61112C10.3966 8.19142 10.5581 7.69026 10.5529 7.17781C10.565 6.98715 10.5363 6.79611 10.4688 6.61649C10.4013 6.43687 10.2963 6.27247 10.1603 6.13336C9.86274 5.88716 9.47853 5.75993 9.08655 5.7778C8.72446 5.76903 8.37147 5.88751 8.09362 6.11112C7.83695 6.31318 7.64155 6.578 7.52788 6.87779C7.49386 6.97515 7.47064 7.07574 7.45861 7.17781C7.44618 7.29974 7.44618 7.4225 7.45861 7.54443L5.63435 7.24447C5.72802 6.38172 6.1619 5.58638 6.84665 5.02225C7.52909 4.53396 8.36363 4.28321 9.21353 4.31112V4.31112Z',
  3: 'M9.30587 4.33327C9.75123 4.32984 10.1935 4.40518 10.6106 4.55551C10.9825 4.68289 11.3269 4.87498 11.6266 5.12219C11.9003 5.35525 12.1171 5.64361 12.2616 5.96664C12.4134 6.29087 12.4845 6.64466 12.4694 6.99997C12.4923 7.49589 12.3329 7.98371 12.0192 8.37773C11.7011 8.7322 11.3073 9.01645 10.8646 9.21107C11.3995 9.34138 11.8682 9.65171 12.1859 10.0858C12.5035 10.52 12.6492 11.0492 12.5965 11.5777C12.596 12.0472 12.4855 12.5106 12.2732 12.9333C12.0844 13.311 11.8126 13.6447 11.4765 13.9111C11.1319 14.1731 10.7407 14.3726 10.3219 14.5C9.87333 14.6341 9.40611 14.7015 8.93639 14.7C8.46307 14.7115 7.99107 14.6477 7.53939 14.5111C7.16179 14.3965 6.80946 14.2157 6.50023 13.9778C6.20336 13.7325 5.95327 13.4392 5.76128 13.1111C5.54628 12.7602 5.37203 12.3875 5.2417 12L6.92742 11.3555C6.97547 11.5209 7.04123 11.681 7.12368 11.8333C7.2048 12.0098 7.30546 12.1775 7.42388 12.3333C7.52522 12.4839 7.64981 12.6188 7.79336 12.7333C7.93658 12.8585 8.10045 12.9599 8.27827 13.0333C8.47694 13.1217 8.69461 13.1636 8.91335 13.1555C9.18416 13.1583 9.45352 13.117 9.71001 13.0333C9.91698 12.9541 10.1083 12.8413 10.2758 12.7C10.4219 12.5659 10.5361 12.4029 10.6106 12.2222C10.6887 12.0506 10.728 11.8651 10.726 11.6778C10.7276 11.4612 10.7044 11.245 10.6567 11.0333C10.6035 10.8392 10.4909 10.665 10.3335 10.5333C10.1212 10.3737 9.87141 10.2668 9.60607 10.2222C9.18151 10.1327 8.74748 10.0916 8.31294 10.0999V8.76666C8.70101 8.7737 9.08858 8.73636 9.46753 8.65551C9.71673 8.60043 9.95214 8.49852 10.1602 8.35556C10.3192 8.23932 10.4397 8.08098 10.5067 7.89996C10.5775 7.71504 10.6127 7.51923 10.6106 7.32216C10.6291 7.13453 10.6056 6.9453 10.5419 6.76708C10.4782 6.58887 10.3756 6.42579 10.2411 6.28884C9.94774 6.04425 9.56622 5.92053 9.17888 5.9444C8.81095 5.92968 8.44869 6.03545 8.15128 6.24442C7.88307 6.44295 7.68215 6.71366 7.57399 7.02221C7.5051 7.22877 7.45487 7.44068 7.42388 7.65555L6.52334 7.49998L5.62273 7.34441C5.72182 6.4917 6.15876 5.70864 6.84265 5.15813C7.52653 4.60762 8.40467 4.33209 9.29431 4.38888L9.30587 4.33327Z',
  4: 'M10.9925 10.4778H12.2972V12H10.9925V14.4111H9.29534V12.0333H4.3999V10.5444C5.19657 9.53332 6.00473 8.49996 6.80139 7.46663L9.19146 4.37778H10.9925V10.4778ZM9.29534 7.41109C9.29534 7.41109 9.29534 7.24444 9.29534 7.07777C9.29534 6.9111 9.29534 6.75553 9.29534 6.57776L6.24721 10.5111H9.26067L9.29534 7.41109Z'
};
export function tierBadge(tier) {
  if (!numerals[tier]) return '';
  return `<svg class="tier-badge" width="18" height="20" viewBox="0 0 18 20" role="img" aria-label="${tier}티어"><path d="${shield}" fill="${{1:'#EB5757',2:'#F97C49',3:'#FAB519',4:'#00B480'}[tier]}"/><path d="${numerals[tier]}" fill="white"/></svg>`;
}
