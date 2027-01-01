import './_isolateConfig.js';
/**
 * pwrotateMaybe3141.test.js — v3.141(7차 반증 7C-2): 같은 서버**일 수 있을 뿐인** 두 등록 가운데 하나로 바꾸면 다른 줄의 원장에 '바뀌었을 수 있음' 을 적는다.
 *   짝으로 보지 않는 것(한 법인의 두 엣지에 나뉘고 이름이 다름 · 이름은 같은데 SSH 포트가 다름 · 주소를 고친 같은 등록 · vCenter 만 다른 같은 VM)은 아무 표시 없이 옛 값을 '검증됨' 이라 했다. 흐름은 바뀌지 않는다 — 말만 한다.
 */
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pwBox } from './_pwBox.js';

const B = await pwBox('maybe', { source: 'live' }); const { L, R, C, db } = B; const P = await import('../src/pwrotate/policyView.js'); const { maybeOf, maybeIn, relatedOf, nearOf, kinship } = await import('../src/pwrotate/records.js'); const { seatOfReg } = await import('../src/pwrotate/seats.js');
after(() => { try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });
beforeEach(() => B.reset());

let n = 0; const ACC = { accounts: { linuxLogin: ['root'], root: true, loginSelf: true } };
const seatOf = (o) => ({ host: '', vcUuid: '', vcAddr: '', vmUuid: '', spot: '', ...o });
/** VM 한 줄 · 등록 줄 한 줄 — ip · 이름 · 엣지 · 포트를 시험이 정한다. */
const vm = (name, ip, o = {}) => { n += 1; const id = `m${n}`; const vc = o.corp || 'vc1'; return { ...B.lin(id, { ip, corp: vc, corpName: vc, vcenterId: vc }), key: `vm:${vc}:${id}`, reg: `vm:${vc}:${id}`, moref: id, name, hostName: name, exec: 'edge:e1', seat: seatOf({ vcUuid: `U-${vc}`, vcAddr: `${vc}.test`, vmUuid: `I-${n}`, spot: `v\ni-${n}` }), ...o }; };
const line = (name, ip, o = {}) => { n += 1; const id = `b${n}`; const port = o.port || 22; const { moref: _m, ...t } = B.lin(id, { ip }); return { ...t, key: `bm:${id}`, reg: `bm:${id}`, kind: 'bm-linux', channel: 'ssh', port, name, hostName: name, exec: 'edge:e4', seat: seatOf({ host: ip, spot: `p\n${ip}\n${port}` }), ...o }; };
const ipOf = () => { n += 1; return `10.98.6.${n}`; };
/** 회차를 만들고(기록을 적는다) 그 줄의 root 를 새 값으로 확정한다 — 서버에는 가지 않는다. */
const change = async (t, value, { method = 'random', all = [t] } = {}) => { n += 1; const id = (await B.mk(`바꿈 ${n}`, all, t.kind === 'idrac' ? { kind: 'idrac', accounts: { device: 'root' } } : ACC)).id; const r = await L.planValues(id, 'c', [{ key: t.key, account: 'root', value, name: t.name, ip: t.ip, corp: t.corp, kind: t.kind }], { by: 'alice' }); assert.equal(r?.ok ?? true, true, JSON.stringify(r)); const ok = await L.commitVerified(id, 'c', t.key, 'root', { oldValue: C[0], method, sentValue: value }); assert.equal(ok.ok, true, JSON.stringify(ok)); await new Promise((f) => { setTimeout(f, 3); }); await R.closeOp(id, {}, { user: { username: 'alice', role: 'super_admin' } }).catch(() => {}); return id; };
const change2 = async (t, account, value) => { n += 1; const id = (await B.mk(`바꿈 ${n}`, [t], ACC)).id; assert.equal((await L.planValues(id, 'c', [{ key: t.key, account, value, name: t.name, ip: t.ip, corp: t.corp, kind: t.kind }], { by: 'alice' }))?.ok ?? true, true); assert.equal((await L.commitVerified(id, 'c', t.key, account, { oldValue: C[0], method: 'random', sentValue: value })).ok, true); await R.closeOp(id, {}, { user: { username: 'alice', role: 'super_admin' } }).catch(() => {}); };
const doubt = (t) => { const r = db.get("SELECT doubt, verified_at FROM ledger WHERE key = ? AND account = 'root'", t.key); return !!r && r.doubt != null && r.doubt >= r.verified_at; };
const events = (t) => db.all("SELECT event FROM ledger_hist WHERE key = ? AND event LIKE 'cur-%' ORDER BY id", t.key).map((r) => r.event); const mark = (t) => db.get('SELECT why FROM ledger_stale WHERE key = ?', t.key)?.why ?? '';
/** 첫 줄을 바꾼 뒤 둘째 줄을 바꿨을 때 첫 줄의 원장 → [바뀌었을 수 있음, 표지, 이력]. */
const after2 = async (a, b, o = {}) => { await change(a, `New-First-${n}!`, { all: o.all }); await change(b, o.same ? (await L.currentValue(a.key, 'root')).value : `New-Second-${n}!`, { all: o.all }); return [doubt(a), mark(a), events(a)]; };
const SAID = [true, '', ['cur-doubt']]; const NOT = [false, '', []];

