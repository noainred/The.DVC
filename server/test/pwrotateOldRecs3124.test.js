import './_isolateConfig.js';
/**
 * pwrotateOldRecs3124.test.js — v3.141: **앞 판이 적은 자료는 어느 서버의 것인가**(`oldRecs.js`)와 그 뒤의 뜻.
 *   앞 판은 원장의 열쇠로 등록 번호만 썼다 — 줄의 주소를 다른 서버로 고친 적이 있으면 한 번호 아래에 두 서버의 값이 섞여 있다. 어느 서버의 것인지는 원장의 주소 칸이 아니라 **그 값을 만든 회차의 대상 줄**이 안다.
 *   다른 서버의 것으로 보이는 값에는 표지(`other-server`)만 달고, 포탈은 그 값을 스스로 꺼내 쓰지 않는다. 위임 vCenter 의 목록에는 받은 때의 등록 주소가 붙는다.
 * 앞 판의 자료는 표에 직접 적는다(그 판이 쓰던 칸만). 서버는 가짜다(접속하지 않는다). 절대 시간 단언 없음.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { pwBox } from './_pwBox.js';
import { openRawDb } from './_rawDb.js';

const B = await pwBox('pwold3124', { source: 'live' });
const { L, O, R, V, X, db, C, lin, reset, mk, st, pre, led, val, precheck, plan, wave, verify } = B;
const T = await import('../src/pwrotate/targets.js');
const Rec = await import('../src/pwrotate/records.js');
const Old = await import('../src/pwrotate/oldRecs.js');
const Off = await import('../src/pwrotate/offsite.js');
const Reg = await import('../src/bmstor/registry.js');
const Inv = await import('../src/central/inventory.js');
const { store } = await import('../src/store.js');
const { sealAlways, openStrict } = await import('../src/pwrotate/vault.js');
const emptySnap = store.snapshot;
after(() => { X._setChannelsForTest(null); store.snapshot = emptySnap; try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });

/* ── 준비 ─────────────────────────────────────────────────────────────── */

const TABLES = db.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != 'meta'").map((r) => r.name);
const vcs = (...list) => fs.writeFileSync(path.join(B.tmp, 'vcenters.json'), JSON.stringify({ vcenters: list.map(([id, host, o]) => ({ id, name: id, host, collectMode: 'direct', ...o })) }));
const HOME = 'https://10.1.0.1';
const snap = (list, o = {}) => {
  const next = { ...emptySnap, source: 'live', initial: false, generatedAt: new Date().toISOString(), hosts: [], vcenters: list.map((v) => ({ id: v.id, status: 'connected', ...(v.uuid ? { instanceUuid: v.uuid } : {}) })),
    vms: list.flatMap((v) => (v.vms || []).map(([moref, name, ip, iu]) => ({ guestOS: 'Rocky Linux 9 (64-bit)', powerState: 'POWERED_ON', toolsStatus: 'RUNNING', template: false, id: `${v.id}:${moref}`, vcenterId: v.id, name, ipAddress: ip, ...(iu ? { instanceUuid: iu } : {}) }))), ...o };
  Object.defineProperty(next, 'collectedFrom', { value: new Map(list.filter((v) => v.from).map((v) => [v.id, v.from])) });
  store.snapshot = next;
};
/** 처음으로. real = 실행 위치를 실제 규칙(`targets.execNow`)으로 정한다 — 등록부에 없는 가짜 줄로 도는 시험은 끈다. */
async function fresh(settings = {}, real = true) {
  for (const t of TABLES) db.run(`DELETE FROM ${t}`);
  for (const b of Reg.listBmServers()) Reg.removeBmServer(b.id);
  await reset(settings); if (real) R._setExecNowForTest(); vcs(['vc1', HOME]); snap([{ id: 'vc1', uuid: 'U-1' }]);
}
const srv = (ip, acc, o = {}) => { const sv = { acc, log: [], ...o }; B.servers.set(ip, sv); return sv; };

/* 앞 판의 자료 — 회차 · 대상 줄 · 원장 · 이력을 그 판이 쓰던 칸만으로 적는다. 주소 A · Z 는 서로 다른 서버다. */
const A = { host: '10.7.0.1', name: 'srv-a' }; const Z = { host: '10.7.0.2', name: 'srv-z' };
let clock = 1000;
/** 회차 하나와 그 줄. at = 서버(A · Z) 또는 칸들. o: { status, filled(기본 비어 있음 = 앞 판), state, corp, exec } */
function op(id, key, at, o = {}) {
  clock += 10;
  if (!db.get('SELECT 1 AS x FROM ops WHERE id = ?', id)) db.run("INSERT INTO ops (id, campaign, kind, scope, status, phase, wave, cfg, created_at, updated_at, filled) VALUES (?, ?, 'os', 'fleet', ?, 'wave', 0, ?, ?, ?, ?)", id, id, o.status || 'done', JSON.stringify({ settings: {} }), clock, clock, o.filled ?? null);
  const ref = o.ref !== undefined ? o.ref : JSON.stringify({ host: at.host, port: at.port ?? 22, family: at.family || 'linux', hostName: at.name });
  db.run('INSERT INTO op_targets (op_id, key, seq, corp, exec, kind, channel, name, ip, ref, state, wave) VALUES (?,?,0,?,?,?,?,?,?,?,?,0)', id, key, at.corp ?? 'vc1', at.exec ?? 'local', at.kind || 'bm-linux', 'ssh', at.name, String(at.host || '').slice(0, 64), ref, o.state || 'changed');
}
/** 원장 한 줄. cur · plan = 값의 이름(글자). o: { account, ip(원장의 주소 칸), phase, planOp, at(검증 시각 — null 이면 검증된 적 없음) } */
function ledger(key, cur, o = {}) {
  const v = (x) => (x ? sealAlways(x) : null);
  db.run('INSERT INTO ledger (key, account, name, ip, corp, kind, cur, plan, plan_op, phase, verified_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)', key, o.account || 'root', o.name || 'x', o.ip || '', o.corp || 'vc1', o.kind || 'bm-linux', v(cur), v(o.plan), o.planOp || null, o.phase || (o.plan ? 'planned' : 'verified'), o.at === undefined ? 1 : o.at, 1);
}
const hist = (key, event, opId, o = {}) => { clock += 1; db.run('INSERT INTO ledger_hist (ts, key, account, op_id, event, value) VALUES (?,?,?,?,?,?)', o.ts || clock, key, o.account || 'root', opId, event, o.value ? sealAlways(o.value) : null); };
const rec = (key) => Rec.recordOf(db, key);
const marks = (key) => Object.fromEntries(db.all("SELECT account, COALESCE(why, 'reject') AS why FROM ledger_stale WHERE key = ? ORDER BY account", key).map((r) => [r.account, r.why]));
const row = (key, account = 'root') => db.get('SELECT * FROM ledger WHERE key = ? AND account = ?', key, account);
const events = (key) => db.all('SELECT account, event FROM ledger_hist WHERE key = ? ORDER BY id', key).map((h) => `${h.account}:${h.event}`);
const filled = () => Object.fromEntries(db.all('SELECT id, filled FROM ops ORDER BY rowid').map((r) => [r.id, r.filled]));
/** 여러 장면을 한 번에 — 장면마다 번호가 다르다. */
const fill = () => Old.fillOldRecs(db);
/** 저장소를 열 때 하는 일 그대로 — 같은 서버의 다른 기록까지 본다(같은 주소를 쓰는 장면들을 섞지 말 것). */
const openAll = async () => { await fill(); await Old.outdateOld(db); };
/** 지금까지의 확정 이력은 이 판이 적은 것이다 — 그때그때 가려 두었으니 다시 보지 않는다(`ledger.commitVerified` 가 확정과 함께 적는 표지). */
const newer = () => db.run("INSERT INTO meta (k, v) SELECT 'verifiedSeen', COALESCE(MAX(id), 0) FROM ledger_hist WHERE true ON CONFLICT(k) DO UPDATE SET v = excluded.v");

/* ═══ 1. 어느 서버의 것인가 ═══ */

