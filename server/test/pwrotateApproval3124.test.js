import './_isolateConfig.js';
/**
 * pwrotateApproval3124.test.js — v3.141: 3차 반증이 찾은 승인 판정과 '다시 대기로' 의 결함.
 *   ① 등록한 서버의 분모는 물을 때마다 센다  ② 전부 합친 상한  ③ 다시 등록한 vCenter 와 그 VM 을 등록한 줄  ④ 법인 이름이 객체의 기본 속성 이름  ⑤ 한 주소 뒤의 여러 서버
 *   ⑥ 아직 점검하지 않은 서버도 남은 서버다  ⑦ 정책이 거절한 계정이 사라진 서버  ⑧ 중앙과 엣지가 맡은 같은 사설 주소  ⑨ 함께 열리는 때가 없는 허용 시간의 안내
 * 가짜 통로만 쓴다(`_pwBox.js` · 데이터 소스 live — 서버에 접속하지 않는다). 절대 시간 단언 없음.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pwBox } from './_pwBox.js';

process.env.AUTH_ENABLED = 'true';
const B = await pwBox('pwappr3124', { source: 'live' });
const { O, R, X, db, C, lin, idr, put, reset, mk, row, st, precheck, plan, wave, op } = B;
const { approvalNeed } = await import('../src/pwrotate/approval.js');
const RT = await import('../src/routes/admin/pwrotate.js');
after(() => { X._setChannelsForTest(null); try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });

const chains = new Map(); { const reg = (m) => (p, ...h) => chains.set(`${m} ${p}`, h); RT.registerPwRotate({ get: reg('get'), post: reg('post'), put: reg('put'), delete: reg('delete') }); }
const preview = async (id, query = {}) => { const res = { code: 200, body: null, status(c) { this.code = c; return this; }, set() { return this; }, json(b) { this.body = b; return this; } }; await chains.get('get /pwrotate/ops/:id/wave-preview').at(-1)({ method: 'GET', params: { id }, query, body: {}, user: { username: 'alice' }, ip: '127.0.0.1' }, res); return res.body; };

const TWO = { twoPerson: true, waves: [5, 25, 100] };   // 법인마다 25% · 적어도 5대까지 승인 없이
const ALL = 't:*';                                       // 등록한 서버를 전부 합친 묶음
const ROOT = { accounts: { linuxLogin: ['root'] } };
const live = (rows) => { rows.forEach((t) => put(t, { acc: { root: C[0] }, log: [] })); return rows; };
/** 한 법인의 VM n 대 — vcenter 를 주면 그 vCenter 의 고유 번호 · 주소를 아는 줄. */
const vms = (corp, n, o = {}) => live(Array.from({ length: n }, (_, i) => lin(`${corp}-${i}`, { key: `vm:${corp}:vm-${i}`, moref: `vm-${i}`, corp, corpName: `법인 ${corp}`, vcenterId: corp, ...(typeof o === 'function' ? o(i) : o) })));
/** 사람이 등록한 물리 서버 n 대(서버 등록부). */
const phys = (tag, n, corp, o = {}) => live(Array.from({ length: n }, (_, i) => lin(`${tag}-${i}`, { key: `bm:${tag}-${i}`, kind: 'bm-linux', channel: 'ssh', port: 22, corp, corpName: `법인 ${corp}`, vcenterId: corp, moref: '', ...(typeof o === 'function' ? o(i) : o) })));
/** 앞 시험이 바꾼 서버를 누계에서 빼고 2인 승인 · 단계 셋으로 시작한다. */
const fresh = async (o = {}) => { await reset({ ...TWO, ...o }); db.run('UPDATE op_targets SET sent_at = NULL'); db.run('DELETE FROM survey'); for (const x of db.all("SELECT id FROM ops WHERE status IN ('idle','running','paused')")) await R.closeOp(x.id); };
const make = (name, all, list = all, o = {}) => mk(name, all, { ...ROOT, scope: { keys: list.map((t) => t.key) }, ...o }).then((x) => x.id);
const ready = async (name, all, list = all, o = {}) => { const id = await make(name, all, list, o); await precheck(id); await plan(id); return id; };
/** VM 줄의 접속처 — 어느 vCenter 에서 왔는가만 안다. */
const SEAT = (vcUuid, vcAddr) => ({ host: '', vcUuid, vcAddr, vmUuid: '', spot: '' });
const refOf = (id, t) => JSON.parse(row(id, t).ref);
/** 이 회차에서 준 서버들을 지금 시작하면 — 묶음마다 [묶음, 이미 센 수, 더하는 수, 상한, 분모]. 묻지 않으면 빈 목록. */
const ask = async (id, list) => approvalNeed(db, await op(id), { rows: list.map((t) => row(id, t)), isLast: false, resume: false }).share.map((s) => [s.corp, s.sent, s.adding, s.limit, s.total]);
/** 승인을 물을 때까지 단계를 잇는다 — [단계, 대수, 물은 까닭 또는 ''] 의 목록. */
const walk = async (id, max = 6) => {
  const out = []; for (let i = 0; i < max; i += 1) {
    const pv = await R.previewWave(id); if (!pv.rows.length) break; const r = await R.startWave(id, { by: 'alice' });
    if (r.needApproval) { out.push([pv.wave, pv.rows.length, r.why]); await R.cancelApproval(id, { by: 'alice' }); break; } await r.done; out.push([pv.wave, pv.rows.length, '']);
  } return out;
};
const send = (id, list) => list.forEach((t) => db.run('UPDATE op_targets SET sent_at = ? WHERE op_id = ? AND key = ?', Date.now(), id, t.key));

