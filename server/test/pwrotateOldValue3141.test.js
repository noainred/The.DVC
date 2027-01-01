import './_isolateConfig.js';
/**
 * pwrotateOldValue3141.test.js — v3.141: 같은 서버의 다른 줄이 이미 바꾼 **옛 값**을 뒤 줄의 원장에 '현재 값' 으로 새로 적지 않는다(5차 반증 5F-2 · 5F-4).
 *   보내기 직전에 점검에서 통한 값을 남기는 장치(`noteKnownCurrent`)는 결과를 영영 못 받아도 서버에 있던 값을 잃지 않으려는 것이다. 그런데 점검과 변경 사이에 앞 줄이 그 계정을 바꿨으면 그 값은 옛 값이다 —
 *   앞 줄이 바꾸는 순간에는 뒤 줄에 값이 없어 표지를 달 것도 없었고, 표지 없는 틀린 값이 원장 화면 · 포탈 밖 사본 · 다음 분기 점검의 첫 후보가 됐다.
 */
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pwBox } from './_pwBox.js';

const B = await pwBox('oldvalue', { source: 'live' }); const { L, C, db } = B; const { openStrict } = await import('../src/pwrotate/vault.js');
after(() => { try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });
beforeEach(() => B.reset());

let n = 0; const tick = () => new Promise((r) => { setTimeout(r, 5); });
/** 한 서버의 두 줄(VM · 등록된 물리 서버) — root 는 su 로만 올라간다. */
function pair(o = {}) {
  n += 1; const name = `old${n}`; const ip = `10.93.4.${n}`; const seat = (x) => ({ host: ip, vcUuid: '', vcAddr: '', vmUuid: '', ...x });
  const vm = B.lin(name, { ip, reg: `vm:vc1:${name}`, seat: seat({ vcUuid: 'U-vc1', vcAddr: 'vc1.test', vmUuid: `I-${n}`, spot: `v\ni-${n}` }) });
  const bm = { ...B.lin(name, { ip }), key: `bm:${name}`, reg: `bm:${name}`, kind: 'bm-linux', channel: 'ssh', port: 22, seat: seat({ spot: `p\n${ip}\n22` }) }; delete bm.moref;
  const twin = (r) => ({ key: r.key, name: r.name, hostName: r.hostName }); vm.twin = twin(bm); bm.twin = twin(vm);
  const sv = { acc: { app: C[0], root: C[0] }, log: [], ...o }; B.put(vm, sv); return { vm, bm, sv };
}
const VIA = { accounts: { linuxLogin: ['app'], root: true, loginSelf: true } };
const close = (id) => B.R.closeOp(id, {}, { user: { username: 'alice', role: 'super_admin' } });
const ready = async (name, rows, extra = {}) => { const o = await B.mk(name, rows, { ...VIA, ...extra }); await B.precheck(o.id); for (const t of rows) assert.deepEqual(B.pre(o.id, t.key), ['pending', ''], `전제 — 점검이 통했다(${t.key})`); const p = await B.plan(o.id); assert.equal(p.ok, true, JSON.stringify(p)); await tick(); return o.id; };
/** 원장에 있는 이 줄의 계정들 → { 이름: [현재 값, 표지] } */
const book = async (key) => { const out = {}; for (const r of db.all('SELECT account FROM ledger WHERE key = ? ORDER BY account', key)) { const v = await L.currentValue(key, r.account); out[r.account] = [v.ok ? v.value : null, db.get('SELECT why FROM ledger_stale WHERE key = ? AND account = ?', key, r.account)?.why ?? '']; } return out; };
const EMPTY = { app: [null, ''], root: [null, ''] };