test('줄의 주소가 한 번도 바뀌지 않은 번호는 회차 줄의 접속처 그대로다 — 긴 이름도 자르지 않고, 원장에는 손대지 않는다', async () => {
  await fresh(); const long = `${'dc2-erp-batch-worker-0001.linux.servers.seoul-02.kr.corp'}.example-holdings.com`;
  op('o1', 'bm:long', { host: long, name: 'erp-01', port: 2222, corp: 'vc1', exec: 'edge:Edge-A' }); ledger('bm:long', 'Pw-Long-1!', { ip: long.slice(0, 64) }); hist('bm:long', 'verified', 'o1');
  op('o1b', 'x:w', { host: '10.7.1.9', name: 'WIN01', port: 5986, family: 'windows', kind: 'bm-windows' }); ledger('x:w', 'Pw-Win-1!', { ip: '10.9.9.9', account: 'Administrator', kind: 'bm-windows' });
  op('o1c', 'idrac:d1', { host: 'https://10.7.1.8:8443', name: 'idrac-1', port: 0, kind: 'idrac' });
  op('o1d', 'bm:none', A, { state: 'excluded' });
  const was = JSON.stringify(db.all('SELECT * FROM ledger ORDER BY key')); assert.ok(long.length > 64, '전제');
  await fill();
  const r = rec('bm:long'); assert.deepEqual([r.reg, r.host, r.spot, r.corp, r.place, r.name, r.port], ['bm:long', long, `p\n${long}\n2222`, 'vc1', 'edge:edge-a', 'erp-01', 2222]);
  assert.deepEqual([rec('x:w').host, rec('x:w').spot, rec('idrac:d1').host, rec('idrac:d1').spot, rec('bm:none').host], ['10.7.1.9', 'p\n10.7.1.9\n0', '10.7.1.8', 'i\n10.7.1.8\n8443', A.host], '접속처의 꼴은 대상 목록과 같다(Windows 는 포트를 적지 않는다)');
  assert.equal(JSON.stringify(db.all('SELECT * FROM ledger ORDER BY key')), was, '원장은 그대로다'); assert.deepEqual([marks('bm:long'), marks('x:w')], [{}, {}]);
  // 목록이 그 줄을 앞 기록으로 알아본다(64자에서 잘린 주소를 믿던 판은 '다른 서버' 로 보고 앞 비밀번호를 잃었다)
  const seat = T.seatOfReg('bm:long', { host: long, port: 22, family: 'linux' }); assert.equal(Rec.sameServer(rec('bm:long'), { ...seat, corp: 'vc1', place: 'edge:edge-a' }), true);
});

test('한 번호에 두 서버가 섞였으면 하나를 고른다 — 보낸 채 남은 값의 회차 → 열린 회차 → 지금 값을 만든 회차 → 마지막 줄. 원장의 주소 칸은 믿지 않는다', async () => {
  await fresh();
  // ㉮ A 를 바꾸고, 주소를 고쳐 Z 를 바꿨다
  op('a1', 'bm:a', A); ledger('bm:a', 'Pw-Z!', { ip: Z.host }); hist('bm:a', 'verified', 'a1'); op('a2', 'bm:a', Z); hist('bm:a', 'verified', 'a2');
  // ㉯ Z 회차는 새 값을 만들기만 했다 — 앞 판은 그때 원장의 주소 칸을 Z 로 덮었고, 값은 A 의 것 그대로다
  op('b1', 'bm:b', A); ledger('bm:b', 'Pw-A!', { ip: Z.host, name: 'srv-z' }); hist('bm:b', 'verified', 'b1'); op('b2', 'bm:b', Z, { state: 'pending' }); hist('bm:b', 'planned', 'b2');
  // ㉰ ㉯ 와 같은데 Z 회차가 아직 열려 있다 — 이어 할 수 있게 Z 의 기록으로 두고, A 의 값에는 표지를 단다
  op('c1', 'bm:c', A); ledger('bm:c', 'Pw-A!', { ip: Z.host }); hist('bm:c', 'verified', 'c1'); op('c2', 'bm:c', Z, { status: 'idle', state: 'pending' });
  // ㉱ A 에 새 값을 보내고 결과를 모른 채 닫았다 — 그 값의 유일한 사본이다. 열린 회차가 Z 를 잡고 있어도 A 다
  op('d1', 'bm:d', A, { state: 'sent' }); ledger('bm:d', null, { plan: 'Pw-A-new!', planOp: 'd1', phase: 'sent', at: null, ip: A.host }); hist('bm:d', 'sent', 'd1'); op('d2', 'bm:d', Z, { status: 'paused', state: 'pending' });
  // ㉲ 예정만 하고 보내지 않은 것은 근거가 아니다 — 지금 값을 만든 회차를 본다
  op('e1', 'bm:e', A); hist('bm:e', 'verified', 'e1'); op('e2', 'bm:e', Z); ledger('bm:e', 'Pw-A!', { plan: 'Pw-plan!', planOp: 'e2', phase: 'planned', ip: Z.host });
  // ㉳ 값이 없다 — 마지막으로 다룬 줄. 만들 때 제외된 줄은 다룬 것이 아니다
  op('f1', 'bm:f', A, { state: 'mismatch' }); op('f2', 'bm:f', Z, { state: 'mismatch' }); op('f3', 'bm:f', A, { state: 'excluded' });
  // ㉴ 제외된 줄뿐이면 그 가운데 마지막
  op('g1', 'bm:g', A, { state: 'excluded' }); op('g2', 'bm:g', Z, { state: 'skipped' });
  await fill();
  assert.deepEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((k) => [k, rec(`bm:${k}`)?.host === A.host ? 'A' : 'Z', marks(`bm:${k}`)]), [['a', 'Z', {}], ['b', 'A', {}], ['c', 'Z', { root: 'other-server' }], ['d', 'A', {}], ['e', 'A', {}], ['f', 'Z', {}], ['g', 'Z', {}]]);
  assert.deepEqual([row('bm:b').ip, row('bm:b').name], [A.host, A.name], '화면이 그 값의 서버를 보이게 이름 · 주소를 고친다'); assert.deepEqual([row('bm:c').ip, row('bm:c').name], [A.host, A.name]);
  assert.deepEqual([row('bm:e').ip, row('bm:d').ip], [Z.host, A.host], '예정 값이 걸린 줄은 건드리지 않는다(그 회차가 쓴다)');
  assert.equal(openStrict(row('bm:c').cur).value, 'Pw-A!', '값은 그대로 있다'); assert.deepEqual(events('bm:c').at(-1), 'root:cur-other-server', '이력에 남긴다(값 없이)');
});

test('계정마다 다른 서버의 값일 수 있다 — 마지막으로 확정된 값의 서버를 기록으로 두고 나머지 계정에는 표지를 단다. 어느 회차의 것인지 모르는 값도 표지다', async () => {
  await fresh();
  op('a1', 'bm:a', A); op('a2', 'bm:a', Z); ledger('bm:a', 'Pw-Z!', { ip: Z.host }); ledger('bm:a', 'Pw-A!', { account: 'admin', ip: Z.host }); ledger('bm:a', 'Pw-?!', { account: 'ops' });
  hist('bm:a', 'verified', 'a1', { account: 'admin' }); hist('bm:a', 'verified', 'a1'); hist('bm:a', 'verified', 'a2');
  // 검증된 적이 없는 현재 값(보내기 직전에 이력과 함께 적은 앞 값) — 적은 회차가 둘이고 서버가 갈리면 모르는 것이다
  op('b1', 'bm:b', A); op('b2', 'bm:b', Z); ledger('bm:b', 'Pw-One!', { at: null, phase: 'none' }); hist('bm:b', 'check', 'b1'); hist('bm:b', 'cur-replaced', 'b2');
  op('c1', 'bm:c', A); op('c2', 'bm:c', Z); ledger('bm:c', 'Pw-Two!', { at: null, phase: 'none' }); hist('bm:c', 'verify-pending', 'c2');
  // 검증된 뒤에 적힌 'check' 는 지금 값의 회차가 아니다
  op('d1', 'bm:d', A); op('d2', 'bm:d', Z); ledger('bm:d', 'Pw-A!'); hist('bm:d', 'verified', 'd1'); hist('bm:d', 'check', 'd2');
  await fill();
  assert.deepEqual([rec('bm:a').host, marks('bm:a')], [Z.host, { admin: 'other-server', ops: 'other-server' }]); assert.deepEqual([row('bm:a', 'admin').ip, row('bm:a').ip], [A.host, Z.host]);
  assert.deepEqual([rec('bm:b').host, marks('bm:b')], [Z.host, { root: 'other-server' }], '어느 쪽의 것인지 모른다'); assert.deepEqual([rec('bm:c').host, marks('bm:c')], [Z.host, {}]);
  assert.deepEqual([rec('bm:d').host, marks('bm:d')], [A.host, {}]);
});

test('같은 번호라도 법인과 실행하는 곳이 둘 다 다르면 다른 서버다 — 하나만 달라진 것은 같은 서버고, 뒤의 줄이 모르는 칸은 앞 줄의 것을 지킨다', async () => {
  await fresh(); const at = (corp, exec, name = 'db01') => ({ host: '10.0.0.1', name, corp, exec });
  op('a1', 'bm:a', at('vcA', 'edge:e1')); op('a2', 'bm:a', at('vcB', 'edge:e2')); ledger('bm:a', 'Pw-B!'); hist('bm:a', 'verified', 'a1'); hist('bm:a', 'verified', 'a2');
  op('b1', 'bm:b', at('vcA', 'edge:e1')); op('b2', 'bm:b', at('vcB', 'edge:e2'), { status: 'idle', state: 'pending' }); ledger('bm:b', 'Pw-A!'); hist('bm:b', 'verified', 'b1');
  op('c1', 'bm:c', at('vcA', 'edge:e1')); op('c2', 'bm:c', at('vcA', 'edge:e9')); ledger('bm:c', 'Pw-A!'); hist('bm:c', 'verified', 'c1');
  op('d1', 'bm:d', at('vcA', 'edge:e1')); op('d2', 'bm:d', at('', 'none')); op('d3', 'bm:d', at('vcB', 'edge:e2'), { state: 'mismatch' }); ledger('bm:d', 'Pw-A!'); hist('bm:d', 'verified', 'd2');
  await fill(); const spot = (k) => [rec(k).corp, rec(k).place, marks(k)];
  assert.deepEqual([spot('bm:a'), spot('bm:b'), spot('bm:c'), spot('bm:d')], [['vcB', 'edge:e2', {}], ['vcB', 'edge:e2', { root: 'other-server' }], ['vcA', 'edge:e9', {}], ['', '', {}]]);
  assert.equal(Rec.sameServer(rec('bm:d'), { host: '10.0.0.1', corp: 'vcB', place: 'edge:e2' }), true, '모르는 칸으로는 다르다고 하지 않는다');
});

