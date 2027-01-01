/**
 * 정책 준수 현황이 원장의 표지(ledger_stale.why · ledger.doubt)를 **까닭대로** 읽는가(v3.141).
 * 까닭을 보지 않던 때는 같은 서버를 다른 등록으로 다시 난수로 바꾸기만 해도 앞의 줄이 ‘바꾼 값이 거부됨’ 이 됐다 — 아무도 거부하지 않았다(재현: 등록 줄을 지운 뒤 · SSH 포트가 22 가 아닌 등록 줄이면 두 줄이 함께 있어도).
 */
import './_isolateConfig.js';
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pwBox } from './_pwBox.js';

const B = await pwBox('polmark'); const P = await import('../src/pwrotate/policyView.js');
after(() => { try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 */ } });
before(() => { assert.equal(typeof P.policyRows, 'function'); });
beforeEach(() => B.reset());

let n = 0; const tick = () => new Promise((r) => { setTimeout(r, 5); });
/** 한 서버의 두 줄 — VM 과 등록된 물리 서버(port). */
function pair(port = 22, windows = false) {
  n += 1; const name = `mark${n}`; const ip = `10.92.3.${n}`; const kinds = windows ? { vm: 'vm-windows', bm: 'bm-windows' } : { vm: 'vm-linux', bm: 'bm-linux' }; const make = windows ? B.win : B.lin;
  const seat = (o) => ({ host: ip, vcUuid: '', vcAddr: '', vmUuid: '', ...o });
  const vm = make(name, { ip, reg: `vm:vc1:${name}`, kind: kinds.vm, seat: seat({ vcUuid: 'U-vc1', vcAddr: 'vc1.test', vmUuid: `I-${n}`, spot: `v\ni-${n}` }) });
  const bm = { ...make(name, { ip }), key: `bm:${name}`, reg: `bm:${name}`, kind: kinds.bm, channel: windows ? 'winrm' : 'ssh', port, seat: seat({ spot: `p\n${ip}\n${port}` }) }; delete bm.moref;
  const twin = (r) => ({ key: r.key, name: r.name, hostName: r.hostName }); vm.twin = twin(bm); bm.twin = twin(vm);
  B.put(vm, { acc: windows ? { Administrator: B.C[0], ops: B.C[0] } : { root: B.C[0], admin: B.C[0] }, sudo: 'ok' }); return { vm, bm, alone: { ...vm, twin: null } };
}
const RULE = { method: 'compose', rule: { tokens: [{ type: 'host', from: 'tail', n: 3, case: 'keep' }, { type: 'secret' }] } };
let seq = 0;
/** 그 줄로 회차 하나를 끝까지(바꾸고 닫는다). @param {{compose?:boolean, change?:any}} [o] */
async function rotate(row, { compose = false, accounts = null } = {}) {
  seq += 1; const o = await B.mk(`표지 ${seq}`, [row], { ...(compose ? RULE : {}), ...(accounts ? { accounts } : {}) }); await B.precheck(o.id); assert.deepEqual(B.st(o.id, row.key), ['pending', '']);
  const p = await B.plan(o.id, compose ? { secret: `Zq9!Zq9!Zq9!${seq}` } : {}); assert.equal(p.ok, true, JSON.stringify(p)); await B.wave(o.id); return o.id;
}
const close = (id) => B.R.closeOp(id, {}, { user: { username: 'alice', role: 'super_admin' } });
/** 대상 줄들의 [상태, root 의 상태, root 를 바꾼 방식, 까닭] */
async function see(rows, kind = 'os', account = 'root') {
  const v = await P.policyRows(kind, { _loaded: { rows, vcenters: [{ id: 'vc1', name: 'vc1' }], vcState: null } });
  return v.rows.map((r) => { const a = r.accounts.find((x) => x.account === account) || {}; return [r.status, a.status, a.method, a.why || '']; });
}
const OK = ['ok', 'ok', 'random', '']; const RULED = ['other', 'other', 'compose', ''];

