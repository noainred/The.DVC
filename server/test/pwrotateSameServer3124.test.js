import './_isolateConfig.js';
/**
 * pwrotateSameServer3124.test.js — 한 서버의 **다른 기록**을 찾는 규칙은 하나다(`records.relatedIn` · 짝 표 `twins`).
 *   한 서버가 대상 목록에 두 줄(VM 게스트 · 서버 등록부)로 들 수 있고, 그 줄의 번호는 바뀐다(vCenter 재등록 · 등록 줄을 지웠다 다시 넣음). 묻는 자리는 여섯이다 — 시도 횟수 · 두 회차가 함께 보내지 않기 ·
 *   이미 바뀐 계정을 다시 바꾸지 않기 · 옛 값이라는 표지 · 재검증에서 빼기 · 다른 통로의 저장 비밀번호. 자리마다 짝의 앞 번호를 놓치거나 예정이 있는 줄을 건너뛴 일이 3차 반증에서 재현됐다.
 * 등록부 · 대상 목록 · 회차 만들기는 실제 코드를 돌리고 서버만 가짜다. 절대 시간 단언 없음.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pwBox } from './_pwBox.js';

const B = await pwBox('pwsame3124', { source: 'live' });
const { L, O, R, V, X, db, C, reset, st, pre, row, led, val, age, precheck, plan, wave, verify } = B;
const T = await import('../src/pwrotate/targets.js');
const Rec = await import('../src/pwrotate/records.js');
const U = await import('../src/pwrotate/unsaved.js');
const Reg = await import('../src/bmstor/registry.js');
const Gpu = await import('../src/gpu/settings.js');
const KDB = await import('../src/keyvault/db.js');
const SV = await import('../src/security/secretVault.js');
const { store } = await import('../src/store.js');
const { sealAlways } = await import('../src/pwrotate/vault.js');
const emptySnap = store.snapshot;
after(() => { X._setChannelsForTest(null); store.snapshot = emptySnap; try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });

/* ── 준비 ─────────────────────────────────────────────────────────────── */

const TABLES = db.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != 'meta'").map((r) => r.name);
const VM_ON = { guestOS: 'Rocky Linux 9 (64-bit)', powerState: 'POWERED_ON', toolsStatus: 'RUNNING', template: false };
const HOME = 'https://10.1.0.1'; const IP = '10.9.0.5'; const HALF_DAY = 12 * 3600_000;
const vcs = (...ids) => fs.writeFileSync(path.join(B.tmp, 'vcenters.json'), JSON.stringify({ vcenters: ids.map((id) => ({ id, name: id, host: HOME, collectMode: 'direct' })) }));
/** 스냅샷의 VM 들 — [vCenter 번호, moref, 이름, IP, 고유 번호]. vCenter 의 고유 번호는 늘 같다(다시 등록해도 같은 vCenter). */
const snap = (...vms) => { store.snapshot = { ...emptySnap, source: 'live', initial: false, generatedAt: new Date().toISOString(), hosts: [], vcenters: [...new Set(vms.map((v) => v[0]))].map((id) => ({ id, status: 'connected', instanceUuid: 'U-1' })), vms: vms.map(([vc, moref, name, ip, iu = 'I-1']) => ({ ...VM_ON, id: `${vc}:${moref}`, vcenterId: vc, name, ipAddress: ip, instanceUuid: iu })) }; };
async function fresh(settings = {}) {
  for (const t of TABLES) db.run(`DELETE FROM ${t}`);
  for (const b of Reg.listBmServers()) Reg.removeBmServer(b.id);
  await reset(settings); R._setExecNowForTest(); vcs('vc1'); snap(['vc1', 'vm-1', 'srv1', IP]);
}
const srv = (acc, o = {}) => { const sv = { acc, log: [], ...o }; B.servers.set(IP, sv); return sv; };
/** 서버 등록부에 한 줄 — 등록 번호를 돌려준다. */
const bm = (o = {}) => { const r = Reg.saveBmServer({ name: 'srv1', host: IP, os: 'linux', port: 22, username: 'root', password: 'Stored-Old-1!', mounts: ['/'], ...o }); assert.ok(r.ok, r.reason); return `bm:${Reg.listBmServers().find((b) => b.host === (o.host || IP) && b.name === (o.name || 'srv1')).id}`; };
const drop = (key) => Reg.removeBmServer(key.slice(3));
const rows = async () => (await T.loadTargets('os')).rows;
const VM = 'vm:vc1:vm-1';
const SU = { linuxLogin: ['admin'], root: true, loginSelf: false };          // admin 으로 들어가 su — root 만 바꾼다
const ROOT = { linuxLogin: ['root'], root: true, loginSelf: true };
const SUDO = { sudo: 'ok' };                                                   // 다른 통로로 바꾼 값을 모르는 줄도 sudo 로 바꿀 수 있다
/** 후보 — admin 의 값이 맨 앞이다: 두 줄의 거부는 합쳐 세므로, 줄마다 틀린 값을 하나씩 거치면 둘째 줄에서 상한에 닿는다. */
const CANDS = [C[1], C[0], C[2], C[3], C[4]];
/** 실제 길로 회차를 만든다(목록 전체를 읽고 번호로 고른다). */
const open = async (keys, o = {}) => (await O.createOp({ campaign: '정기', kind: 'os', method: 'random', candidates: CANDS, pilotCount: 50, accounts: SU, scope: { keys: [].concat(keys) }, ...o }, { by: 'alice' })).id;
const ready = async (keys, o) => { const id = await open(keys, o); await precheck(id); await plan(id); return id; };
const go = (id) => wave(id, { ackAttention: true });
/** 이 회차의 대상 — 단계에 들어가는 차례(시험 서버가 먼저). */
const order = (id) => db.all('SELECT key FROM op_targets WHERE op_id = ? ORDER BY pilot DESC, seq', id).map((r) => r.key);
/** 그 줄들을 바꾸고 닫는다. */
async function change(keys, o = {}) { const id = await ready(keys, o); await go(id); for (const k of [].concat(keys)) assert.deepEqual(st(id, k), ['changed', ''], `${k} 준비`); await R.closeOp(id, {}); age(HALF_DAY); return id; }
const rejects = (key) => db.get("SELECT COUNT(*) AS n FROM attempts WHERE key = ? AND result = 'reject'", key).n;
/** 낡음 표지의 까닭 — 표지가 없으면 undefined · 까닭 없는 거부 표지는 null. */
const stale = (key, account = 'root') => { const r = db.get('SELECT why FROM ledger_stale WHERE key = ? AND account = ?', key, account); return r ? r.why : undefined; };
/** 바뀌었을 수 있다고만 적은 것(표지가 아니다 — 흐름을 바꾸지 않는다). */
const doubt = (key, account = 'root') => { const r = db.get('SELECT doubt, verified_at FROM ledger WHERE key = ? AND account = ?', key, account); return !!r && r.doubt != null && r.doubt >= (r.verified_at || 0); };
const events = (key, name) => db.all('SELECT event FROM ledger_hist WHERE key = ? ORDER BY id', key).map((h) => h.event).filter((e) => !name || e === name);
const twins = () => db.all('SELECT key, other, named, cur FROM twins ORDER BY key, other').map((t) => `${t.key}>${t.other}${t.named ? ' 이름' : ''}${t.cur ? '' : ' 앞'}`);
const seen = async (key) => (await V.targetsWithStatus('os')).rows.find((r) => r.key === key);
const unsaved = async (id) => { U.forgetView(id); return (await O.opView(id)).unsaved; };
const memo = async (id, key) => { U.forgetView(id); return (await O.listOpTargets(id)).find((t) => t.key === key).detail || ''; };
const deny = (status, code, text) => (e) => { assert.deepEqual([e.status, e.code || ''], [status, code], e.message); if (text) assert.match(e.message, text); return true; };

/* ═══ 1. 규칙 ═══ */

const R1 = (key, spot, o = {}) => db.run('INSERT INTO recs (key, reg, host, vc_uuid, vc_addr, vm_uuid, spot, corp, place, name, port, at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)', key, o.reg || key, o.host || '', o.vc || '', '', '', spot, 'vc1', 'local', o.name || 'srv1', o.port || 0, 1);
const T1 = (a, b, { named = 1, cur = 1 } = {}) => { for (const [x, y] of [[a, b], [b, a]]) db.run('INSERT INTO twins (key, other, named, cur, at) VALUES (?,?,?,?,1)', x, y, named, cur); };
const near = (key, hint) => Object.fromEntries(Rec.relatedOf(db, key, hint).map((x) => [x.key, `${x.path ? '통로' : '번호'}${x.named ? ' 이름' : ''}${x.now ? ' 지금' : ''}`]));
/** 물리 줄 b1 ↔ VM a1 · b1 과 자리가 같은 b2(다시 등록) · a1 과 고유 번호가 같은 a2 */
const web = async () => { await fresh(); for (const k of ['bm:b1', 'bm:b2']) R1(k, `p\n${IP}\n22`, { host: IP, port: 22 }); for (const k of ['vm:vc1:a1', 'vm:vc1:a2']) R1(k, 'v\ni-1', { vc: 'U-1' }); };