/* ═══ ① 분모는 물을 때마다 센다 ═══ */

test('① 법인마다 회차를 먼저 만들어 두고 차례로 시작해도 단계대로면 마지막 단계에서만 승인을 묻는다 — 뒤 회차의 분모에 다른 회차의 점검이 든다', async () => {
  await fresh(); const list = [0, 1, 2].map((k) => phys(`a1-${k}`, 40, `a1c${k}`)); const all = list.flat(); const ids = [];
  for (const l of list) ids.push(await make('나란히', all, l));   // 셋을 모두 만든 뒤에 점검한다
  assert.deepEqual(await ask(ids[0], list[0].slice(0, 6)), [['t:=a1c0', 0, 6, 5, 0]], '점검하기 전에는 분모가 없다 — 시험 상한까지다');
  for (const id of ids) { await precheck(id); await plan(id); }
  for (const id of ids) assert.deepEqual(await walk(id), [[0, 5, ''], [2, 5, ''], [3, 30, 'last']]);
  assert.deepEqual(await ask(ids[2], list[2].slice(10, 21)), [['t:=a1c2', 10, 11, 10, 40]], '적힌 법인마다의 상한은 그대로다');
  // 전부 합친 분모 = 이 회차의 40대 + 다른 두 회차에서 로그인된 80대(만들 때의 0대가 아니다)
  const mix = list[2].slice(10, 20).map((t, i) => ({ ...row(ids[2], t), corp: `a1x${i}` })); const n = approvalNeed(db, await op(ids[2]), { rows: mix, isLast: false, resume: false });
  assert.deepEqual(n.share.map((s) => [s.corp, s.sent, s.adding, s.limit, s.total]), [[ALL, 30, 10, 30, 120]]);
  assert.equal(JSON.stringify(await op(ids[0])).includes(list[1][0].key), false, '다른 줄의 번호 목록은 저장소 밖으로 나가지 않는다'); assert.equal(JSON.stringify(await O.opView(ids[0])).includes(list[1][0].key), false);
});

test('① 분모에 드는 것은 회차를 만들 때 목록에 있던 줄 가운데 점검에서 로그인된 것뿐이다 — 통로 없는 줄 · 거부된 줄 · 그 법인의 VM 을 등록한 줄 · 이 회차의 줄(두 번 세지 않음)은 빠지고, 앞 판의 회차는 이 회차의 것만 센다', async () => {
  await fresh(); const p = phys('a2', 30, 'a2c'); const own = vms('a2c', 3, (i) => ({ ip: `10.77.2.${i + 1}` })); const reg = phys('a2own', 3, 'a2c', (i) => ({ ip: `10.77.2.${i + 1}` })); const shut = phys('a2shut', 4, 'a2c', { channel: 'none', noChannel: 'no-channel' }); const all = [...p, ...own, ...reg, ...shut];
  p.slice(26).forEach((t) => { B.servers.get(t.ip).acc.root = 'Nobody-Knows-1!'; });
  const id = await ready('본 회차', all, p.slice(0, 10)); const typed = JSON.parse(db.get('SELECT typed FROM ops WHERE id = ?', id).typed); assert.deepEqual(typed, { a2c: p.slice(10).map((t) => t.key) }, '이 회차의 줄 · 통로 없는 줄 · VM 을 등록한 줄은 적지 않는다');
  const six = p.slice(0, 6); assert.deepEqual(await ask(id, six), [['t:=a2c', 0, 6, 5, 10]]);
  await R.closeOp(await ready('다른 회차', all, [...p.slice(10), ...reg])); assert.deepEqual(await ask(id, p.slice(0, 7)), []); assert.deepEqual(await ask(id, p.slice(0, 8)), [['t:=a2c', 0, 8, 7, 26]], '30대 가운데 거부된 넷을 뺀 26대의 25%');
  const later = phys('a2late', 20, 'a2c'); await R.closeOp(await ready('뒤에 등록', [...all, ...later], later)); assert.deepEqual(await ask(id, p.slice(0, 8)), [['t:=a2c', 0, 8, 7, 26]], '회차를 만든 뒤에 등록한 서버로는 이 회차의 분모가 늘지 않는다');
  db.run('UPDATE ops SET typed = NULL WHERE id = ?', id); assert.deepEqual(await ask(id, six), [['t:=a2c', 0, 6, 5, 10]], '그 칸이 없는 회차(앞 판) — 더 엄격하다');
  await R.closeOp(id); const mixed = await ready('등록한 줄까지', all, [...p.slice(0, 10), ...reg]); assert.deepEqual(await ask(mixed, p.slice(0, 8)), [['t:=a2c', 0, 8, 7, 26]], '이 회차에 든, 그 법인의 VM 을 등록한 줄도 빠진다');
});