test('한 법인의 두 엣지에 나뉜 같은 주소 · 이름이 다르다 — 짝은 아니지만 앞 줄의 원장에 바뀌었을 수 있다고 적는다(어느 쪽을 먼저 바꾸든) · 그 값으로 로그인되면 사라진다', async () => {
  const ip = ipOf(); const a = vm('app-01', ip); const b = line('oracle-db', ip); assert.deepEqual(await after2(a, b), SAID); assert.deepEqual([relatedOf(db, a.key).length, maybeOf(db, a.key).map((x) => [x.key, kinship(x), x.now, x.named])], [0, [[b.key, 'maybe', false, false]]], '흐름을 정하는 관계에는 없다');
  assert.equal((await change(b, 'New-Third-01!'), events(a).length), 1, '이미 말한 것은 다시 적지 않는다'); await L.clearStale(a.key, 'root'); assert.equal(doubt(a), false, '재검증이 그 값으로 로그인됐다');
  const ip2 = ipOf(); const c = line('oracle-db', ip2); const d = vm('app-01', ip2); assert.deepEqual(await after2(c, d), SAID, '등록 줄을 먼저 바꿨어도');
});

test('이름과 주소가 같고 SSH 포트만 다른 두 등록 줄 · 같은 포트로 두 엣지에 이름을 달리 등록한 두 줄도 말한다 · 이름도 포트도 다르면 주소 하나를 나눠 쓰는 다른 서버다', async () => {
  let ip = ipOf(); assert.deepEqual(await after2(line('gate-01', ip), line('gate-01', ip, { port: 2222 })), SAID, '포트만 다르다');
  ip = ipOf(); assert.deepEqual(await after2(line('gate-02', ip, { exec: 'edge:e1' }), line('other-name', ip)), SAID, '엣지와 이름이 다르다');
  ip = ipOf(); assert.deepEqual(await after2(line('gate-03', ip, { exec: 'edge:e1' }), line('other-name', ip, { port: 2222 })), NOT, '포트 전달로 나눠 쓰는 서버들');
  ip = ipOf(); assert.deepEqual(await after2(line('gate-04', ip, { exec: 'edge:e1', port: 0 }), line('other-name', ip)), SAID, '포트를 적지 않은 줄은 22 다');
});