test('1. 짝과 번호가 다른 같은 서버를 번갈아 따라간다 — 어느 줄에서 물어도 같은 네 기록이다', async () => {
  await web(); assert.deepEqual(near('bm:b1'), { 'bm:b2': '번호 이름 지금' }); T1('bm:b1', 'vm:vc1:a1');
  assert.deepEqual(near('bm:b1'), { 'bm:b2': '번호 이름 지금', 'vm:vc1:a1': '통로 이름 지금', 'vm:vc1:a2': '통로 이름 지금' });
  assert.deepEqual(near('vm:vc1:a2'), { 'vm:vc1:a1': '번호 이름 지금', 'bm:b1': '통로 이름 지금', 'bm:b2': '통로 이름 지금' }); assert.deepEqual(near('bm:없음'), {});
  // 여러 기록을 한꺼번에 물어도 저마다의 답이다
  const many = Rec.relatedIn(db, ['bm:b2', 'vm:vc1:a1', 'bm:없음']); assert.deepEqual([...many].map(([k, l]) => [k, l.map((x) => x.key).sort()]), [['bm:b2', ['bm:b1', 'vm:vc1:a1', 'vm:vc1:a2']], ['vm:vc1:a1', ['bm:b1', 'bm:b2', 'vm:vc1:a2']], ['bm:없음', []]]);
});

test('1. 앞의 짝은 ‘지금’ 이 아니고 그 너머는 따라가지 않는다 · 이름이 다른 짝 너머는 이름 근거가 없다 · 길이 여럿이면 확실한 길 하나다', async () => {
  await web(); T1('bm:b1', 'vm:vc1:a1', { cur: 0 }); assert.deepEqual(near('bm:b1'), { 'bm:b2': '번호 이름 지금', 'vm:vc1:a1': '통로 이름' }, '앞의 짝이 지금 어느 서버인지는 모른다');
  await web(); T1('bm:b1', 'vm:vc1:a1', { named: 0 }); assert.deepEqual(near('bm:b2'), { 'bm:b1': '번호 이름 지금', 'vm:vc1:a1': '통로 지금', 'vm:vc1:a2': '통로 지금' });
  // a1 은 앞의 짝(이름 같음) · a2 가 지금 짝(이름 다름) → a1 은 a2 를 거친 길이 이긴다. 두 길의 근거(지금 + 이름)를 섞지 않는다
  // 이름이 다른 짝을 거쳐 간 곳에는 이름의 근거가 없다 — 그 다음 짝끼리 이름이 같아도
  await web(); R1('bm:b9', 'p\n10.9.0.9\n22', { host: '10.9.0.9', port: 22 }); T1('bm:b1', 'vm:vc1:a1', { named: 0 }); T1('bm:b9', 'vm:vc1:a2'); assert.deepEqual([near('bm:b1')['bm:b9'], near('vm:vc1:a2')['bm:b9']], ['통로 지금', '통로 이름 지금']);
  await web(); T1('bm:b1', 'vm:vc1:a1', { cur: 0 }); T1('bm:b1', 'vm:vc1:a2', { named: 0 }); assert.deepEqual(near('bm:b1'), { 'bm:b2': '번호 이름 지금', 'vm:vc1:a2': '통로 지금', 'vm:vc1:a1': '통로 지금' });
});

test('1. 시도 횟수는 더 넓게 센다 — 주소를 고친 등록 줄의 앞 기록과 앞의 짝까지(옮긴 같은 서버일 수 있다)', async () => {
  await web(); R1('bm:b1~2', 'p\n10.9.0.77\n22', { reg: 'bm:b1', host: '10.9.0.77', port: 22 }); T1('bm:b1', 'vm:vc1:a1', { cur: 0 });
  assert.deepEqual(Object.keys(near('bm:b1')).sort(), ['bm:b2', 'vm:vc1:a1']); assert.deepEqual(Rec.nearOf(db, 'bm:b1').sort(), ['bm:b1~2', 'bm:b2', 'vm:vc1:a1', 'vm:vc1:a2']); assert.deepEqual(Rec.nearOf(db, 'vm:vc1:a1', { key: 'bm:b9', named: false }).sort(), ['bm:b1', 'bm:b1~2', 'bm:b2', 'bm:b9', 'vm:vc1:a2']);
});

test('1. 짝 표가 없던 판의 회차 — 줄에 적힌 짝으로 찾고, 표가 그 쌍을 알면 표를 따른다 · 이름은 두 줄이 아는 것 가운데 하나라도 같으면 된다', async () => {
  await web(); const hint = { key: 'vm:vc1:a1', named: true }; assert.deepEqual(near('bm:b1', hint), { 'bm:b2': '번호 이름 지금', 'vm:vc1:a1': '통로 이름 지금', 'vm:vc1:a2': '통로 이름 지금' });
  T1('bm:b1', 'vm:vc1:a1', { cur: 0 }); assert.deepEqual(near('bm:b1', hint)['vm:vc1:a1'], '통로 이름');
  assert.deepEqual(Rec.hintOf('bm:b1', '표시 이름', { hostName: 'SRV1.corp', twin: { key: 'vm:x', name: 'srv1' } }), { key: 'vm:x', named: true });
  assert.deepEqual(Rec.hintOf('bm:b1', 'a', { hostName: '10.0.0.1', twin: { key: 'vm:x', name: '10.0.0.1', hostName: 'b' } }), { key: 'vm:x', named: false }, 'IP 는 이름이 아니다');
  for (const twin of [null, 'vm:x', {}, { key: 'bm:b1' }, { key: 5 }]) assert.equal(Rec.hintOf('bm:b1', 'a', { twin }), null);
});

/* ═══ 2. 짝 표 ═══ */

test('2. 회차를 만들 때 본 짝을 양쪽에서 적는다 — 새 짝이 생기면 앞의 짝을 내리고, 상대가 목록에서 사라진 것은 그대로 두며, 돌아오면 다시 올린다', async () => {
  await fresh(); srv({ root: C[0], admin: C[1] }); const b = bm(); await open(b); assert.deepEqual(twins(), [`${b}>${VM} 이름`, `${VM}>${b} 이름`]);
  assert.deepEqual(db.all('SELECT key FROM recs ORDER BY key').map((r) => r.key), [b, VM], '짝의 접속처도 적는다 — 그 줄의 다른 번호를 찾는 데 쓴다');
  // vCenter 가 그 VM 을 새 번호로 준다 — 앞 짝은 내려가고 새 짝이 생긴다
  snap(['vc1', 'vm-9', 'srv1', IP]); await open('vm:vc1:vm-9'); assert.deepEqual(twins(), [`${b}>${VM} 이름 앞`, `${b}>vm:vc1:vm-9 이름`, `${VM}>${b} 이름 앞`, `vm:vc1:vm-9>${b} 이름`]);
  // 등록 줄을 지운다 — 그 서버에서 난 거부가 없던 일이 되지는 않는다
  drop(b); await open('vm:vc1:vm-9'); assert.deepEqual(twins().filter((t) => t.startsWith('vm:vc1:vm-9')), [`vm:vc1:vm-9>${b} 이름`]);
});

test('2. 두 줄이 다 목록에 있는데 짝이 아니면 내린다 — 주소가 돌아오면 다시 짝이다 · 이름이 달라지면 고쳐 적는다', async () => {
  await fresh(); srv({ root: C[0], admin: C[1] }); const b = bm(); const two = [VM, b]; await open(two); assert.deepEqual(twins(), [`${b}>${VM} 이름`, `${VM}>${b} 이름`]);
  for (const id of db.all('SELECT id FROM ops').map((r) => r.id)) await R.closeOp(id, {});
  snap(['vc1', 'vm-1', 'srv1', '']); await open(b); assert.deepEqual(twins(), [`${b}>${VM} 이름 앞`, `${VM}>${b} 이름 앞`], '꺼진 VM 은 주소가 비어 있다');
  for (const id of db.all('SELECT id FROM ops').map((r) => r.id)) await R.closeOp(id, {}).catch(() => {});
  const again = async (name, want) => { for (const id of db.all("SELECT id FROM ops WHERE status NOT IN ('done','cancelled')").map((r) => r.id)) await R.closeOp(id, {}); snap(['vc1', 'vm-1', name, IP]); await open(two); assert.deepEqual(twins(), want, name); };
  await again('srv1', [`${b}>${VM} 이름`, `${VM}>${b} 이름`]); await again('other', [`${b}>${VM}`, `${VM}>${b}`]); await again('SRV1.corp.example.com', [`${b}>${VM} 이름`, `${VM}>${b} 이름`]);
});