/* ═══ ② 전부 합친 상한 ═══ */

test('② 작은 법인과 보통 법인을 한 회차로 바꿔도 25% 단계까지 혼자 시작한다 — 합친 상한은 법인마다 5대까지(있는 만큼)를 더한 것이고, 전체의 40% 를 넘지 못한다', async () => {
  const world = async (tag) => { await fresh(); const all = [...phys(`${tag}1`, 4, 'b1c'), ...phys(`${tag}2`, 40, 'b2c')]; return [all, await ready('섞인 크기', all)]; };
  const [, id] = await world('ba');
  assert.deepEqual(await walk(id), [[0, 5, ''], [2, 8, ''], [3, 31, 'last']]);
  // 4 + 10 = 14대까지(4대 법인을 5대로 치지 않는다 · 40% 는 18대다)
  const [all, id2] = await world('bb'); const spread = (n) => approvalNeed(db, O_(id2), { rows: all.slice(0, n).map((t, i) => ({ ...row(id2, t), corp: `이름${i}` })), isLast: false, resume: false }).share.map((s) => [s.corp, s.adding, s.limit, s.total]);
  assert.deepEqual([spread(14), spread(15)], [[], [[ALL, 15, 14, 44]]]);
  // 이름을 잘게 나눠 적어도 40% 까지다(법인 넷에 10대씩 — 5 × 4 = 20 이 아니라 16)
  await fresh(); const c = [0, 1, 2, 3].flatMap((k) => phys(`b3-${k}`, 10, `b3c${k}`)); const id3 = await ready('넷으로', c); const each = (n) => approvalNeed(db, O_(id3), { rows: [0, 1, 2, 3].flatMap((k) => c.slice(k * 10, k * 10 + n)).map((t) => row(id3, t)), isLast: false, resume: false }).share.map((s) => [s.corp, s.adding, s.limit, s.total]);
  assert.deepEqual([each(4), each(5)], [[], [[ALL, 20, 16, 40]]]);
  // iDRAC 도 같다
  await fresh(); const dev = [['b4c', 4], ['b5c', 40]].flatMap(([corp, n]) => Array.from({ length: n }, (_, i) => { const t = idr(`${corp}-${i}`, 'root', { corp, corpName: corp, vcenterId: corp }); put(t, { acc: { root: C[0] }, log: [] }); return t; }));
  const o = await O.createOp({ campaign: 'iDRAC 섞인 크기', kind: 'idrac', method: 'random', candidates: C, pilotCount: 5 }, { by: 'alice', _targets: { rows: dev } }); await precheck(o.id); await plan(o.id); assert.deepEqual(await walk(o.id), [[0, 5, ''], [2, 8, ''], [3, 31, 'last']]);
});
/** 회차 한 줄(설정을 푼 것) — 순수 판정에 준다. */
function O_(id) { const r = db.get('SELECT * FROM ops WHERE id = ?', id); return { ...r, cfg: { ...JSON.parse(r.cfg), settings: { ...JSON.parse(r.cfg).settings, twoPerson: true, unapprovedPct: 25 } } }; }

/* ═══ ③ 다시 등록한 vCenter ═══ */