test('읽지 못하는 줄 · 주소가 없는 줄이 있어도 저장소를 여는 일을 막지 않는다 — 그 번호만 모르는 채로 둔다', async () => {
  await fresh();
  op('a1', 'bm:bad', A, { ref: '{깨짐' }); op('a2', 'bm:nul', A, { ref: 'null' }); op('a3', 'bm:empty', { host: '', name: '' }); op('a4', 'bm:ok', A); op('a5', 'bm:orphan', A); db.run("DELETE FROM ops WHERE id = 'a5'");
  op('a6', 'bm:half', A, { ref: '[]' }); op('a7', 'bm:half', Z); ledger('bm:half', 'Pw!'); hist('bm:half', 'verified', 'a6');
  await fill(); assert.deepEqual(['bad', 'nul', 'empty', 'ok', 'half'].map((k) => rec(`bm:${k}`)?.host ?? null), [null, null, null, A.host, Z.host]); assert.deepEqual(Object.values(filled()), [2, 2, 2, 2, 2, 2]);
  assert.equal(rec('bm:orphan'), undefined, '회차가 없는 줄은 언제의 것인지 모른다');
});

test('줄이 많아 나눠 읽어도 한 번호의 줄들은 함께 본다 — 조각의 경계에 걸린 번호도', async () => {
  await fresh(); const N = 5200; const k = (i) => `bm:${String(i).padStart(5, '0')}`;
  const o = "INSERT INTO ops (id, campaign, kind, scope, status, phase, wave, cfg, created_at, updated_at) VALUES (?, 'x', 'os', 'fleet', ?, 'wave', 0, '{}', 1, 1)"; db.run(o, 'big1', 'done'); db.run(o, 'big2', 'idle');
  const put = (id, i, at, state) => db.run("INSERT INTO op_targets (op_id, key, seq, corp, exec, kind, channel, name, ref, state, wave) VALUES (?,?,0,'vc1','local','bm-linux','ssh',?,?,?,0)", id, k(i), at.name, JSON.stringify({ host: at.host, port: 22, family: 'linux' }), state);
  db.tx(() => { for (let i = 0; i < N; i += 1) put('big1', i, A, 'changed'); for (let i = 4900; i < N; i += 1) put('big2', i, Z, 'pending'); });   // 5,000번째 줄은 4,949번의 둘째 줄이다
  for (const i of [4899, 4949, 4950, N - 1]) { ledger(k(i), 'Pw-A!'); hist(k(i), 'verified', 'big1'); }
  await fill(); assert.equal(db.get('SELECT COUNT(*) AS n FROM recs').n, N); assert.equal(db.get('SELECT COUNT(*) AS n FROM recs WHERE host = ?', Z.host).n, N - 4900);
  assert.deepEqual([4899, 4949, 4950, N - 1].map((i) => [rec(k(i)).host, marks(k(i)).root]), [[A.host, undefined], [Z.host, 'other-server'], [Z.host, 'other-server'], [Z.host, 'other-server']]);
});

/* ═══ 2. 언제 — 저장소를 열 때 · 회차마다 한 번 ═══ */

test('회차마다 한 번이다 — 앞 판으로 되돌린 동안 만든 회차가 있으면 그 번호를 다시 정하고, 앞서 단 표지 · 앞 기록의 옛 값도 바로잡는다', async () => {
  await fresh();
  op('n1', 'bm:a', A, { status: 'done' }); ledger('bm:a', 'Pw-A!', { at: 100 }); hist('bm:a', 'verified', 'n1'); op('n2', 'bm:a', Z, { status: 'idle', state: 'pending' });
  await fill(); assert.deepEqual([rec('bm:a').host, marks('bm:a'), filled()], [Z.host, { root: 'other-server' }, { n1: 2, n2: 2 }]);
  const n = events('bm:a').length; db.run("UPDATE ledger SET ip = 'x' WHERE key = 'bm:a'"); await fill(); assert.deepEqual([row('bm:a').ip, events('bm:a').length], ['x', n], '채운 회차는 다시 보지 않는다');
  // 그 뒤 Z 회차를 닫고 주소를 A 로 되돌렸다 — 되돌린 동안의 A 회차가 이 번호를 다시 정하면, 그 값은 이 서버의 것이다
  db.run("UPDATE ops SET status = 'done' WHERE id = 'n2'"); op('n3', 'bm:a', A, { state: 'mismatch' }); await fill(); assert.deepEqual([rec('bm:a').host, marks('bm:a')], [A.host, {}]);
  // 새 판이 Z 를 `bm:a~2` 로 따로 두고 있던 사이(되돌린 동안) 앞 판이 `bm:a` 로 Z 를 바꿨다
  await fresh();
  op('n1', 'bm:a', A); ledger('bm:a', 'Pw-A!', { at: 100 }); hist('bm:a', 'verified', 'n1'); await fill(); assert.equal(rec('bm:a').host, A.host, '전제');
  Rec.putRecord(db, 'bm:a~2', 'bm:a', { seat: T.seatOfReg('bm:a', { host: Z.host, port: 22, family: 'linux' }), corp: 'vc1', exec: 'local', name: Z.name, port: 22 }, 5); op('n2', 'bm:a~2', Z, { filled: 2 }); ledger('bm:a~2', 'Pw-Z1!', { at: 200 }); hist('bm:a~2', 'verified', 'n2'); newer(); ledger('bm:a~2', 'Pw-Zx!', { account: 'admin', at: 400 });
  op('h1', 'bm:a', Z); db.run("UPDATE ledger SET cur = ?, ip = ?, verified_at = 300 WHERE key = 'bm:a'", sealAlways('Pw-Z2!'), Z.host); hist('bm:a', 'verified', 'h1', { ts: 300 }); ledger('bm:a', 'Pw-Zy!', { account: 'admin', at: 300 }); hist('bm:a', 'verified', 'h1', { account: 'admin', ts: 300 }); db.run("INSERT INTO ledger_stale (key, account, ts, op_id, why) VALUES ('bm:a', 'root', 5, 'n1', NULL)");
  await openAll();
  assert.deepEqual([rec('bm:a').host, marks('bm:a')], [Z.host, {}], '마지막으로 확정한 값의 서버 — 앞 서버에서 난 거부 표지는 이 값의 것이 아니다'); assert.deepEqual(marks('bm:a~2'), { root: 'elsewhere' }, '같은 서버의 다른 기록이 아는 앞 값은 옛 값이다(더 뒤에 확인한 계정은 그대로)');
  assert.deepEqual(filled(), { n1: 2, n2: 2, h1: 2 });
  // 이 서버에서 난 거부는 지킨다
  await fresh(); op('k1', 'bm:k', A); op('k2', 'bm:k', Z); ledger('bm:k', 'Pw-Z!'); hist('bm:k', 'verified', 'k2'); db.run("INSERT INTO ledger_stale (key, account, ts, op_id, why) VALUES ('bm:k', 'root', 5, 'k2', NULL)"); await fill(); assert.deepEqual([rec('bm:k').host, marks('bm:k')], [Z.host, { root: 'reject' }]);
});