for (const port of [22, 2222]) test(`두 등록으로 차례로 난수로 바꾼 서버는 어느 줄에서도 ‘거부됨’ 이 아니다 — 등록 줄(포트 ${port})을 지운 뒤에도 ‘난수 적용됨’`, async () => {
  const { vm, bm, alone } = pair(port); await close(await rotate(vm)); await tick(); await close(await rotate(bm));
  assert.equal(B.db.get('SELECT why FROM ledger_stale WHERE key = ? AND account = ?', vm.key, 'root')?.why, 'elsewhere', '전제: 원장은 VM 줄의 값이 옛 값임을 안다');
  assert.deepEqual(await see([vm, bm]), [OK, OK]); assert.deepEqual(await see([alone]), [OK]);
});

test('나중에 다른 등록으로 규칙 조합 값을 넣었으면 그 등록을 지운 뒤에도 ‘다른 방식으로 바꿈’ 이다 — 앞의 난수 기록만 보고 적용됨이라 하지 않는다', async () => {
  for (const port of [22, 2222]) {
    const { vm, bm, alone } = pair(port); await close(await rotate(vm)); await tick(); await close(await rotate(bm, { compose: true }));
    assert.deepEqual(await see([vm, bm]), [RULED, RULED], `포트 ${port}`); assert.deepEqual(await see([alone]), [RULED], `포트 ${port} · 등록 줄을 지운 뒤`);
  }
});

test('나중 기록이 난수여도 그 값이 거부됐거나 결과를 모르면 그대로 말한다', async () => {
  const { vm, bm, alone } = pair(); await close(await rotate(vm)); await tick(); await close(await rotate(bm));
  B.db.run('INSERT INTO ledger_stale (key, account, ts, op_id, why) VALUES (?,?,?,NULL,NULL)', bm.key, 'root', Date.now());
  assert.deepEqual((await see([alone]))[0].slice(0, 2), ['rejected', 'rejected'], '나중에 바꾼 값을 서버가 거부했다');
  B.db.run('DELETE FROM ledger_stale WHERE key = ?', bm.key); B.db.run("UPDATE ledger SET phase = 'sent', updated_at = ? WHERE key = ? AND account = 'root'", Date.now() + 1000, bm.key);
  assert.deepEqual((await see([alone]))[0].slice(0, 2), ['unknown', 'unknown'], '새 값을 보내고 결과를 모른다');
  B.db.run("UPDATE ledger SET updated_at = 5 WHERE key = ? AND account = 'root'", bm.key);
  const r = (await see([alone]))[0]; assert.deepEqual([r[0], r[3]], ['unknown', 'later-line'], '보낸 때가 이 줄의 변경보다 앞이면 그것은 답이 아니다 — 나중 기록을 못 찾은 것과 같다');
});

test('다른 등록에서 바뀐 것은 아는데 그 기록을 찾지 못하면 ‘결과 확인 필요’ 다(적용됨도 거부됨도 아니다)', async () => {
  const { vm, bm, alone } = pair(); await close(await rotate(vm)); await tick(); await close(await rotate(bm));
  B.db.run('DELETE FROM twins WHERE key IN (?,?)', vm.key, bm.key);
  const ASK = [['unknown', 'unknown', 'random', 'later-line']]; assert.deepEqual(await see([alone]), ASK);
  const two = pair(); await close(await rotate(two.vm)); await tick(); await close(await rotate(two.bm)); B.db.run('UPDATE twins SET cur = 0 WHERE key IN (?,?)', two.vm.key, two.bm.key);
  assert.deepEqual(await see([two.alone]), ASK, '그 등록은 이제 이 서버의 것이라고 말할 수 없다 — 그쪽의 난수 기록으로 풀지 않는다');
  const three = pair(); await close(await rotate(three.vm, { compose: true })); await tick(); await close(await rotate(three.bm)); B.db.run('DELETE FROM twins WHERE key IN (?,?)', three.vm.key, three.bm.key);
  assert.deepEqual(await see([three.alone]), [RULED], '이미 ‘다른 방식’ 이면 그대로다 — ‘난수로 바꾼 뒤’ 라는 말을 붙이지 않는다');
});

test('같은 서버의 기록이 여럿이면 가장 나중에 바꾼 것이 답이다 — 지웠다 다시 등록한 줄까지', async () => {
  for (const order of [[false, true], [true, false]]) {
    const { vm, bm, alone } = pair(2222); await close(await rotate(vm)); await tick(); await close(await rotate(bm, { compose: order[0] })); await tick();
    const again = { ...bm, key: `${bm.key}-2`, reg: `${bm.key}-2`, twin: null }; await close(await rotate(again, { compose: order[1] }));
    assert.deepEqual(await see([alone]), [order[1] ? RULED : OK], `난수 → ${order.map((x) => (x ? '규칙 조합' : '난수')).join(' → ')}`);
  }
});

