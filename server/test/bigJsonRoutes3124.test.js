// 큰 본문 게이트(util/bigJsonGate.js)와 등록(index.js)의 대조 — 등록만 하고 게이트의 표에 넣지 않으면 그 경로는 조용히 전역 1MB 파서로 간다(413). 108회차 A4(서버 등록 업로드)와 키볼트 가져오기 SEC-6 이 같은 결함이었다.
//   G1 등록한 모든 경로가 게이트를 통과할 수 있다 · G2 가져오기 두 경로의 실제 본문 크기 · G3 작은 본문은 사용자당 1건 규칙에 걸리지 않는다
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { stripComments } from './_stripComments.js';
import { bigJsonGate, sessionBigBodyAllowed, bigJsonStats } from '../src/util/bigJsonGate.js';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src'); const admin = { username: 'own', role: 'admin' }; const MB = 1024 * 1024;
const allowed = (_req, u, full) => sessionBigBodyAllowed(u, full, { permsOf: () => new Set(['svcmon']), scoped: (x) => !!x.scope });
test('G1 index.js 가 큰 파서를 단 경로는 모두 게이트를 통과한다 — 관리자 세션이나 엣지 토큰이 있으면 큰 파서가 돈다', () => {
  const paths = [...stripComments(fs.readFileSync(path.join(SRC, 'index.js'), 'utf8')).matchAll(/app\.use\('([^']+)',\s*BIG_JSON\)/g)].map((m) => m[1]); assert.ok(paths.length > 40, `등록 ${paths.length}`); assert.ok(paths.includes('/api/settings/key-vault/import/preview') && paths.includes('/api/settings/key-vault/import/apply'));
  const dead = paths.filter((p) => { let parsed = 0; const gate = bigJsonGate((_q, _s, next) => { parsed += 1; next(); }, { central: () => ({ ok: true, agent: 'e1' }), session: () => admin, sessionAllowed: allowed }); const res = Object.assign(new EventEmitter(), { set() { return res; }, status() { return res; }, json() { return res; } }); const req = Object.assign(new EventEmitter(), { baseUrl: p, path: '/', ip: '10.0.0.1', get: (h) => (h.toLowerCase() === 'content-length' ? String(2 * MB) : '') }); gate(req, res, () => {}); req.emit('end'); res.emit('finish'); return !parsed; });
  assert.deepEqual(dead, [], '등록만 되고 게이트가 모르는 경로 — 1MB 를 넘으면 413 이다');
});

/** index.js 와 같은 순서 — 경로별 게이트 → 전역 1MB 파서 → 라우트. */
async function serve(fn) {
  const app = express(); const gate = bigJsonGate(express.json({ limit: '16mb' }), { central: () => false, session: (req) => USERS[req.get('x-u')] || false, sessionAllowed: allowed }, { sessionMaxConcurrent: 2 }); const held = [];
  for (const p of ['preview', 'apply']) app.use(`/api/settings/key-vault/import/${p}`, gate); app.use(express.json({ limit: '1mb' })); app.post('/api/settings/key-vault/import/:x', (req, res) => { const done = () => res.json({ n: String(req.body.data || '').length }); if (req.get('x-hold')) held.push(done); else done(); });
  app.use((e, _q, res, _n) => res.status(e.status || 500).json({ code: e.type })); const s = await new Promise((r) => { const x = app.listen(0, '127.0.0.1', () => r(x)); }); const post = (u, x, size, o = {}) => fetch(`http://127.0.0.1:${s.address().port}/api/settings/key-vault/import/${x}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-u': u, ...o }, body: JSON.stringify({ data: 'A'.repeat(size) }) }).then(async (r) => ({ s: r.status, j: await r.json() }));
  try { await fn({ post, held }); } finally { s.closeAllConnections?.(); s.close(); }
}
const USERS = { own: admin, op: { username: 'op', role: 'operator' }, sown: { username: 'sown', role: 'admin', scope: { vcenters: ['vcA'] } }, demo: { username: 'demo', role: 'admin', demoGuest: true }, boot: { username: 'boot', role: 'admin', mustEnrollOtp: true } };

test('G2 가져오기 — 2MB · 5.4MB 본문이 관리자에게는 들어오고, 운영자 · 범위 관리자 · 데모 · OTP 미등록 · 세션 없음은 읽지 않고 413', () => serve(async ({ post }) => {
  for (const x of ['preview', 'apply']) { for (const size of [2 * MB, Math.floor(5.4 * MB)]) { const r = await post('own', x, size); assert.deepEqual([r.s, r.j.n], [200, size], `${x} ${size}`); } for (const u of ['op', 'sown', 'demo', 'boot', 'none']) assert.equal((await post(u, x, 2 * MB)).s, 413, `${x} ${u}`); }
}));

test('G3 작은 본문은 게이트를 지나지 않는다 — 앞의 미리보기가 도는 동안 다시 눌러도 503 이 아니다. 큰 본문은 사용자당 하나', () => serve(async ({ post, held }) => {
  const wait = async (n) => { for (let i = 0; i < 200 && held.length < n; i += 1) await new Promise((r) => { setTimeout(r, 5); }); assert.equal(held.length, n); }; const slow = [1, 2, 3].map(() => post('own', 'preview', 300_000, { 'x-hold': '1' })); await wait(3); assert.equal(bigJsonStats('session').inflight, 0); assert.equal((await post('own', 'preview', 900_000)).s, 200); held.splice(0).forEach((f) => f()); assert.deepEqual((await Promise.all(slow)).map((r) => r.s), [200, 200, 200]);
  const big = post('own', 'preview', 2 * MB, { 'x-hold': '1' }); await wait(1); assert.equal((await post('own', 'preview', 2 * MB)).s, 503); assert.equal((await post('own', 'preview', 1000)).s, 200); held.splice(0).forEach((f) => f()); assert.equal((await big).s, 200);
}));