/* ═══ 3. 시도 횟수 ═══ */

const wrongAll = () => srv({ root: 'By-Hand-0001!', admin: 'By-Hand-0002!' });
const try1 = async (key, early) => { const id = early || await open(key, { accounts: ROOT }); await precheck(id); if (!early) await R.closeOp(id, {}); };
test('3. 거부 횟수는 서버의 것이다 — 줄을 바꾸거나 다시 등록하거나 지워도 한 시도 창의 거부는 상한 안이다', async () => {
  const total = () => db.get("SELECT COUNT(*) AS n FROM attempts WHERE result = 'reject'").n;
  const cases = {
    '등록부 → 다시 등록 → VM': async () => { const b = bm(); await try1(b); drop(b); bm({ password: 'x' }); await try1(VM); },
    'VM 회차를 먼저 만들고 → 등록부 → 다시 등록 → 그 회차': async () => { const b = bm(); const early = await open(VM, { accounts: ROOT }); await try1(b); drop(b); const b2 = bm({ password: 'x' }); await try1(b2); await try1(VM, early); },
    '등록부에 올리기 전에 만든 VM 회차': async () => { const early = await open(VM, { accounts: ROOT }); await try1(bm()); await try1(VM, early); },
    'VM → vCenter 가 새 번호로 → 등록부': async () => { const b = bm(); await try1(VM); snap(['vc1', 'vm-9', 'srv1', IP]); await try1(b); },
    '등록부 → 등록 줄을 지움 → VM': async () => { const b = bm(); await try1(b); drop(b); await try1(VM); },
    '짝 표가 없던 판의 두 회차': async () => { const b = bm(); const [x, y] = [await open(b, { accounts: ROOT }), await open(VM, { accounts: ROOT })]; db.run('DELETE FROM twins'); db.run('DELETE FROM recs'); await try1(b, x); await try1(VM, y); },
  };
  for (const [why, run] of Object.entries(cases)) { await fresh(); const sv = wrongAll(); await run(); assert.deepEqual([total(), sv.log.length], [2, 2], why); }
});

/* ═══ 4. 두 회차가 함께 보내지 않는다 ═══ */

/** 바꾸는 순간 끊기는 서버 — 새 값은 들어갔지만 그 접속으로도 새 접속으로도 확인하지 못한다. */
const cut = (sv) => { sv.change = () => { sv.down = true; sv.su = () => 'error'; return 'lost'; }; };
const mend = (sv) => { sv.down = false; delete sv.su; sv.change = 'ok'; sv.log.length = 0; sv.changed = []; };
/** 등록부 줄로 보낸 변경의 결과를 모르는 채 둔다(서버에는 새 값이 들어갔다). */
async function lost(key, o = {}) { const sv = B.servers.get(IP); const id = await ready(key, { campaign: '앞 회차', ...o }); cut(sv); await go(id); assert.equal(st(id, key)[0], 'sent'); mend(sv); return id; }

test('4. 다른 통로로 보낸 변경의 결과를 모르면 이 줄을 점검하지 않는다 — 등록 줄을 다시 등록했어도, 짝 표가 없던 회차여도 같다', async () => {
  for (const how of ['그대로', '다시 등록', '짝 표 없음']) {
    await fresh(); const sv = srv({ root: C[0], admin: C[1] }, SUDO); const b = bm(); const early = how === '짝 표 없음' ? await open(VM, { campaign: '뒤 회차' }) : null; const first = await lost(b);
    if (how === '다시 등록') { drop(b); bm({ password: 'x' }); } if (how === '짝 표 없음') db.run('DELETE FROM twins');
    const id = early || await open(VM, { campaign: '뒤 회차' }); await precheck(id); assert.deepEqual([pre(id, VM), sv.log, row(id, VM).detail], [['excluded', 'in-other-op'], [], O.heldMemo('앞 회차')], how);
    await verify(first); assert.equal(st(first, b)[0], 'changed'); await precheck(id); assert.equal(pre(id, VM)[0], 'pending', `${how} — 확인되면 이어 간다`);
  }
});

test('4. 앞의 짝(지금은 다른 서버일 수 있다)에 보낸 채인 것은 이 줄을 막지 않는다', async () => {
  for (const cur of [1, 0]) { await web(); T1('bm:b1', 'vm:vc1:a1', { cur }); db.run("INSERT INTO ledger (key, account, name, kind, plan, plan_op, phase, updated_at) VALUES ('vm:vc1:a1','root','srv1','vm-linux',?,'op-x','sent',1)", sealAlways('New-Value-0001!')); assert.deepEqual([O.heldByOther(db, 'op-y', 'bm:b1').size, O.heldByOther(db, 'op-y').has('bm:b1'), O.heldByOther(db, 'op-x', 'bm:b1').size], [cur, cur === 1, 0], `지금 ${cur}`); }
});

test('4. 같은 회차의 다른 통로도 같다 — 점검에서도 변경에서도 보내지 않고 까닭을 말한다', async () => {
  // 점검을 통과한 줄은 변경 단계에서, 통과하지 못한 줄은 다시 점검할 때 — 뒤의 줄은 root 의 시도 상한에도 닿아 있지만(sudo 없음 · 두 줄이 같은 틀린 값을 하나씩) 먼저 말할 까닭은 이것이다
  for (const passed of [true, false]) {
    await fresh(); const sv = srv({ root: C[0], admin: C[1] }, passed ? SUDO : {}); const b = bm(); const id = await ready([VM, b], { pilotCount: 1 }); const [one, two] = order(id); assert.equal(pre(id, two)[0], passed ? 'pending' : 'mismatch');
    cut(sv); await go(id); assert.deepEqual([st(id, one)[0], st(id, two)[0]], ['sent', 'pending']); mend(sv);
    if (passed) await go(id); else await precheck(id, { keys: [two] }); assert.deepEqual([passed ? st(id, two) : pre(id, two), sv.log, sv.changed], [['unreachable', 'other-path-open'], [], []], `통과 ${passed}`);
    await verify(id); assert.equal(st(id, one)[0], 'changed'); if (!passed) continue;
    await R.retryTargets(id, [two]); await go(id); assert.deepEqual([st(id, two)[0], sv.changed, row(id, two).detail], ['skipped', [], R.twinDoneMemo('srv1')]);
  }
});

test('4. 걸리는 계정은 root 만이 아니다 — 추가로 바꾸는 계정이면 점검에서, 들어갈 로그인 계정이면 변경 단계에서 멈춘다', async () => {
  await fresh(); const sv = srv({ root: C[0], admin: C[1], app: C[2] }, SUDO); bm(); const id = await ready([VM, `bm:${Reg.listBmServers()[0].id}`], { pilotCount: 1, candidates: C, accounts: { linuxLogin: ['admin'], root: false, loginSelf: false, extra: ['app'] } }); const [one, two] = order(id);
  assert.deepEqual(pre(id, two), ['mismatch', 'budget'], '전제 — 두 줄이 같은 틀린 값을 하나씩 넣어 admin 의 상한에 닿았다'); cut(sv); await go(id); assert.equal(st(id, one)[0], 'sent'); mend(sv); await precheck(id, { keys: [two] }); assert.deepEqual([pre(id, two), sv.log], [['unreachable', 'other-path-open'], []]);
  // 점검을 통과한 뒤에, 다른 회차가 등록부 줄로 admin 을 바꾸다 끊겼다 — 이 회차는 root 만 바꾸지만 admin 으로 들어간다
  await fresh(); const s2 = srv({ root: C[0], admin: C[1] }, SUDO); const b = bm(); const mine = await ready(VM); await lost(b, { accounts: { linuxLogin: ['root'], root: false, loginSelf: false, extra: ['admin'] } }); await go(mine); assert.deepEqual([st(mine, VM), s2.log, s2.changed], [['unreachable', 'other-path-open'], [], []]);
});

