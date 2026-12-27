// 일괄 비밀번호 변경 × 한 서버에 계정 둘(전용 계정은 일부 기능에만) · 키볼트의 구분 전체 계정 — 되맞춤은 **물려받은 쪽의 공통 계정** 도 보고, 어느 계정인지 읽지 못한 것을 ‘공통 계정을 쓰지 않는 서버’ 로 치지 않는다.
//   앞 판은 되맞춘 서버가 ‘이 서버가 계정을 거부함’ 으로 계속 멈춰 있었고(재현), 못 읽는 동안 시작한 회차가 공통 계정을 쓰는 서버의 비밀번호를 말없이 갈라 놓았다(재현).
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as K from './_pwSplitKit.js';
import { breakDcList, breakVault } from './_unreadStores.js';
const [G, T, A, DC] = await Promise.all(['sshaccess/accountGate', 'sshaccess/accountTrust', 'keyvault/accounts', 'datacenter/store'].map((n) => import(`../src/${n}.js`)));
const { box, KS, ST, BM, raw, SHARED } = K; assert.equal(DC.addDatacenter({ id: 'dca', name: 'DCA' }).ok, true); for (const v of ['vcA', 'vcB']) assert.equal(DC.setVcenterDatacenter(v, 'dca').ok, true);

/** 확인 로그인은 흉내로만 — 진짜로 붙지 않는다. */
const fresh = () => { for (const x of BM.listBmServers()) BM.removeBmServer(x.id); G._resetAccountGateForTest({ maint: async () => () => false, ask: async (sid, id) => (box.get(K.at(raw(sid))) === KS.accountById(id).password ? { ok: true } : { ok: false, kind: 'auth-rejected' }) }); for (const a of A.listAccts()) A.dropAcct(a.id, { by: 'own' }); ST.setAssign('vcA', 'linux', null, { by: 'own' }); };
const ver = (id) => String(KS.accountSecretVersion(KS.accountById(id))); const refused = (id) => (ST.listAccountRefused(id, ver(id)) || []).map((x) => x.sid);
const ok = (r) => { assert.equal(r.ok, true, JSON.stringify(r)); return r; };
const kv = () => ok(A.putAcct({ corp: 'dca', kind: 'bm-linux', auth: 'password', username: 'monitor', domain: '', keyRef: '', via: '', port: null, features: null, expires: null, note: '', password: SHARED }, { by: 'own', pwChanged: true })).account.id;
const group = () => { const id = K.acct({ features: null }).id; ok(ST.setAssign('vcA', 'linux', { account: id, auth: '', via: '', port: null }, { by: 'own' })); return id; };
const allow = (id) => { const r = BM.setBmServersInherit([{ id, expectAddr: K.addrOf(raw(id)), expectKey: BM.inheritKeyOf(raw(id)), dc: 'dca' }], { by: 'own' }); assert.equal(r.done.length, 1, JSON.stringify(r)); return id; }; const inherit = (n, over = {}) => allow(K.add(n, { os: 'linux', ...over }));
const own = (id, o = { username: 'cmd', password: 'Own#1', features: ['server-cmd'] }) => ok(BM.setBmServerOwn(id, o, { expectAddr: K.addrOf(raw(id)) })); const own2 = (n) => { const id = inherit(n); own(id); return id; };
const same = (drift) => ({ method: 'single', singleScope: 'all', splitShared: false, single: { single: { values: { '*': SHARED } } }, candidates: [drift] });
const close = (op) => K.quiet(() => K.R.closeOp(op.id));