test('③ 법인의 VM 을 서버 등록부에 넣은 줄로 바꿔도, 그 vCenter 를 다시 등록한 뒤의 회차가 앞에서 승인 없이 바꾼 서버를 이어 센다 — 고유 번호나 접속 주소로 · VM 줄과 등록한 줄이 섞여도', async () => {
  const seatA = SEAT('aaaa-1', 'vc-a.corp.local:443');
  /** 한 vCenter 의 VM 40대와, 그 VM 을 같은 법인으로 등록한 줄 40대(주소가 같다). */
  const world = (corp, seat, net) => { const v = vms(corp, 40, (i) => ({ ip: `10.${net}.0.${i + 1}`, reg: `vm:${corp}:vm-${i}`, was: [], seat })); return { v, b: phys(`${corp}-reg`, 40, corp, (i) => ({ ip: `10.${net}.0.${i + 1}`, twin: { key: v[i].key, name: v[i].name } })) }; };
  let nth = 0;
  const one = async (first, second, seatB, again) => {
    await fresh(); nth += 1; const corp = `c1b${nth}`; const A = world('c1a', seatA, 81); const [f, n] = [first === 'reg' ? A.b : A.v, second]; const idA = await ready('앞 등록', [...A.v, ...A.b], f.slice(0, 10)); assert.equal(refOf(idA, f[0]).own, first === 'reg' ? 1 : undefined);
    send(idA, f.slice(0, 10)); await R.closeOp(idA);
    const Z = world(corp, seatB, 82); const g = n === 'reg' ? Z.b : Z.v; const idB = await ready('뒤 등록', [...Z.v, ...Z.b], g.slice(10, 20)); assert.deepEqual(await ask(idB, g.slice(10, 11)), again ? [[corp, 10, 1, 10, 40]] : [], `${first} → ${n}`);
  };
  for (const [first, second] of [['reg', 'reg'], ['reg', 'vm'], ['vm', 'reg'], ['vm', 'vm']]) await one(first, second, SEAT('AAAA-1', 'new-name.corp.local:443'), true);
  await one('reg', 'reg', SEAT('', 'VC-A.corp.local:443'), true);          // 고유 번호를 모르면 접속 주소로
  await one('reg', 'reg', SEAT('bbbb-2', 'vc-b.corp.local:443'), false);       // 다른 vCenter
});

test('③ 다른 법인으로 적은 등록 줄도 그 VM 의 vCenter 로 이어 센다 — 다시 등록한 뒤의 법인 번호로도 · 등록한 서버의 묶음에는 vCenter 를 섞지 않는다', async () => {
  const seat = SEAT('cccc-3', 'vc-c.corp.local:443'); const made = (corp) => vms(corp, 16, (i) => ({ ip: `10.83.0.${i + 1}`, reg: `vm:${corp}:vm-${i}`, was: [], seat }));
  await fresh(); let v = made('c2a'); let x = phys('c2x', 5, 'c2other', (i) => ({ ip: `10.83.0.${i + 1}` })); const idA = await ready('다른 이름으로', [...v, ...x], x);
  assert.deepEqual([refOf(idA, x[0]).same, refOf(idA, x[0]).own], [[['c2a', '법인 c2a', 'cccc-3', 'vc-c.corp.local:443']], undefined]); send(idA, x); await R.closeOp(idA);
  const w = made('c2b'); const idB = await ready('다시 등록', w, w.slice(6, 9)); assert.deepEqual(await ask(idB, w.slice(6, 7)), [['c2b', 5, 1, 5, 16]]);
  // 그 법인의 등록 줄이 목록에서 먼저 나와도 VM 줄에서 vCenter 를 읽는다
  await fresh(); v = made('c2a'); x = phys('c2x', 1, 'c2other', { ip: '10.83.0.1' }); const y = phys('c2y', 1, 'c2a', { ip: '10.83.0.1', channel: 'none', noChannel: 'duplicate-address' }); assert.deepEqual(refOf(await make('차례', [...y, ...x, ...v], x), x[0]).same, [['c2a', '법인 c2a', 'cccc-3', 'vc-c.corp.local:443']]);
  // VM 만 보낸 것은 등록한 서버의 묶음에 들지 않는다
  await fresh(); v = made('c2a'); x = phys('c2x', 5, 'c2other', (i) => ({ ip: `10.83.0.${i + 1}` })); const idV = await ready('VM 만', [...v, ...x], v.slice(6, 11)); send(idV, v.slice(6, 11)); await R.closeOp(idV); const q = phys('c2q', 5, 'c2a'); const idQ = await ready('등록 줄만', [...v, ...q], q); assert.deepEqual(await ask(idQ, q), []);
});

/* ═══ ④ 법인 이름 ═══ */