test('앞의 줄이 오래된 난수면 다른 등록의 새 난수를 받아 ‘적용됨’ 이 되지 않는다 · 결과를 모르는 나중 기록은 ‘다른 방식’ 보다 앞선다', async () => {
  const DAY = 86_400_000; const { vm, bm, alone } = pair(2222); await close(await rotate(vm)); await tick(); await close(await rotate(bm));
  await B.St.saveSettings({ ...B.St.loadSettings(), policyMaxAgeDays: 30 }); B.db.run('UPDATE ledger SET changed_at = changed_at - ?, how = NULL, addr = NULL WHERE key = ?', 40 * DAY, vm.key);
  assert.deepEqual((await see([alone]))[0].slice(0, 2), ['old', 'old']);
  B.db.run('DELETE FROM twins WHERE key IN (?,?)', vm.key, bm.key); assert.deepEqual(await see([alone]), [['unknown', 'unknown', 'random', 'later-line']], '나중 기록을 찾지 못하면 오래된 난수도 묻는다');
  const two = pair(); await close(await rotate(two.vm, { compose: true })); await tick(); await close(await rotate(two.bm)); B.db.run("UPDATE ledger SET phase = 'sent', updated_at = ? WHERE key = ? AND account = 'root'", Date.now() + 1000, two.bm.key);
  assert.deepEqual((await see([two.alone]))[0].slice(0, 2), ['unknown', 'unknown']);
});

test('Windows 계정 이름은 대소문자를 가리지 않고 견준다', async () => {
  const by = { accounts: { winLogin: ['ops'], loginSelf: false, extra: ['Administrator'] } };   // ops 로 들어가 Administrator 만 바꾼다 — 두 줄이 차례로 들어갈 수 있다
  const { vm, bm, alone } = pair(0, true); await close(await rotate(vm, by)); await tick(); await close(await rotate(bm, by));
  assert.equal(B.db.run("UPDATE ledger SET account = 'ADMINISTRATOR' WHERE key = ? AND account = 'Administrator'", bm.key).changes, 1);
  assert.equal(B.db.get("SELECT why FROM ledger_stale WHERE key = ? AND account = 'Administrator'", vm.key)?.why, 'elsewhere'); assert.deepEqual(await see([alone], 'os', 'Administrator'), [['ok', 'ok', 'random', '']], '이름의 대소문자가 달라도 나중 기록을 찾았다 — 로그인에만 쓴 계정(ops)은 세지 않는다');
});

test('이 줄의 비밀번호가 난수가 아니면 나중 기록이 난수여도 그대로 ‘다른 방식’ 이다 — 등록 줄이 없으면 짝에게서 ‘적용됨’ 을 받지 않는다', async () => {
  const { vm, bm, alone } = pair(2222); await close(await rotate(vm, { compose: true })); await tick(); await close(await rotate(bm));
  assert.deepEqual(await see([alone]), [RULED]); assert.deepEqual(await see([vm, bm]), [RULED, OK]);
});

test('까닭이 없는 표지(서버가 거부함)는 그대로 ‘바꾼 값이 거부됨’ · ‘다른 서버의 값’ 은 등록이 가리키는 곳이 바뀐 것이다', async () => {
  const { vm, bm, alone } = pair(); await close(await rotate(vm)); const mark = (key, why) => B.db.run('INSERT OR REPLACE INTO ledger_stale (key, account, ts, op_id, why) VALUES (?,?,?,NULL,?)', key, 'root', Date.now(), why);
  mark(vm.key, null); assert.deepEqual(await see([alone]), [['rejected', 'rejected', 'random', '']]);
  B.db.run('DELETE FROM ledger_stale'); await tick(); await close(await rotate(bm)); mark(bm.key, 'other-server');
  assert.deepEqual(await see([{ ...bm, twin: null }]), [['unknown', 'unknown', 'random', 'address']], '이 번호가 앞에 가리키던 서버의 기록이다');
  assert.deepEqual((await see([vm, bm]))[0], ['unknown', 'unknown', 'random', 'later-line'], 'VM 줄은 다른 등록에서 바뀐 것을 아는데 그 기록은 다른 서버의 것이다 — 답을 지어내지 않는다');
  B.db.run('DELETE FROM ledger_stale WHERE key = ?', vm.key); assert.deepEqual((await see([vm, bm]))[0], OK, '다른 서버의 기록은 짝의 줄에 섞이지 않는다');
});

