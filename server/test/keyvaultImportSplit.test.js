// 키볼트 가져오기(단계 3)와 **이 서버만의 비밀번호**(등록부 splits — 일괄 비밀번호 변경이 난수로 바꾼 서버)가 만나는 곳. 재는 것은 장비가 받은 로그인과 남은 값이다.
//   · 구분 전체 계정의 비밀번호를 파일로 바꿀 때 자기 비밀번호를 쓰는 서버에는 붙지도, 그 값을 덮지도 않는다  · 일괄 변경이 바꾸는 중인 서버는 넣지 않고, 기다리던 대기는 거부로 굳지 않는다
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
const { A, APPLY, BM, H, OPS, V, all, apply, csv, mk, own, plan, quiet, raw, reset, uses, approve } = await import('./_keyvaultImportKit.js');
const S = await import('../src/pwrotate/splitShared.js'); const { addrKey } = await import('../src/bmusage/onboard/bindRule.js');
const at = (s) => addrKey(s.host, s.port, s.username); const hold = (name) => S.holdServers([{ key: `bm:${raw(name).id}` }]);
const line = (name, acct, login, password) => { const s = raw(name); const r = BM.putBmServerSplits([{ sid: s.id, acct, login, password, expectAddr: at(s) }], { by: 'rotate' }); assert.equal(r.ok, true, r.reason); V.invalidate(); };
const seen = (name) => H.seen.filter((x) => x.startsWith(`${raw(name).host} `)).map((x) => x.split(' ')[1]);
/** 법인 전체 계정 root/All#old 를 두 대가 물려받고, 첫 대는 자기 비밀번호를 쓴다. */
const two = async () => {
  reset(); mk('r1'); mk('r2'); approve('r1'); approve('r2'); H.ok = () => true;
  const r = await OPS.saveKindAccount({ input: { corp: 'dca', kind: 'bm-linux', auth: 'password', username: 'root', password: 'All#old-1' }, verifyServerId: raw('r2').id, by: 'own' }); assert.equal(r.ok, true, JSON.stringify(r));
  line('r1', r.account.id, 'root', 'Rand#r1'); assert.deepEqual([uses('r1'), uses('r2')], ['root/Rand#r1', 'root/All#old-1'], '전제'); H.seen.length = 0; return r.account.id;
};

test('구분 전체 계정의 새 비밀번호는 자기 비밀번호를 쓰는 서버로 확인하지 않고, 그 서버의 값도 그대로다', async () => {
  const id = await two(); H.ok = (ip, _u, pw) => pw === (ip === raw('r1').host ? 'Rand#r1' : 'All#new-2');
  const r = await quiet(() => apply(csv(all('root', 'All#new-2', '폴란드')))); assert.equal(r.ok, true, r.reason); const [h] = A.listHolds(); assert.ok(h, '한 대에 먼저 확인할 대기'); const w = await quiet(() => APPLY.releaseHold(h.id, { by: 'own' }));
  assert.equal(w.ok, true, JSON.stringify(w)); assert.deepEqual(seen('r1'), [], '자기 비밀번호 서버에는 새 공통 비밀번호를 보내지 않는다'); assert.deepEqual(seen('r2'), ['root/All#new-2']); assert.deepEqual([uses('r1'), uses('r2')], ['root/Rand#r1', 'root/All#new-2']); assert.equal(A.acctById(id).password, 'All#new-2');
});

test('일괄 변경이 바꾸는 중인 서버 — 그 행만 까닭과 함께 빠지고 나머지는 들어간다. 미리보기 뒤에 시작했으면 적용이 다시 본다', async () => {
  await two(); const buf = csv(own('r1', 'root', 'Own#r1'), own('r2', 'root', 'Own#r2')); const free = await hold('r1');
  try {
    const p = await plan(buf); assert.deepEqual(p.rows.map((x) => [x.verdict, x.code || '']), [['skip', 'busy'], ['new', '']]); assert.match(p.rows[0].reason, /일괄 비밀번호 변경이 지금 이 서버의 비밀번호를 바꾸는 중/);
  } finally { free(); }
  const p = await plan(buf); assert.deepEqual(p.rows.map((x) => x.verdict), ['new', 'new']); const free2 = await hold('r1');
  try { const r = await quiet(() => APPLY.applyImport({ buf, fileName: 'a.csv', options: { shared: true, overwrite: true }, ack: [], planSig: p.planSig, by: 'own' })); assert.equal(r.ok, false); assert.equal(r.code, 'moved'); assert.deepEqual([uses('r1'), uses('r2')], ['root/Rand#r1', 'root/All#old-1'], '아무것도 넣지 않는다'); } finally { free2(); }
  const ok = await quiet(() => apply(buf)); assert.equal(ok.ok, true, ok.reason); assert.deepEqual([uses('r1'), uses('r2')], ['root/Own#r1', 'root/Own#r2']);
});

test('기다리던 구분 전체 계정 — 물려받을 서버를 일괄 변경이 바꾸는 중이면 로그인 없이 ‘끝난 뒤 다시’ 라고 하고, 끝나면 그대로 이어진다(거부로 굳지 않는다)', async () => {
  reset(); mk('r1'); approve('r1'); H.ok = () => true; H.seen.length = 0; const r = await quiet(() => apply(csv(all('root', 'All#new-2', '폴란드')))); assert.equal(r.ok, true, r.reason); const [h] = A.listHolds(); const free = await hold('r1');
  try {
    assert.deepEqual(await quiet(() => APPLY.releaseHold(h.id, { by: 'own', login: false })), { ok: false, waiting: true }, '사람이 누르지 않은 되짚기는 까닭을 남기지 않는다');
    const w = await quiet(() => APPLY.releaseHold(h.id, { by: 'own' })); assert.deepEqual([w.ok, w.code, w.saved], [false, 'busy', false]); assert.deepEqual(H.seen, []); assert.equal(A.listHolds()[0].rejected, false);
  } finally { free(); }
  const w = await quiet(() => APPLY.releaseHold(h.id, { by: 'own' })); assert.equal(w.ok, true, JSON.stringify(w)); assert.deepEqual(H.seen, [`${raw('r1').host} root/All#new-2`]); assert.equal(uses('r1'), 'root/All#new-2');
});
