import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const official = JSON.parse(await fs.readFile(new URL('output/source-data/champion-ko_KR-verified.json', root), 'utf8'));
const catalog = JSON.parse(await fs.readFile(new URL('public/champion-catalog.json', root), 'utf8'));
const records = Object.values(official.data).map(champion => {
  const record = catalog.find(c => c.id === Number(champion.key));
  if (!record || record.name !== champion.name || record.key !== champion.id) throw Error(`챔피언 목록 불일치: ${champion.id}`);
  return record;
}).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
if (records.length !== catalog.length) throw Error('공식 목록과 저장 목록의 챔피언 수가 다릅니다.');
const escape = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const cards = await Promise.all(records.map(async champion => {
  const bytes = await fs.readFile(new URL(`public/assets/champions/${champion.id}.png`, root));
  if (bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' || bytes.readUInt32BE(16) < 100 || bytes.readUInt32BE(16) !== bytes.readUInt32BE(20)) throw Error(`초상화 파일 확인 필요: ${champion.key}`);
  const source = `https://ddragon.leagueoflegends.com/cdn/${official.version}/img/champion/${champion.key}.png`;
  return `<li class="champion" id="champion-${champion.id}" data-id="${champion.id}" data-search="${escape(`${champion.name} ${champion.englishName} ${champion.key}`)}" data-source="${source}">
    <a class="portrait" href="#champion-${champion.id}" download="${champion.key}.png" aria-label="${escape(champion.name)} 초상화 PNG 저장">
      <img src="data:image/png;base64,${bytes.toString('base64')}" alt="${escape(champion.name)} 초상화" width="128" height="128" decoding="async">
    </a><h2>${escape(champion.name)}</h2><p lang="en">${escape(champion.englishName)}</p>
  </li>`;
}));
const html = `<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="리그 오브 레전드 전체 챔피언 ${records.length}명의 공식 초상화. 인터넷 없이 열 수 있는 이미지 모음.">
  <meta name="data-dragon-version" content="${escape(official.version)}">
  <title>리그 오브 레전드 · 전체 챔피언 초상화</title>
  <style>
    *{box-sizing:border-box}body{margin:0;background:#fff;color:#263c39;font-family:"Segoe UI","Malgun Gothic",Arial,sans-serif;line-height:1.6}
    main{max-width:1180px;margin:auto;padding:56px 32px 32px}.eyebrow{margin:0;color:#176e68;letter-spacing:.15em;font-size:12px;font-weight:700}
    h1{margin:8px 0 12px;font-size:clamp(28px,4vw,42px);letter-spacing:-.055em;line-height:1.3}.intro{color:#68736c;margin:0 0 30px}
    .toolbar{display:flex;align-items:center;gap:20px;justify-content:space-between;border-top:1px solid #dce3dd;border-bottom:1px solid #dce3dd;padding:20px 0;margin-bottom:30px}
    label{flex:1;max-width:420px;font-size:13px;font-weight:600}input{display:block;width:100%;margin-top:6px;padding:12px 14px;border:1px solid #bbc8be;border-radius:10px;background:#fff;color:inherit;font:inherit;font-size:15px}
    input:focus-visible,a:focus-visible{outline:3px solid #176e68;outline-offset:4px}.count{white-space:nowrap;font-size:14px;color:#68736c}.count strong{color:#176e68}
    ul{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:32px 18px;list-style:none;padding:0;margin:0}
    .champion{text-align:center;min-width:0}.champion[hidden]{display:none}.portrait{display:inline-block;width:128px;height:128px;border-radius:12px;overflow:hidden;background:#f1f6f2;transition:transform .15s}
    .portrait:hover{transform:translateY(-3px)}img{display:block;width:128px;height:128px;object-fit:cover}h2{font-size:15px;line-height:1.5;margin:10px 0 0;letter-spacing:-.02em}.champion p{font-size:12px;color:#68736c;margin:2px 0 0}
    #empty{padding:60px 0;text-align:center;color:#68736c}footer{margin-top:48px;padding-top:22px;border-top:1px solid #dce3dd;color:#68736c;font-size:12px}footer p{margin:5px 0}footer a{color:#176e68}
    @media(max-width:520px){main{padding:32px 18px}.toolbar{align-items:flex-end;gap:12px}ul{grid-template-columns:repeat(2,minmax(0,1fr));gap:28px 12px}.count{font-size:12px}}
    @media(prefers-reduced-motion:reduce){.portrait{transition:none}}
  </style>
</head>
<body>
<main>
  <header><p class="eyebrow" lang="en">LEAGUE OF LEGENDS</p><h1>전체 챔피언 초상화</h1><p class="intro">모든 챔피언을 가나다순으로 모았습니다. 초상화를 누르면 PNG 이미지를 저장할 수 있습니다.</p></header>
  <section class="toolbar" aria-label="챔피언 검색"><label for="search">챔피언 이름<input id="search" type="search" placeholder="한글 또는 영문 이름 검색" autocomplete="off"></label><span class="count" role="status" aria-live="polite"><strong id="count">${records.length}</strong> / ${records.length}명</span></section>
  <ul aria-label="챔피언 초상화 목록">${cards.join('\n')}</ul>
  <p id="empty" hidden>검색한 챔피언이 없습니다.</p>
  <footer><p>이미지·챔피언 정보: <a href="https://developer.riotgames.com/docs/lol#data-dragon" target="_blank" rel="noopener noreferrer">Riot Games · Data Dragon</a> ${escape(official.version)} · 확인일 2026.11.16</p><p>전체 ${records.length}명의 초상화가 이 HTML 파일에 포함되어 있습니다. 인터넷 연결 없이도 확인하고 저장할 수 있습니다.</p><p>비공식 이미지 모음입니다. League of Legends 및 관련 이미지의 권리는 Riot Games에 있습니다.</p></footer>
</main>
<script>
  const normalize = value => value.normalize('NFKC').replace(/[\\s\\p{P}\\p{S}]/gu, '').toLowerCase();
  const search = document.querySelector('#search');
  const champions = Array.from(document.querySelectorAll('.champion')).map(card => ({card, name: normalize(card.dataset.search)}));
  for (const {card} of champions) card.querySelector('a').href = card.querySelector('img').src;
  search.addEventListener('input', () => {
    const query = normalize(search.value);
    let count = 0;
    for (const {card, name} of champions) { card.hidden = !name.includes(query); if (!card.hidden) count++; }
    document.querySelector('#count').textContent = count;
    document.querySelector('#empty').hidden = count > 0;
  });
</script>
</body>
</html>`;
const destination = new URL('output/champion-portraits.html', root);
await fs.writeFile(destination, html, 'utf8');
console.log(JSON.stringify({path:fileURLToPath(destination), version:official.version, champions:records.length, bytes:Buffer.byteLength(html)}));