test('말하지 않는 것 — 법인이 다르거나 모른다 · OS 가 다르다 · 두 VM · 같은 값 · 주소가 다르다', async () => {
  let ip = ipOf(); assert.deepEqual(await after2(vm('a', ip), line('b', ip, { corp: 'vc2' })), NOT, '다른 법인의 같은 사설 주소');
  ip = ipOf(); assert.deepEqual(await after2(vm('a', ip), line('b', ip, { corp: '' })), NOT, '법인을 모른다');
  ip = ipOf(); assert.deepEqual(await after2(vm('a', ip), { ...line('b', ip), kind: 'bm-windows', family: 'windows', channel: 'winrm' }), NOT, 'OS 가 다르다');
  ip = ipOf(); assert.deepEqual(await after2(vm('a', ip), vm('b', ip, { exec: 'edge:e4' })), NOT, '두 VM 은 한 서버가 아니다'); ip = ipOf(); const blank = () => ({ seat: seatOf({ vcUuid: 'U-vc1', vcAddr: 'vc1.test' }) }); assert.deepEqual(await after2(vm('a', ip, blank()), vm('b', ip, { exec: 'edge:e4', ...blank() })), NOT, '고유 번호를 모르는 두 VM 도');
  ip = ipOf(); assert.deepEqual(await after2(vm('a', ip), line('b', ip), { same: true }), NOT, '값이 같으면 옛 값이 아니다'); assert.deepEqual(await after2(vm('a', ipOf()), line('b', ipOf())), NOT);
});

test('주소를 고친 같은 등록 · vCenter 만 다른 같은 VM 도 말한다 — 고유 번호나 서비스 태그를 둘 다 알고 다르면 다른 서버라 말하지 않는다', async () => {
  const a = line('move-01', ipOf()); const ip = ipOf(); const b = { ...a, key: `${a.key}~2`, was: [a.key], ip, seat: seatOf({ host: ip, spot: `p\n${ip}\n22` }) }; assert.deepEqual(await after2(a, b), SAID, '등록 줄의 주소를 고쳤다 — 옮긴 같은 서버일 수 있다');
  const v = vm('vmotion', ipOf()); const w = vm('vmotion', ipOf(), { corp: 'vc2', seat: { ...v.seat, vcUuid: 'U-vc2', vcAddr: 'vc2.test' } }); assert.deepEqual(await after2(v, w), SAID, '다른 vCenter 로 옮긴 같은 VM');
  const x = vm('reused', ipOf()); const y = { ...x, key: `${x.key}~2`, was: [x.key], ip: ipOf(), seat: { ...x.seat, vcUuid: 'U-new', vmUuid: 'I-other', spot: 'v\ni-other' } }; assert.deepEqual(await after2(x, y), NOT, '같은 번호를 물려받은 다른 VM');
});

test('실제 회차 — 두 엣지를 거쳐 바꾼 뒤 정책 준수: 둘 다 난수면 그대로 적용됨 · 뒤 줄에 난수가 아닌 값을 넣었으면 앞 줄은 결과 확인 필요 · 앞 줄로 다음 회차를 도는 데에는 영향이 없다', async () => {
  const go = async (row, agent, cands, extra = {}, secrets = {}) => { n += 1; const id = (await B.mk(`실제 ${n}`, [row], { ...ACC, candidates: cands, ...extra })).id; let r = await R.startPrecheck(id); await B.edgeTurn(agent); await r.done; assert.deepEqual(B.pre(id, row.key), ['pending', '']); const p = await B.plan(id, secrets); assert.equal(p.ok, true, JSON.stringify(p)); r = await R.startWave(id, { by: 'alice' }); await B.edgeTurn(agent); await r.done; assert.deepEqual(B.st(id, row.key), ['changed', '']); await R.closeOp(id, {}, { user: { username: 'alice', role: 'super_admin' } }); B.age(2 * B.HOUR); };
  const policy = async (rows) => Object.fromEntries((await P.policyRows('os', { _loaded: { rows, vcenters: [{ id: 'vc1', name: 'vc1' }], vcState: null } })).rows.map((r) => [r.name, [r.status, r.accounts[0]?.why || '']]));
  const ip = ipOf(); const a = vm('app-02', ip); const b = line('oracle-02', ip); const sv = B.put(a, { acc: { root: C[0] }, log: [] }); await go(a, 'e1', [C[0]]); await go(b, 'e4', [sv.acc.root]); assert.deepEqual([doubt(a), await policy([a, b])], [true, { 'app-02': ['ok', ''], 'oracle-02': ['ok', ''] }], '어느 쪽이든 난수다');
  await go(b, 'e4', [], { method: 'single', singleScope: 'all' }, { single: { values: { '*': 'Tr7!mzQp-Kd1vWx9' } } }); assert.deepEqual(await policy([a, b]), { 'app-02': ['unknown', 'maybe-changed'], 'oracle-02': ['other', ''] }, '바뀌었을 수 있다 — 지금 난수인지 확인하라');
  sv.log.length = 0; await go(a, 'e1', [sv.acc.root]); assert.deepEqual([doubt(a), sv.acc.root === (await L.currentValue(a.key, 'root')).value, (await policy([a, b]))['app-02']], [false, true, ['ok', '']], '앞 줄로 다시 바꾸면 그 말은 사라진다');
});