let base = 20;
for (const [what, mk] of [['묶음 공통 계정', group], ['구분 전체 계정', kv]]) for (const edge of [false, true]) {
  test(`되맞춤 — 전용 계정을 일부 기능에만 쓰는 서버도 물려받은 계정의 거부 기록이 지워진다(${what} · ${edge ? '엣지' : '중앙'}가 실행)`, async () => {
    fresh(); const acc = mk(); base += 3; const ids = [0, 1, 2].map((i) => inherit(base + i)); own(ids[0]); const drift = `Drift#${base}`; await K.poll(...ids); box.set(`10.8.0.${base}`, drift);
    assert.deepEqual(await K.poll(...ids), ['공통 거부', '공통 통과', '공통 통과']); assert.deepEqual(refused(acc), [ids[0]]); assert.deepEqual((await K.poll(ids[0])), ['account-refused-here']);
    const rows = K.rowsOf([`s${base}`], [], edge ? { where: { where: 'edge', agent: 'edge-a' } } : {}); const op = await (edge ? K.withEdge(() => K.ready(`sd-${base}`, rows, same(drift))) : K.ready(`sd-${base}`, rows, same(drift)));
    await (edge ? K.withEdge(() => K.go(op)) : K.go(op)); assert.equal(K.stateOf(op, `bm:${ids[0]}`), 'changed'); assert.equal(box.get(`10.8.0.${base}`), SHARED);
    assert.deepEqual(refused(acc), []); assert.deepEqual(await K.poll(...ids), ['공통 통과', '공통 통과', '공통 통과']); await close(op);
  });
}
test('저장을 건너뛴 까닭 — 물려받은 계정을 바꿨으면 공통 계정으로 붙는 서버라고 말한다(전용 계정을 일부 기능에만 쓰는 서버 · 계정을 읽지 못하는 서버). ‘이름이 다르다’ 고 하지 않는다', async () => {
  fresh(); kv(); const why = async (n) => { const p = await K.edgeJob(`10.8.0.${n}`, { split: false }); assert.equal(p.ok, true, JSON.stringify(p)); return p.result.credsync.reasons; };
  const three = (n) => { inherit(n); own(inherit(n + 1)); own(inherit(n + 2), { username: 'cmd', password: 'Own#1', features: null }); return async () => [await why(n), await why(n + 1), await why(n + 2)]; }; const want = [{ inherit: 1 }, { inherit: 1 }, { 'other-account': 1 }];
  const a = three(71); const b = three(74); assert.deepEqual(await a(), want); const back = await breakDcList(K.tmp); try { assert.deepEqual(await b(), want, '법인 목록을 못 읽는 동안'); } finally { back(); }
});
test('엣지가 바꾸는 서버와 같은 주소를 중앙이 직접 수집하는 서버 — 물려받은 쪽이 무엇으로 붙는지 모르면 센다(시작 전 안내)', async () => {
  fresh(); kv(); const id = own2(81); const S = await import('../src/pwrotate/splitShared.js'); const far = { key: 'x:1', host: raw(id).host, port: 22, channel: 'ssh', family: 'linux', exec: 'edge:edge-a', vcenterId: 'vcA' }; const n = async (names) => (await S.elsewhereUse([far], () => names)).hubSame;
  assert.deepEqual([await n(['monitor']), await n(['nobody'])], [1, 0]); const back = await breakDcList(K.tmp); try { assert.equal(await n(['nobody']), 1); } finally { back(); } assert.ok(raw(id).ownFeatures);
});
test('되맞춤 — 전용 계정의 이름 · 값이 우연히 같아도 물려받은 계정의 기록만 본다. 다른 값 · 지난 거부보다 먼저 보낸 확인으로는 지우지 않는다', () => {
  fresh(); const acc = kv(); const id = inherit(61); own(id); const set = () => ok(ST.setAccountRefused(acc, [raw(id)], { version: ver(acc), feature: 'bm-storage', accountName: 'x', by: '' }));
  set(); assert.equal(T.noteValueOk(raw(id), 'cmd', 'Own#1', T.loginStart()), false); assert.equal(T.noteValueOk(raw(id), 'monitor', 'Other#1', T.loginStart()), false); assert.deepEqual(refused(acc), [id]);
  assert.equal(T.noteValueOk(raw(id), 'monitor', SHARED, T.loginStart()), true); assert.deepEqual(refused(acc), []);
});

