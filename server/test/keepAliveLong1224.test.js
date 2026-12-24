/**
 * test/keepAliveLong1224.test.js — 긴 동기 시험 뒤의 요청이 닫히는 연결에 실려 `fetch failed` · `read ECONNRESET` 으로 실패하던 흔들림(test/_keepAlive.js 머리말).
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { LONG_MS } from './_keepAlive.js';

const open = [];
after(() => Promise.all(open.map((s) => new Promise((r) => { s.closeAllConnections(); s.close(r); }))));
/** 응답에 그 연결의 클라이언트 쪽 포트를 적는 서버 — 같은 연결을 다시 썼는지 본다. */
const serve = async ({ ms, holdMs = 0 } = {}) => {
  const s = http.createServer((q, r) => { const body = String(q.socket.remotePort); if (holdMs) setTimeout(() => r.end(body), holdMs); else r.end(body); });
  if (ms !== undefined) s.keepAliveTimeout = ms;
  await new Promise((r) => { s.listen(0, '127.0.0.1', r); }); open.push(s); return { s, url: `http://127.0.0.1:${s.address().port}/` };
};
const byFetch = (url) => fetch(url).then((r) => r.text());
const byRequest = (url) => new Promise((ok, no) => { http.get(url, (r) => { let t = ''; r.on('data', (c) => { t += c; }); r.on('end', () => ok(t)); }).on('error', no); });
const tick = (ms = 30) => new Promise((r) => { setTimeout(r, ms); });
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

test('② 열려 있는 동안만 올린다 — 응답 도중 close() · unref() 한 서버는 원래 값으로(연결이 늘린 시한만큼 남아 시험 프로세스를 붙잡지 않는다)', async () => {
  const normal = http.createServer().keepAliveTimeout; assert.notEqual(normal, LONG_MS);
  const x = await serve(); assert.equal(x.s.keepAliveTimeout, normal, '요청이 오기 전'); await byFetch(x.url); await tick(); assert.equal(x.s.keepAliveTimeout, LONG_MS);
  const closing = await serve({ holdMs: 60 }); const p = byFetch(closing.url); await tick(); assert.equal(closing.s.keepAliveTimeout, LONG_MS, '응답 도중'); closing.s.close(); await p; await tick(); assert.equal(closing.s.keepAliveTimeout, normal, 'close');
  const loose = await serve(); await byFetch(loose.url); loose.s.unref(); await byFetch(loose.url); await tick(); assert.equal(loose.s.keepAliveTimeout, normal, 'unref'); loose.s.ref();
});

test('③ 시험이 스스로 정한 시한은 건드리지 않는다 — 짧은 값 · 끔(0) · 같은 긴 값(닫을 때도 그대로)', async () => {
  for (const ms of [1, 0, 30_000, LONG_MS]) {
    const x = await serve({ ms, holdMs: 40 }); const p = byFetch(x.url); await tick(15); assert.equal(x.s.keepAliveTimeout, ms); x.s.close(); await p; await tick(); assert.equal(x.s.keepAliveTimeout, ms, `${ms} — 닫은 뒤`);
  }
});

test('④ 모든 시험 파일에 걸린다 — npm test 가 미리 불러오는 격리 파일이 이 보정을 부른다', () => {
  assert.match(fs.readFileSync(new URL('./_isolateConfig.js', import.meta.url), 'utf8'), /^import '\.\/_keepAlive\.js';/m);
  assert.match(JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).scripts.test, /--import \.\/test\/_isolateConfig\.js/);
});