test('점검한 뒤 다른 줄이 먼저 바꿨다 — 보내기 직전에 적는 값에도 바뀌었을 수 있다고 말한다(지금 비밀번호 칸이 비어 있든 · 다른 값이 있든)', async () => {
  for (const had of ['', 'Older-Value-01!']) {
    const ip = ipOf(); const a = vm('app-03', ip); const b = line('oracle-03', ip); if (had) await change(a, had); n += 1; const id = (await B.mk(`점검 뒤 ${n}`, [a], ACC)).id; const at = Date.now(); await new Promise((f) => { setTimeout(f, 3); });
    assert.equal((await L.planValues(id, 'c', [{ key: a.key, account: 'root', value: `Plan-${n}-Abc!`, name: a.name, ip, corp: a.corp, kind: a.kind }], { by: 'alice' }))?.ok ?? true, true); const was = events(a).length; await change(b, `New-Other-${n}!`); db.run('UPDATE ledger SET doubt = NULL WHERE key = ?', a.key);
    assert.equal(await L.noteKnownCurrent(id, a.key, 'root', C[0], { at, family: 'linux' }), true); const r = db.get("SELECT cur, doubt FROM ledger WHERE key = ? AND account = 'root'", a.key); assert.deepEqual([!!r.cur, had ? true : r.doubt != null, events(a).length > was], [true, true, true], had || '빈 칸');
  }
});

/* ── 의심의 출처(8차 재현) — 같은 서버일 수 있을 뿐인 기록(near)의 말은 **보이기만** 한다. 값을 내주는 것 · 저장된 값과 견주는 것은 이어진 기록의 의심만 막는다 ── */

test('의심의 출처 — 앞 값을 내주는 것은 이어진 기록의 의심만 막는다 · near 가 이어진 기록의 의심을 거두거나 약하게 만들지 못한다 · 이력은 한 번 · 되돌린 판이 확정한 뒤에는 새로 안 것이 정한다', async () => {
  const { outdate } = await import('../src/pwrotate/stale.js'); const { sealAlways } = await import('../src/pwrotate/vault.js'); const OWN = 'Own-Value-01!'; const X = sealAlways('Other-Value-02!'); const EQ = sealAlways(OWN);
  const step = { n: [X, true], k: [X, false], N: [EQ, true], K: [EQ, false] };   // 작은 글자 = 다른 값으로 바뀜 · 큰 글자 = 같은 값으로 바뀜 · n = near · k = 이어진 기록 · H = 되돌린 판(v3.140.0)이 이 줄을 확정함(이 칸들을 모른다)
  const YES = true; for (const [path, want] of [['n', [YES, true, 1]], ['k', [YES, false, 1]], ['nn', [YES, true, 1]], ['nk', [YES, false, 1]], ['kn', [YES, false, 1]], ['kN', [YES, false, 1]], ['nN', [false, true, 1]], ['nK', [false, true, 1]], ['kK', [false, true, 1]], ['nkN', [YES, false, 1]], ['nNk', [YES, false, 2]], ['kKn', [YES, true, 2]], ['kH', [false, true, 1]], ['kHn', [YES, true, 2]], ['nHk', [YES, false, 2]]]) {
    const t = line('src-01', ipOf()); await change(t, OWN); let at = Date.now(); for (const c of path) { at += 10; if (c === 'H') db.run('UPDATE ledger SET verified_at = ? WHERE key = ?', at, t.key); else db.tx(() => outdate(db, t.key, 'root', step[c][0], { sure: false, near: step[c][1], at })); }
    assert.deepEqual([doubt(t), await L.peerValue('bm:none', 'root', 'linux', [t.key]) === OWN, events(t).length], want, path); assert.equal(L.currentFacts(db, t.key, 'root').maybe === true, want[0], `${path} — 화면에는 어느 출처든 보인다`);
  }
});