test('4. 재검증도 기다린다 — 다른 회차든 이 회차든 같은 서버로 보낸 변경의 결과를 모르는 동안에는 옛 값일 수 있는 값을 넣지 않는다', async () => {
  for (const table of [true, false]) { await fresh(); const s0 = srv({ root: C[0], admin: C[1] }, SUDO); const b0 = bm(); const id = await change(b0, { campaign: '지난 분기' }); await lost(VM); if (!table) db.run('DELETE FROM twins'); await verify(id, { re: true }); assert.deepEqual(s0.log, [], `짝 표 ${table}`); assert.match(row(id, b0).detail, /^재검증하지 못함\(다른 회차가 이 서버를 바꾸는 중\) /); }
  await fresh(); const sv = srv({ root: C[0], admin: C[1] }, SUDO); const b = bm(); const done = await change(b, { campaign: '지난 분기' }); const two = await lost(VM);
  await verify(done, { re: true }); assert.deepEqual([st(done, b), sv.log], [['changed', ''], []]); assert.match(row(done, b).detail, /^재검증하지 못함\(다른 회차가 이 서버를 바꾸는 중\) /);
  await verify(two); sv.log.length = 0; await verify(done, { re: true }); assert.deepEqual([st(done, b), sv.log], [['changed', ''], []]); assert.match(row(done, b).detail, /^재검증하지 못함\(같은 서버의 다른 등록이나 통로에서 다른 비밀번호가 확인됨\) /);
  // 한 회차 안 — VM 줄은 바뀌었고, 등록 줄로는 다른 계정을 보내다 끊겼다
  await fresh(); const s2 = srv({ root: C[0], admin: C[1], app: C[2] }); const b2 = bm(); const id = await ready([VM, b2], { pilotCount: 1, accounts: { ...SU, extra: ['app'] } }); const [one, other] = order(id);
  await go(id); assert.equal(st(id, one)[0], 'changed'); db.run("INSERT INTO ledger (key, account, name, ip, corp, kind, plan, plan_op, phase, updated_at) VALUES (?,'app','srv1',?,'vc1','bm-linux',?,?,'sent',1) ON CONFLICT(key, account) DO UPDATE SET plan = excluded.plan, plan_op = excluded.plan_op, phase = 'sent'", other, IP, sealAlways('New-App-0001!'), id);
  s2.log.length = 0; await verify(id, { re: true, keys: [one] }); assert.deepEqual(s2.log, []); assert.match(row(id, one).detail, /^재검증하지 못함\(같은 서버의 다른 통로로 보낸 변경의 결과를 아직 모름\) /);
});

/* ═══ 5. 이미 바뀐 계정을 다시 바꾸지 않는다 ═══ */

test('5. 같은 작전에서 한 번만 바꾼다 — 등록 줄을 다시 등록했거나, vCenter 가 새 번호를 줬거나, 회차를 만든 뒤에 등록부에 올렸어도', async () => {
  const cases = {
    '다시 등록': async () => { const b = bm(); await change(b); drop(b); bm({ password: 'x' }); const id = await ready(VM); await go(id); return [id, VM]; },
    '새 번호': async () => { const b = bm(); await change(VM); snap(['vc1', 'vm-9', 'srv1', IP]); const id = await ready(b); await go(id); return [id, b]; },
    '나중에 올림': async () => { const id = await ready(VM); await change(bm()); await go(id); return [id, VM]; },
    '짝 표 없음': async () => { const b = bm(); const id = await ready(VM); await change(b); db.run('DELETE FROM twins'); await go(id); return [id, VM]; },
  };
  for (const [why, run] of Object.entries(cases)) { await fresh(); const sv = srv({ root: C[0], admin: C[1] }, SUDO); const [id, key] = await run(); assert.deepEqual([st(id, key)[0], sv.changed, row(id, key).detail], ['skipped', ['root'], R.twinDoneMemo('srv1')], why); }
  // 이름이 다른 짝 · 앞의 짝은 근거가 모자란다 — 바꿔야 할 서버를 남기지 않는다
  { await fresh(); srv({ root: C[0], admin: C[1] }, SUDO); const b = bm(); await change(b); const NEW = '10.9.0.99'; const other = { acc: { root: C[0], admin: C[1] }, log: [], ...SUDO }; B.servers.set(NEW, other); snap(['vc1', 'vm-1', 'srv1', NEW]); const id = await ready(VM); assert.deepEqual(twins(), [`${b}>${VM} 이름 앞`, `${VM}>${b} 이름 앞`]); await go(id); assert.deepEqual([st(id, VM)[0], other.changed], ['changed', ['root']], '주소를 옮긴 VM'); }
  await fresh(); const sv = srv({ root: C[0], admin: C[1] }, SUDO); const b = bm({ name: 'db-main' }); await change(b); const id = await ready(VM); await go(id); assert.deepEqual([st(id, VM)[0], sv.changed], ['changed', ['root', 'root']]);
});

/* ═══ 6. 옛 값이라는 표지 ═══ */

test('6. 한 회차에 두 줄이 함께 들어 하나만 바뀌면, 지난 분기에 바꾼 다른 줄의 값은 옛 값이다 — 예정이 있던 줄이어도', async () => {
  await fresh(); const sv = srv({ root: C[0], admin: C[1] }, SUDO); const b = bm(); const old = await change(b, { campaign: '1분기' }); const V1 = await val(b, 'root'); assert.equal(sv.acc.root, V1);
  const id = await ready([VM, b], { campaign: '2분기' }); await go(id); if (st(id, b)[0] === 'pending') await go(id); const [vm, reg] = [st(id, VM)[0], st(id, b)[0]].map(String); assert.deepEqual([vm, reg], ['changed', 'skipped']);
  assert.deepEqual([led(b, 'root').phase, stale(b), await val(b, 'root'), stale(VM), sv.acc.root === await val(VM, 'root')], ['verified', 'elsewhere', V1, undefined, true]);
  assert.equal((await seen(b)).ledger.staleWhy, 'elsewhere'); assert.deepEqual(events(b, 'cur-elsewhere'), ['cur-elsewhere'], '이력에는 한 번만 남는다');
  // 지난 분기 회차의 재검증은 그 값을 넣지 않는다
  sv.log.length = 0; await verify(old, { re: true }); assert.deepEqual([st(old, b), sv.log], [['changed', ''], []]);
});

test('6. 새 값을 만들어 둔 채 닫힌 회차도 옛 값을 ‘검증됨’ 으로 되돌리지 않는다 · 번호가 바뀐 짝의 앞 기록에도 닿는다', async () => {
  await fresh(); const sv = srv({ root: C[0], admin: C[1] }, SUDO); const b = bm(); await change(b, { campaign: '1분기' }); const early = await ready(b, { campaign: '2분기 등록부' }); assert.equal(led(b, 'root').phase, 'planned'); await change(VM, { campaign: '2분기 VM' }); await R.closeOp(early, {});
  assert.deepEqual([led(b, 'root').phase, led(b, 'root').plan, stale(b), sv.acc.root === await val(b, 'root')], ['verified', null, 'elsewhere', false]);
  // 등록 줄을 지웠다 다시 넣은 뒤 VM 으로 바꾼다 — 지운 번호의 기록도 옛 값이다
  await fresh(); srv({ root: C[0], admin: C[1] }, SUDO); const b1 = bm(); await change(b1, { campaign: '1분기' }); drop(b1); bm({ password: 'x' }); await change(VM, { campaign: '2분기' }); assert.equal(stale(b1), 'elsewhere');
  // VM 이 새 번호를 받은 뒤 등록부 줄로 바꾼다
  await fresh(); srv({ root: C[0], admin: C[1] }, SUDO); const b2 = bm(); await change(VM, { campaign: '1분기' }); snap(['vc1', 'vm-9', 'srv1', IP]); await change(b2, { campaign: '2분기' }); assert.equal(stale(VM), 'elsewhere');
  // 짝 표가 없던 판이 만든 회차를 이어 돌린다 — 회차 줄에 적힌 짝으로 찾는다
  await fresh(); srv({ root: C[0], admin: C[1] }, SUDO); const b3 = bm(); await change(b3, { campaign: '1분기' }); const id = await ready(VM, { campaign: '2분기' }); db.run('DELETE FROM twins'); await go(id); assert.deepEqual([st(id, VM)[0], stale(b3)], ['changed', 'elsewhere']);
});