for (const [what, brk] of [['법인 목록', breakDcList], ['키볼트 저장소', breakVault]]) {
  test(`${what} 못 읽음 — 공통 계정을 쓰는지 모르는 서버의 비밀번호를 나누지 않는다(시작 거절 · 시작 전 안내)`, async () => {
    fresh(); const acc = kv(); base += 3; const ids = [0, 1].map((i) => inherit(base + i)); own(ids[1]); assert.deepEqual(await K.poll(...ids), ['공통 통과', '공통 통과']);
    const op = await K.ready(`ur-${base}`, K.rowsOf([`s${base}`, `s${base + 1}`])); assert.equal((await K.shared(op)).n, 2); const back = await brk(K.tmp);
    try {
      const u = await K.shared(op); assert.deepEqual([u.n, u.heldN], [0, 2]); await assert.rejects(() => K.go(op), (e) => e.status === 409 && e.code === 'PW_SHARED' && /법인 목록/.test(e.message) && /읽지 못해/.test(e.message));
      for (const i of [0, 1]) assert.deepEqual([box.get(`10.8.0.${base + i}`), raw(ids[i]).split || null], [SHARED, null]);
    } finally { back(); }
    assert.deepEqual([(await K.shared(op)).heldN || 0, K.stopped({ id: acc })], [0, false]); await K.go(op); for (const i of [0, 1]) assert.notEqual(box.get(`10.8.0.${base + i}`), SHARED); assert.deepEqual(await K.poll(...ids), ['전용 통과', '전용 통과'], '읽히면 나누고, 수집은 이 서버만의 비밀번호로'); await close(op);
  });
  test(`${what} 못 읽음 · 닫기 — 공통 계정의 비밀번호를 갱신하지도 ‘쓰는 서버가 없다’ 고 하지도 않는다. 읽히면 갱신한다`, async () => {
    fresh(); const acc = kv(); base += 3; for (const i of [0, 1]) inherit(base + i); const NEW = 'Zx9#Single-Value-2026a';
    const op = await K.ready(`cl-${base}`, K.rowsOf([`s${base}`, `s${base + 1}`]), { method: 'single', singleScope: 'all', splitShared: false, single: { single: { values: { '*': NEW } } } }); await K.go(op); const back = await brk(K.tmp);
    const saved = []; const _deps = { saveAccountChecked: async ({ input }) => { saved.push([input.id, input.password]); return { ok: true }; } };   // 저장은 로그인을 먼저 해 본다 — 여기서는 붙지 않는다(그래서 회차를 닫지도 않는다)
    let r; try { r = await K.quiet(() => K.C.syncSharedForOp(op.id, { by: 'alice', _deps })); } finally { back(); }
    assert.ok(r.errors.includes('registry-unreadable'), JSON.stringify(r)); assert.deepEqual([r.accounts.updated, saved], [0, []]);
    const r2 = await K.quiet(() => K.C.syncSharedForOp(op.id, { by: 'alice', _deps })); assert.deepEqual([r2.errors, r2.accounts.updated, saved], [[], 1, [[acc, NEW]]]);
  });
}
test('닫기 — 모르는 서버가 쓸 수 있는 계정만 갱신하지 않는다: 구분 전체 계정만 모르면 묶음 공통 계정은 갱신한다(확인을 마친 계정이 옛 값으로 남으면 그것이 거부돼 멈춘다)', async () => {
  const NEW = 'Zx9#Single-Value-2026c'; const saved = []; const save = { saveAccountChecked: async ({ input }) => { saved.push(input.id); return { ok: true }; } };
  const round = async () => { base += 3; for (const i of [0, 1]) inherit(base + i); const op = await K.ready(`pt-${base}`, K.rowsOf([`s${base}`, `s${base + 1}`]), { method: 'single', singleScope: 'all', splitShared: false, single: { single: { values: { '*': NEW } } } }); await K.go(op); return (deps = {}) => { saved.length = 0; return K.quiet(() => K.C.syncSharedForOp(op.id, { by: 'alice', _deps: { ...save, ...deps } })); }; };
  fresh(); const a = group(); kv(); inherit(91, { vcenterId: 'vcB' }); let sync = await round(); let back = await breakDcList(K.tmp); let r; try { r = await sync(); } finally { back(); } assert.deepEqual([r.errors.includes('registry-unreadable'), r.accounts.updated, saved], [true, 1, [a]], '묶음에 지정이 없는 서버 — 모르는 것은 구분 전체 계정뿐이다');
  ok(A.putKind({ key: 'mine', name: '우리', base: 'bm-linux', auths: ['password'], features: null, note: '', ord: 90 }, { by: 'own' })); const k = inherit(92); BM.setBmServersKind([{ id: k, expectAddr: K.addrOf(raw(k)) }], 'mine'); allow(k); back = await breakVault(K.tmp); try { r = await sync(); } finally { back(); } assert.deepEqual([r.errors.includes('registry-unreadable'), r.accounts.updated, saved], [true, 0, []], '사용자 구분의 서버는 구분에 계정이 없으면 묶음 계정으로 붙는다 — 그 서버를 모르면 묶음 계정도 모른다');
  fresh(); const b = kv(); sync = await round(); const y = inherit(93); const refs = { ...K.REFS, accountSides: (s) => (s.id === y ? [{ shared: false, ef: { source: 'none', issue: 'dc-unreadable' }, unread: true }] : K.REFS.accountSides(s)) }; r = await sync({ refs }); assert.deepEqual([r.accounts.updated, saved], [0, []], '읽는 사이 돌아온 목록 — 일부만 아는 구분 전체 계정은 갱신하지 않는다'); BM.removeBmServer(y); r = await sync(); assert.deepEqual(saved, [b]);
});
