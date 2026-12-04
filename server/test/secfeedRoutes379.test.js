/**
 * test/secfeedRoutes379.test.js — v3.79 보안 자료 꾸러미 관리 API(실제 관리자 라우터).
 *
 *  ① 조회 — 관리자 + 조회 범위 전체(범위 관리자 · 운영자 · 뷰어 403)
 *  ② 바꾸기 — 관리자 + 조회 ∧ 쓰기 전체 + 관리자 판본(쓰기 일부 관리자 · 데모 계정 403)
 *  ③ 가져오기 — 본문은 게이트 뒤에만 읽는다 · 길이 없음 411 · 상한 413(읽지 않음) · 형식 415 · manifest 헤더 400 · 성공 · 감사(판 · 결과만)
 *  ④ 설정 저장 rev · 보류 풀기 판 형식 · 자료 보기
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

process.env.AUTH_ENABLED = 'true';
process.env.SECFEED_BASE_URL = 'https://dl.example.com/secfeed-bundle';
const { config } = await import('../src/config.js');
const { store } = await import('../src/store.js');
const { buildSecfeedTrust, _setSecfeedTrustForTest } = await import('../src/secfeed/trust.js');
const STORE = await import('../src/secfeed/store.js');
const { _setOssecSyncForTest } = await import('../src/secfeed/ossecSync.js');
const { LIMITS } = await import('../src/secfeed/bundleDoc.js');
const { mkKey, keysDoc, releaseFiles } = await import('./_secfeedFixtures.js');

const K = mkKey();
_setSecfeedTrustForTest(buildSecfeedTrust(keysDoc(K.entry), keysDoc()));
const PKG = fs.mkdtempSync(path.join(os.tmpdir(), 'secfeed379rt-'));
STORE._setSecfeedDirForTest(path.join(PKG, 'secfeed'));
_setOssecSyncForTest({ mode: () => ({ mode: 'off', reason: 'off' }) });
store.snapshot = { ...store.get(), vcenters: [{ id: 'vcA', name: 'A' }, { id: 'vcB', name: 'B' }], vms: [], hosts: [] };

const express = (await import('express')).default;
const { adminRouter } = await import('../src/routes/admin.js');
const USERS = {
  own: { username: 'own', role: 'admin', scope: null },
  sown: { username: 'sown', role: 'admin', scope: { vcenters: ['vcA'] } },
  wpart: { username: 'wpart', role: 'admin', scope: { vcenters: [], writeVcenters: ['vcA'] } },
  op: { username: 'op', role: 'operator', scope: null },
  v: { username: 'v', role: 'viewer', scope: null },
  demo: { username: 'thedvcdemp', role: 'admin', demoGuest: true, scope: null },
};
const app = express(); app.use(express.json());
app.use((req, _r, next) => { req.user = USERS[req.headers['x-u']] || null; next(); });
app.use('/api/admin', adminRouter);
const hs = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
after(() => { hs.close(); fs.rmSync(PKG, { recursive: true, force: true }); _setSecfeedTrustForTest(null); });
const URL0 = () => `http://127.0.0.1:${hs.address().port}/api/admin`;
const call = async (u, method, p, body, headers = {}) => {
  const isBuf = Buffer.isBuffer(body);
  const r = await fetch(`${URL0()}${p}`, { method, headers: { 'x-u': u, ...(isBuf ? {} : { 'content-type': 'application/json' }), ...headers }, body: body == null ? undefined : (isBuf ? body : JSON.stringify(body)) });
  const txt = await r.text(); let j = null; try { j = JSON.parse(txt); } catch { j = null; }
  return { s: r.status, j };
};
const auditLines = () => { try { return fs.readFileSync(path.join(config.configDir, 'audit.ndjson'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };

test('① 조회 — 관리자 + 조회 범위 전체', async () => {
  assert.equal((await call('own', 'GET', '/secfeed')).s, 200);
  assert.equal((await call('wpart', 'GET', '/secfeed')).s, 200, '조회 무제한 · 쓰기 일부 관리자는 볼 수 있다');
  for (const u of ['sown', 'op', 'v']) assert.equal((await call(u, 'GET', '/secfeed')).s, 403, u);
  assert.equal((await call('sown', 'GET', '/secfeed/data?kind=kev')).s, 403);
  const st = (await call('own', 'GET', '/secfeed')).j;
  assert.equal(st.trust.active, 1); assert.equal(st.current, null); assert.equal(st.role, 'central');
});

test('② 바꾸기 — 관리자 + 조회 ∧ 쓰기 전체 + 관리자 판본', async () => {
  for (const [p, b] of [['/secfeed/check', {}], ['/secfeed/rollback', {}], ['/secfeed/release-hold', { version: '1.20261201.1' }]]) {
    for (const u of ['sown', 'wpart', 'op', 'v', 'demo']) assert.equal((await call(u, 'POST', p, b)).s, 403, `${u} ${p}`);
  }
  for (const u of ['sown', 'wpart', 'demo']) assert.equal((await call(u, 'PUT', '/secfeed/settings', { auto: false, rev: 0 })).s, 403, u);
});

test('③ 가져오기 — 게이트 뒤에만 읽음 · 411 · 413 · 415 · 400 · 성공 · 감사', async () => {
  const rel = releaseFiles('1.20261201.1', K);
  const man = Buffer.from(rel.manifest).toString('base64');
  // 게이트가 먼저 — 쓰기 일부 관리자는 본문 길이와 상관없이 403
  assert.equal((await call('wpart', 'POST', '/secfeed/import', rel.body, { 'content-type': 'application/octet-stream', 'x-secfeed-manifest': man })).s, 403);
  // 길이 없음(조각 전송) — 읽지 않는다
  const chunked = await new Promise((resolve, reject) => {
    const req = http.request(`${URL0()}/secfeed/import`, { method: 'POST', headers: { 'x-u': 'own', 'content-type': 'application/octet-stream', 'transfer-encoding': 'chunked', 'x-secfeed-manifest': man } }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
    req.on('error', reject); req.write(rel.body); req.end();
  });
  assert.equal(chunked, 411);
  // 상한보다 큰 길이 — 본문을 읽기 전에 413
  const huge = await new Promise((resolve, reject) => {
    const req = http.request(`${URL0()}/secfeed/import`, { method: 'POST', headers: { 'x-u': 'own', 'content-type': 'application/octet-stream', 'content-length': String(LIMITS.bodyGzBytes + 4096), 'x-secfeed-manifest': man } }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
    req.on('error', () => resolve('reset'));
    req.write(Buffer.alloc(16)); setTimeout(() => req.destroy(), 300);
  });
  assert.ok(huge === 413 || huge === 'reset', String(huge));
  assert.equal((await call('own', 'POST', '/secfeed/import', rel.body, { 'content-type': 'text/plain', 'x-secfeed-manifest': man })).s, 415);
  assert.equal((await call('own', 'POST', '/secfeed/import', rel.body, { 'content-type': 'application/octet-stream' })).s, 400);
  assert.equal((await call('own', 'POST', '/secfeed/import', rel.body, { 'content-type': 'application/octet-stream', 'x-secfeed-manifest': '***' })).s, 400);
  const ok = await call('own', 'POST', '/secfeed/import', rel.body, { 'content-type': 'application/octet-stream', 'x-secfeed-manifest': man });
  assert.equal(ok.s, 200, JSON.stringify(ok.j)); assert.equal(ok.j.version, '1.20261201.1');
  const a = auditLines().filter((l) => /꾸러미 파일로 가져오기/.test(l.action || ''));
  assert.ok(a.length >= 1);
  const last = JSON.stringify(a[a.length - 1]);
  assert.match(last, /applied · 1\.20261201\.1/);
  assert.equal(last.includes(man.slice(0, 40)), false, 'manifest 원문을 감사에 싣지 않는다');
  // 낮은 판 — 409 + needConfirm · ?confirm=1 이면 적용
  const low = releaseFiles('1.20261130.1', K);
  const lowMan = Buffer.from(low.manifest).toString('base64');
  const l1 = await call('own', 'POST', '/secfeed/import', low.body, { 'content-type': 'application/octet-stream', 'x-secfeed-manifest': lowMan });
  assert.equal(l1.s, 409); assert.equal(l1.j.needConfirm, true);
  const l2 = await call('own', 'POST', '/secfeed/import?confirm=1', low.body, { 'content-type': 'application/octet-stream', 'x-secfeed-manifest': lowMan });
  assert.equal(l2.s, 200);
  assert.match(JSON.stringify(auditLines().slice(-1)), /확인함 · 보류 1\.20261201\.1/);
});

test('④ 설정 rev · 보류 풀기 형식 · 자료 보기', async () => {
  const st = (await call('own', 'GET', '/secfeed')).j;
  assert.equal((await call('own', 'PUT', '/secfeed/settings', { auto: false, rev: st.settings.rev + 5 })).s, 409);
  const ok = await call('own', 'PUT', '/secfeed/settings', { auto: false, intervalHours: 24, rev: st.settings.rev });
  assert.equal(ok.s, 200); assert.equal(ok.j.settings.auto, false);
  assert.ok(auditLines().some((l) => /꾸러미 설정 저장/.test(l.action || '')));
  assert.equal((await call('own', 'POST', '/secfeed/release-hold', { version: '3.78.0' })).s, 400);
  assert.equal((await call('own', 'POST', '/secfeed/release-hold', { version: '1.20261201.1' })).s, 200);
  const d = await call('own', 'GET', '/secfeed/data?kind=kev&limit=1');
  assert.equal(d.s, 200); assert.equal(d.j.rows.length, 1);
  assert.equal((await call('own', 'GET', '/secfeed/data?kind=nope')).s, 400);
});