test('6. 표지의 까닭 — 거부 표지는 ‘다른 줄에서 바뀜’ 으로 바뀌고, 같은 값이 되면 거두며, 앞의 짝은 이름이 같아도 바뀌었을 수 있다고만 적는다', async () => {
  const at = (key, o) => db.run("INSERT INTO ledger (key, account, name, ip, corp, kind, cur, phase, verified_at, updated_at, campaign) VALUES (?,'root','srv1',?,'vc1',?,?,'verified',1,1,'정기')", key, IP, key.startsWith('vm:') ? 'vm-linux' : 'bm-linux', sealAlways(o));
  const send = async (key, v) => { db.run("UPDATE ledger SET plan = ?, plan_op = 'op-x', phase = 'sent' WHERE key = ? AND account = 'root'", sealAlways(v), key); await L.commitVerified('op-x', '정기', key, 'root', {}); };
  await web(); T1('bm:b1', 'vm:vc1:a1'); at('bm:b1', 'Old-Value-0001!'); at('vm:vc1:a1', 'Old-Value-0001!'); await L.markStale('op-x', 'bm:b1', 'root'); assert.equal(stale('bm:b1'), null);
  await send('vm:vc1:a1', 'New-Value-0002!'); assert.deepEqual([stale('bm:b1'), stale('vm:vc1:a1')], ['elsewhere', undefined]); await send('vm:vc1:a1', 'New-Value-0003!'); assert.deepEqual(events('bm:b1', 'cur-elsewhere'), ['cur-elsewhere']);
  await send('vm:vc1:a1', 'Old-Value-0001!'); assert.equal(stale('bm:b1'), undefined, '다시 같은 값이 됐다 — 낡지 않았다');
  // 근거가 하나뿐이면 바뀌었을 수 있다고만 적는다 — 앞의 짝(그 자리를 물려받은 새 서버일 수 있다) · 이름이 다른 지금의 짝(주소만 같은 다른 서버일 수 있다). 앞의 짝이고 이름도 다르면 아무 말도 하지 않는다
  for (const [named, cur, want] of [[1, 0, [undefined, true]], [0, 0, [undefined, false]], [0, 1, [undefined, true]]]) { await web(); T1('bm:b1', 'vm:vc1:a1', { named, cur }); at('bm:b1', 'Old-Value-0001!'); at('vm:vc1:a1', 'Old-Value-0001!'); await send('vm:vc1:a1', 'New-Value-0002!'); assert.deepEqual([stale('bm:b1'), doubt('bm:b1')], want, `이름 ${named} · 지금 ${cur}`); }
  // 거부 표지(까닭 없음)는 같은 값이 돼도 이 규칙이 거두지 않는다 — 실제로 로그인된 것이 아니다
  await web(); T1('bm:b1', 'vm:vc1:a1'); at('bm:b1', 'New-Value-0002!'); at('vm:vc1:a1', 'Old-Value-0001!'); await L.markStale('op-x', 'bm:b1', 'root'); await send('vm:vc1:a1', 'New-Value-0002!'); assert.equal(stale('bm:b1'), null);
});

/** 주소는 하나인데 서버가 둘인 곳(포트 전달로 나눠 쓰는 주소 · 격리망에 같은 주소로 켠 복제본) — 게스트로는 a, SSH 로는 d 에 닿는다. */
function split(a, d) {
  const to = (kind, sv) => { const c = B.chan(kind); const at = (f) => (t, ...x) => { B.servers.set(t.host, sv); return f(t, ...x); }; return { ...c, open: at(c.open), validate: at(c.validate) }; };
  X._setChannelsForTest(() => ({ ssh: to('ssh', d), guest: to('guest', a), winrm: B.chan('winrm'), idrac: B.chan('idrac') }));
}
test('6. 주소만 같은 다른 서버(이름이 다르다)를 바꿔도 끝난 서버의 값은 옛 값이 아니다 — 바뀌었을 수 있다고만 하고, 같은 작전에서 또 바꾸지 않으며, 다음 분기에 제 값으로 바뀐다', async () => {
  for (const port of [2222, 22]) {
    const why = `포트 ${port}`; await fresh(); const a = { acc: { root: C[0] }, log: [] }; const d = { acc: { root: C[0] }, log: [] }; B.servers.set(IP, a); split(a, d); const b = bm({ name: 'db-main', port }); const one = { accounts: ROOT, candidates: [C[0]] };
    await change(VM, { ...one, campaign: '1분기' }); assert.equal(near(b)[VM], '통로 지금', '전제 — 주소로 이은 짝이고 이름이 다르다'); const mine = a.acc.root; const theirs = d.acc.root; await change(b, { ...one, campaign: '1분기' }); assert.deepEqual([a.acc.root === mine, d.acc.root !== theirs], [true, true], '전제 — 서버가 둘이다');
    assert.deepEqual([stale(VM), doubt(VM), events(VM, 'cur-doubt').length, await val(VM, 'root') === mine, stale(b), doubt(b)], [undefined, true, 1, true, undefined, false], why);
    const again = await open(VM, { ...one, campaign: '1분기' }); assert.notEqual(st(again, VM)[0], 'pending', `${why} — 같은 작전에서는 끝난 서버다`); await R.closeOp(again, {}); a.log.length = 0;
    await change(VM, { ...one, campaign: '2분기', candidates: [C[3]] }); assert.notEqual(a.acc.root, mine); assert.equal(a.log.some((l) => l.endsWith('/4')), false, `${why} — 원장의 값이 맞아 후보까지 가지 않는다`); assert.deepEqual([doubt(VM), await val(VM, 'root') === a.acc.root], [false, true], `${why} — 새 값으로 확인되면 풀린다`);
  }
});
test('6. 이름과 주소를 새 VM 에 물려주고 남아 있는 앞 VM — 그 자리의 서버를 바꿔도 앞 VM 의 맞는 값에는 아무 표시도 없고, 다음 분기에 제 값으로 바뀐다', async () => {
  const NEW = '10.9.0.99'; const V9 = 'vm:vc1:vm-9';
  for (const [name, by] of [['srv1-old', 'bm'], ['srv1', 'bm'], ['srv1-old', 'vm'], ['srv1', 'vm']]) {
    const why = `앞 VM 의 이름 ${name} · 새 서버를 바꾼 통로 ${by}`;
    await fresh(); const a = srv({ root: C[0], admin: C[1] }, SUDO); const b = bm(); await change(VM, { campaign: '1분기' }); assert.ok(near(VM)[b], '전제 — 짝이었다');
    const z = { acc: { root: C[0], admin: C[1] }, log: [], ...SUDO }; B.servers.set(NEW, a); B.servers.set(IP, z); snap(['vc1', 'vm-1', name, NEW], ['vc1', 'vm-9', 'srv1', IP, 'I-9']);
    await change(by === 'bm' ? b : V9, { campaign: '2분기' }); assert.deepEqual([stale(VM), doubt(VM), events(VM).filter((e) => /^cur-/.test(e)), await val(VM, 'root') === a.acc.root], [undefined, false, [], true], why);
    assert.equal(VM in near(b), true, `${why} — 시도 횟수를 함께 세는 이음은 남는다`); a.log.length = 0; await change(VM, { campaign: '3분기', candidates: [C[3], C[1]] }); assert.equal(a.log.some((l) => l.endsWith('/4')), false, `${why} — 원장의 값이 맞아 다른 후보까지 가지 않는다`);   // 로그인에만 쓴 admin 의 값은 이번 후보에도 있을 때 먼저 넣는다(6B-8)
  }
});

/** 회차에 넣을 줄의 꼴만 갖춘 것(`records.saveRecs` 가 보는 칸). o: { ip, name, uuid(VM 의 고유 번호), twin } */
const lineOf = (key, { ip = IP, name = 'srv1', uuid = '', twin = null, ...o } = {}) => ({ key, reg: key, corp: 'vc1', exec: 'local', name, hostName: '', port: 22, ip, twin, seat: key.startsWith('bm:') ? T.seatOfReg(key, { host: IP, port: 22, family: 'linux' }) : { host: '', vcUuid: key.startsWith('vm:vc1:') ? 'U-1' : 'U-2', vcAddr: '', vmUuid: uuid, spot: uuid ? `v\n${uuid}` : '' }, ...o });
const tw = (key, name = 'srv1') => ({ key, name, hostName: '' });
test('6. 앞의 짝과 이름의 근거까지 끊는 것은 다른 서버임이 분명할 때뿐이다 — 새 짝이 다른 VM · 이제 이름이 하나도 같지 않음. 모르면 이름의 근거는 남긴다', async () => {
  const b = 'bm:b1'; const cur = async (want, why, ...rows) => { await web(); T1(b, 'vm:vc1:a1'); await Rec.saveRecs(db, rows); const r = db.get('SELECT named, cur FROM twins WHERE key = ? AND other = ?', b, 'vm:vc1:a1'); const m = db.get('SELECT named, cur FROM twins WHERE key = ? AND other = ?', 'vm:vc1:a1', b); assert.deepEqual([[r.named, r.cur], [m.named, m.cur]], [want, want], why); };
  const old = (o) => lineOf('vm:vc1:a1', { ip: '10.9.0.99', ...o });
  await cut2([0, 0], '같은 vCenter 의 다른 번호', old(), lineOf('vm:vc1:x9', { twin: tw(b) }), lineOf(b, { twin: tw('vm:vc1:x9') }));
  await cut2([0, 0], '다른 vCenter — 고유 번호를 둘 다 알고 다르다', old({ uuid: 'i-1' }), lineOf('vm:vc2:x9', { uuid: 'i-9' }), lineOf(b, { twin: tw('vm:vc2:x9') }));
  await cut2([1, 0], '다른 vCenter — 한쪽의 고유 번호를 모른다(한 VM 을 두 번 등록한 것일 수 있다)', old({ uuid: 'i-1' }), lineOf('vm:vc2:x9'), lineOf(b, { twin: tw('vm:vc2:x9') }));
  await cut2([1, 0], '다른 vCenter — 고유 번호가 같다', old({ uuid: 'i-1' }), lineOf('vm:vc2:x9', { uuid: 'i-1' }), lineOf(b, { twin: tw('vm:vc2:x9') }));
  await cut2([1, 0], '앞의 짝이 목록에 없다', lineOf('vm:vc1:x9'), lineOf(b, { twin: tw('vm:vc1:x9') }));
  await cut2([0, 0], '새 짝은 없지만 이제 이름이 다르다', old({ name: 'other' }), lineOf(b));
  await cut2([1, 0], '새 짝이 없고 이름도 같다(주소만 달라졌다 — 랜카드가 둘인 같은 서버일 수 있다)', old(), lineOf(b));
  await cut2([1, 0], '주소를 모르는 VM 은 이름도 덜 아는 것이다', old({ name: 'other', ip: '' }), lineOf(b));
  await cut2([1, 1], '짝이 그대로다', lineOf('vm:vc1:a1', { twin: tw(b) }), lineOf(b, { twin: tw('vm:vc1:a1') }));
  // 이미 내려간 짝도 나중에 이름이 갈리면 끊는다 · 처음부터 다른 이름이던 것(named 0)은 그대로다
  await web(); T1(b, 'vm:vc1:a1', { cur: 0 }); await Rec.saveRecs(db, [old({ name: 'other' }), lineOf(b)]); assert.deepEqual(near(b), { 'bm:b2': '번호 이름 지금', 'vm:vc1:a1': '통로' });
  async function cut2(...a) { await cur(...a); }
});