test('한 회차에 든 두 줄 · 등록 줄을 먼저 점검해 두고 VM 회차가 먼저 바꾼 것 — 뒤 줄의 원장에 앞 줄이 바꾼 계정의 옛 값이 남지 않는다', async () => {
  for (const way of ['한 회차', '두 회차', '뒤 줄에 닿지 못함']) {
    const { vm, bm, sv } = pair(); const one = way !== '두 회차'; const id = await ready(`${way} ${n}`, one ? [vm, bm] : [bm]); let first = id;
    if (!one) { first = await ready(`VM 회차 ${n}`, [vm]); await B.wave(first); await close(first); }
    else { await B.wave(id); }
    assert.deepEqual(B.st(first, vm.key), ['changed', ''], way); const now = { ...sv.acc }; assert.deepEqual([now.app !== C[0], now.root !== C[0]], [true, true], '전제 — 앞 줄이 두 계정을 바꿨다');
    if (way === '뒤 줄에 닿지 못함') sv.down = true;
    if (B.st(id, bm.key)[0] === 'pending') await B.wave(id); assert.notEqual(B.st(id, bm.key)[0], 'pending', '전제 — 뒤 줄의 차례가 왔다');
    assert.deepEqual([await book(vm.key), await book(bm.key)], [{ app: [now.app, ''], root: [now.root, ''] }, EMPTY], way);
    assert.deepEqual(db.all("SELECT account FROM ledger_hist WHERE key = ? AND event IN ('known','cur-replaced')", bm.key), [], '이력에도 지금 값처럼 남기지 않는다 — 그 값은 앞 줄의 이전 값으로 있다');
    assert.deepEqual([(await L.previousValue?.(vm.key, 'root'))?.value ?? C[0], sv.acc], [C[0], now], '서버는 한 번만 바뀐다'); if (one) await close(id);
  }
});

test('다음 분기 — 뒤 줄의 점검이 옛 값을 맨 앞에 넣지 않는다(서버에 쌓이는 거부가 후보의 것뿐이다)', async () => {
  const { vm, bm, sv } = pair(); const id = await ready(`첫 분기 ${n}`, [vm, bm]); await B.wave(id); if (B.st(id, bm.key)[0] === 'pending') await B.wave(id); await close(id); B.age(2 * B.HOUR); sv.log.length = 0; const now = { ...sv.acc };
  const o = await B.mk(`다음 분기 ${n}`, [bm], { ...VIA, candidates: [now.app, now.root, C[3]] }); await B.precheck(o.id);
  assert.deepEqual(B.pre(o.id, bm.key), ['pending', '']); const sent = sv.log.map((x) => JSON.stringify(x)).filter((x) => x.includes(C[0])); assert.deepEqual(sent, [], '앞 분기의 값은 원장이 내놓지 않는다'); await close(o.id);
});

test('옛 값이 아닌 것은 그대로 남긴다 — 앞 줄이 점검보다 먼저 바꾼 것 · 앞 줄이 바꾸지 않은 계정 · 같은 값(단일 비밀번호) · 이제 같은 서버가 아닌 앞의 짝', async () => {
  const note = async (o) => {
    const { vm, bm } = pair(); const id = await ready(`남기기 ${n}`, [vm]); await B.wave(id); await close(id); const at = db.get('SELECT verified_at FROM ledger WHERE key = ? AND account = ?', vm.key, 'root').verified_at;
    if (o.apart) db.run('UPDATE twins SET cur = 0 WHERE key IN (?,?)', vm.key, bm.key); if (o.spell) db.run('UPDATE ledger SET account = ? WHERE key = ? AND account = ?', o.spell, vm.key, 'root');
    const twin = o.apart ? null : { key: vm.key, named: true }; const value = o.same ? (await L.currentValue(vm.key, 'root')).value : C[0];
    const did = await L.noteKnownCurrent('op-x', bm.key, o.account || 'root', value, { at: o.at === null ? null : at + (o.at ?? -1), row: { name: 'x', ip: bm.ip, corp: 'vc1', kind: 'bm-linux' }, twin, family: o.family || 'linux' });
    return [did, (await L.currentValue(bm.key, o.account || 'root')).ok];
  };
  const NO = [false, false]; const YES = [true, true];
  assert.deepEqual(await note({}), NO, '점검 뒤에 앞 줄이 바꿨다'); assert.deepEqual(await note({ at: 0 }), YES, '같은 때까지는 뒤의 일이 아니다'); assert.deepEqual(await note({ at: 10 }), YES, '앞 줄이 먼저 바꿨는데 그 뒤에 이 값이 통했다 — 지금 통하는 값이다');
  assert.deepEqual(await note({ account: 'svc' }), YES, '앞 줄이 바꾸지 않은 계정'); assert.deepEqual(await note({ same: true }), YES, '같은 값이면 옛 값이 아니다'); assert.deepEqual(await note({ apart: true }), YES, '이제 같은 서버라고 말할 수 없다');
  assert.deepEqual(await note({ at: null }), YES, '언제 통했는지 모르면 견줄 수 없다 — 전처럼 남긴다');
  assert.deepEqual([await note({ spell: 'ROOT', family: 'windows' }), await note({ spell: 'ROOT' })], [NO, YES], 'Windows 의 계정 이름만 대소문자를 가리지 않는다');
});

