#!/usr/bin/env node
/**
 * scripts/obsidian/shots.mjs — docs/design 의 시안(HTML)을 크롬으로 열어 전체 높이 그림(webp)으로 찍는다. 바뀐 시안만 다시 찍는다.
 *
 *  · 새 패키지를 깔지 않는다 — 크롬의 개발자 프로토콜(CDP)을 Node 의 WebSocket 으로 직접 쓴다(Node 22 이상).
 *  · 시안은 `./support.js` 를 부르는데 폴더 대부분에는 그 파일이 없다 — 로컬 주소(127.0.0.1)로 띄우고 없는 자리에 docs/design/baremetal/support.js 를 준다.
 *  · 폭: 시안이 적어 둔 `$preview.width` → 이름이 Narrow · 400 이면 400 → 그 밖에는 1440. 그린 결과가 더 넓으면 그만큼 넓혀 찍는다(잘리지 않게).
 *  · 하나가 실패해도 나머지는 찍고, 실패한 것은 이름을 남긴다(다음 갱신 때 다시 찍는다).
 *
 * 사용: node shots.mjs --src <저장소> --out <그림 폴더> [--chrome <실행 파일>] [--only <주제>] [--umd <react UMD 폴더>]
 *       --umd 는 unpkg.com 이 막힌 곳에서만 쓴다(react.production.min.js · react-dom.production.min.js 가 든 폴더).
 */
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { isMainModule } from '../../server/src/util/isMainModule.js';
import { arg } from './cli.mjs';

const CHROMES = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/opt/pw-browsers/chromium', '/usr/bin/google-chrome', '/usr/bin/chromium'];
const MAX_HEIGHT = 10_000; const MAX_WIDTH = 2600; const TABS = Math.max(2, Math.min(8, os.cpus().length - 1)); const PAGE_MS = 25_000;
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const sha = (...b) => { const h = crypto.createHash('sha1'); b.forEach((x) => h.update(x)); return h.digest('hex'); };

/** 시안이 바라는 폭. */
export function widthOf(name, html) {
  const m = /"\$preview"\s*:\s*\{[^}]*"width"\s*:\s*(\d{3,4})/.exec(html);
  if (m) return Math.min(MAX_WIDTH, Number(m[1]));
  return /narrow|(?<!\d)400(?!\d)|mobile/i.test(name) ? 400 : 1440;
}

/** 찍을 시안 목록 — 그림 이름은 build.mjs 가 찾는 이름(주제/파일.webp)과 같아야 한다. */
export function designFiles(root) {
  const walk = (d, rel = '') => fs.readdirSync(path.join(root, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name), `${rel}${e.name}/`) : [`${rel}${e.name}`]));
  return walk('.').filter((f) => f.endsWith('.html') && f.includes('/')).sort().map((f) => ({ file: f, shot: f.replace(/(\.dc)?\.html$/, '.webp') }));
}

