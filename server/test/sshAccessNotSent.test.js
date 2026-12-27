/**
 * 접속하지 않은 확인은 접속이 아니다 — 멈춘 계정으로 승인 · 확인을 누르면 포탈은 로그인을 보내지 않는데, 사용 기록에는 ‘접속 시험’ 으로 쌓이고 그 서버는 ‘닿지 않는 서버’ 로 표시돼 확인 순서가 밀렸다(재현).
 *   앞 판이 적어 둔 줄은 남아 있으므로 화면은 그 코드를 ‘보내지 않음(…)’ 으로 읽는다 — 코드표는 서버의 것과 대조한다.
 */
import * as K from './_sidesKit.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { ed25519Key } from './_sshKeyFixtures.js';
import { USE_CODE_TEXT, isNotSent } from '../../web/src/views/sshAccessText.js';

const { ST, SVC, REFS, L1, T, OC } = K; const US = await import('../src/sshaccess/usage.js');
const rowsOf = (acc) => US.usageRows().filter((r) => r.fingerprint === US.accountUseFingerprint(acc)); const stop = (acc, cause = '') => assert.notEqual(ST.setAccountStop(acc, { server: 'x', feature: 'bm-storage', version: K.ver(acc), accountName: 'n', cause })?.ok, false);

test('막힌 확인 로그인 — 접속하지 않았다고 답한다(정지 · 사용 중지 · 키 없음 · 비밀번호 없음). 접속해 본 실패에는 그 표지가 없다', async () => {
  K.clean(); const acc = K.shared('a'); const id = K.approve(K.mk()); const s = K.raw(id); const code = async (o) => { const r = await L1.loginOnce(s, o); return [r.ok, r.kind, r.notSent === true]; };
  stop(acc); assert.deepEqual(await code({ accountId: acc }), [false, 'account-stopped', true]); ST.clearAccountStop(acc, {});
  assert.deepEqual(await code({ accountId: 'a_none' }), [false, 'account-missing', true]); assert.deepEqual(await code({ accountId: K.osAcc({ os: 'windows' }) }), [false, 'account-os', true]);
  ST.setCorpStop('vcA', { by: 'own', reason: '점검' }); try { assert.deepEqual(await code({ accountId: acc }), [false, 'account-corp-stopped', true]); assert.deepEqual(await code({ candidate: { username: 'x', password: 'y' } }), [false, 'corp-stopped', true]); } finally { ST.clearCorpStop('vcA', { by: 'own' }); }
  const w = K.raw(K.mk({ os: 'windows' })); const key = K.must(SVC.addKeyInFolder({ name: 'ns-key', privateKey: ed25519Key().pem, folderCorp: '' }, { by: 'own' })).key.id; K.must(SVC.setKeyPlacement({ keyId: key, features: null })); const only = K.osAcc({ os: 'windows', keyRef: key, password: '' }); const r = await L1.loginOnce(w, { accountId: only, via: 'winrm' }); assert.deepEqual([r.ok, r.notSent], [false, true], r.kind);
  const both = await L1.loginOnce(w, { candidate: { username: 'x', keyRef: key }, via: 'winrm' }); assert.deepEqual([both.kind, both.notSent], ['winrm-needs-password', true]);
  const F = path.join(K.DIR, 'ssh-access-state.json'); const good = fs.readFileSync(F); await K.quiet(async () => { try { fs.writeFileSync(F, '{'); ST._resetSshAccessStateForTest(); assert.deepEqual(await code({ candidate: { username: 'x', password: 'y' } }), [false, 'state-unreadable', true]); } finally { fs.writeFileSync(F, good); ST._resetSshAccessStateForTest(); } });
  assert.deepEqual(await L1.confirmLogin('none', acc, '0'), { ok: false, notSent: true, kind: 'not-askable' });
  const port = await new Promise((ok) => { const q = net.createServer(); q.listen(0, '127.0.0.1', () => { const p = q.address().port; q.close(() => ok(p)); }); }); const dead = await L1.loginOnce({ ...s, host: '127.0.0.1', port }, { accountId: acc }); assert.deepEqual([dead.kind, dead.notSent], ['connect', undefined]);
});
for (const type of ['a', 'kv']) test(`멈춘 계정으로 승인 — 누를 때마다 사용 기록이 늘지 않고 그 서버의 통한 근거도 그대로다(${type})`, async () => {
  K.clean(); const acc = K.shared(type); const ok = K.approve(K.mk()); assert.equal(await K.go(ok), '통과'); const x = K.mk(); stop(acc); const n0 = rowsOf(acc).length;
  const ask = () => K.quiet(() => SVC.approveInherit({ ids: [x], expectAddrs: { [x]: K.at(x) }, expectKeys: { [x]: K.BM.inheritKeyOf(K.raw(x)) }, verifyServerId: x, by: 'own' }));
  for (let i = 0; i < 3; i += 1) { const r = await ask(); assert.equal(r.ok, false); assert.match(r.reason, /멈|정지/); } assert.equal(rowsOf(acc).length, n0); assert.equal(K.raw(x).inherit || null, null);
  ST.clearAccountStop(acc, {}); ST.setCorpStop('vcA', { by: 'own', reason: '점검' });
  try { const v = await K.quiet(() => SVC.verifyAccount({ accountId: acc, serverId: ok, expectAddr: K.at(ok), by: 'own' })); assert.deepEqual([v.ok, v.code], [false, 'verify-failed']); assert.equal(rowsOf(acc).length, n0, '한 대로 다시 확인도'); } finally { ST.clearCorpStop('vcA', { by: 'own' }); }
});
test('결과 기록 — 보내지 않은 것은 적지도, 닿지 않은 서버로 표시하지도 않는다. 접속해 본 실패는 예전대로', async () => {
  K.clean(); const acc = K.shared('a'); const id = K.approve(K.mk()); const s = { ...K.raw(id), credAccountId: acc, credAccountName: 'n', credVersion: K.ver(acc), keyFingerprint: '' }; T.noteOk(s, acc, K.ver(acc), T.loginStart()); const n0 = rowsOf(acc).length;
  const r = { ok: false, feature: 'conn-test', trigger: 'manual', by: 'own' };
  assert.deepEqual(await OC.noteCredOutcome(s, { ...r, code: 'account-stopped', notSent: true, started: T.loginStart() }), { recorded: false }); assert.equal(rowsOf(acc).length, n0);
  const o = await OC.noteCredOutcome(s, { ...r, code: 'connect', started: T.loginStart() }); assert.equal(o.recorded, true); assert.equal(rowsOf(acc).at(-1).lastCode, 'connect');
});
test('화면의 결과 글 — 서버가 낼 수 있는 ‘막힘’ 코드는 모두 ‘보내지 않음(…)’ 으로 읽고 로그인 실패로 칠하지 않는다. 접속해 본 결과는 그렇지 않다', () => {
  for (const c of Object.keys(REFS.AUTH_ERROR)) { assert.ok(Object.hasOwn(USE_CODE_TEXT, c), `글이 없는 코드: ${c}`); assert.equal(isNotSent(c), true, c); assert.doesNotMatch(USE_CODE_TEXT[c], /^[a-z-]+$/); }
  for (const c of ['ok', 'auth-rejected', 'hostkey', 'tls', 'connect', 'timeout', 'fail', 'gone']) { assert.ok(USE_CODE_TEXT[c], c); assert.equal(isNotSent(c), false, c); } assert.equal(isNotSent('toString'), false); assert.equal(USE_CODE_TEXT['account-stopped'], '보내지 않음(계정 정지)');
});