test('등록의 주소를 다른 서버로 고쳐 바꾼 뒤 앞 서버를 새로 등록했다 — 점검이 앞 줄의 맞는 값을 넣는다(그 줄에는 바뀌었을 수 있다고 적혀 있다) · 이어진 기록의 의심이면 넣지 않는다', async () => {
  const HERE = { exec: 'local' }; const go = async (t, cands) => { n += 1; const id = (await B.mk(`실제 ${n}`, [t], { ...ACC, candidates: cands })).id; await B.precheck(id); const pre = B.pre(id, t.key); if (pre[0] === 'pending' && !pre[1]) { assert.equal((await B.plan(id)).ok, true); await B.wave(id); } await R.closeOp(id, {}, { user: { username: 'alice', role: 'super_admin' } }); B.age(2 * B.HOUR); return [...pre, B.st(id, t.key)[0]]; };
  for (const kin of [false, true]) {
    const ip = ipOf(); const other = ipOf(); const x = line('web-1', ip, HERE); const a = B.put(x, { acc: { root: C[0] }, log: [] }); assert.deepEqual(await go(x, [C[0]]), ['pending', '', 'changed']);
    const moved = { ...x, key: `${x.key}~2`, was: [x.key], ip: other, name: 'pay-9', hostName: 'pay-9', seat: seatOf({ host: other, spot: `p\n${other}\n22` }) }; B.put(moved, { acc: { root: C[0] }, log: [] }); assert.deepEqual([await go(moved, [C[0]]), doubt(x), mark(x)], [['pending', '', 'changed'], true, ''], '전제 — 앞 서버의 줄은 바뀌었을 수 있다고 적혔다(말만 한다)');
    if (kin) db.run('UPDATE ledger SET doubt_near = NULL WHERE key = ?', x.key);
    const mine = a.acc.root; a.log.length = 0; const again = line('web-1', ip, HERE); assert.deepEqual(relatedOf(db, x.key).length, 0); assert.deepEqual(await go(again, [C[2], C[3]]), kin ? ['mismatch', 'auth-reject', 'pending'] : ['pending', '', 'changed'], kin ? '이어진 기록의 의심 — 앞 판과 같은 답이다' : '맞는 값이다'); assert.equal(a.acc.root === mine, kin);
  }
});