test('확실한 기록과 같은 서버일 수 있을 뿐인 기록이 함께 뒤에 바뀌었다 — 어느 쪽을 먼저 만나든 확실한 쪽대로다: 옛 값을 남기지 않는다', async () => {
  for (const odd of ['a', 'z']) {
    const { vm, bm } = pair(); const id = await ready(`셋 ${n}`, [vm]); await B.wave(id); await close(id); const at = db.get('SELECT verified_at FROM ledger WHERE key = ? AND account = ?', vm.key, 'root').verified_at; const more = `bm:${odd}-old${n}`; const rec = db.get('SELECT * FROM recs WHERE key = ?', bm.key) || db.get('SELECT * FROM recs WHERE key = ?', vm.key); assert.ok(rec, '전제 — 접속처를 적은 기록');
    const { relatedOf, kinship } = await import('../src/pwrotate/records.js'); const twins = db.all('SELECT * FROM twins WHERE key = ? OR other = ?', bm.key, bm.key); assert.ok(twins.length, '전제 — 짝 표');
    for (const t of twins) db.run('INSERT INTO twins (key, other, named, cur, at) VALUES (?,?,?,?,?)', t.key === bm.key ? bm.key : more, t.key === bm.key ? more : bm.key, 0, 1, t.at); const src = db.get('SELECT * FROM ledger WHERE key = ? AND account = ?', vm.key, 'root'); const cols = Object.keys(src); db.run(`INSERT INTO ledger (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`, ...cols.map((c) => (c === 'key' ? more : src[c])));
    assert.deepEqual(relatedOf(db, bm.key, null).map((x) => [x.key === more, kinship(x)]).sort(), [[false, 'sure'], [true, 'maybe']], '전제'); assert.equal(await L.noteKnownCurrent('op-x', bm.key, 'root', C[0], { at: at - 1, row: { name: 'x', ip: bm.ip, corp: 'vc1', kind: 'bm-linux' }, twin: null, family: 'linux' }), false, odd);
  }
});

/**
 * 주소만 같은 **다른 서버** 둘 — VM 에는 게스트로, 등록 줄에는 SSH 로 저마다 자기 서버에 닿는다(포트 전달로 나눠 쓰는 주소 · 격리망에 같은 주소로 켠 복제본). 이름이 다르다.
 *  재현 L-1b: 이름을 보지 않고 짝으로만 보던 판은 먼저 바뀐 서버 때문에 뒤 서버에 있던 값을 남기지 않은 채 변경을 보냈다. 그때 포탈이 꺼지거나 엣지의 답을 잃고 회차를 닫으면(후보가 지워진다) 그 값은 포탈에 없다.
 */
function apart() {
  const { vm, bm, sv } = pair(); Object.assign(bm, { name: `other${n}`, hostName: `other${n}`, port: 2222, seat: { ...bm.seat, spot: `p\n${bm.ip}\n2222` } }); vm.twin = { key: bm.key, name: bm.name, hostName: bm.hostName }; const box = { acc: { ...sv.acc }, log: [] };
  const to = (kind, s) => { const c = B.chan(kind); const at = (f) => (t, ...x) => { B.servers.set(t.host, s); return f(t, ...x); }; return { ...c, open: at(c.open), validate: at(c.validate) }; };
  B.X._setChannelsForTest(() => ({ ssh: to('ssh', box), guest: to('guest', sv), winrm: B.chan('winrm'), idrac: B.chan('idrac') })); return { vm, bm, sv, box };
}
const line = (key, account) => { const r = db.get('SELECT cur, doubt, verified_at FROM ledger WHERE key = ? AND account = ?', key, account); return r ? [r.cur ? openStrict(r.cur).value : null, r.doubt != null && r.doubt >= (r.verified_at || 0)] : null; };