test('되돌린 동안 앞 판이 바꾼 서버에 다른 기록이 있으면 그 기록의 앞 값은 옛 값이다 — 이 번호의 지금 값이 그 서버의 것이 아니게 되었어도 이력으로 안다', async () => {
  const two = (reg, at, cur, o = {}) => { const key = `${reg}~2`; Rec.putRecord(db, key, reg, { seat: T.seatOfReg(reg, { host: at.host, port: 22, family: at.family || 'linux' }), corp: 'vc1', exec: 'local', name: at.name, port: 22 }, 5); ledger(key, cur, { at: 200, ...o }); return key; };
  await fresh();
  // ③ 새 판의 회차가 바꾼 것은 그때 이미 가렸다 — 그 뒤 사람이 옛 값으로 되돌려 다시 통한 기록에 표지를 또 달지 않는다
  const away = (x, n) => ({ ...x, host: x.host.replace('10.7.', `10.${n}.`) });   // 장면마다 주소가 다르다 — 주소와 이름이 같으면 번호가 달라도 같은 서버로 읽힌다
  const [a9, z9] = [away(A, 9), away(Z, 9)]; op('n3', 'bm:c', a9, { filled: 2, state: 'pending' }); op('n4', 'bm:c', z9, { filled: 2 }); Rec.putRecord(db, 'bm:c', 'bm:c', { seat: T.seatOfReg('bm:c', { host: z9.host, port: 22, family: 'linux' }), corp: 'vc1', exec: 'local', name: Z.name, port: 22 }, 5); two('bm:c', z9, 'Pw-Z1!'); ledger('bm:c', 'Pw-Z2!', { at: 500 }); hist('bm:c', 'verified', 'n4', { ts: 500 }); newer(); op('h5', 'bm:c', a9, { state: 'mismatch' });
  // ① 그 뒤 주소를 A 로 고치고 새 회차를 열어 둔 채 올렸다 — 이 번호는 A 의 것이 되고, Z 의 새 값은 이 번호 아래(다른 서버의 값)에 있다
  op('n1', 'bm:a', A, { filled: 2, state: 'pending' }); Rec.putRecord(db, 'bm:a', 'bm:a', { seat: T.seatOfReg('bm:a', { host: A.host, port: 22, family: 'linux' }), corp: 'vc1', exec: 'local', name: A.name, port: 22 }, 5); two('bm:a', Z, 'Pw-Z1!');
  op('h1', 'bm:a', Z); ledger('bm:a', 'Pw-Z2!', { at: 300 }); hist('bm:a', 'verified', 'h1', { ts: 300 }); op('h2', 'bm:a', A, { status: 'idle', state: 'pending' });
  // ② 그 뒤 앞 판이 같은 번호로 또 다른 서버(Z)를 바꿨다 — A 를 바꾼 것은 이력에만 있다. 계정 이름은 Windows 만 대소문자를 가리지 않는다
  for (const [k, family] of [['bm:b', 'linux'], ['bm:w', 'windows']]) {
    const [a, z] = [A, Z].map((x) => ({ ...away(x, family === 'windows' ? 8 : 6), family })); op('n2', k, z, { filled: 2 }); Rec.putRecord(db, k, k, { seat: T.seatOfReg(k, { host: z.host, port: 22, family }), corp: 'vc1', exec: 'local', name: z.name, port: 22 }, 5);
    const kind = `bm-${family}`; two(k, a, 'Pw-A1!', { account: 'Admin', kind }); ledger(`${k}~2`, 'Pw-A2!', { account: 'late', at: 350 }); ledger(`${k}~2`, 'Pw-A3!', { account: 'only', at: 200 }); ledger(`${k}~2`, null, { account: 'none', at: null, phase: 'none' }); op('h3', k, a); for (const account of ['admin', 'late', 'none']) hist(k, 'verified', 'h3', { account, ts: 300 }); hist(k, 'planned', 'h3', { account: 'only', ts: 300 }); op('h4', k, z); ledger(k, 'Pw-Z3!', { account: 'admin', at: 400 }); hist(k, 'verified', 'h4', { account: 'admin', ts: 400 });
  }
  await openAll();
  assert.deepEqual([rec('bm:a').host, marks('bm:a'), marks('bm:a~2')], [A.host, { root: 'other-server' }, { root: 'elsewhere' }], '① 이 번호는 열린 회차의 서버 것 — Z 의 다른 기록이 아는 값은 옛 값');
  assert.deepEqual([rec('bm:b').host, marks('bm:b'), marks('bm:b~2'), marks('bm:w~2')], [away(Z, 6).host, {}, {}, { Admin: 'elsewhere' }], '② 다른 계정(대소문자) · 그 뒤에 확인한 계정 · 새 값을 만들기만 한 계정 · 현재 값이 없는 줄은 그대로');
  assert.deepEqual([rec('bm:c').host, marks('bm:c~2')], [z9.host, {}], '③');
  // 지웠다 다시 등록해 등록 번호까지 다른 줄도 같다 — 주소 · 이름이 같은 서버다. 이름이 다르면 그 주소를 물려받은 다른 서버일 수 있다
  await fresh(); for (const [n, name] of [[1, A.name], [2, 'other']]) { const at = away(A, 20 + n); op(`p${n}`, `bm:p${n}`, at); ledger(`bm:p${n}`, 'Pw-1!', { at: 100 }); hist(`bm:p${n}`, 'verified', `p${n}`, { ts: 100 }); op(`q${n}`, `bm:q${n}`, { ...at, name }); ledger(`bm:q${n}`, 'Pw-2!', { at: 200 }); hist(`bm:q${n}`, 'verified', `q${n}`, { ts: 200 }); }
  await openAll(); assert.deepEqual([marks('bm:p1'), marks('bm:q1'), marks('bm:p2'), marks('bm:q2')], [{ root: 'elsewhere' }, {}, {}, {}]);
  // ④ VM — 그 번호의 지금 VM(다시 세운 vCenter)에 다른 기록이 있었다
  await fresh(); vcs(['vc1', HOME]); const v = { host: '', name: 'v1', corp: 'vc1', kind: 'vm-linux' }; const at = (n) => ({ seat: { vcUuid: `u-${n}`, vcAddr: HOME, vmUuid: `iu-${n}` }, corp: 'vc1', exec: 'local', name: 'v1' });
  Rec.putRecord(db, 'vm:vc1:vm-1', 'vm:vc1:vm-1', at(1), 5); for (const [i, n] of [[2, 9], [3, 7]]) { Rec.putRecord(db, `vm:vc1:vm-1~${i}`, 'vm:vc1:vm-1', at(n), 5); ledger(`vm:vc1:vm-1~${i}`, 'Pw-old!', { kind: 'vm-linux', at: 200 }); }
  op('n1', 'vm:vc1:vm-1', v, { filled: 2 }); hist('vm:vc1:vm-1', 'verified', 'n1', { account: 'aux', ts: 450 }); ledger('vm:vc1:vm-1~2', 'Pw-aux!', { account: 'aux', kind: 'vm-linux', at: 400 }); newer();   // 새 판의 회차 — 그때 이미 가렸다
  op('h1', 'vm:vc1:vm-1', v); ledger('vm:vc1:vm-1', 'Pw-new!', { kind: 'vm-linux', at: 300 }); hist('vm:vc1:vm-1', 'verified', 'h1', { ts: 300 });
  snap([{ id: 'vc1', uuid: 'U-9', from: HOME, vms: [['vm-1', 'v1', '10.5.0.1', 'iu-9']] }]); await openAll(); await T.settleOldVms(db);
  assert.deepEqual([marks('vm:vc1:vm-1'), marks('vm:vc1:vm-1~2'), marks('vm:vc1:vm-1~3')], [{ root: 'other-server' }, { root: 'elsewhere' }, {}], '④ 지금 VM 의 기록만');
});

/* 앞 판의 두 통로 — 회차 줄에 그때의 짝이 적혀 있다(`ref.twin`). n 마다 주소와 이름이 다르다. */
const duo = (n) => { const ip = `10.6.7.${n}`; const name = `srv-${n}`; const vm = `vm:vc1:m-${n}`; const b = `bm:m${n}`; const ref = (twin) => JSON.stringify({ host: ip, port: 22, family: 'linux', hostName: name, ...(twin ? { twin: { key: twin, name, hostName: name } } : {}) });
  return { ip, name, vm, b, viaVm: (id, o = {}) => op(id, vm, { host: ip, name, kind: 'vm-linux' }, { ref: ref(o.twin === undefined ? b : o.twin), ...o }), viaB: (id, o = {}) => op(id, b, { host: o.host || ip, name }, { ref: o.host ? undefined : ref(o.twin === undefined ? vm : o.twin), ...o }) }; };
const doubted = (key, account = 'root') => { const r = row(key, account); return !!r && r.doubt != null && r.doubt >= (r.verified_at || 0); };
const pairs = (key) => db.all('SELECT other, named, cur FROM twins WHERE key = ? ORDER BY other', key).map((t) => `${t.other}${t.named ? ' 이름' : ''}${t.cur ? ' 지금' : ''}`);
/** 앞 판이 확정한 것 — 원장의 줄과 이력. */
const done = (key, opId, value, ts, account = 'root') => { if (row(key, account)) db.run('UPDATE ledger SET cur = ?, verified_at = ? WHERE key = ? AND account = ?', sealAlways(value), ts, key, account); else ledger(key, value, { at: ts, account, kind: key.startsWith('vm:') ? 'vm-linux' : 'bm-linux' }); hist(key, 'verified', opId, { ts, account, value }); };