test('④ 법인 이름이 객체의 기본 속성 이름이어도(constructor · __proto__ …) 상한이 선다 — vCenter 에서 온 서버도 · 등록한 서버도 · 화면의 법인별 대수도', async () => {
  for (const [i, name] of ['constructor', '__proto__', 'toString', 'valueOf'].entries()) {
    await fresh(); const v = vms(name, 40, (k) => ({ key: `vm:d${i}:vm-${k}` })); const id = await ready(`이름 ${i}`, v); assert.deepEqual([await ask(id, v.slice(0, 10)), await ask(id, v.slice(0, 11))], [[], [[name, 0, 11, 10, 40]]], name);
    const pv = await preview(id); assert.deepEqual([pv.count, Object.entries(pv.byCorp), pv.needApproval], [5, [[name, 5]], false]); await R.closeOp(id);
    const p = phys(`d${i}`, 40, name); const id2 = await ready(`등록 ${i}`, p, p.slice(0, 20)); assert.deepEqual([JSON.parse(db.get('SELECT typed FROM ops WHERE id = ?', id2).typed)[name].length, await ask(id2, p.slice(0, 5)), await ask(id2, p.slice(0, 6))], [20, [], [[`t:=${name}`, 0, 6, 5, 20]]], name);
    assert.deepEqual(await walk(id2), [[0, 5, ''], [3, 15, 'last']]);
  }
});

/* ═══ ⑤ 한 주소 뒤의 여러 서버 ═══ */

test('⑤ 한 VM 의 주소 뒤에 포트로 나뉜 물리 서버들은 그 VM 한 대로도, 그 법인 VM 의 몫으로도 세지 않는다 — 등록한 서버로 세어 상한이 선다', async () => {
  const jump = (o = {}) => { const v = vms('e1', 400, (i) => ({ ip: `10.84.${i >> 7}.${(i & 127) + 1}` })); return { v, p: phys('e1p', 60, 'e1', (i) => ({ ip: '10.84.0.1', port: 2200 + i, ...(typeof o === 'function' ? o(i) : o) })) }; };
  await fresh(); const { v, p } = jump(); const id = await ready('점프 서버 뒤', [...v, ...p], p); assert.deepEqual([refOf(id, p[0]).same, refOf(id, p[0]).own], [[['e1', '법인 e1', '', '']], undefined]);
  assert.deepEqual([await ask(id, p.slice(0, 15)), await ask(id, p.slice(0, 16))], [[], [['t:=e1', 0, 16, 15, 60]]], '등록한 60대의 25%'); send(id, p.slice(0, 5));
  const idV = await ready('그 법인의 VM', [...v, ...p], v.slice(100, 200)); assert.deepEqual([await ask(idV, v.slice(100, 195)), await ask(idV, v.slice(100, 196))], [[], [['e1', 5, 96, 100, 400]]], '그 VM 의 법인에도 센다(실은 그 VM 일 수 있다)');
  // 기본 포트로 한 줄만 등록했으면 그 VM 을 등록한 것이다 — 그 VM 한 대로 센다
  const own = async (rows, k = 0) => { await fresh(); const o = await make('판정', [...vms('e1', 3, (i) => ({ ip: `10.84.0.${i + 1}` })), ...rows], rows); return refOf(o, rows[k]).own; };
  assert.equal(await own(phys('e2', 1, 'e1', { ip: '10.84.0.1' })), 1); assert.equal(await own(phys('e2', 1, 'e1', { ip: '10.84.0.1', port: 0 })), 1, '포트를 적지 않은 줄은 22 다'); assert.equal(await own(phys('e2', 1, 'e1', { ip: '10.84.0.1', port: 2222 })), undefined);
  assert.equal(await own(phys('e2', 2, 'e1', (i) => ({ ip: '10.84.0.1', port: i ? 2222 : 22 }))), undefined, '같은 주소의 등록 줄이 더 있다'); assert.equal(await own([...phys('e2', 1, 'e1', { ip: '10.84.0.1' }), ...phys('e3', 1, 'e1', { ip: '10.84.0.1', channel: 'none', noChannel: 'duplicate-address' })]), 1, '겹쳐서 뺀 줄은 서버가 더 있다는 뜻이 아니다');
  assert.equal(await own(phys('e2', 1, 'e1', { ip: '10.84.0.1', kind: 'bm-windows', family: 'windows', channel: 'winrm', port: 5986 })), 1, 'Windows 의 포트는 설정의 것이라 줄마다 다르지 않다'); assert.equal(await own([...phys('e2', 1, 'e1', { ip: '10.84.0.1' }), ...phys('e3', 1, 'other', { ip: '10.84.0.1', port: 2222 })]), undefined);
});

/* ═══ ⑥ 남은 서버 ═══ */

