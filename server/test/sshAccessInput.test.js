/**
 * 서버 접속 라우트(routes/api/sshAccess.js)의 입력 — 글자가 아닌 값(객체 · 배열 · {"toString":1})은 400 이하로 끝난다. 앞 판은 판정에서 던져 500 이었다(재현 — 본문의 여러 칸과 조회 주소의 limit · fingerprint).
 *   저장되거나 비밀이 새지도 않는다. 수 · 불리언은 예전처럼 글자로 읽는다(포트를 수로 보내는 옛 호출). 실제 api 라우터 · 설정 소유자.
 */
import * as K from './_sidesKit.js';
import test from 'node:test';
import assert from 'node:assert/strict';

const { BM } = K; const M = 'SECRETMARK#1';
const express = (await import('express')).default; const { api: router } = await import('../src/routes/api.js'); const app = express(); app.use(express.json({ limit: '4mb' }));
app.use((q, _r, next) => { q.user = { username: 'own', role: 'admin', scope: null }; next(); }); app.use('/api', router);
const srv = await new Promise((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)); }); test.after(() => srv.close());
const call = async (method, p, body) => { const r = await fetch(`http://127.0.0.1:${srv.address().port}/api${p}`, { method, headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); const text = await r.text(); return { status: r.status, text, body: (() => { try { return JSON.parse(text); } catch { return null; } })() }; };
const NASTY = [{ toString: 1 }, { valueOf: 1, toString: null }, { a: 1 }, [], ['x'], [[{ toString: 1 }]], null, true, 123, '__proto__', 'x'.repeat(50_000), '\u0000', { length: 3, 0: 'x' }];

test('쓰기 — 어느 칸에 무엇이 와도 500 이 아니고, 비밀은 응답에 없다', async () => {
  K.clean(); const a = K.osAcc({ corp: 'vcA' }); const lo = { host: '127.0.9.77', port: 1 }; const s = K.mk(lo); const s2 = K.mk({ ...lo, port: 2 }); const p = `/settings/ssh-access/servers/${s}`;
  const T = [
    ['PUT', '/settings/ssh-access/assign', () => ({ corp: 'vcA', level: 'linux', accountId: a, auth: '', via: '', port: null, verifyServerId: '' })],
    ['POST', '/settings/ssh-access/servers/inherit', () => ({ ids: [s], expectAddrs: { [s]: K.at(s) }, expectKeys: { [s]: BM.inheritKeyOf(K.raw(s)) }, clearOwn: false, verifyServerId: '' })],
    ['DELETE', `${p}/inherit`, () => ({ expectAddr: K.at(s) })], ['POST', `${p}/account`, () => ({ accountId: 'a_none', expectAddr: K.at(s) })], ['POST', `${p}/key`, () => ({ keyId: 'k_none', expectAddr: K.at(s) })],
    ['POST', `${p}/shared-password`, () => ({ expectAddr: K.at(s) })], ['POST', `${p}/installed-keys`, () => ({ oncePassword: '' })], ['POST', '/settings/ssh-access/servers/os', () => ({ ids: [s2], os: 'linux' })],
    ['POST', '/settings/ssh-access/accounts', () => ({ id: '', name: 'acc-new', corp: 'vcZ', username: 'mon', os: 'linux', logon: '', domain: '', keyRef: '', password: M, clearPassword: false, features: null, rotateBy: '', verifyServerId: '' })],
    ['POST', `/settings/ssh-access/accounts/${a}/verify`, () => ({ serverId: 'none', expectAddr: 'x' })], ['POST', '/settings/ssh-access/keys', () => ({ name: 'kk', privateKey: 'x', passphrase: M, rotateAt: '', folderCorp: '', folderServer: '', features: [] })],
    ['PUT', '/settings/ssh-access/keys/k_x/placement', () => ({ folderCorp: 'vcA', folderServer: '', features: [] })], ['POST', '/settings/ssh-access/corps/vcZ/stop', () => ({ reason: 'r' })],
    ['POST', '/settings/ssh-access/inbox/approve', () => ({ relPath: 'a/b', fingerprint: '', sha: '', name: 'x', passphrase: M, features: [] })], ['POST', '/settings/ssh-access/inbox/discard', () => ({ relPath: 'a/b', sha: '' })],
  ];
  const bad = []; let n = 0;
  await K.quiet(async () => { for (const [m, path, mk] of T) for (const k of Object.keys(mk())) for (const v of NASTY) { const r = await call(m, path, { ...mk(), [k]: v }); n += 1; if (r.status === 500 || (r.status > 500 && !r.body?.code)) bad.push([m, path, k, JSON.stringify(v).slice(0, 40), r.status, r.text.slice(0, 80)]); if (r.text.includes(M)) bad.push(['비밀', path, k]); } });
  assert.deepEqual(bad, []); assert.ok(n > 500, `요청 ${n}`);
});
test('조회 — limit · fingerprint 를 대괄호나 두 번으로 적어도 답한다', async () => {
  for (const q of ['limit[toString]=1', 'limit[]=x', 'limit=1&limit=2', 'limit=1e309', 'limit=-1', 'fingerprint[toString]=1', 'fingerprint[]=x', 'fingerprint=a&fingerprint=b', '']) for (const p of ['usage', 'changes']) { const r = await call('GET', `/settings/ssh-access/${p}?${q}`); assert.deepEqual([r.status, r.body?.ok], [200, true], `${p}?${q}`); }
});
test('수로 보낸 포트 · 글자로 보낸 포트는 같다(옛 호출)', async () => {
  K.clean(); const a = K.osAcc({ os: 'windows' }); const set = async (port) => { const r = await call('PUT', '/settings/ssh-access/assign', { corp: 'vcA', level: 'windows', accountId: a, via: 'winrm', port }); assert.equal(r.status, 200, r.text); return K.ST.listAssign().find((x) => x.corp === 'vcA' && x.level === 'windows').port ?? null; };
  assert.deepEqual([await set(5987), await set('5987'), await set('x'), await set({ toString: 1 }), await set(70_000)], [5987, 5987, null, null, null]);
});