function serve(root, umd) {
  const support = fs.readFileSync(path.join(root, 'baremetal/support.js'), 'utf8');
  const local = umd ? support.replaceAll('https://unpkg.com/react@18.3.1/umd/', '/__umd/').replaceAll('https://unpkg.com/react-dom@18.3.1/umd/', '/__umd/') : support;
  const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.json': 'application/json' };
  const answer = (req, res) => {
    const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).slice(1);
    const send = (body, type) => { res.writeHead(200, { 'content-type': type }); res.end(body); };
    if (path.posix.basename(rel) === 'support.js') return send(local, TYPES['.js']);
    const base = rel.startsWith('__umd/') && umd ? umd : root; const p = path.resolve(base, rel.replace(/^__umd\//, ''));
    if (!p.startsWith(path.resolve(base) + path.sep) || !fs.existsSync(p) || !fs.statSync(p).isFile()) { res.writeHead(404); return res.end(); }
    return send(fs.readFileSync(p), TYPES[path.extname(p)] || 'application/octet-stream');
  };
  // 시안 하나의 잘못된 주소(`50%.png`)가 나머지 수백 장까지 멈추게 하지 않는다.
  const srv = http.createServer((req, res) => { try { answer(req, res); } catch { if (!res.headersSent) res.writeHead(400); res.end(); } });
  return new Promise((ok) => { srv.listen(0, '127.0.0.1', () => ok({ srv, base: `http://127.0.0.1:${srv.address().port}` })); });
}

/** 크롬 하나와 그 통로. send(방법, 값, 탭) → 결과. */
async function openChrome(bin) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dvc-shots-'));
  const child = spawn(bin, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--mute-audio', '--force-color-profile=srgb', ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), 'about:blank'], { stdio: 'ignore' });
  let dead = false; child.once('exit', () => { dead = true; });
  // 어떻게 끝나든 크롬과 임시 폴더를 남기지 않는다.
  process.once('exit', () => { if (!dead) child.kill('SIGKILL'); try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* 아직 닫히는 중 */ } });
  for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.once(s, () => process.exit(1));
  const portFile = path.join(dir, 'DevToolsActivePort');
  for (let i = 0; i < 150 && !fs.existsSync(portFile) && !dead; i += 1) await sleep(100);
  if (!fs.existsSync(portFile)) { child.kill('SIGKILL'); throw new Error(`크롬이 열리지 않습니다: ${bin}`); }
  await sleep(100);
  const [port, ws] = fs.readFileSync(portFile, 'utf8').trim().split('\n');
  const sock = new WebSocket(`ws://127.0.0.1:${port}${ws}`);
  await new Promise((ok, no) => { sock.onopen = ok; sock.onerror = () => no(new Error('크롬 통로가 열리지 않습니다')); });
  let id = 0; const wait = new Map();
  sock.onmessage = (e) => { const m = JSON.parse(e.data); const w = wait.get(m.id); if (!w) return; wait.delete(m.id); if (m.error) w.no(new Error(m.error.message)); else w.ok(m.result); };
  sock.onclose = () => { for (const w of wait.values()) w.no(new Error('크롬이 닫혔습니다')); wait.clear(); };
  const send = (method, params = {}, sessionId = undefined) => new Promise((ok, no) => { id += 1; wait.set(id, { ok, no }); sock.send(JSON.stringify({ id, method, params, sessionId })); });
  const close = async () => { try { await Promise.race([send('Browser.close'), sleep(2000)]); } catch { /* 이미 닫힘 */ } if (!dead) child.kill('SIGKILL'); await sleep(200); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); };
  return { send, close };
}

// 그리기가 끝났는지 — 실행기가 템플릿을 바꿔 그린 뒤(x-dc 가 사라진 뒤)이고 글꼴을 다 받았을 때.
const READY = `(async () => {
  const until = Date.now() + 15000;
  while (Date.now() < until) {
    if (document.readyState === 'complete' && (!document.querySelector('script[src$="support.js"]') || (window.__dcContentKeyed && document.body.innerText.trim().length > 0))) break;
    await new Promise((r) => setTimeout(r, 60));
  }
  const drawn = document.body.innerText.trim().length > 0 || !!document.querySelector('svg,canvas,img');
  await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 6000))]);
  await new Promise((r) => setTimeout(r, 250));
  const e = document.documentElement; let h = Math.max(e.scrollHeight, document.body.scrollHeight);
  // 내용이 창보다 짧으면 문서 높이는 창 높이로 나온다 — 실제로 그려진 맨 아래까지만 찍는다.
  if (h <= innerHeight) h = Math.min(h, Math.ceil(Math.max(0, ...[...document.body.querySelectorAll('*')].map((x) => x.getBoundingClientRect().bottom))) + 24);
  return { drawn, w: Math.max(e.scrollWidth, document.body.scrollWidth), h };
})()`;