test('⑥ 몇 대만 먼저 점검해 시작해도 ‘남은 서버를 모두 바꾸는 시작’ 이 아니다 — 아직 점검하지 않은 서버도 남은 서버이고 단계의 분모다. 점검에서 걸린 서버는 아니다', async () => {
  await fresh(); const v = vms('f1', 40); const id = await make('나눠 점검', v); const some = async (list) => { const off = v.filter((t) => !list.includes(t)); db.run(`UPDATE op_targets SET state = 'skipped' WHERE op_id = ? AND state = 'pending' AND key IN (${off.map(() => '?').join(',')})`, id, ...off.map((t) => t.key)); await precheck(id); db.run("UPDATE op_targets SET state = 'pending' WHERE op_id = ? AND state = 'skipped'", id); await plan(id); };
  await some(v.slice(0, 3)); let pv = await R.previewWave(id); assert.deepEqual([pv.wave, pv.rows.length, pv.isLast], [0, 3, false]); assert.deepEqual((await O.opView(id)).corps[0].stage, { started: -1, next: 0, assigned: 0, denom: 40, left: 3 });
  assert.equal((await wave(id)).needApproval, undefined);
  // 열 대를 더 점검했다 — 단계의 분모는 점검한 13대가 아니라 40대다(5% 2대는 이미 넣었고, 25% 단계의 남은 7대)
  await some(v.slice(3, 13)); pv = await R.previewWave(id); assert.deepEqual([pv.wave, pv.rows.length, pv.isLast], [2, 7, false]);
  // 나머지까지 점검한다 — 25% 단계의 남은 7대, 그다음이 전체다. 점검에서 걸린 세 대는 남은 서버가 아니다
  v.slice(37).forEach((t) => { B.servers.get(t.ip).acc.root = 'Nobody-Knows-1!'; }); await precheck(id); await plan(id); assert.deepEqual((await O.opView(id)).corps[0].stage, { started: 0, next: 2, assigned: 3, denom: 37, left: 34 });
  assert.deepEqual(await walk(id), [[2, 7, ''], [3, 27, 'last']]);
  // 남은 서버가 모두 점검에서 걸렸으면 지금 넣는 것이 전부다
  await fresh(); const w = vms('f2', 8); w.slice(3).forEach((t) => { B.servers.get(t.ip).acc.root = 'Nobody-Knows-1!'; }); const id2 = await ready('걸린 서버', w); pv = await R.previewWave(id2); assert.deepEqual([pv.wave, pv.rows.length, pv.isLast], [0, 3, true]);
  // 점검을 통과한 서버가 하나도 없는 법인은 단계를 말하지 않는다(화면의 법인별 단계)
  await fresh(); const id3 = await make('점검 전', vms('f3', 6)); assert.deepEqual((await O.opView(id3)).corps[0].stage, null); assert.deepEqual((await O.opView(id3)).stages, { min: -1, max: -1, nextMin: null, nextMax: null, mixed: false, piloted: 0 });
});

test('⑥ 점검부터 다시 하기로 돌린 서버 · 새 값이 아직 없는 서버도 남은 서버다', async () => {
  await fresh({ waves: [60, 100] }); const v = vms('f4', 6); const id = await ready('다시 점검', v, v, { pilotCount: 1 }); assert.deepEqual(await walk(id, 1), [[0, 1, '']]);
  const left = v.slice(1); db.run('UPDATE op_targets SET pre_state = NULL, pre_at = NULL WHERE op_id = ? AND key = ?', id, left[0].key); db.run('UPDATE ledger SET plan = NULL, plan_op = NULL WHERE key = ?', left[1].key);
  const caught = (t) => db.run("UPDATE op_targets SET pre_state = 'mismatch' WHERE op_id = ? AND key = ?", id, t.key); caught(left[2]); caught(left[3]);   // 점검에서 걸렸다 — 넣을 수 있는 서버는 하나(left[4]) 남았다
  const seen = async () => { const p = await R.previewWave(id); return [p.wave, p.rows.length, p.isLast]; }; assert.deepEqual(await seen(), [1, 1, false], '두 대가 남았다');
  caught(left[0]); assert.deepEqual(await seen(), [1, 1, false], '새 값이 없는 한 대가 남았다'); caught(left[1]); assert.deepEqual(await seen(), [1, 1, true]);
  // 단계에 넣었다가 멈춘 뒤의 점검에서 걸린 서버도 남은 서버가 아니다 · 점검부터 다시인 서버는 단계에 넣어 둔 것이어도 남은 서버다
  db.run('UPDATE op_targets SET wave = 1 WHERE op_id = ? AND key IN (?, ?)', id, left[2].key, left[3].key); assert.deepEqual(await seen(), [1, 1, true]); db.run('UPDATE op_targets SET pre_state = NULL WHERE op_id = ? AND key = ?', id, left[3].key); assert.deepEqual(await seen(), [1, 1, false]);
});

/* ═══ ⑦ 다시 대기로 ═══ */