test('같은 서버일 수 있는 기록(바뀌었을 수 있음 — 전에 같은 서버였거나 주소만 같다) — 거기서 난수가 아닌 값을 넣었을 때만 확인을 부탁한다', async () => {
  const past = async (compose, named = 1, cur = 0) => {
    const { vm, bm, alone } = pair(2222); await close(await rotate(vm)); await tick(); await close(await rotate(bm, { compose }));   // 포트가 달라 주소로 찾는 갈래(markLater)는 이것을 보지 않는다
    B.db.run('DELETE FROM ledger_stale WHERE key = ?', vm.key); B.db.run('UPDATE twins SET cur = ?, named = ? WHERE key IN (?,?)', cur, named, vm.key, bm.key); B.db.run("UPDATE ledger SET doubt = ? WHERE key = ? AND account = 'root'", Date.now(), vm.key);
    return see([alone]);
  };
  assert.deepEqual(await past(false), [OK], '어느 쪽이든 난수다'); assert.deepEqual(await past(true), [['unknown', 'unknown', 'random', 'maybe-changed']]);
  assert.deepEqual(await past(true, 0), [OK], '이름의 근거가 없어진 앞의 짝은 보지 않는다 — 찾지 못한 것으로 묻지도 않는다');
  assert.deepEqual(await past(false, 0, 1), [OK], '주소만 같은 줄도 난수면 난수다'); assert.deepEqual(await past(true, 0, 1), [['unknown', 'unknown', 'random', 'maybe-changed']], '주소만 같은 줄에서 난수가 아닌 값을 넣었다'); assert.deepEqual(await past(true, 1, 1), [OK], '이름까지 같은 지금의 짝은 이 갈래가 아니다(표지가 말한다)');
  const [mine, theirs] = [{ account: 'root', status: 'unknown', why: 'maybe-changed', method: 'random', changedAt: 1 }, { account: 'root', status: 'ok', method: 'random', changedAt: 2 }];
  assert.deepEqual(P.mergeTwin([mine], [theirs]), { accounts: [theirs], used: true }, '지금의 짝에 그 뒤의 변경이 있으면 그것이 답이다 — 확인을 부탁하는 줄이 붙들지 않는다');
});

test('같은 iDRAC 을 두 번 등록해 두고 차례로 바꾼 뒤 나중 줄을 지워도 앞의 줄은 ‘거부됨’ 이 아니다', async () => {
  const { idracSeat } = await import('../src/pwrotate/seats.js'); const ip = 'https://10.92.4.7';
  const line = (id) => ({ ...B.idr(id, 'root', { ip, name: 'idrac-pol', hostName: 'idrac-pol' }), reg: `idrac:${id}`, seat: { vcUuid: '', vcAddr: '', vmUuid: '', ...idracSeat(ip) } }); const [a, b] = [line('polA'), line('polB')];
  const sv = { acc: { root: B.C[0] } }; B.put(a, sv); B.put(b, sv);
  const turn = async (row, name) => { const o = await B.mk(name, [row], { kind: 'idrac' }); await B.precheck(o.id); const p = await B.plan(o.id); assert.equal(p.ok, true, JSON.stringify(p)); await B.wave(o.id); assert.deepEqual(B.st(o.id, row.key), ['changed', '']); await close(o.id); await tick(); };
  await turn(a, 'iDRAC 첫 회차'); await turn(b, 'iDRAC 둘째 회차');
  assert.equal(B.db.get('SELECT why FROM ledger_stale WHERE key = ?', a.key)?.why, 'elsewhere');
  assert.deepEqual(await see([a], 'idrac'), [OK]); assert.deepEqual(await see([a, { ...b, dupOf: a.key, noChannel: 'duplicate', channel: 'none' }], 'idrac'), [OK, OK]);
});