test('앞 판이 두 통로로 차례로 바꾼 서버 — 회차 줄에 적힌 짝으로 먼저 바꾼 쪽의 값을 옛 값으로 적는다(때는 뒤쪽이 바뀐 때)', async () => {
  await fresh();
  const a = duo(1); a.viaVm('a1'); done(a.vm, 'a1', 'V-1!', 100); a.viaB('a2'); done(a.b, 'a2', 'V-2!', 200);            // VM → 등록 줄
  const c = duo(2); c.viaB('c1'); done(c.b, 'c1', 'V-1!', 100); c.viaVm('c2'); done(c.vm, 'c2', 'V-2!', 200);            // 등록 줄 → VM
  const d = duo(3); d.viaVm('d1'); done(d.vm, 'd1', 'V-1!', 100); d.viaB('d2'); done(d.b, 'd2', 'V-1!', 200);            // 단일 비밀번호 — 같은 값
  const e = duo(4); e.viaVm('e1'); done(e.vm, 'e1', 'V-1!', 100, 'admin'); e.viaB('e2'); done(e.b, 'e2', 'V-2!', 200);   // 다른 계정
  const f = duo(5); f.viaVm('f1', { twin: null }); done(f.vm, 'f1', 'V-1!', 100); f.viaB('f2', { twin: null }); done(f.b, 'f2', 'V-2!', 200);   // 짝을 적지 않던 판 — 모른다(회차를 만들 때 알게 된다)
  const g = duo(6); g.viaVm('g1'); done(g.vm, 'g1', 'V-1!', 100); g.viaB('g2'); done(g.b, 'g2', 'V-2!', 200); hist(g.vm, 'check', 'g3', { ts: 300 });   // 그 뒤 VM 줄에 그 값으로 로그인됐다(결과를 모르는 변경)
  const h = duo(7); h.viaB('h1'); done(h.b, 'h1', 'V-1!', 100); h.viaB('h2', { host: '10.6.8.7' }); done(h.b, 'h2', 'V-3!', 150); h.viaVm('h3'); done(h.vm, 'h3', 'V-2!', 200);   // 그 뒤 등록 줄은 다른 서버의 것이 됐다
  await openAll();
  assert.deepEqual([marks(a.vm), marks(a.b)], [{ root: 'elsewhere' }, {}]); assert.deepEqual([marks(c.b), marks(c.vm)], [{ root: 'elsewhere' }, {}]); assert.equal(db.get('SELECT ts FROM ledger_stale WHERE key = ?', a.vm).ts, 200, '표지의 때 = 뒤쪽이 바뀐 때'); assert.deepEqual(events(a.vm), ['root:verified', 'root:cur-elsewhere']);
  for (const [why, x] of [['같은 값', d], ['다른 계정', e], ['짝을 모른다', f], ['뒤에 맞다고 확인됐다', g]]) assert.deepEqual([marks(x.vm), marks(x.b), doubted(x.vm), doubted(x.b)], [{}, {}, false, false], why);
  assert.deepEqual([rec(h.b).host, marks(h.b), marks(h.vm)], ['10.6.8.7', {}, {}], '뒤 서버의 값은 이 짝의 것이 아니다');
  assert.deepEqual([pairs(a.vm), pairs(a.b), pairs(f.vm), pairs(h.vm)], [[`${a.b} 이름 지금`], [`${a.vm} 이름 지금`], [], []]);
  // 한 번 본 것은 다시 보지 않는다 — 그 뒤 그 값으로 로그인돼 거둔 표지를 여는 때마다 다시 달지 않는다
  db.run('DELETE FROM ledger_stale'); await openAll(); assert.deepEqual(marks(a.vm), {});
});

test('되돌린 앞 판이 새 판의 회차를 이어 바꾼 것도 본다 · 짝 표로만 이어지는 서버는 바뀌었을 수 있다고만 적는다', async () => {
  await fresh(); const a = duo(1); a.viaVm('a1', { filled: 2 }); done(a.vm, 'a1', 'V-1!', 100); newer(); const link = (x, named, cur) => { for (const [k, o] of [[x.vm, x.b], [x.b, x.vm]]) db.run('INSERT INTO twins (key, other, named, cur, at) VALUES (?,?,?,?,1)', k, o, named, cur); }; link(a, 1, 1); a.viaB('a2', { filled: 2 }); done(a.b, 'a2', 'V-2!', 200);
  const cases = [[2, 1, 0, [{}, true]], [3, 1, 1, [{}, true]], [4, 0, 0, [{}, false]], [5, 0, 1, [{}, true]]];   // 줄에는 짝이 없고 표에만 있다 — [이름 같음, 지금 짝] → [표지, 바뀌었을 수 있음]
  for (const [n, named, cur] of cases) { const x = duo(n); done(x.vm, 'a1', 'V-1!', 100); link(x, named, cur); x.viaB(`x${n}`, { twin: null, filled: 2 }); done(x.b, `x${n}`, 'V-2!', 200); }
  await openAll(); assert.deepEqual(marks(a.vm), { root: 'elsewhere' }); for (const [n, , , want] of cases) assert.deepEqual([marks(duo(n).vm), doubted(duo(n).vm), row(duo(n).vm).doubt], [...want, want[1] ? 200 : null], `${n} — 적는 때 = 그것이 바뀐 때`);
  // 같은 번호로 두 서버를 차례로 바꾼 이력 — 앞 서버 쪽도 본다
  await fresh(); const y = duo(8); const two = '10.6.8.8'; y.viaVm('y1'); done(y.vm, 'y1', 'V-1!', 100); y.viaB('y2'); done(y.b, 'y2', 'V-2!', 200); y.viaB('y3', { host: two }); done(y.b, 'y3', 'V-9!', 300); await openAll(); assert.deepEqual([rec(y.b).host, marks(y.vm)], [two, { root: 'elsewhere' }]);
});

test('회차 줄의 짝을 짝 표로 옮긴다 — 마지막 회차까지 그 짝이었을 때만 지금 짝이고, 새 판이 아는 쌍은 고치지 않는다', async () => {
  await fresh(); const a = duo(1); const other = 'vm:vc1:m-9'; const at9 = { host: a.ip, name: 'srv-9', kind: 'vm-linux' }; const ref9 = (key, name) => JSON.stringify({ host: a.ip, port: 22, family: 'linux', hostName: name, twin: { key, name: key === a.b ? a.name : 'srv-9', hostName: '' } });
  a.viaVm('a1'); a.viaB('a1'); op('a2', a.b, { host: a.ip, name: a.name }, { ref: ref9(other, a.name) }); op('a2', other, at9, { ref: ref9(a.b, 'srv-9') }); await openAll(); assert.deepEqual([pairs(a.b), pairs(a.vm), pairs(other)], [[`${a.vm} 이름`, other + ' 지금'], [`${a.b} 이름`], [`${a.b} 지금`]], '뒤 회차의 짝이 지금 짝이다(이름이 다르다)');
  const c = duo(2); c.viaVm('c1'); c.viaB('c2', { twin: null }); await openAll(); assert.deepEqual(pairs(c.b), [`${c.vm} 이름`], '그 뒤 회차에는 짝 없이 들어 있다');
  // 되돌린 동안의 회차 — 새 판이 앞의 짝이라고 적어 둔 쌍은 그대로 두고, 새 짝이 지금 짝이 된다
  const d = duo(3); for (const [k, o] of [[d.vm, d.b], [d.b, d.vm]]) db.run('INSERT INTO twins (key, other, named, cur, at) VALUES (?,?,0,0,1)', k, o); const e = 'vm:vc1:m-33'; for (const [k, o] of [[e, d.b], [d.b, e]]) db.run('INSERT INTO twins (key, other, named, cur, at) VALUES (?,?,1,1,1)', k, o);
  d.viaVm('d1'); await openAll(); assert.deepEqual(pairs(d.b), [`${d.vm}`, `${e} 이름 지금`], '아는 쌍은 표를 따른다');
  const f = duo(4); const g = 'vm:vc1:m-44'; for (const [k, o] of [[g, f.b], [f.b, g]]) db.run('INSERT INTO twins (key, other, named, cur, at) VALUES (?,?,1,1,1)', k, o); f.viaB('f1'); await openAll(); assert.deepEqual([pairs(f.b), pairs(g)], [[`${f.vm} 이름 지금`, `${g} 이름`], [`${f.b} 이름`]], '새로 안 짝이 지금 짝이면 앞서 적힌 짝은 내려간다');
});

test('되돌린 앞 판이 그 번호를 다른 서버로 바꾸면 앞 서버의 짝은 이 번호의 것이 아니다 — 남기면 뒤 서버를 바꿀 때 앞 서버의 VM 에 옛 값이라고 적는다', async () => {
  await fresh(); const a = duo(1); a.viaVm('a1'); done(a.vm, 'a1', 'V-1!', 100); a.viaB('a1'); await openAll(); assert.deepEqual(pairs(a.b), [`${a.vm} 이름 지금`], '전제');
  op('a2', a.b, { host: '10.6.8.1', name: 'db-1' }); done(a.b, 'a2', 'Z-1!', 200); await openAll(); assert.deepEqual([rec(a.b).host, pairs(a.b), pairs(a.vm), marks(a.vm), doubted(a.vm)], ['10.6.8.1', [], [], {}, false]);
  // 그 서버를 새 판이 바꿔도 앞 서버의 VM 은 그대로다
  db.run("UPDATE ledger SET plan = ?, plan_op = 'n9', phase = 'sent' WHERE key = ?", sealAlways('Z-2!'), a.b); await L.commitVerified('n9', '정기', a.b, 'root', {}); assert.deepEqual([marks(a.vm), doubted(a.vm)], [{}, false]);
  assert.equal(Number(db.get("SELECT v FROM meta WHERE k = 'verifiedSeen'").v), db.get("SELECT MAX(id) AS id FROM ledger_hist WHERE event = 'verified'").id, '이 판이 확정한 것은 본 것으로 적는다'); assert.equal(db.get('SELECT doubt FROM ledger WHERE key = ?', a.b).doubt, null);
});

test('이력에 흔적이 없는 현재 값은 새 판의 회차가 적은 것이다 — 섞인 번호에서도 그 회차의 서버로 본다(서버가 갈리면 모르는 것이다)', async () => {
  await fresh();
  op('a1', 'bm:a', A, { filled: 2 }); ledger('bm:a', 'Pw-A!', { at: null, phase: 'none' }); op('a2', 'bm:a', Z, { state: 'mismatch' });
  op('b1', 'bm:b', A, { filled: 2 }); op('b2', 'bm:b', Z, { filled: 2 }); ledger('bm:b', 'Pw-?!', { at: null, phase: 'none' }); op('b3', 'bm:b', Z, { state: 'mismatch' });
  await fill(); assert.deepEqual([rec('bm:a').host, marks('bm:a')], [A.host, {}]); assert.deepEqual([rec('bm:b').host, marks('bm:b')], [Z.host, { root: 'other-server' }]);
});

