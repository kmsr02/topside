import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { Collector } from './lib/collector.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const token = randomBytes(24).toString('hex');
export async function createServer({ dataDir = path.join(root, '.data'), collectorOptions = {} } = {}) {
  const collector = new Collector({ dataDir, ...collectorOptions }); await collector.init();
  const json = (res, status, value) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(value)); };
  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    const host = req.headers.host ?? '';
    if (!/^(127\.0\.0\.1|localhost):\d+$/.test(host)) return json(res, 403, { error: '로컬 주소에서만 사용할 수 있습니다.' });
    try {
      const url = new URL(req.url, `http://${host}`), p = url.pathname;
      let body = {};
      if (req.method === 'POST') {
        if ((req.headers.origin && req.headers.origin !== `http://${host}`) || req.headers['x-topside-token'] !== token) return json(res, 403, { error: '프로그램 화면에서 다시 시도해 주세요.' });
        let text = ''; for await (const chunk of req) { text += chunk; if (text.length > 16000) return json(res, 413, { error: '요청이 너무 큽니다.' }); }
        try { body = JSON.parse(text || '{}'); } catch { return json(res, 400, { error: '요청 형식이 올바르지 않습니다.' }); }
      }
      if (req.method === 'GET' && p === '/api/meta') return json(res, 200, { ...collector.meta, token });
      if (req.method === 'POST' && p === '/api/meta/refresh') return json(res, 200, { ...await collector.refreshMeta(), token });
      if (req.method === 'GET' && p === '/api/jobs') return json(res, 200, collector.list());
      if (req.method === 'POST' && p === '/api/jobs') return json(res, 202, await collector.start({ rankId: Number(body.rankId), versionId: Number(body.versionId) }));
      const jobRoute = p.match(/^\/api\/jobs\/([\w-]+)(?:\/(result|roster|cancel|resume))?$/);
      if (jobRoute) {
        const [, id, action] = jobRoute, j = collector.jobs.get(id);
        if (!j) return json(res, 404, { error: '수집 이력이 없습니다.' });
        if (req.method === 'GET' && action === 'roster') return json(res, 200, j.snapshot.champions);
        if (req.method === 'POST' && action === 'cancel') return json(res, 200, collector.cancel(id));
        if (req.method === 'POST' && action === 'resume') return json(res, 202, await collector.resume(id));
        if (req.method === 'GET' && action === 'result') {
          if (['running', 'queued'].includes(j.status)) return json(res, 409, { error: '수집 중인 데이터입니다.' });
          return json(res, 200, j.snapshot);
        }
        if (req.method === 'GET' && !action) return json(res, 200, collector.publicJob(j));
      }
      if (req.method === 'GET' && p === '/api/sample') {
        const read = async file => JSON.parse((await fs.readFile(path.join(root, 'research', file), 'utf8')).replace(/^\uFEFF/, ''));
        return json(res, 200, await read('ui-sample.json'));
      }
      const portrait = p.match(/^\/portraits\/(\d{1,6})\.webp$/);
      if (req.method === 'GET' && portrait) {
        try { const bytes = await fs.readFile(path.join(dataDir, 'portraits', `${Number(portrait[1])}.webp`)); res.writeHead(200, { 'Content-Type': 'image/webp', 'Cache-Control': 'public, max-age=86400' }); return res.end(bytes); }
        catch { return json(res, 404, { error: '초상화 미수집' }); }
      }
      const asset = p.match(/^\/assets\/(poppy\.png|sources\.json|champions\/\d{1,6}\.png|fonts\/(Gaegu-Bold\.ttf|OFL\.txt))$/);
      if (req.method === 'GET' && asset) {
        const file = path.join(root, 'public', 'assets', asset[1]);
        try {
          const bytes = await fs.readFile(file);
          const types = { '.png': 'image/png', '.ttf': 'font/ttf', '.txt': 'text/plain', '.json': 'application/json' };
          res.writeHead(200, { 'Content-Type': types[path.extname(file)], 'Cache-Control': 'public, max-age=86400' });
          return res.end(bytes);
        } catch { return json(res, 404, { error: '이미지를 찾을 수 없습니다.' }); }
      }
      const files = { '/': 'index.html', '/index.html': 'index.html', '/app.js': 'app.js', '/analysis.js': 'analysis.js', '/flow.js': 'flow.js', '/champions.js': 'champions.js', '/champion-catalog.json': 'champion-catalog.json', '/styles.css': 'styles.css', '/flow.css': 'flow.css' };
      if (req.method === 'GET' && files[p]) {
        const file = files[p], types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
        res.writeHead(200, { 'Content-Type': `${types[path.extname(file)]}; charset=utf-8`, 'Cache-Control': 'no-cache' });
        return res.end(await fs.readFile(path.join(root, 'public', file)));
      }
      json(res, 404, { error: '요청한 페이지가 없습니다.' });
    } catch (e) { json(res, 400, { error: e.message || '요청을 처리하지 못했습니다.' }); }
  });
  return { server, collector };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { server, collector } = await createServer();
  const port = Number(process.env.TOPSIDE_PORT ?? 8765);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('TOPSIDE_PORT는 1024~65535여야 합니다.');
  server.on('error', e => { console.error(e.code === 'EADDRINUSE' ? `이미 실행 중이거나 ${port} 포트를 사용 중입니다. http://localhost:${port} 에서 확인해 주세요.` : e.message); process.exitCode = 1; });
  server.listen(port, '127.0.0.1', () => {
    console.log(`TOPSIDE 준비 완료: http://localhost:${port}`);
    console.log('데이터 수집은 화면의 버튼을 누를 때만 시작합니다. 종료: Ctrl+C');
    if (process.argv.includes('--open')) {
      const url = `http://localhost:${port}`;
      if (process.platform === 'win32') spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    }
  });
  let stopping = false;
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
    if (stopping) return; stopping = true;
    if (collector.active) collector.cancel(collector.active);
    server.close(); setTimeout(() => process.exit(), 1500).unref();
  });
}