test('점검한 뒤 다른 줄이 먼저 바꿨다 — 보내기 직전에 적는 의심에도 출처를 적는다(이어진 기록과 near 가 함께면 이어진 기록의 것이다)', async () => {
  for (const [who, want] of [[['near'], 1], [['kin'], null], [['near', 'kin'], null], [['kin', 'near'], null]]) {
    const ip = ipOf(); const a = vm('app-05', ip); const others = { near: line('oracle-05', ip), kin: line('was-05', ipOf()) }; n += 1; const id = (await B.mk(`점검 뒤 ${n}`, [a], ACC)).id; const at = Date.now(); await new Promise((f) => { setTimeout(f, 3); });
    db.run('INSERT INTO twins (key, other, named, cur, at) VALUES (?,?,1,0,1),(?,?,1,0,1)', a.key, others.kin.key, others.kin.key, a.key); assert.equal((await L.planValues(id, 'c', [{ key: a.key, account: 'root', value: `Plan-${n}-Abc!`, name: a.name, ip, corp: a.corp, kind: a.kind }], { by: 'alice' }))?.ok ?? true, true);
    for (const w of who) await change(others[w], `New-${w}-${n}!`); assert.equal(await L.noteKnownCurrent(id, a.key, 'root', C[0], { at, family: 'linux' }), true); const r = db.get("SELECT doubt, doubt_near FROM ledger WHERE key = ? AND account = 'root'", a.key); assert.deepEqual([r.doubt != null, r.doubt_near], [true, want], who.join(' · '));
  }
});

/** 등록부에 적은 글자 그대로의 줄 — 접속처는 실제 함수가 만든다(표기를 걷는 곳은 seats.js 하나다). */
const typed = (name, host, o = {}) => line(name, host, { seat: seatOf(seatOfReg('bm:x', { host, port: o.port || 22, family: o.family })), ...o });

test('호스트 이름의 표기만 다른 두 등록 줄(대소문자 · 끝의 점)도 같은 주소다 — 포트 · 법인 · OS 가 다르거나 법인을 모르면 말하지 않는다', async () => {
  const at = () => { n += 1; return `db${n}.corp.local`; }; const E1 = { exec: 'edge:e1' }; const WIN = { kind: 'bm-windows', family: 'windows', channel: 'winrm' };
  for (const as of [(h) => h.toUpperCase(), (h) => `${h}.`]) { let h = at(); assert.deepEqual(await after2(typed('node-a', as(h), E1), typed('node-b', h)), SAID, as(h)); h = at(); assert.deepEqual(await after2(typed('node-a', h, E1), typed('node-b', as(h))), SAID, `${as(h)} 를 나중에 바꿨다`); }
  const two = async (a, b) => { const h = at(); return after2(typed('node-a', h.toUpperCase(), { ...E1, ...a }), typed('node-b', h, b)); };
  assert.deepEqual(await two({}, { port: 2222 }), NOT, '포트 전달로 나눠 쓰는 서버들'); assert.deepEqual(await two({}, { corp: 'vc2' }), NOT, '다른 법인'); assert.deepEqual(await two({ corp: '' }, { corp: '' }), NOT, '법인을 모른다'); assert.deepEqual(await two({}, WIN), NOT, 'OS 가 다르다');
  assert.deepEqual(await two({ ...WIN, port: 5985 }, { ...WIN, port: 5986 }), SAID, 'WinRM 의 포트는 설정값이다 — 그 사이 설정을 바꿨어도 같은 서버다');
});

test('iDRAC — 주소를 옮겨 다시 등록했으면 서비스 태그로 안다(주소 · 법인 · 이름이 달라도) · 태그를 한쪽이라도 모르면 주소로만 보고, 둘 다 알고 다르면 다른 장비다', async () => {
  const bmc = (host, tag, o = {}) => { n += 1; const key = `idrac:d${n}`; return { ...B.idr(`d${n}`, 'root', { ip: host }), key, reg: key, name: 'bmc-1', hostName: 'bmc-1', seat: seatOf(seatOfReg(key, { host, tag })), ...o }; };
  const T1 = 'ABC1234'; const T2 = 'XYZ9876'; const far = () => bmcHost(); const bmcHost = () => `https://${ipOf()}`;
  const a = bmc(far(), T1); const b = bmc(far(), T1.toLowerCase()); assert.deepEqual(await after2(a, b), SAID, '주소를 옮긴 같은 장비'); assert.deepEqual([relatedOf(db, a.key).length, nearOf(db, a.key).length, maybeOf(db, a.key).map((x) => [x.key, x.near])], [0, 0, [[b.key, true]]], '말만 한다 — 흐름을 정하는 관계(값 주고받기 · 시도 횟수)에는 없다');
  assert.deepEqual(await after2(bmc(far(), T1), bmc(far(), T1, { corp: 'vc2', vcenterId: 'vc2', name: 'other', hostName: 'other' })), SAID, '법인과 이름까지 고쳐 다시 등록했다');
  for (const [x, y] of [[T1, ''], ['', T1], ['', ''], [T1, T2]]) assert.deepEqual(await after2(bmc(far(), x), bmc(far(), y)), NOT, `주소가 다르다 — ‘${x}’ · ‘${y}’`);
  for (const [x, y, want] of [['', '', SAID], [T1, '', SAID], [T1, T2, NOT]]) { const h = bmcHost(); assert.deepEqual(await after2(bmc(h, x), bmc(`${h}:443`, y, { name: 'renamed', hostName: 'renamed' })), want, `주소와 포트가 같고 이름만 다르다 — ‘${x}’ · ‘${y}’`); }
});

