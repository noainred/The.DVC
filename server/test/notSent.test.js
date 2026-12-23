// util/notSent.js — ‘요청(비밀번호)이 장비에 나갔는가’ 의 근거. 나갔는데 ‘보내지 않음’ 으로 읽으면 주기 재검증이 거부된 비밀번호를 되풀이해 보낸다(계정 잠금).
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { Agent, buildConnector } from 'undici';
import { fetchMarked, markNotSent, markSent, neverSent } from '../src/util/notSent.js';

/** 접속기 — security/tlsTrust.js 처럼 접속 오류에 ‘요청 전’ 표지를 단다. */
const conn = buildConnector({ timeout: 3000 }); const agent = new Agent({ connect: (o, cb) => conn(o, (e, s) => (e ? cb(markNotSent(e)) : cb(null, s))) }); after(() => agent.close().catch(() => {}));
/** 앞단 TCP — 421 을 답할 때 listen 을 닫아 **새 연결이 거절되게** 한다(받은 뒤 끊으면 접속은 선 것이라 ‘요청 전’ 표지가 달리지 않아 이 결함을 재현하지 못한다). seen = 비밀번호가 실린 요청 수 */
const st = { seen: 0, reply: 200, die: false };
const back = http.createServer((q, r) => { q.resume(); q.on('end', () => { if (q.headers.authorization) st.seen += 1; if (st.die) return q.socket.destroy(); if (st.reply === 421) front.close(); r.writeHead(st.reply, { connection: 'close' }); return r.end('ok'); }); });
await new Promise((ok) => back.listen(0, '127.0.0.1', ok)); const live = new Set();
const front = net.createServer((c) => { live.add(c); c.on('close', () => live.delete(c)); c.on('error', () => {}); const b = net.connect(back.address().port, '127.0.0.1'); b.on('error', () => c.destroy()); c.on('close', () => b.destroy()); b.on('close', () => c.end()); c.pipe(b); return b.pipe(c); });
await new Promise((ok) => front.listen(0, '127.0.0.1', ok)); after(() => { for (const c of live) c.destroy(); front.close(); back.closeAllConnections(); back.close(); });
const url = `http://127.0.0.1:${front.address().port}/x`; const go = (o = {}) => fetchMarked(url, { headers: { Authorization: 'Basic eA==' }, dispatcher: agent, signal: AbortSignal.timeout(5000), ...o });
const set = (o) => Object.assign(st, { seen: 0, reply: 200, die: false }, o); const PORT = front.address().port; const errOf = async (p) => { try { await p; } catch (e) { return e; } throw new Error('오류가 나야 한다'); };

test('보통 응답은 그대로다 — 상태 · 본문 · 오류 코드', async () => {
  set({}); const r = await go(); assert.deepEqual([r.status, await r.text(), st.seen], [200, 'ok', 1]); set({ reply: 401 }); assert.equal((await go()).status, 401);
  set({}); const p = await go({ method: 'POST', body: '본문' }); assert.equal(await p.text(), 'ok');
});

test('연결이 서지 못한 것은 ‘보내지 않음’ — 거절 · 접속 즉시 끊김이 아니라 접속기의 표지로', async () => {
  const dead = net.createServer(); await new Promise((ok) => dead.listen(0, '127.0.0.1', ok)); const { port } = dead.address(); await new Promise((ok) => { dead.close(ok); });
  const e = await errOf(fetchMarked(`http://127.0.0.1:${port}/`, { dispatcher: agent })); assert.equal(neverSent(e), true); assert.equal(e.requestSent, undefined);
  assert.equal(neverSent(Object.assign(new TypeError('fetch failed'), { cause: markNotSent(Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' })) })), true);
});

test('요청을 싣고 나서 난 오류는 ‘보냄’ — 답 대신 끊김 · 시한 · **421 뒤 새 연결의 실패**(fetch 가 같은 요청을 스스로 다시 보낸다)', async () => {
  set({ die: true }); assert.equal(neverSent(await errOf(go())), false); assert.equal(st.seen, 1);
  for (const o of [{}, { method: 'POST', body: '{"Password":"x"}' }]) {
    set({ reply: 421 }); const e = await errOf(go(o)); assert.equal(st.seen, 1, '비밀번호가 실린 요청이 한 번 나갔다'); assert.equal(e.cause?.code || e.code, 'ECONNREFUSED', '새 연결은 서지 못했다'); assert.equal((e.cause || e).beforeRequest, true, '접속기는 요청 전이라고 말한다');
    assert.equal(neverSent(e), false, JSON.stringify(o)); await new Promise((ok) => front.listen(PORT, '127.0.0.1', ok));
    // 새 연결이 거절되는 코드(ECONNREFUSED)여도 같다 — 표지가 코드보다 먼저다
    assert.equal(neverSent(markSent(Object.assign(new Error('x'), { code: 'ECONNREFUSED' }))), false);
  }
});

test('디스패처가 없으면 보통 fetch 와 같다', async () => { set({}); const r = await fetchMarked(url, {}); assert.equal(await r.text(), 'ok'); });
