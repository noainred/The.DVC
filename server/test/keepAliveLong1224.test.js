/**
 * test/keepAliveLong1224.test.js — 긴 동기 시험 뒤의 요청이 닫히는 연결에 실려 `fetch failed` · `read ECONNRESET` 으로 실패하던 흔들림(test/_keepAlive.js 머리말).
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { execFile } from 'node:child_process';
import { LONG_MS } from './_keepAlive.js';

const open = [];
after(() => Promise.all(open.map((s) => new Promise((r) => { s.closeAllConnections(); s.close(r); }))));
/** 응답에 그 연결의 클라이언트 쪽 포트를 적는 서버 — 같은 연결을 다시 썼는지 본다. */
const serve = async ({ ms } = {}) => {
  const s = http.createServer((q, r) => { r.end(String(q.socket.remotePort)); });
  if (ms !== undefined) s.keepAliveTimeout = ms;
  await new Promise((r) => { s.listen(0, '127.0.0.1', r); }); open.push(s); return { s, url: `http://127.0.0.1:${s.address().port}/` };
};
const byFetch = (url) => fetch(url).then((r) => r.text());
const byRequest = (url) => new Promise((ok, no) => { http.get(url, (r) => { let t = ''; r.on('data', (c) => { t += c; }); r.on('end', () => ok(t)); }).on('error', no); });
/** 이벤트 루프를 막는다 — 소스 전수 훑기 같은 긴 동기 시험의 흉내. 서버가 유휴 연결을 닫는 때(기본 5초 + 여유 1초)보다 길어야 한다. */
const block = (ms) => { const t = Date.now(); while (Date.now() - t < ms); };

test('① 이벤트 루프가 6초 넘게 막힌 뒤에도 남아 있던 연결로 보낸 요청이 성공한다 — fetch · http.request · 시한을 짧게 정한 서버는 같은 조건에서 실제로 끊긴다', async () => {
  const a = await serve(); const c = await serve(); const b = await serve({ ms: 4_000 });   // 2초 이하면 fetch 가 연결을 아예 남기지 않아 대조가 되지 않는다
  const before = [await byFetch(a.url), await byRequest(c.url)]; await byFetch(b.url); await byRequest(b.url);
  // 응답을 받자마자 막는다 — http.request 는 여유를 30ms 만 둬도 소켓이 제 시한 표지를 먼저 봐 끊기지 않을 때가 있다(실측 — 그래서 처음에는 재현되지 않았다)
  block(6_300);
  const [viaFetch, viaRequest, shortFetch, shortRequest] = await Promise.allSettled([byFetch(a.url), byRequest(c.url), byFetch(b.url), byRequest(b.url)]);
  assert.deepEqual([viaFetch.value, viaRequest.value], before, '새 연결이 아니라 남아 있던 그 연결로 갔다');
  // 대조 — 이 시험이 정말 그 틈을 지나는가(짝이 실패하지 않으면 위의 성공은 아무것도 말하지 않는다)
  assert.equal(shortFetch.reason?.cause?.code, 'ECONNRESET'); assert.equal(shortRequest.reason?.code, 'ECONNRESET');
});

/** 응답이 끝난 뒤 그 연결의 서버 쪽 유휴 시한(ms)과 응답 머리말. act — 응답을 쓰기 직전에 서버에 하는 일. */
const idleOf = async ({ ms, act = () => {}, rounds = 2, send = byHead } = {}) => {
  let socket = null; let head = ''; const s = http.createServer((q, r) => { socket = q.socket; if ((rounds -= 1) === 0) act(s); r.end('ok'); }); if (ms !== undefined) s.keepAliveTimeout = ms;
  await new Promise((r) => { s.listen(0, '127.0.0.1', r); }); open.push(s); const port = s.address().port; const agent = new http.Agent({ keepAlive: true });
  while (rounds > 0) head = await send(port, agent);
  await new Promise((r) => { setImmediate(r); }); const idle = socket.timeout ?? 0; agent.destroy(); return { idle, head, value: s.keepAliveTimeout };
};
const byHead = (port, agent) => new Promise((ok, no) => { http.get({ port, host: '127.0.0.1', agent }, (r) => { r.resume(); r.on('end', () => ok(r.headers['keep-alive'] || '')); }).on('error', no); });
/** 본문을 100바이트라 하고 3바이트만 보낸다. */
const byHalf = (port) => new Promise((ok, no) => { const c = net.connect(port, '127.0.0.1', () => c.write('POST / HTTP/1.1\r\nhost: x\r\ncontent-length: 100\r\n\r\nabc')); c.once('data', (d) => ok(/^keep-alive: (.*)$/im.exec(String(d))?.[1].trim() || '')); c.on('error', no); after(() => c.destroy()); });