test('저장소를 열 때 끝낸다 — 먼저 부른 쪽도 나중에 부른 쪽도 채운 뒤의 자료를 본다. 도중에 끊겨도 남은 회차를 다음에 열 때 채운다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pwold3124-open-'));
  try {
    for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(dir, f), JSON.stringify({ mode: 'encrypted', level: 1 }));
    const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'pwrotate', 'db.js');
    const run = (code) => { const r = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', `const { pwDb } = await import(${JSON.stringify(SRC)}); ${code} process.exit(0);`], { env: { ...process.env, CONFIG_DIR: dir, DATA_SOURCE: 'live' }, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout.trim().split('\n').at(-1)); };
    run('await pwDb(); console.log(1);');
    const f = path.join(dir, 'pwrotate.db');
    const old = (from, n) => { const c = openRawDb(f); const o = c.prepare("INSERT INTO ops (id, campaign, kind, scope, status, phase, wave, cfg, created_at, updated_at) VALUES (?, 'x', 'os', 'fleet', 'done', 'wave', 0, '{}', 1, 1)"); const t = c.prepare("INSERT INTO op_targets (op_id, key, seq, corp, exec, kind, channel, name, ref, state, wave, approved) VALUES (?, ?, 0, 'vc1', 'local', 'bm-linux', 'ssh', 'x', ?, 'changed', 0, 2)"); c.exec('BEGIN IMMEDIATE'); for (let i = from; i < from + n; i += 1) { o.run(`o${i}`); t.run(`o${i}`, `bm:${i}`, JSON.stringify({ host: `10.8.${i >> 8}.${i & 255}`, port: 22, family: 'linux' })); } c.exec('COMMIT'); c.close(); };
    old(0, 1200);
    const seen = run("const n = async () => { const db = await pwDb(); return [db.get('SELECT COUNT(*) AS n FROM recs').n, db.get('SELECT COUNT(*) AS n FROM ops WHERE filled IS NULL').n]; }; console.log(JSON.stringify(await Promise.all([n(), n(), n()])));");
    assert.deepEqual(seen, [[1200, 0], [1200, 0], [1200, 0]], '세 번 함께 불러도 모두 채운 뒤다');
    { const c = openRawDb(f); c.exec("UPDATE ops SET filled = NULL WHERE id IN ('o1', 'o2')"); c.exec("DELETE FROM recs WHERE key = 'bm:2'"); c.close(); } old(1200, 3);
    assert.deepEqual(run("const db = await pwDb(); console.log(JSON.stringify([db.get('SELECT COUNT(*) AS n FROM recs').n, db.get('SELECT COUNT(*) AS n FROM ops WHERE filled IS NULL').n]));"), [1203, 0]);
    // 앞 판이 확정해 둔 것이 있으면 그 서버의 다른 기록에 남은 옛 값도 이때 가린다
    run(`const db = await pwDb(); const { sealAlways } = await import(${JSON.stringify(path.join(path.dirname(SRC), 'vault.js'))}); for (const [k, op, v, ts] of [['bm:7', 'o7', 'Pw-1!', 100], ['bm:r7', 'o9001', 'Pw-2!', 200]]) { if (op === 'o9001') { db.run("INSERT INTO ops (id, campaign, kind, scope, status, phase, wave, cfg, created_at, updated_at) VALUES ('o9001', 'x', 'os', 'fleet', 'done', 'wave', 0, '{}', 1, 1)"); db.run("INSERT INTO op_targets (op_id, key, seq, corp, exec, kind, channel, name, ref, state, wave, approved) SELECT 'o9001', 'bm:r7', 0, corp, exec, kind, channel, name, ref, state, wave, approved FROM op_targets WHERE key = 'bm:7'"); } db.run("INSERT INTO ledger (key, account, name, kind, cur, phase, verified_at, updated_at) VALUES (?, 'root', 'x', 'bm-linux', ?, 'verified', ?, 1)", k, sealAlways(v), ts); db.run("INSERT INTO ledger_hist (ts, key, account, op_id, event, value) VALUES (?, ?, 'root', ?, 'verified', ?)", ts, k, op, sealAlways(v)); } console.log(JSON.stringify(db.all('SELECT key FROM ledger_stale')));`);
    assert.deepEqual(run("const db = await pwDb(); console.log(JSON.stringify(db.all('SELECT key, why FROM ledger_stale').map((r) => [r.key, r.why])));"), [['bm:7', 'elsewhere']]);
  } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 임시 폴더 */ } }
});

test('VM · ESXi 의 신원은 첫 수집이 끝난 뒤에 적는다 — 그 전에는 아무것도 하지 않고, 등록부에 없는 vCenter 의 것은 모르는 채로 둔다', async () => {
  await fresh(); vcs(['vc1', HOME], ['vc2', 'https://10.2.0.1']);
  const vm = (n, corp = 'vc1') => ({ host: '', name: `v${n}`, corp, kind: 'vm-linux' });
  op('a1', 'vm:vc1:vm-1', vm(1)); op('a1', 'vm:gone:vm-9', vm(9, 'gone')); op('a2', 'esxi:vc2:host-1', { ...vm(3, 'vc2'), kind: 'esxi' }); op('a3', 'bm:a', A);
  ledger('vm:vc1:vm-1', 'Pw-1!', { kind: 'vm-linux' }); hist('vm:vc1:vm-1', 'verified', 'a1');
  await fill(); assert.deepEqual([filled(), rec('bm:a').host, rec('vm:vc1:vm-1')], [{ a1: 1, a2: 1, a3: 2 }, A.host, undefined], '물리 서버는 여는 때 끝나고 VM 이 든 회차만 남는다'); assert.equal(Old.oldVmsLeft(db), true);
  const list = [{ id: 'vc1', uuid: 'U-1', from: HOME, vms: [['vm-1', 'v1', '10.5.0.1', 'iu-1']] }, { id: 'vc2', uuid: 'U-2', from: 'https://10.2.0.1' }];
  snap(list, { initial: true }); await T.settleOldVms(db); assert.deepEqual([filled().a1, rec('vm:vc1:vm-1')], [1, undefined], '첫 수집 전');
  const real = store.beforeFirstCollection; snap(list); try { store.beforeFirstCollection = () => true; await T.settleOldVms(db); assert.equal(filled().a1, 1, '막 바뀐 직후 — 앞 스냅샷이 남아 있다'); } finally { if (Object.hasOwn(store, 'beforeFirstCollection')) delete store.beforeFirstCollection; if (store.beforeFirstCollection !== real) store.beforeFirstCollection = real; }
  await T.settleOldVms(db);
  const r = rec('vm:vc1:vm-1'); assert.deepEqual([r.vcUuid, r.vmUuid, r.vcAddr !== '', r.name, r.reg], ['u-1', 'iu-1', true, 'v1', 'vm:vc1:vm-1']); assert.deepEqual([rec('esxi:vc2:host-1').vcUuid, rec('vm:gone:vm-9'), filled(), Old.oldVmsLeft(db)], ['u-2', undefined, { a1: 2, a2: 2, a3: 2 }, false]);
  assert.deepEqual(marks('vm:vc1:vm-1'), {}, '처음 적는 신원이다 — 표지를 달 근거가 없다');
  // 되돌린 동안 vCenter 를 같은 번호로 다시 세웠다 — 그동안 앞 판이 적은 값은 어느 쪽의 것인지 모른다. 새 판이 적은 값은 그대로다
  await fresh(); Rec.putRecord(db, 'vm:vc1:vm-1', 'vm:vc1:vm-1', { seat: { vcUuid: 'u-1', vcAddr: HOME, vmUuid: 'iu-1' }, corp: 'vc1', exec: 'local', name: 'v1' }, 5); Rec.putRecord(db, 'vm:vc1:vm-2', 'vm:vc1:vm-2', { seat: { vcUuid: 'u-1', vcAddr: HOME }, corp: 'vc1', exec: 'local', name: 'v2' }, 5);
  op('n1', 'vm:vc1:vm-2', vm(2), { filled: 2 }); ledger('vm:vc1:vm-2', 'Pw-2!', { kind: 'vm-linux' }); hist('vm:vc1:vm-2', 'verified', 'n1'); op('h1', 'vm:vc1:vm-1', vm(1)); op('h1', 'vm:vc1:vm-2', vm(2)); ledger('vm:vc1:vm-1', 'Pw-1!', { kind: 'vm-linux' }); hist('vm:vc1:vm-1', 'verified', 'h1');
  snap([{ id: 'vc1', uuid: 'U-9', from: HOME, vms: [['vm-1', 'other', '10.5.0.1', 'iu-9'], ['vm-2', 'other2', '10.5.0.2', 'iu-8']] }]); await fill(); await R.tick();
  assert.deepEqual([rec('vm:vc1:vm-1').vcUuid, marks('vm:vc1:vm-1'), marks('vm:vc1:vm-2'), Old.oldVmsLeft(db)], ['u-1', { root: 'other-server' }, {}, false], '10분 틱이 한다 — 화면을 열지 않아도');
});

/* ═══ 3. 다른 서버의 값 ═══ */