async function shoot(chrome, url, width) {
  const { targetId } = await chrome.send('Target.createTarget', { url: 'about:blank' });
  try {
    const { sessionId: s } = await chrome.send('Target.attachToTarget', { targetId, flatten: true });
    const size = (w, h) => chrome.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1.5, mobile: false }, s);
    await size(width, 900);
    await chrome.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }, s);
    await chrome.send('Page.navigate', { url }, s);
    const look = async () => (await chrome.send('Runtime.evaluate', { expression: READY, awaitPromise: true, returnByValue: true }, s)).result.value;
    await sleep(80);
    let v = await look();
    if (!v?.drawn) throw new Error('아무것도 그려지지 않았습니다');
    if (v.w > width + 1) { await size(Math.min(MAX_WIDTH, v.w), 900); v = await look(); }
    const w = Math.max(width, Math.min(MAX_WIDTH, v.w)); const h = Math.min(MAX_HEIGHT, Math.max(200, v.h));
    await size(w, h); await sleep(120);
    const { data } = await chrome.send('Page.captureScreenshot', { format: 'webp', quality: 82, clip: { x: 0, y: 0, width: w, height: h, scale: 1 } }, s);
    return { body: Buffer.from(data, 'base64'), w, h, cut: v.h > MAX_HEIGHT };
  } finally { await chrome.send('Target.closeTarget', { targetId }).catch(() => {}); }
}

async function main() {
  const root = path.resolve(arg('src') || '.', 'docs/design'); const out = path.resolve(arg('out')); if (!arg('out')) throw new Error('--out 을 주세요');
  const bin = arg('chrome') || CHROMES.find((p) => fs.existsSync(p)); if (!bin) throw new Error('크롬을 찾지 못했습니다');
  fs.mkdirSync(out, { recursive: true });
  const bookFile = path.join(out, 'shots.json'); const book = fs.existsSync(bookFile) ? JSON.parse(fs.readFileSync(bookFile, 'utf8')) : {};
  const support = fs.readFileSync(path.join(root, 'baremetal/support.js')); const all = designFiles(root);
  const todo = [];
  for (const d of all) {
    if (arg('only') && !d.file.startsWith(`${arg('only')}/`)) continue;
    const html = fs.readFileSync(path.join(root, d.file)); const key = sha('3', support, html);
    if (book[d.shot]?.key !== key || !fs.existsSync(path.join(out, d.shot))) todo.push({ ...d, key, width: widthOf(path.posix.basename(d.file), html.toString('utf8')) });
  }
  // 없어진 시안의 그림은 지운다(그림 폴더는 이 스크립트만 쓰는 곳이다).
  const live = new Set(all.map((d) => d.shot));
  for (const s of Object.keys(book)) if (!live.has(s)) { fs.rmSync(path.join(out, s), { force: true }); delete book[s]; }
  const failed = [];
  if (todo.length) {
    const { srv, base } = await serve(root, arg('umd') ? path.resolve(arg('umd')) : ''); const chrome = await openChrome(bin);
    const save = () => { fs.writeFileSync(`${bookFile}.tmp`, JSON.stringify(book)); fs.renameSync(`${bookFile}.tmp`, bookFile); };
    try {
      let next = 0; let done = 0;
      const worker = async () => {
        while (next < todo.length) {
          const d = todo[next]; next += 1;
          try {
            let timer; const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error('시간 초과')), PAGE_MS); });
            const r = await Promise.race([shoot(chrome, `${base}/${d.file.split('/').map(encodeURIComponent).join('/')}`, d.width), late]).finally(() => clearTimeout(timer));
            const p = path.join(out, d.shot); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, r.body);
            book[d.shot] = { key: d.key, w: r.w, h: r.h, ...(r.cut ? { cut: true } : {}) };
          } catch (e) { failed.push(`${d.file} — ${e.message}`); }
          done += 1; if (done % 50 === 0) { save(); console.log(`[shots] ${done}/${todo.length}`); }
        }
      };
      await Promise.all(Array.from({ length: TABS }, worker));
    } finally { save(); await chrome.close(); srv.close(); srv.closeAllConnections?.(); }
  }
  console.log(`[shots] 시안 ${all.length}장 · 새로 찍음 ${todo.length - failed.length} · 실패 ${failed.length}`);
  for (const f of failed.slice(0, 40)) console.error(`  - ${f}`);
}

if (isMainModule(import.meta)) main().then(() => process.exit(0), (e) => { console.error(`[shots] ${e.message}`); process.exit(1); });