test('주소만 같은 다른 서버가 먼저 바뀐 것 — 뒤 서버에 있던 값은 보내기 전에 남아 있다(바뀌었을 수 있다고 함께 적는다) · 새 값이 확인되면 그 말은 없다', async () => {
  const { vm, bm, sv, box } = apart(); const id = await ready(`한 주소 ${n}`, [vm, bm]); const seen = [];
  box.change = ({ account }) => { seen.push([account, ...line(bm.key, account)]); return 'ok'; }; await B.wave(id); if (B.st(id, bm.key)[0] === 'pending') await B.wave(id);
  assert.deepEqual([B.st(id, vm.key)[0], B.st(id, bm.key)[0]], ['changed', 'changed'], '서버가 둘이라 저마다 바뀐다'); assert.notEqual(sv.acc.root, box.acc.root);
  assert.deepEqual(seen.sort(), [['app', C[0], true], ['root', C[0], true]], '변경 명령이 나가는 순간 — 그때까지 서버에 있던 값이 원장에 있다');
  assert.deepEqual([await book(bm.key), line(bm.key, 'root')[1]], [{ app: [box.acc.app, ''], root: [box.acc.root, ''] }, false]); assert.deepEqual([await book(vm.key), line(vm.key, 'root')[1]], [{ app: [sv.acc.app, ''], root: [sv.acc.root, ''] }, true], '먼저 바뀐 쪽의 값도 옛 값이라 하지 않는다'); await close(id);
});

test('짝의 확실함은 이름까지다 — 이름이 다르거나 앞의 짝이면 남기고 바뀌었을 수 있다고 적는다 · 로그인에만 쓰는 계정도 · 확실한 짝이 하나라도 있으면 남기지 않는다 · 그 값으로 들어가지면 거둔다', async () => {
  const note = async (o) => {
    const { vm, bm } = pair(); const id = await ready(`확실함 ${n}`, [vm]); await B.wave(id); await close(id); const at = db.get('SELECT verified_at FROM ledger WHERE key = ? AND account = ?', vm.key, 'root').verified_at;
    db.run('UPDATE twins SET named = ?, cur = ? WHERE key IN (?,?)', o.named, o.cur, vm.key, bm.key);
    if (o.also) { const k = `vm:vc1:also${n}`; for (const [x, y] of [[k, bm.key], [bm.key, k]]) db.run('INSERT INTO twins (key, other, named, cur, at) VALUES (?,?,1,1,1)', x, y); await L.planValues('op-also', '회차', [{ key: k, account: 'root', name: 'x', ip: bm.ip, corp: 'vc1', kind: 'vm-linux', value: 'Also-Value-01!' }]); await L.commitVerified('op-also', '회차', k, 'root', {}); }
    if (o.planned) await L.planValues('op-x', '회차', [{ key: bm.key, account: 'root', name: 'x', ip: bm.ip, corp: 'vc1', kind: 'bm-linux', value: 'Plan-Value-01!' }]);
    const did = await L.noteKnownCurrent('op-x', bm.key, 'root', C[0], { at: at - 1, row: o.planned ? null : { name: 'x', ip: bm.ip, corp: 'vc1', kind: 'bm-linux' }, twin: null, family: 'linux' });
    const fp = await L.fingerprint(C[0]); const got = [did, line(bm.key, 'root')]; await L.noteLogin('op-x', bm.key, [{ account: 'root', fp, result: 'ok' }], new Map([[fp, C[0]]])); return [...got, line(bm.key, 'root')];
  };
  for (const planned of [false, true]) {
    const why = planned ? '이 회차가 바꾸는 계정' : '로그인에만 쓰는 계정'; const LEFT = [true, [C[0], true], [C[0], false]];
    assert.deepEqual(await note({ named: 0, cur: 1, planned }), LEFT, `${why} · 이름이 다른 지금의 짝`); assert.deepEqual(await note({ named: 1, cur: 0, planned }), LEFT, `${why} · 앞의 짝`);
    assert.deepEqual(await note({ named: 0, cur: 0, planned }), [true, [C[0], false], [C[0], false]], `${why} · 이름도 다른 앞의 짝 — 할 말이 없다`);
    const no = await note({ named: 1, cur: 1, planned }); assert.deepEqual([no[0], no[1]?.[0] ?? null], [false, null], `${why} · 이름까지 같은 지금의 짝`);
    const both = await note({ named: 0, cur: 1, also: true, planned }); assert.deepEqual([both[0], both[1]?.[0] ?? null], [false, null], `${why} · 확실한 짝도 있다`);
  }
});