const S = async (sv, o = {}) => { const id = `T${(clock += 1)}`; const key = `bm:${id}`; const t = lin(id, { key, reg: key, kind: 'bm-linux', channel: 'ssh', ip: `10.7.9.${clock % 250}`, ...o }); B.put(t, sv); return t; };
/** 그 줄의 지금 값이 다른 서버의 것이라고 표지를 단다(앞 판 자료를 채운 뒤의 모습). */
const alien = (t, value, account = 'root') => { ledger(t.key, value, { account, ip: 'x' }); db.run("INSERT INTO ledger_stale (key, account, ts, why) VALUES (?,?,5,'other-server')", t.key, account); };

test('다른 서버의 값은 후보로도 · 경유로도 · 이전 값으로도 쓰지 않는다 — 새 값이 검증되면 표지가 풀리고, 그 값은 이력에 남아 사람이 볼 수 있다', async () => {
  await fresh({}, false);
  const sv = { acc: { root: C[2], admin: C[2] }, log: [] }; const t = await S(sv); alien(t, C[0]);
  assert.deepEqual([(await L.currentValue(t.key, 'root')).reason, L.hasCurrent(db, t.key, 'root'), (await L.currentValue(t.key, 'nobody')).reason, L.hasCurrent(db, t.key, 'nobody')], ['other-server', false, 'empty', false]);
  assert.equal((await L.revealValue(t.key, 'root', 'cur')).value, C[0], '사람은 볼 수 있다');
  const { id } = await mk('다른 서버의 값', [t], { candidates: [C[2], C[3]] }); await precheck(id); assert.deepEqual(pre(id, t.key), ['pending', '']); assert.equal(sv.log.some((x) => /\/1$/.test(x)), false, `앞 서버의 값을 넣었다: ${sv.log}`);
  await plan(id); await wave(id); assert.deepEqual(st(id, t.key), ['changed', '']);
  assert.deepEqual([marks(t.key), openStrict(row(t.key).prev).value], [{}, C[2]], '이전 값은 이 서버에서 통한 값이다');
  const kept = db.all('SELECT value FROM ledger_hist WHERE key = ? AND value IS NOT NULL', t.key).map((h) => openStrict(h.value).value); assert.ok(kept.includes(C[0]), '앞 서버의 값은 이력에 남긴다');
});

test('이전 값을 모르는 채 새 값이 확정돼도 다른 서버의 값을 ‘이전 값’ 으로 적지 않는다 — 이력에 남긴다', async () => {
  await fresh({}, false); const t = await S({ acc: {}, log: [] }); alien(t, 'Pw-Other!'); op('w1', t.key, { ...A, host: t.ip }, { filled: 2 }); db.run("UPDATE ledger SET plan = ?, plan_op = 'w1', phase = 'sent' WHERE key = ?", sealAlways('Pw-new!'), t.key);
  const r = await L.commitVerified('w1', '작전', t.key, 'root'); assert.deepEqual([r.ok, r.hasPrevious], [true, false]); assert.deepEqual([row(t.key).prev, openStrict(row(t.key).cur).value, marks(t.key)], [null, 'Pw-new!', {}]);
  assert.deepEqual(db.all("SELECT event, value FROM ledger_hist WHERE key = ? AND value IS NOT NULL ORDER BY id", t.key).map((h) => [h.event, openStrict(h.value).value]), [['cur-replaced', 'Pw-Other!'], ['verified', 'Pw-new!']]);
});

test('같은 값이 이 서버에서 통하면 표지를 푼다 — 다른 등록에서 바뀐 것보다 무겁고, 이 서버의 거부보다 가볍다', async () => {
  await fresh({}, false);
  const sv = { acc: { root: C[0] }, log: [] }; const t = await S(sv); alien(t, C[0]);
  const { id } = await mk('같은 값', [t], { candidates: [C[1], C[0]] }); await precheck(id); await plan(id); sv.change = 'policy'; await wave(id); assert.deepEqual([marks(t.key), st(id, t.key)[0]], [{}, 'failed'], '실제 로그인이 그 값을 이 서버의 것으로 확인했다'); assert.equal(await L.currentValue(t.key, 'root').then((r) => r.ok), true);
  // 짝이 바꿨다는 소식이 '다른 서버의 값' 표지를 덮지 않는다
  const a = await S({ acc: { root: C[0] }, log: [] }); const b = await S({ acc: { root: C[0] }, log: [] }); alien(b, 'Pw-Other!'); ledger(a.key, 'Pw-old!', { ip: a.ip });
  db.run('INSERT INTO twins (key, other, named, cur, at) VALUES (?,?,1,1,1),(?,?,1,1,1)', a.key, b.key, b.key, a.key); op('w1', a.key, A, { filled: 2 }); db.run("UPDATE ledger SET plan = ?, plan_op = 'w1', phase = 'sent' WHERE key = ?", sealAlways('Pw-new!'), a.key);
  assert.equal((await L.commitVerified('w1', '작전', a.key, 'root')).ok, true); assert.deepEqual(marks(b.key), { root: 'other-server' });
  // 화면의 까닭 — 거부 > 다른 서버 > 다른 등록
  const o = await S({ acc: {}, log: [] }); alien(o, 'Pw-1!'); ledger(o.key, 'Pw-2!', { account: 'admin' }); db.run("INSERT INTO ledger_stale (key, account, ts, why) VALUES (?, 'admin', 9, 'elsewhere')", o.key);
  const said = async () => (await V.targetsWithStatus('os', { _load: async () => ({ rows: [o], corps: [] }) })).rows[0].ledger; assert.deepEqual([(await said()).stale, (await said()).staleWhy], [true, 'other-server']);
  assert.deepEqual((await L.listLedger()).rows.filter((r) => r.key === o.key).map((r) => [r.account, r.stale, r.staleWhy]).sort(), [['admin', true, 'elsewhere'], ['root', true, 'other-server']]);
  ledger(o.key, 'Pw-3!', { account: 'ops' }); db.run("INSERT INTO ledger_stale (key, account, ts, why) VALUES (?, 'ops', 9, NULL)", o.key); assert.deepEqual([(await said()).stale, (await said()).staleWhy ?? ''], [true, '']);
});

test('재검증은 다른 서버의 값을 보내지 않고 그 까닭을 적는다 — ‘못 연 값’ 이 아니고, 주기 재검증은 그 서버를 끝난 것으로 친다', async () => {
  await fresh({ reverifyHours: 1 }, false);
  const sv = { acc: { root: C[0], admin: C[0] }, log: [], sudo: 'ok' }; const t = await S(sv);
  const { id } = await mk('재검증', [t], { accounts: { linuxLogin: ['admin'], root: true, loginSelf: true }, candidates: [C[0]] }); await precheck(id); await plan(id); await wave(id); assert.deepEqual(st(id, t.key), ['changed', '']);
  db.run("INSERT INTO ledger_stale (key, account, ts, why) VALUES (?, 'root', 5, 'other-server')", t.key); sv.log.length = 0;
  await verify(id, { re: true }); const memo = () => B.row(id, t.key).detail; assert.match(memo(), /재검증 안 함\(root\) — 원장의 현재 값이 다른 서버의 것으로 보입니다/); assert.doesNotMatch(memo(), /열지 못했습니다|재검증 통과/); assert.deepEqual(sv.log.filter((x) => /root/.test(x)), [], '그 계정에는 아무것도 보내지 않았다');
  db.run("INSERT INTO ledger_stale (key, account, ts, why) VALUES (?, 'admin', 5, 'other-server')", t.key); sv.log.length = 0; db.run('UPDATE op_targets SET re_at = NULL WHERE op_id = ?', id);
  await verify(id, { re: true, auto: true }).catch((e) => assert.equal(e.status, 400)); assert.deepEqual(sv.log, []); assert.ok(B.row(id, t.key).re_at > 0, '다음에 봐도 같다 — 예약이 끝난다');
});

test('포탈 밖 사본에도 그 사실이 실린다 — 현재 값이 있는 줄에만', async () => {
  await fresh(); ledger('bm:1', 'Pw-1!'); ledger('bm:2', 'Pw-2!'); ledger('bm:3', 'Pw-3!'); ledger('bm:4', null, { plan: 'Pw-p!', planOp: 'x' }); ledger('bm:5', 'Pw-5!'); ledger('bm:6', 'Pw-6!'); db.run("UPDATE ledger SET doubt = 9 WHERE key IN ('bm:1', 'bm:4', 'bm:6')"); ledger('bm:7', 'Pw-7!', { at: 20 }); db.run("UPDATE ledger SET doubt = 9 WHERE key = 'bm:7'");   // 6 = 바뀌었을 수 있다 · 7 = 그 뒤 새로 검증됐다
  for (const [k, why] of [['bm:1', 'other-server'], ['bm:2', 'elsewhere'], ['bm:3', null], ['bm:4', 'other-server']]) db.run("INSERT INTO ledger_stale (key, account, ts, why) VALUES (?, 'root', 5, ?)", k, why);
  const pass = 'Very-Long-Passphrase-2026!'; const out = await Off.exportLedger(pass, { by: 'alice' }); const opened = await Off.openBundle(out.text, pass);
  assert.deepEqual(Object.fromEntries(opened.payload.rows.map((r) => [r.key, r.currentIssue ?? '-'])), { 'bm:1': 'other-server', 'bm:2': 'elsewhere', 'bm:3': 'rejected', 'bm:4': '-', 'bm:5': '-', 'bm:6': 'maybe-elsewhere', 'bm:7': '-' });
});

