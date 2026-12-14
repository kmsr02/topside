"""Bundle official champion names/portraits and the OFL Gaegu display font locally."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import json
import shutil
import subprocess

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / 'public' / 'assets'
VERSION = '16.22.1'

def download(url, target):
    target.parent.mkdir(parents=True, exist_ok=True)
    if not target.exists():
        subprocess.run(['curl.exe', '--fail', '--location', '--silent', '--show-error', '--max-time', '60', '--output', str(target), url], check=True)

def main():
    ASSETS.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(ROOT / 'output/imagegen/main-paint-warrior-v2.png', ASSETS / 'poppy.png')
    records = {}
    for locale in ('en_US', 'ko_KR'):
        url = f'https://ddragon.leagueoflegends.com/cdn/{VERSION}/data/{locale}/champion.json'
        target = ROOT / 'output/source-data' / f'champion-{locale}.json'
        download(url, target)
        records[locale] = json.loads(target.read_text(encoding='utf-8'))['data']
    catalog = [dict(id=int(c['key']), name=c['name'], englishName=records['en_US'][key]['name'], key=key)
               for key, c in records['ko_KR'].items()]
    (ROOT / 'public/champion-catalog.json').write_text(json.dumps(catalog, ensure_ascii=False, indent=2), encoding='utf-8')
    def portrait(c):
        download(f'https://ddragon.leagueoflegends.com/cdn/{VERSION}/img/champion/{c["key"]}.png', ASSETS / 'champions' / f'{c["id"]}.png')
    with ThreadPoolExecutor(max_workers=6) as executor:
        list(executor.map(portrait, catalog))
    download('https://raw.githubusercontent.com/google/fonts/main/ofl/gaegu/Gaegu-Bold.ttf', ASSETS / 'fonts/Gaegu-Bold.ttf')
    download('https://raw.githubusercontent.com/google/fonts/main/ofl/gaegu/OFL.txt', ASSETS / 'fonts/OFL.txt')
    (ASSETS / 'sources.json').write_text(json.dumps({
        'poppy.png': 'Pre-existing user-requested illustration: output/imagegen/main-paint-warrior-v2.png; copied without pixel edits.',
        'champions/*.png': f'Riot Games Data Dragon {VERSION}; canonical champion portraits. https://ddragon.leagueoflegends.com/',
        'fonts/Gaegu-Bold.ttf': 'Google Fonts Gaegu, SIL Open Font License; fonts/OFL.txt',
        'tier-badges': 'LOL.PS statistics page inline SVG badges, observed 2026-11-16; shape and numeral paths reproduced in champions.js.'
    }, ensure_ascii=False, indent=2), encoding='utf-8')
    print(f'Prepared {len(catalog)} champion names and portraits, display font, and existing illustration.')

if __name__ == '__main__':
    main()