test('② 서버 쪽 유휴 타이머만 길어진다 — 응답 머리말과 서버의 값은 그대로 · 닫히거나 unref 된 서버와 본문을 다 받지 못한 연결은 올리지 않는다', async () => {
  const normal = http.createServer().keepAliveTimeout; const hint = `timeout=${normal / 1000}`; const long = (x) => x.idle >= LONG_MS; const short = (x) => x.idle >= normal && x.idle < normal + 5_000;
  for (const rounds of [1, 2, 3]) { const x = await idleOf({ rounds }); assert.ok(long(x), `${rounds}번째 응답 뒤 ${x.idle}`); assert.deepEqual([x.head, x.value], [hint, normal], `${rounds}번째`); }
  for (const [name, o] of [['close', { act: (s) => s.close() }], ['unref', { act: (s) => s.unref() }], ['본문 미완', { rounds: 1, send: byHalf }]]) { const x = await idleOf(o); assert.ok(short(x), `${name} — ${x.idle}`); assert.equal(x.value, normal, name); }
});

test('②-2 본문보다 먼저 답한 요청은 본문이 다 온 때 늘린다 · 한꺼번에 끝낸 응답 가운데 본문을 덜 받은 연결은 늘리지 않는다', async () => {
  const waits = []; const socks = {}; const s = http.createServer((q, r) => { socks[q.url] = q.socket; if (q.url === '/early') r.end('ok'); else waits.push(r); }); await new Promise((r) => { s.listen(0, '127.0.0.1', r); }); open.push(s);
  const raw = (head) => { const c = net.connect(s.address().port, '127.0.0.1', () => c.write(head)); c.on('error', () => {}); after(() => c.destroy()); return c; }; const until = async (f) => { while (!f()) await new Promise((r) => { setTimeout(r, 5); }); };
  const post = (url) => `POST ${url} HTTP/1.1\r\nhost: x\r\ncontent-length: 6\r\n\r\nabc`; const early = raw(post('/early')); await until(() => early.bytesRead > 0); assert.ok(socks['/early'].timeout < LONG_MS, '본문이 아직 다 오지 않았다');
  early.write('def'); await until(() => socks['/early'].timeout >= LONG_MS);   // 늘어나지 않으면 파일 시한으로 실패한다
  raw('GET /full HTTP/1.1\r\nhost: x\r\n\r\n'); await until(() => waits.length === 1); raw(post('/half')); await until(() => waits.length === 2); for (const r of waits) r.end('ok'); await new Promise((r) => { setImmediate(r); });
  assert.ok(socks['/full'].timeout >= LONG_MS); assert.ok(socks['/half'].timeout < LONG_MS, `본문을 덜 받은 연결 ${socks['/half'].timeout}`);
});

test('③ 시험이 스스로 정한 시한은 건드리지 않는다 — 짧은 값 · 끔(0) · 같은 긴 값', async () => {
  for (const ms of [1, 0, 30_000, LONG_MS]) { const x = await idleOf({ ms, rounds: 1 }); assert.equal(x.value, ms); assert.ok(x.idle >= ms && x.idle < ms + 5_000, `${ms} — ${x.idle}`); }
});

test('④ 모든 시험 파일에 걸린다 — npm test 가 미리 불러오는 격리 파일이 이 보정을 부른다', () => {
  assert.match(fs.readFileSync(new URL('./_isolateConfig.js', import.meta.url), 'utf8'), /^import '\.\/_keepAlive\.js';/m);
  assert.match(JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).scripts.test, /--import \.\/test\/_isolateConfig\.js/);
});

test('⑤ 응답을 도중에 취소하고 서버를 닫은 시험의 프로세스가 곧 끝난다 — 클라이언트가 늘린 시한만큼 연결을 쥐고 있지 않는다', async () => {
  const code = `const http = await import('node:http'); const s = http.createServer((q, r) => { r.end(q.url === '/big' ? Buffer.alloc(2_000_000) : 'ok'); }); await new Promise((r) => { s.listen(0, '127.0.0.1', r); });
    const u = 'http://127.0.0.1:' + s.address().port; for (let i = 0; i < 2; i += 1) await (await fetch(u)).text(); const r = await fetch(u + '/big'); await r.body.cancel(); await new Promise((r2) => { setTimeout(r2, 50); }); s.close(); console.log('done');`;
  const r = await new Promise((ok) => { execFile(process.execPath, ['--import', new URL('./_keepAlive.js', import.meta.url).href, '--input-type=module', '-e', code], { timeout: 60_000 }, (e, out) => ok({ e, out })); });
  assert.deepEqual([r.e?.signal ?? null, r.out.trim()], [null, 'done'], '60초 안에 스스로 끝나지 않았다');   // 되돌리지 않던 판은 118초
});