test('6. ‘바뀌었을 수 있음’ 은 보이기만 한다 — 끝난 서버로 세는 것 · 넣는 차례 · 재검증은 그대로이고, 그 값으로 로그인되면 사라진다', async () => {
  await fresh(); const sv = srv({ root: C[0], admin: C[1] }, SUDO); const b = bm(); const q1 = await change(VM, { campaign: '1분기' }); const V1 = await val(VM, 'root');
  // 랜카드가 둘인 VM — vCenter 가 알려 주는 주소만 달라졌다. 등록부 줄로 바꾼다
  B.servers.set('10.9.0.99', sv); snap(['vc1', 'vm-1', 'srv1', '10.9.0.99']); await change(b, { campaign: '2분기' }); assert.deepEqual([stale(VM), doubt(VM), await val(VM, 'root') === V1, sv.acc.root === V1], [undefined, true, true, false], '실은 옛 값이다'); assert.deepEqual(events(VM, 'cur-doubt'), ['cur-doubt']);
  const led1 = (await seen(VM)).ledger; assert.deepEqual([led1.phase, led1.maybe, 'stale' in led1], ['verified', true, false]); const l = (await L.listLedger()).rows.find((r) => r.key === VM && r.account === 'root'); assert.deepEqual([l.stale, l.maybe, 'staleWhy' in l], [false, true, false]);
  const v = await L.revealValue(VM, 'root', 'cur', { by: 'alice' }); assert.deepEqual([v.value === V1, v.maybe, v.stale], [true, true, false]); assert.deepEqual(L.currentFacts(db, VM, 'root'), { phase: 'verified', stale: false, maybe: true }); assert.equal('maybe' in (await L.revealValue(VM, 'root', 'prev', { by: 'alice' })), false);
  // 흐름은 그대로: 1분기 작전에서 끝난 서버이고 · 사람이 누른 재검증은 그 값을 넣으며(거부되면 그것이 표지가 된다) · 다른 번호의 기록에 후보로 내주지는 않는다
  const again = await open(VM, { campaign: '1분기' }); assert.equal(st(again, VM)[0], 'skipped'); assert.equal(await L.peerValue('vm:vc1:vm-77', 'root', 'linux', [VM]), null);
  sv.log.length = 0; await verify(q1, { re: true }); assert.ok(sv.log.some((x) => /su root\/\?/.test(x)), sv.log.join(' ')); assert.deepEqual([st(q1, VM), stale(VM)], [['check', 'verify-reject'], null], '거부된 것이 더 센 말이다'); assert.equal((await seen(VM)).ledger.maybe, undefined);
  // 그 값이 실은 맞았다(누군가 되돌렸다) — 로그인되면 둘 다 거둔다
  sv.acc.root = V1; age(HALF_DAY); await verify(q1); assert.deepEqual([st(q1, VM)[0], stale(VM), doubt(VM), db.get("SELECT doubt FROM ledger WHERE key = ? AND account = 'root'", VM).doubt], ['changed', undefined, false, null]);
});

test('6. 그 말이 사라지는 자리 — 새로 검증됨 · 점검에서 그 값으로 로그인됨 · 다른 값이 통해 밀려남 · 다시 같은 값이 됨. 뒤에 안 것만 거둔다', async () => {
  const at = (key, o, x = {}) => db.run("INSERT INTO ledger (key, account, name, ip, corp, kind, cur, phase, verified_at, updated_at, doubt, campaign) VALUES (?,?,'srv1',?,'vc1',?,?,'verified',?,1,?,'정기')", key, x.account || 'root', IP, x.kind || (key.startsWith('vm:') ? 'vm-linux' : 'bm-linux'), sealAlways(o), x.at ?? 1, x.doubt ?? null);
  const send = async (key, v) => { db.run("UPDATE ledger SET plan = ?, plan_op = 'op-x', phase = 'sent' WHERE key = ? AND account = 'root'", sealAlways(v), key); await L.commitVerified('op-x', '정기', key, 'root', {}); };
  const pair = async (o = {}) => { await web(); T1('bm:b1', 'vm:vc1:a1', { cur: 0 }); at('bm:b1', 'Old-Value-0001!', o); at('vm:vc1:a1', 'Old-Value-0001!'); };
  await pair(); await send('vm:vc1:a1', 'New-Value-0002!'); await send('vm:vc1:a1', 'New-Value-0003!'); assert.deepEqual([doubt('bm:b1'), events('bm:b1', 'cur-doubt').length], [true, 1], '한 번만 적는다'); await send('vm:vc1:a1', 'Old-Value-0001!'); assert.equal(doubt('bm:b1'), false, '다시 같은 값이 됐다');
  // 앞의 짝이 같은 값이 됐다고 더 센 표지까지 거두지는 않는다 — 지금도 같은 서버인지 모른다. 표지가 있는 동안에는 그것만 말한다
  await pair({ doubt: 5 }); db.run("INSERT INTO ledger_stale (key, account, ts, why) VALUES ('bm:b1','root',9,'elsewhere')"); assert.deepEqual(L.currentFacts(db, 'bm:b1', 'root'), { phase: 'verified', stale: true, staleWhy: 'elsewhere' }); await send('vm:vc1:a1', 'Old-Value-0001!'); assert.deepEqual([stale('bm:b1'), doubt('bm:b1')], ['elsewhere', false]);
  // 이 판이 바꾸는 그때 적는 것은 시각을 견주지 않는다 — 서버의 시계가 뒤로 갔어도 방금 바꾼 것이 나중이다
  await web(); T1('bm:b1', 'vm:vc1:a1'); at('bm:b1', 'Old-Value-0001!', { at: Date.now() + 9_000_000 }); at('vm:vc1:a1', 'Old-Value-0001!'); await send('vm:vc1:a1', 'New-Value-0002!'); assert.equal(stale('bm:b1'), 'elsewhere');
  await pair(); await send('vm:vc1:a1', 'New-Value-0002!'); await send('bm:b1', 'Mine-Value-0009!'); assert.deepEqual([doubt('bm:b1'), db.get("SELECT doubt FROM ledger WHERE key = 'bm:b1'").doubt], [false, null], '새로 검증됐다');
  // 앞 판은 이 칸을 모른다 — 되돌린 동안 검증한 시각이 뒤이면 말하지 않는다. 그 뒤 또 바뀌면 다시 말한다
  await pair({ at: 500, doubt: 400 }); assert.equal(doubt('bm:b1'), false); assert.deepEqual(L.currentFacts(db, 'bm:b1', 'root'), { phase: 'verified', stale: false }); await send('vm:vc1:a1', 'New-Value-0002!'); assert.deepEqual([doubt('bm:b1'), events('bm:b1', 'cur-doubt').length], [true, 1]);
  // 점검에서 통한 값 — 같은 값이면 거두고, 다른 값이면 자리를 바꾸며 거둔다. 그 말보다 먼저 통한 것은 근거가 아니다
  for (const [value, when, want] of [['Old-Value-0001!', 900, false], ['Old-Value-0001!', 700, true], ['Other-Value-7!', 900, false]]) { await pair({ doubt: 800 }); db.run("UPDATE ledger SET plan = ?, plan_op = 'op-x', phase = 'sent' WHERE key = 'bm:b1'", sealAlways('Next-Value-1!')); db.run("INSERT INTO ledger_hist (ts, key, account, op_id, event, value, by) VALUES (?,'bm:b1','root','op-x','known',?,'')", when, sealAlways(value)); await L.dropPlan('op-x', 'bm:b1', 'root', 'manual-unchanged'); assert.deepEqual([doubt('bm:b1'), await val('bm:b1', 'root')], [want, value], `${value} ${when}`); }
  // 더 센 표지가 있으면 적지 않는다 · Windows 는 계정 이름의 대소문자를 가리지 않고, 다른 계정의 줄에는 적지 않는다
  await pair(); await L.markStale('op-x', 'bm:b1', 'root'); await send('vm:vc1:a1', 'New-Value-0002!'); assert.deepEqual([stale('bm:b1'), doubt('bm:b1')], [null, false]);
  for (const [kind, account, want] of [['bm-windows', 'ROOT', true], ['bm-linux', 'ROOT', false], ['bm-linux', 'admin', false]]) { await web(); T1('bm:b1', 'vm:vc1:a1', { cur: 0 }); at('bm:b1', 'Old-Value-0001!', { kind, account }); at('vm:vc1:a1', 'Old-Value-0001!'); await send('vm:vc1:a1', 'New-Value-0002!'); assert.equal(doubt('bm:b1', account), want, `${kind} ${account}`); }
});