test('⑦ 정책이 거절했던 추가 계정이 사라지거나 디렉터리 계정이 되면, 다시 대기로가 점검부터 다시 하게 돌려 끝난다 — 새 값만 되풀이해 만들지 않는다', async () => {
  for (const how of ['gone', 'dir']) {
    await reset(); const t = lin(`g-${how}`); const sv = put(t, { acc: { root: C[0], admin: C[0], app: C[0] }, log: [], noDirect: ['root'], probe: { escalation: 'sudo-nopasswd' }, change: (p) => (p.account === 'app' ? 'policy' : 'ok') });
    const o = await mk(`정책 ${how}`, [t], { accounts: { linuxLogin: ['admin'], root: true, loginSelf: false, extra: ['app'] } }); await precheck(o.id); await plan(o.id); await wave(o.id); assert.deepEqual(st(o.id, t), ['failed', 'policy-reject']);
    if (how === 'gone') delete sv.acc.app; else sv.dir = ['app'];
    // 첫 번째는 거절된 값만 새로 만들어 다시 넣는다 — 바꿀 계정이 없어 멈춘다
    assert.deepEqual(await R.retryTargets(o.id, [t.key]), { reset: 1, skipped: 0, renew: 1, held: 0 }); assert.equal(row(o.id, t).pre_state, 'pending', '새 값이 모자란 서버는 점검을 다시 하지 않는다');
    await plan(o.id); await wave(o.id, { ackAttention: true }); assert.deepEqual(st(o.id, t), ['failed', 'plan-missing'], how);
    // 두 번째는 점검부터 — 그 계정이 빠지고 회차에서 끝난다
    assert.deepEqual(await R.retryTargets(o.id, [t.key]), { reset: 1, skipped: 0, renew: 1, held: 0, recheck: 1 }); assert.deepEqual([row(o.id, t).pre_state, row(o.id, t).pre_at], [null, null], how);
    await precheck(o.id); await plan(o.id); assert.equal(st(o.id, t)[0], 'skipped', how);
  }
});

/* ═══ ⑧ 중앙과 엣지의 같은 주소 ═══ */

test('⑧ 중앙이 실행하는 물리 서버와 엣지가 맡은 다른 법인의 VM 이 주소만 같고, 적힌 법인의 vCenter 가 그 대역을 쓰면 다른 서버다 — 그 법인의 허용 시간 · 승인 누계에 들지 않는다. 그 근거가 없거나 이름이 같으면 같은 서버로 본다', async () => {
  const at = '10.85.0.5'; const near = (ip, o = {}) => vms('h-kr', 1, { ip, ...o });
  const same = async (p, v, home = near('10.85.0.99')) => { await fresh(); const [t] = phys('h1', 1, 'h-kr', { ip: at, ...p }); const o = await make('겹친 주소', [...vms('h-pl', 1, { ip: at, exec: 'edge:pl', ...v }), ...home, t], [t]); return (refOf(o, t).same || []).map(([c]) => c); };
  assert.deepEqual(await same({}, {}), [], '중앙 ↔ 엣지 · 본사의 vCenter 에 같은 대역의 서버가 있다');
  // 적힌 법인이 그 대역을 쓴다는 근거는 vCenter 의 목록뿐이다 — 사람이 적은 줄 · 다른 대역 · 주소를 모르는 VM 은 근거가 아니다(그 법인의 VM 을 다른 법인으로 적어 허용 시간을 피하지 못하게)
  assert.deepEqual(await same({}, {}, []), ['h-pl']); assert.deepEqual(await same({}, {}, phys('h2', 1, 'h-kr', { ip: '10.85.0.98' })), ['h-pl']); assert.deepEqual(await same({}, {}, near('10.85.1.99')), ['h-pl']); assert.deepEqual(await same({}, {}, near('')), ['h-pl']);
  assert.deepEqual(await same({ corp: '', corpName: '', vcenterId: '' }, {}), ['h-pl'], '법인을 적지 않은 줄'); assert.deepEqual(await same({ ip: 'host-a.corp.local' }, { ip: 'HOST-A.corp.local' }, near('host-b.corp.local')), ['h-pl'], '이름으로 등록한 주소에는 대역이 없다');
  assert.deepEqual(await same({ name: 'web01' }, { name: 'WEB01.pl.example' }), ['h-pl'], '이름의 첫 마디가 같다'); assert.deepEqual(await same({ hostName: 'web01' }, { name: 'x', hostName: 'web01.pl.example' }), ['h-pl']);
  assert.deepEqual(await same({ corp: 'h-pl', corpName: '폴란드' }, {}), ['h-pl'], '적힌 법인이 같다'); assert.deepEqual(await same({}, { exec: 'local' }), ['h-pl'], '둘 다 중앙이 실행한다');
  assert.deepEqual(await same({ exec: 'edge:PL' }, {}), ['h-pl'], '같은 엣지'); assert.deepEqual(await same({ exec: 'edge:kr', name: 'web01' }, { name: 'web01' }), [], '서로 다른 엣지는 이름이 같아도 다른 서버다'); for (const exec of ['none', 'conflict', 'unverified']) assert.deepEqual([await same({}, { exec }), await same({ exec }, {})], [['h-pl'], ['h-pl']], '어디서 실행할지 모르면 같은 서버로 본다');
  // 엣지가 맡은 등록 줄과 중앙이 수집하는 본사의 VM — 거꾸로도 같다
  assert.deepEqual([await same({ exec: 'edge:kr' }, { exec: 'local' }), await same({ exec: 'edge:kr' }, { exec: 'local' }, [])], [[], ['h-pl']]);
});