/* ═══ 4. 엣지가 올린 목록 — 받은 때의 등록 주소 ═══ */

const PUSH = (moref, o = {}) => ({ vcenter: { id: 'vcE', name: 'vcE', status: 'connected', instanceUuid: 'U-1', ...o }, hosts: [], vms: [{ id: `vcE:${moref}`, vcenterId: 'vcE', name: 'srv-1', guestOS: 'Rocky Linux 9 (64-bit)', powerState: 'POWERED_ON', toolsStatus: 'RUNNING', ipAddress: '10.5.0.1', instanceUuid: 'iu-1' }], datastores: [], networks: [], alarms: [] });

test('위임 vCenter 의 목록은 받은 때의 등록 주소를 지닌다 — 주소를 고친 뒤 다음 보고가 올 때까지 앞 vCenter 의 VM 에 보내지 않는다', async () => {
  await fresh(); const site = { collectMode: 'site', remoteAgent: 'edge-a', managedBy: 'corp', corpAgent: 'edge-a' }; vcs(['vcE', HOME, site]);
  Inv.setInventory('vcE', PUSH('vm-1'), 'edge-a', new Date().toISOString(), { host: HOME }); assert.equal(Inv.getInventory('vcE').from, HOME);
  Inv.setInventory('vcE', { vcenter: { id: 'vcE', status: 'unreachable' }, hosts: [], vms: [] }, 'edge-a', new Date().toISOString(), { host: 'https://10.1.0.9' }); assert.deepEqual([Inv.getInventory('vcE').from, Inv.getInventory('vcE').data.vms.length], [HOME, 1], '앞 목록을 지킬 때는 그 목록의 주소도 지킨다');
  Inv.setInventory('vcE', PUSH('vm-1'), 'edge-a', new Date().toISOString(), { host: HOME });
  await store.refresh(); assert.equal(store.snapshot.collectedFrom.get('vcE'), HOME); assert.equal(JSON.stringify(store.snapshot).includes('collectedFrom'), false, '응답 · 저장에 실리지 않는다');
  const one = async () => (await T.loadTargets('os')).rows.find((r) => r.reg === 'vm:vcE:vm-1'); const t = await one(); assert.equal(t.channel, 'guest', '전제');
  const now = async () => (await T.execNow('os'))({ key: t.key, corp: 'vcE', ref: { vcUuid: t.seat.vcUuid, vcAddr: t.seat.vcAddr, vmUuid: t.seat.vmUuid } }).reason; assert.equal(await now(), '');
  vcs(['vcE', 'https://10.1.0.9', site]); await store.refresh(); assert.equal(await now(), 'other-server', '등록 주소를 고쳤는데 목록은 앞 주소에서 받은 것이다');
  Inv.setInventory('vcE', PUSH('vm-1', { instanceUuid: 'U-2' }), 'edge-a', new Date().toISOString(), { host: 'https://10.1.0.9' }); await store.refresh(); assert.equal(await now(), 'other-server', '새 vCenter 다'); assert.equal((await one()).seat.vcUuid, 'u-2');
  // 주소를 모르고 받은 것(앞 판이 저장해 둔 목록)은 모르는 것이다 — 막지 않는다
  Inv.setInventory('vcE', PUSH('vm-1'), 'edge-a', new Date().toISOString()); assert.equal('from' in Inv.getInventory('vcE'), false); await store.refresh(); assert.equal(store.snapshot.collectedFrom.has('vcE'), false);
});

test('엣지가 올린 목록을 받는 라우트가 그때 등록된 주소를 함께 적는다', async () => {
  await fresh(); process.env.CENTRAL_TOKEN ||= 'tok-old3124'; const { config } = await import('../src/config.js'); const { centralRouter, _resetVcModesForTest } = await import('../src/routes/central.js'); const express = (await import('express')).default;
  const was = config.central.token; config.central.token = 'tok-old3124'; const app = express(); app.use(express.json()); app.use('/c', centralRouter); const srvr = await new Promise((r) => { const x = app.listen(0, '127.0.0.1', () => r(x)); });
  const push = async (body) => { const r = await fetch(`http://127.0.0.1:${srvr.address().port}/c/inventory`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Central-Token': 'tok-old3124' }, body: JSON.stringify({ agent: 'edge-a', vcenterId: 'vcR', ...body }) }); return r.status; };
  try {
    vcs(['vcR', HOME, { collectMode: 'site' }]); _resetVcModesForTest(); const good = { ...PUSH('vm-1'), vcenter: { id: 'vcR', status: 'connected' }, vms: [{ id: 'vcR:vm-1', vcenterId: 'vcR', name: 'srv-1' }] };
    assert.equal(await push(good), 200); assert.equal(Inv.getInventory('vcR').from, HOME);
    vcs(['vcR', 'https://10.1.0.9', { collectMode: 'site' }]); _resetVcModesForTest(); assert.equal(Inv.getInventory('vcR').from, HOME, '받은 때의 주소다'); assert.equal(await push(good), 200); assert.equal(Inv.getInventory('vcR').from, 'https://10.1.0.9');
  } finally { config.central.token = was; await new Promise((r) => srvr.close(r)); }
});

/* ═══ 5. 겹침 확인 — 포트만 다른 재등록 · 만드는 사이에 잡힌 서버 ═══ */

test('지웠다 **포트만 바꿔** 다시 등록한 같은 이름의 서버는 두 회차가 함께 잡지 않고 거부 횟수도 이어 센다 — 이름을 모르거나 다르면 다른 서버일 수 있다', async () => {
  await fresh(); const one = (id, name, port, o = {}) => ({ ...lin(id, { key: `bm:${id}`, reg: `bm:${id}`, name, kind: 'bm-linux', channel: 'ssh', ip: '10.7.8.1', port, ...o }), hostName: name, seat: T.seatOfReg(`bm:${id}`, { host: '10.7.8.1', port, family: 'linux' }) });
  const list = [one('p1', 'web-01', 22), one('p2', 'web-01.corp.example', 2222), one('p3', 'db-01', 2223), one('p4', '10.7.8.1', 2224), one('p5', '10.7.8.1', 2225)];
  list.push({ ...one('p6', 'web-01', 443), key: 'idrac:p6', reg: 'idrac:p6', kind: 'idrac', channel: 'idrac', seat: T.seatOfReg('idrac:p6', { host: '10.7.8.1' }) });   // 같은 주소의 iDRAC — 계정이 다른 장비다
  await Rec.saveRecs(db, list); const kin = Rec.kinIn(db, 'SELECT key FROM recs'); assert.equal(kin.has('idrac:p6'), false); assert.deepEqual([kin.get('bm:p1'), kin.get('bm:p2'), kin.get('bm:p3'), kin.get('bm:p4')], [['bm:p2'], ['bm:p1'], undefined, undefined]);
  assert.deepEqual([Rec.peersOf(db, 'bm:p1'), Rec.nearOf(db, 'bm:p1')], [[], ['bm:p2']], '값은 주고받지 않고 횟수만 센다');
  assert.deepEqual([...(await Rec.kinOfAll(db, list.map((r) => r.key)))].sort(), [['bm:p1', ['bm:p2']], ['bm:p2', ['bm:p1']]]);
});

test('겹침은 트랜잭션 안에서 다시 본다 — 미리 찾은 뒤에 다른 회차가 잡은 서버와 그 서버의 다른 번호도 뺀다', async () => {
  await fresh(); const one = (id) => ({ ...lin(id, { key: `bm:${id}`, reg: `bm:${id}`, name: 'web-01', kind: 'bm-linux', channel: 'ssh', ip: '10.7.8.1' }), hostName: 'web-01', seat: T.seatOfReg(`bm:${id}`, { host: '10.7.8.1', port: 22, family: 'linux' }) });
  await Rec.saveRecs(db, [one('q1'), one('q2')]); const other = { ...one('q3'), seat: T.seatOfReg('bm:q3', { host: '10.7.8.3', port: 22, family: 'linux' }) }; await Rec.saveRecs(db, [other]);
  const none = await O.openHolders(db, ['bm:q1', 'bm:q3']); assert.deepEqual([none().held.size, none().kin.size], [0, 0]);
  op('h1', 'bm:q2', A, { status: 'idle', state: 'pending', filled: 2 }); let now = none(); assert.deepEqual([[...now.held], [...now.kin]], [[['bm:q2', 'h1']], [['bm:q1', 'h1']]], '미리 찾을 때는 없던 회차다');
  const held = await O.openHolders(db, ['bm:q1', 'bm:q3']); now = held(); assert.deepEqual([...now.kin], [['bm:q1', 'h1']], '미리 찾은 것'); db.run("UPDATE ops SET status = 'done' WHERE id = 'h1'"); now = held(); assert.deepEqual([now.held.size, now.kin.size], [0, 0], '그 사이 닫힌 회차는 잡고 있지 않다');
  db.run("UPDATE ops SET status = 'idle' WHERE id = 'h1'"); assert.deepEqual([(await O.openHolders(db, ['bm:q1'], 'h1'))().held.size], [0], '자기 회차는 뺀다');
});