test('6. 짝을 처음 알았는데 두 기록이 같은 계정의 다른 값을 들고 있으면 — 먼저 검증된 쪽에 바뀌었을 수 있다고 적는다(짝을 적지 않던 판의 자료)', async () => {
  const at = (key, o, when, x = {}) => db.run("INSERT INTO ledger (key, account, name, ip, corp, kind, cur, phase, verified_at, updated_at, campaign) VALUES (?,?,'srv1',?,'vc1',?,?,'verified',?,1,'정기')", key, x.account || 'root', IP, x.kind || (key.startsWith('vm:') ? 'vm-linux' : 'bm-linux'), o === null ? null : sealAlways(o), when);
  const see = (...keys) => keys.map((k) => doubt(k)); const all = async () => { for (const id of db.all("SELECT id FROM ops WHERE status NOT IN ('done','cancelled')").map((r) => r.id)) await R.closeOp(id, {}); };
  for (const [why, x, y, want] of [['VM 이 먼저', ['V-1!', 100], ['V-2!', 200], [true, false]], ['등록 줄이 먼저', ['V-1!', 300], ['V-2!', 200], [false, true]], ['같은 값', ['V-1!', 100], ['V-1!', 200], [false, false]], ['한쪽에 값이 없다', [null, null], ['V-2!', 200], [false, false]], ['검증된 적이 없다', ['V-1!', null], ['V-2!', 200], [false, false]]]) {
    await fresh(); srv({ root: C[0], admin: C[1] }); const b = bm(); at(VM, ...x); at(b, ...y); at(VM, 'only', 1, { account: 'aux' }); await open(b); assert.deepEqual([see(VM, b), doubt(VM, 'aux'), stale(VM), stale(b)], [want, false, undefined, undefined], why);
    await all(); await open(VM); assert.deepEqual([see(VM, b), events(VM, 'cur-doubt').length + events(b, 'cur-doubt').length], [want, want.filter(Boolean).length], `${why} — 아는 짝을 다시 만나도 또 적지 않는다`);
  }
  // 떨어졌다 돌아온 짝도 다시 본다 — 떨어져 있는 동안 한쪽이 바뀌었을 수 있다
  await fresh(); srv({ root: C[0], admin: C[1] }); const b = bm(); await open(b); await all(); db.run('UPDATE twins SET cur = 0'); at(VM, 'V-1!', 100); at(b, 'V-2!', 200); await open(b); assert.deepEqual(see(VM, b), [true, false]);
  assert.deepEqual(await Rec.saveRecs(db, (await rows())), [], '아는 짝은 돌려주지 않는다');
});

test('6. ‘미변경’ 으로 정리한 서버에 되돌아오는 값은 보내기 전에 통하던 값이다 — 그 뒤에 다른 줄이 바꿨다는 표지는 남는다', async () => {
  for (const later of [true, false]) {
    await fresh(); const sv = srv({ root: C[0], admin: C[1] }); const b = bm(); await change(b, { campaign: '1분기' }); sv.acc.root = 'By-Hand-0001!'; const id = await lost(b, { candidates: ['By-Hand-0001!', C[1]] }); const known = db.get("SELECT ts FROM ledger_hist WHERE key = ? AND account = 'root' AND event = 'known' ORDER BY id DESC LIMIT 1", b)?.ts; assert.ok(known);
    db.run("INSERT INTO ledger_stale (key, account, ts, op_id, why) VALUES (?, 'root', ?, NULL, 'elsewhere')", b, known + (later ? 1 : -1)); await R.resolveUnchanged(id, b);
    assert.deepEqual([await val(b, 'root'), stale(b)], ['By-Hand-0001!', later ? 'elsewhere' : undefined], later ? '뒤의 표지' : '앞의 표지');
    // 회신이 통째로 사라진 서버 — 원장의 현재 값은 아직 지난 분기의 것이고, 점검에서 통한 값은 이력에만 있다
    await web(); db.run("INSERT INTO ledger (key, account, name, kind, cur, plan, plan_op, phase, updated_at) VALUES ('bm:b1','root','srv1','bm-linux',?,?,'op-x','sent',1)", sealAlways('Quarter-1-Value!'), sealAlways('New-Value-0002!'));
    db.run("INSERT INTO ledger_hist (ts, key, account, op_id, event, value, by) VALUES (100,'bm:b1','root','op-x','known',?,'')", sealAlways('By-Hand-0001!')); db.run("INSERT INTO ledger_stale (key, account, ts, op_id, why) VALUES ('bm:b1','root',?,NULL,'elsewhere')", later ? 101 : 99);
    await L.dropPlan('op-x', 'bm:b1', 'root', 'manual-unchanged'); assert.deepEqual([await val('bm:b1', 'root'), stale('bm:b1')], ['By-Hand-0001!', later ? 'elsewhere' : undefined], `회신 없음 · ${later}`);
  }
});

/* ═══ 7. 후보의 차례 ═══ */

test('7. 다른 줄에서 바뀐 것을 아는 값은 맨 뒤다 — 틀릴 줄 아는 값이 맞는 후보의 자리를 쓰지 않는다', async () => {
  await fresh(); const sv = srv({ root: C[0], admin: C[1] }, SUDO); const b = bm(); await change(VM, { campaign: '1분기' }); await change(b, { campaign: '2분기' }); const V2 = await val(b, 'root'); assert.equal(sv.acc.root, V2);
  sv.log.length = 0; sv.sudo = ''; const id = await open(VM, { campaign: '3분기', candidates: [C[1], V2] }); await precheck(id);   // 상한 2 — 틀린 후보 하나 · 맞는 값(후보로 준 2분기의 값) · 옛 값 순서라야 닿는다
  assert.equal(pre(id, VM)[0], 'pending'); assert.deepEqual(sv.log, ['guest:admin/2', 'guest:su root/2', 'guest:su root/?']);
});

/* ═══ 8. 재검증 ═══ */

test('8. 누군가 바꿔 ‘확인 필요’ 가 된 서버를 다른 줄에서 다시 바꿨으면 — 옛 값을 넣지 않고 ‘변경됨’ 으로 풀며 까닭을 메모한다', async () => {
  await fresh(); const sv = srv({ root: C[0], admin: C[1] }); const b = bm(); const old = await change(b, { campaign: '1분기' }); sv.acc.root = 'By-Hand-0001!'; await verify(old, { re: true }); assert.deepEqual(st(old, b), ['check', 'verify-reject']); assert.match(row(old, b).detail, /^재검증에서 원장 값이 거부됨/); age(HALF_DAY);
  await change(VM, { campaign: '2분기', candidates: [C[1], 'By-Hand-0001!'] }); sv.log.length = 0; await verify(old, {});
  assert.deepEqual([st(old, b), sv.log], [['changed', ''], []]); assert.match(row(old, b).detail, /^재검증하지 못함\(같은 서버의 다른 등록이나 통로에서 다른 비밀번호가 확인됨\) \S+$/); await assert.rejects(verify(old, {}), deny(400, '', /^검증할 서버가 없습니다/));
  // 되풀이해도 메모가 쌓이지 않고 다른 메모는 남는다
  db.run('UPDATE op_targets SET detail = ? WHERE op_id = ? AND key = ?', `${row(old, b).detail} · 다른 메모`, old, b); for (let i = 0; i < 3; i += 1) await verify(old, { re: true }); assert.match(row(old, b).detail, /^재검증하지 못함\([^)]*\) \S+ · 다른 메모$/);
  assert.equal((await seen(b)).ledger.staleWhy, 'elsewhere'); assert.deepEqual(sv.log, []);
});