/* ═══ ⑨ 함께 열리는 때가 없는 허용 시간 ═══ */

test('⑨ 허용 시간이 함께 열리는 때가 없을 때 무엇을 하면 풀리는지 사실대로 말한다 — 회차만 새로 만들면 되는가 · 설정을 고친 뒤 새로 만들어야 하는가', async () => {
  const at = (h) => { const d = new Date(Date.now() + h * 3_600_000); return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`; }; const win = (a, b, tzByCorp = {}) => ({ enabled: true, start: at(a), end: at(b), tz: 'UTC', tzByCorp });
  const live2 = (window) => B.St.saveSettings({ ...B.St.loadSettings(), window }); const why = async (id) => { try { await R.startWave(id, { by: 'alice' }); return ''; } catch (e) { assert.equal(e.code, 'outside-window'); return e.message; } };
  const out = async (id) => { const { n, all, never, neverNow, neverThen } = (await preview(id)).outside; return [n, all, never, neverNow, neverThen]; };
  // 만든 뒤 설정의 창을 겹치지 않게 옮겼다 — 새로 만들면 지금 설정의 창만 지키면 된다
  await fresh({ twoPerson: false, waves: [100], window: win(-2, 2) }); const v = vms('i1', 2); const id = await ready('옮긴 창', v); await live2(win(6, 8)); assert.deepEqual(await out(id), [2, true, true, undefined, undefined]); assert.match(await why(id), /함께 열리는 때가 없습니다.*되돌리거나, 회차를 닫고 새로 만드세요$/); await R.closeOp(id);
  await live2(win(-1, 1)); const id2 = await ready('새로 만든 회차', v); const w = await wave(id2); assert.deepEqual([w.started, w.outside], [2, 0]);
  // 주소가 같은 다른 법인과 창이 겹치지 않는다(시차 12시간) — 설정을 고치지 않으면 새로 만들어도 그대로다
  await fresh({ twoPerson: false, waves: [100], window: win(-2, 2, { 'i-far': 'Etc/GMT-12' }) }); const far = vms('i-far', 1, { ip: '10.86.0.5' }); const p = phys('i2', 1, 'i-kr', { ip: '10.86.0.5' }); const all = [...far, ...p]; let id3 = await ready('겹친 주소', all, p);
  assert.deepEqual(await out(id3), [1, true, true, true, undefined]); assert.match(await why(id3), /함께 열리는 때가 없습니다\(직접 등록한 서버는 주소가 같은 목록 서버의 법인도 허용 시간이어야 합니다\) — 설정의 허용 시간을 고친 뒤 회차를 새로 만드세요$/);
  await live2({ ...win(-2, 2, { 'i-far': 'Etc/GMT-12' }), enabled: false }); assert.deepEqual(await out(id3), [1, true, true, undefined, true], '설정을 고쳤으면 이제 새로 만들기만 하면 된다'); assert.equal(await why(id3), '회차를 만들 때의 허용 시간으로는 이 서버들에 함께 열리는 때가 없습니다 — 이 회차로는 바꿀 수 없습니다. 회차를 닫고 새로 만드세요', '되돌리면 처음의 막힌 상태다 — 되돌리라고 하지 않는다'); await R.closeOp(id3); id3 = await ready('고친 뒤', all, p); assert.equal((await preview(id3)).outside, null); await wave(id3); assert.equal(st(id3, p[0])[0], 'changed');
  // 기다리면 열리는 서버가 하나라도 섞여 있으면 '열리는 때가 없다' 고 하지 않는다 — 두 갈래의 안내도 싣지 않는다
  await fresh({ twoPerson: false, waves: [100], window: win(-2, 2, { 'i-far': 'Etc/GMT-12', 'i-6': 'Etc/GMT-6' }) }); const far2 = vms('i-far', 1, { ip: '10.86.0.6' }); const p2 = phys('i3', 1, 'i-kr', { ip: '10.86.0.6' }); const wait = vms('i-6', 1); const id4 = await ready('섞인 창', [...far2, ...p2, ...wait], [...p2, ...wait]);
  assert.deepEqual(await out(id4), [2, true, false, undefined, undefined]);
});