/* ── 점검이 그 값으로 들어갔다(8차 재현) — 화면의 안내대로 '바뀌었을 수 있음' 이 사라진다 ── */

test('점검에서 원장의 지금 값으로 로그인되면(직접 · su · 해시) 바뀌었을 수 있다는 말이 사라진다 — 어느 출처의 의심이든 · 넣어 보지 않은 계정은 그대로다', async () => {
  const BOTH = { accounts: { linuxLogin: ['ops'], root: true, loginSelf: true } }; const open = (id) => R.closeOp(id, {}, { user: { username: 'alice', role: 'super_admin' } });
  const said = (t) => Object.fromEntries(db.all('SELECT account, doubt, verified_at FROM ledger WHERE key = ? ORDER BY account', t.key).map((r) => [r.account, r.doubt != null && r.doubt >= r.verified_at])); const later = () => { B.age(2 * B.HOUR); db.run('UPDATE ledger SET doubt = doubt - ? WHERE doubt IS NOT NULL', 2 * B.HOUR); };
  for (const [how, sv, kin, left] of [['su root', {}, false, false], ['su root', {}, true, false], ['hash root', { hash: true, sudo: 'ok' }, false, false], ['', { sudo: 'ok' }, false, true]]) {
    const ip = ipOf(); const HERE = { exec: 'local' }; const a = line('gw-1', ip, HERE); const x = B.put(a, { acc: { root: C[1], ops: C[0] }, noDirect: ['root'], log: [], ...sv }); n += 1; let id = (await B.mk(`점검 ${n}`, [a], { ...BOTH, candidates: [C[0], C[1]] })).id; await B.precheck(id); assert.equal((await B.plan(id)).ok, true); await B.wave(id); assert.deepEqual(B.st(id, a.key), ['changed', '']); await open(id); later();
    const b = line('gw-1', ip, { ...HERE, port: 2222 }); for (const account of ['ops', 'root']) await change2(b, account, `Other-${n}-${account}!`); if (kin) db.run('UPDATE ledger SET doubt_near = NULL WHERE key = ?', a.key); assert.deepEqual(said(a), { ops: true, root: true }, '전제 — 주소를 나눠 쓰는 다른 서버를 바꿨다'); later();
    n += 1; id = (await B.mk(`점검 ${n}`, [a], { ...BOTH, candidates: [C[4]] })).id; x.log.length = 0; await B.precheck(id); assert.deepEqual(B.pre(id, a.key), ['pending', '']); assert.deepEqual(x.log.map((l) => l.split('/')[0]), ['ssh:ops', ...(how ? [`ssh:${how}`] : [])], '원장의 값 하나씩만 넣었다'); assert.deepEqual([said(a), mark(a), events(a).length], [{ ops: false, root: left }, '', 2], how || 'sudo 로 올라가 root 의 값은 넣어 보지 않았다');
  }
});