test('8. 일부 계정만 다른 줄에서 바뀌었으면 그 계정만 뺀다 — 나머지는 확인하고, 무엇을 왜 빼놓았는지 적는다', async () => {
  await fresh(); const sv = srv({ root: C[0], admin: C[1], app: C[2] }, { ...SUDO, hash: true }); const b = bm(); const old = await change(b, { campaign: '1분기', accounts: { ...SU, extra: ['app'] } }); await change(VM, { campaign: '2분기' });
  sv.log.length = 0; await verify(old, { re: true }); assert.equal(sv.log.some((l) => /root/.test(l)), false); assert.ok(sv.log.some((l) => /app/.test(l)), sv.log.join(' ')); assert.deepEqual([st(old, b), row(old, b).re_at > 0], [['changed', ''], true]); assert.ok(row(old, b).detail.startsWith(R.REVERIFY_LEFT.moved('root')), row(old, b).detail);
  // 모두 빠지는 서버는 자동 재검증이 한 번으로 끝난다(다음에 봐도 같다)
  const v2 = await change(b, { campaign: '3분기' }); await change(VM, { campaign: '4분기' }); db.run('UPDATE op_targets SET re_at = NULL WHERE op_id = ?', v2); sv.log.length = 0; const r = await R.startVerify(v2, { re: true, auto: true }); await r.done; assert.deepEqual([sv.log, row(v2, b).re_at > 0], [[], true]);
});

test('8. 로그인 계정이 다른 줄에서 바뀌었으면 그 옛 값으로 거쳐 들어가지 않는다 — 볼 계정은 남아 있어도 보내지 않고 ‘보내지 못함’ 으로 적는다', async () => {
  await fresh(); const sv = srv({ root: C[0], admin: C[1], ops: C[0] }, SUDO); const b = bm(); const old = await change(b, { campaign: '1분기', accounts: { linuxLogin: ['ops'], root: true, loginSelf: true } }); const two = await change(VM, { campaign: '2분기', accounts: { linuxLogin: ['admin'], root: false, loginSelf: false, extra: ['ops'] } }); assert.ok(two);
  assert.deepEqual([stale(b, 'ops'), stale(b, 'root')], ['elsewhere', undefined]); sv.log.length = 0; await verify(old, { re: true }); assert.deepEqual([st(old, b), sv.log], [['changed', ''], []]);
  const text = row(old, b).detail; assert.ok(text.includes(R.REVERIFY_LEFT.moved('ops')) && text.includes(R.REVERIFY_LEFT.via('root')), text);
});

/* ═══ 9. 다른 통로의 저장 비밀번호 ═══ */

const FAR = { vcenterId: 'vc1', agent: 'edge-1' };   // 법인 엣지가 수집하는 줄 — 중앙이 바꾸는 회차는 그 줄을 적지 않는다(같은 주소의 나머지 줄은 바로 적는다)

test('9. VM 으로 바꾼 root 가 서버 등록부의 저장 비밀번호와 다르면 알린다 — 대신 고치지는 않고, 맞는 값을 넣으면 사라진다', async () => {
  await fresh({ credSync: true }); const sv = srv({ root: C[0], admin: C[1] }); const b = bm({ password: C[0], ...FAR }); const id = await ready(VM); await go(id); assert.equal(st(id, VM)[0], 'changed');
  const u = await unsaved(id); assert.deepEqual([u.hand, u.again, u.left], [1, 0, 1]); { const e = (await U.unsavedOf(await O.opRow(id))).get(VM); assert.deepEqual([[...e.again], [...e.edge], [...e.look]], [[], [], []], '재검증이 다시 저장할 계정이 아니다'); } assert.match(u.text, /^저장된 비밀번호를 직접 확인할 서버 1대 — /); const m = await memo(id, VM); assert.match(m, /^같은 서버로 보이는 다른 등록에 저장된 비밀번호가 바꾼 값과 다름\(베어메탈 스토리지 등록부 ‘srv1’ — /); assert.equal(JSON.stringify([u, m]).includes(sv.acc.root), false, '값은 싣지 않는다');
  assert.equal(Reg.listBmServersRaw()[0].password, C[0], '다른 통로의 저장 값은 건드리지 않는다'); assert.deepEqual((({ unsavedLeft, handLeft }) => [unsavedLeft, handLeft])(await R.closeOp(id, {})), [undefined, 1], '재검증이 다시 저장할 서버가 아니다');
  const r = Reg.saveBmServer({ ...Reg.listBmServersRaw()[0], password: sv.acc.root }); assert.ok(r.ok, r.reason); assert.deepEqual([(await unsaved(id)).left, await memo(id, VM)], [0, '']); assert.ok(b);
  // 중앙이 수집하는 줄이면 이 회차가 바로 적는다 — 알릴 것이 없다
  await fresh({ credSync: true }); const s2 = srv({ root: C[0], admin: C[1] }); bm({ password: C[0] }); const id2 = await ready(VM); await go(id2); assert.deepEqual([st(id2, VM)[0], Reg.listBmServersRaw()[0].password, (await unsaved(id2)).left], ['changed', s2.acc.root, 0]);
});

test('9. 알리지 않는 것 — 이름이 다른 짝 · 저장된 계정이 다름 · 저장 계정 갱신을 끈 회차 · 거부된 값 / 못 읽은 저장 비밀번호는 읽지 못했다고 말한다', async () => {
  const left = async (o, settings = { credSync: true }) => { await fresh(settings); srv({ root: C[0], admin: C[1] }); bm({ password: C[0], ...FAR, ...o }); const id = await ready(VM); await go(id); assert.equal(st(id, VM)[0], 'changed'); return id; };
  const none = { again: 0, edge: 0, back: 0, hand: 0, unread: 0 }; const counts = async (id) => { const u = await unsaved(id); return u ? Object.fromEntries(Object.keys(none).map((k) => [k, u[k]])) : null; };
  assert.deepEqual(await counts(await left({ name: 'db-main' })), none); assert.deepEqual(await counts(await left({ username: 'svc' })), none); assert.equal((await unsaved(await left({}, { credSync: false })))?.left ?? 0, 0);
  const id = await left({}); assert.deepEqual(await counts(id), { ...none, hand: 1 }, '전제'); await L.markStale(id, VM, 'root'); assert.deepEqual(await counts(id), none, '장비의 지금 값을 모르면 저장된 값이 틀렸다고 하지 않는다');
  // 키볼트를 못 읽는 동안
  const bad = await left({}); const DB = path.join(B.tmp, 'keyvault.db'); const mute = [console.warn, console.error]; const put = (b) => { KDB._resetVaultDbForTest(); for (const x of ['-wal', '-shm']) fs.rmSync(DB + x, { force: true }); /* 시나리오: 저장소 파일이 바뀐다 */ fs.writeFileSync(DB, b); SV.saveSecretsPolicy({ mode: 'plain' }); Reg.listBmServersRaw(); SV.saveSecretsPolicy({ mode: 'encrypted', level: 1 }); Reg.listBmServersRaw(); };
  KDB._resetVaultDbForTest(); const was = fs.readFileSync(DB); console.warn = () => {}; console.error = () => {};
  try { put('garbage'.repeat(3000)); assert.ok(Reg.listBmServersRaw()[0].vaultIssue, '전제 — 못 읽는다'); assert.deepEqual(await counts(bad), { ...none, unread: 1 }); assert.match(await memo(bad, VM), /‘srv1’/); } finally { put(was); [console.warn, console.error] = mute; }
});

test('9. 거꾸로도 같다 — 등록부 줄로 바꾼 root 가 게스트 설정의 VM 전용 비밀번호와 다르면 알린다', async () => {
  await fresh({ credSync: true }); srv({ root: C[0], admin: C[1] }); const b = bm({ password: C[0] }); Gpu.saveGpuGuestSettings({ vcenters: { vc1: { vms: { 'vc1:vm-1': { username: 'root', password: C[0] } } } } });
  const id = await ready(b); await go(id); assert.equal(st(id, b)[0], 'changed'); const u = await unsaved(id); assert.deepEqual([u.hand, u.left], [1, 1]); assert.match(await memo(id, b), /같은 서버로 보이는 다른 등록에 저장된 비밀번호가 바꾼 값과 다름\(게스트 계정 설정 ‘srv1’ — /);
  Gpu.saveGpuGuestSettings({ vcenters: { vc1: { vms: { 'vc1:vm-1': { username: 'root', password: B.servers.get(IP).acc.root } } } } }); assert.equal((await unsaved(id)).left, 0);
});