test('점검의 답과 바뀌었을 수 있다는 말 — 지우는 것은 그 계정의 지금 값이 통한 것뿐이다(다른 값 · 다른 계정 · 거부 · 해시가 다름은 아니다) · 옛 값이라는 표지는 점검이 거두지 않는다', async () => {
  const t = line('cell-1', ipOf()); await change(t, 'Mine-Value-01!'); const fp = await L.fingerprint('Mine-Value-01!'); const other = await L.fingerprint('Other-Value-02!'); const put = (why) => { db.run('DELETE FROM ledger_stale WHERE key = ?', t.key); db.run('UPDATE ledger SET doubt = verified_at + 1 WHERE key = ?', t.key); if (why) db.run("INSERT INTO ledger_stale (key, account, ts, why) VALUES (?, 'root', 5, ?)", t.key, why); };
  const row = (account, f, result) => ({ key: t.key, account, fp: f, result }); const root = (f, same) => ({ root: { key: t.key, fp: f, same } });
  for (const [what, rows, o, want, why = ''] of [['직접 로그인', [row('root', fp, 'ok')], {}, false], ['su', [row('su:root', fp, 'ok')], {}, false], ['직접은 거부 · su 는 맞음', [row('root', fp, 'reject'), row('su:root', fp, 'ok')], {}, false], ['다른 값이 통함', [row('root', other, 'ok')], {}, true], ['다른 계정에 같은 값이 통함', [row('ops', fp, 'ok')], {}, true],
    ['거부', [row('su:root', fp, 'reject')], {}, true, '거부'], ['해시가 같음', [row('ops', other, 'ok')], root(fp, true), false], ['해시가 다름', [row('ops', other, 'ok')], root(fp, false), true, '거부'], ['다른 값의 해시가 같음', [row('ops', other, 'ok')], root(other, true), true], ['옛 값 표지가 있던 값이 통함', [row('root', fp, 'ok')], {}, false, 'elsewhere']]) {
    put(why === 'elsewhere' ? why : ''); await L.recordAttempts('op-x', rows, o); const st = db.get('SELECT why FROM ledger_stale WHERE key = ?', t.key); assert.deepEqual([doubt(t), st ? st.why || '거부' : ''], [want, why], what);
  }
});

test('2만 대 — 관계를 찾는 조회가 모두 색인을 쓴다(표 전체를 훑지 않는다) · 묻는 번호의 수만큼 조회하지 않는다', async () => {
  const ip = ipOf(); await after2(vm('scan', ip), line('scan-b', ip)); const keys = [...Array(300)].map((_, i) => `bm:none${i}`);
  const asked = (list) => { const out = []; maybeIn({ ...db, all: (sql, ...a) => { out.push([sql, a]); return db.all(sql, ...a); } }, list); return out; };
  const all = asked([...db.all('SELECT key FROM recs LIMIT 20').map((r) => r.key), 'x']); assert.ok(all.some(([sql]) => sql.includes('FROM ledger')) && all.length > 5);
  for (const [sql, a] of all) { const how = db.all(`EXPLAIN QUERY PLAN ${sql}`, ...a).map((r) => r.detail); assert.ok(!how.some((d) => /^SCAN/.test(d)), `${sql.slice(0, 160)} → ${how.join(' / ')}`); }
  assert.equal(asked(keys).length, asked(keys.slice(0, 1)).length);
});

test('2만 대 — 원장에서 같은 주소를 색인으로 찾는다(표 전체를 훑지 않는다)', () => {
  const how = db.all("EXPLAIN QUERY PLAN SELECT DISTINCT a.key, b.key FROM ledger a JOIN ledger b ON b.ip = a.ip AND b.corp = a.corp AND b.ip != '' AND b.corp != '' AND b.key != a.key WHERE a.key IN (?) AND a.ip != '' AND a.corp != ''", 'x').map((r) => r.detail); assert.ok(how.some((d) => d.includes('idx_ledger_ip')), how.join(' / ')); assert.ok(!how.some((d) => /^SCAN/.test(d)), how.join(' / '));
});
