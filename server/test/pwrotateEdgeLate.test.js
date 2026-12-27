// 법인 엣지의 뒤늦은 확정 — 바꾼 직후 연결이 끊겨 ‘검증’ 으로 확정한 서버. 첫 검증 묶음에는 바꾸기 전의 값이 실리지 않아, 엣지가 같은 서버인지 확실하지 않은 등록 항목에 새 비밀번호를 적지도 말하지도 않았다(중앙에서 도는 같은 서버는 적었다 — 재현).
//   이제 계정마다 바꾸기 전 값들의 지문을 싣는다(값은 싣지 않는다): 그 값이 그대로인 자리에만 적고, 일부러 적지 않는 자리면 말한다.
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as K from './_pwSplitKit.js';

const { acct, add, byRef, vm, ready, go, again, raw, box, stateOf, SHARED, U, R, L } = K;
const I = await import('../src/idrac/registry.js'); const MARK = 'edge-mark-key-for-test'; const m = (v) => L.edgeMark(MARK, v); const OLD = 'Before#Older-7'; const NEW = 'New#late-abcDEF9';
const mon = (n, over) => add(n, { username: 'monitor', password: SHARED, vcenterId: '', ...over });
/** 첫 검증 묶음 하나를 엣지가 돌린다(중앙의 원장 없이 — 엣지가 한 일만 본다) */
const late = async (n, was, { row = {}, over = null, markKey = MARK, split = true } = {}) => {
  const host = `10.8.0.${n}`; box.set(host, NEW); const key = row.key || `vm:vcA:vm-${n}`; const secrets = { tries: [], rootTries: [], plan: null, verify: [{ account: 'monitor', value: NEW, direct: true }], via: null, ...(was === undefined ? {} : { was }), ...(over ? { over } : {}) };
  const p = K.E.enqueueEdgeJob('edge-a', 'verify', { credSync: true, split, targets: [{ key, channel: 'guest', family: 'linux', host, port: 0, vcenterId: 'vcA', sameIp: '', want: ['monitor'], opts: {}, ...row }] }, { targets: { [key]: secrets }, ...(markKey ? { markKey } : {}) }); await K.asEdge(() => K.W.runPwRotateWorkerOnce());
  const r = await p; assert.equal(r.ok, true, JSON.stringify(r)); const c = r.result.credsync; assert.ok(!JSON.stringify(c).includes(SHARED) && !JSON.stringify(c).includes(NEW), '값을 싣지 않는다'); return [c.updated, c.failed, c.unsaved.map((x) => x.code)];
};

test('첫 검증 — 같은 서버인지 확실하지 않은 항목의 값이 바꾸기 전의 값이면 새 값을 적는다 · 그 값이 아니면 다른 서버라 그대로 두고 말하지 않는다', async () => {
  const id = mon(1); assert.deepEqual(await late(1, { monitor: [m(SHARED)] }), [1, 0, []]); assert.equal(raw(id).password, NEW); assert.deepEqual(await late(1, { monitor: [m(SHARED)] }), [0, 0, []], '이미 새 값이면 할 일이 없다');
  const other = mon(2, { password: 'Other#Own-2' }); assert.deepEqual(await late(2, { monitor: [m(SHARED), m(OLD)] }), [0, 0, []]); assert.equal(raw(other).password, 'Other#Own-2');
  const older = mon(3, { password: OLD }); assert.deepEqual(await late(3, { monitor: ['', m(OLD)] }), [1, 0, []], '법인만 모르는 항목은 그 앞의 값이어도 이 서버의 것이다'); assert.equal(raw(older).password, NEW);
  const ref = byRef(4, acct({ corp: '' }), { vcenterId: '' }); assert.deepEqual(await late(4, { monitor: [m(SHARED)] }), [1, 0, []], '도는 사이 줄이 없어진 공통 계정 서버 — 줄을 두지 않으면 공통 비밀번호가 나가 그 계정이 멈춘다'); assert.equal(raw(ref).split?.password, NEW);
});

test('첫 검증 — SSH 포트로 갈린 항목은 바로 앞의 값일 때만 적는다(중앙과 같은 규칙). 바로 앞의 값을 모르면 적지 않는다', async () => {
  const a = mon(5, { vcenterId: 'vcA', port: 2222 }); assert.deepEqual(await late(5, { monitor: [m(SHARED), m(OLD)] }), [1, 0, []]); assert.equal(raw(a).password, NEW);
  const b = mon(6, { vcenterId: 'vcA', port: 2222, password: OLD }); assert.deepEqual(await late(6, { monitor: [m(SHARED), m(OLD)] }), [0, 0, []]); assert.deepEqual(await late(6, { monitor: ['', m(OLD)] }), [0, 0, []]); assert.equal(raw(b).password, OLD);
});

test('첫 검증 — 일부러 적지 않는 자리(복제본과 주소가 겹침 · 같은 장비인지 모르는 iDRAC 줄)는 바꾸기 전의 값일 때만 알린다', async () => {
  const id = mon(7, { vcenterId: 'vcA' }); assert.deepEqual(await late(7, { monitor: [m(SHARED)] }, { row: { sameIp: 'vc' } }), [0, 0, ['same-host-unsure']]); assert.deepEqual(await late(7, { monitor: ['', m(SHARED)] }, { row: { sameIp: 'vc' } }), [0, 0, ['same-host-unsure']]); assert.equal(raw(id).password, SHARED);
  assert.deepEqual(await late(7, { monitor: [m(OLD)] }, { row: { sameIp: 'vc' } }), [0, 0, []], '모르는 값이면 다른 서버다');
  // 적지 않는 자리의 값은 다른 자리의 증거가 되지 않는다 — 포트로 갈린 항목은 여전히 바로 앞의 값일 때만 적는다
  const h1 = mon(15, { password: OLD }); const h2 = add(115, { host: '10.8.0.15', username: 'monitor', password: OLD, vcenterId: 'vcA', port: 2222 }); assert.deepEqual(await late(15, { monitor: [m(SHARED), m(OLD)] }, { row: { sameIp: 'any' } }), [0, 0, ['same-host-unsure']]); assert.deepEqual([raw(h1).password, raw(h2).password], [OLD, OLD]);
  const ip = '10.8.0.8'; const put = (rows) => assert.equal(I.importServers(rows.map((x) => ({ name: x.id, host: ip, username: 'monitor', password: SHARED, ...x })), 'replace').ok, true); put([{ id: 'x', serviceTag: 'TAGAAA1' }, { id: 'y', serviceTag: 'TAGBBB2' }, { id: 'z' }]);
  const key = 'idrac:central'; const r = await K.C.syncEdgeStored({ mode: 'verify', enabled: true, markKey: MARK, targets: [{ key, channel: 'idrac', family: 'device', host: ip, port: 443, vcenterId: 'vcA' }], results: [{ key, accounts: [{ account: 'monitor', state: 'changed' }] }], secrets: { [key]: { verify: [{ account: 'monitor', value: NEW }], was: { monitor: [m(SHARED)] } } } }); assert.deepEqual([r.updated, r.failed, r.unsaved.map((x) => x.code)], [1, 0, ['same-bmc-unsure']]);
  assert.deepEqual(I.loadRegistry().map((s) => s.password === NEW), [false, false, true]); I.importServers([], 'replace');
});

test('첫 검증 — 자리마다 바꾸기 전의 값이 다르면 가장 최근 값의 자리에 적고 나머지는 말한다', async () => {
  const a = mon(9); const b = add(109, { host: '10.8.0.9', username: 'monitor', password: OLD, vcenterId: '' }); assert.deepEqual(await late(9, { monitor: [m(SHARED), m(OLD)] }), [1, 0, ['same-host-unsure']]); assert.deepEqual([raw(a).password, raw(b).password], [NEW, OLD]);
});

test('섞인 판 — 지문을 싣지 않는 옛 중앙 · 열쇠가 없는 설치 · 모양이 틀린 칸이면 예전처럼 적지도 말하지도 않는다. 재검증(over)이 있으면 그 규칙만 본다', async () => {
  const id = mon(10); for (const was of [undefined, null, 'x', [], { monitor: m(SHARED) }, { monitor: { 0: m(SHARED) } }, { monitor: [1, null, {}, 'x'.repeat(500)] }, { other: [m(SHARED)] }]) assert.deepEqual(await late(10, was), [0, 0, []], JSON.stringify(was) || 'undefined'); assert.deepEqual(await late(10, { monitor: [m(SHARED)] }, { markKey: '' }), [0, 0, []]);
  // over 와 was 가 함께 와도 재검증의 규칙만 본다 — was 에만 있는 값의 자리를 말하지 않는다
  const ip = '10.8.0.110'; I.importServers([{ id: 'x', serviceTag: 'TAGAAA1' }, { id: 'y', serviceTag: 'TAGBBB2' }, { id: 'z', password: OLD }].map((x) => ({ name: x.id, host: ip, username: 'monitor', password: SHARED, ...x })), 'replace'); const key = 'idrac:central';
  const both = await K.C.syncEdgeStored({ mode: 'verify', enabled: true, markKey: MARK, targets: [{ key, channel: 'idrac', family: 'device', host: ip, port: 443, vcenterId: 'vcA' }], results: [{ key, accounts: [{ account: 'monitor', state: 'changed' }] }], secrets: { [key]: { verify: [{ account: 'monitor', value: NEW }], over: { monitor: [m(OLD)] }, was: { monitor: [m(SHARED)] } } } }); assert.deepEqual([both.updated, both.unsaved], [1, []]); I.importServers([], 'replace');
  assert.deepEqual(await late(10, { monitor: [m(SHARED)] }, { over: { monitor: [] } }), [0, 0, []]); assert.equal(raw(id).password, SHARED);
});

/* ── 중앙이 싣는 것 ───────────────────────────────────────────────────── */
fs.writeFileSync(path.join(K.tmp, 'vcenters.json'), JSON.stringify({ vcenters: [{ id: 'vcA', name: 'KR-SEL', host: 'a', collectMode: 'site', remoteAgent: 'edge-a' }] })); const { config } = await import('../src/config.js'); config.dataSource = 'live';
const rowsOf = (names, vms) => K.rowsOf(names, vms, { where: { where: 'edge', agent: 'edge-a' } }); const sent = (kind) => K.wire.filter((o) => o.kind === kind).map((o) => o.secretArgs?.targets?.['vm:vcA:vm-21']).filter(Boolean);
/** 바꾼 직후 연결이 끊긴 회차 → 사람이 ‘검증’ 을 누른다 */
const lost = async (name) => { K.wire.length = 0; const op = await K.withEdge(() => ready(name, rowsOf(['vm21'], [vm(21)]))); const before = box.get('10.8.0.21'); K.ctl.how = () => 'ok'; K.ctl.after = () => { K.ctl.how = (t) => (t.host === '10.8.0.21' ? 'mute' : 'ok'); };
  await K.withEdge(() => go(op)); K.ctl.after = null; K.ctl.how = () => 'ok'; assert.notEqual(stateOf(op, 'vm:vcA:vm-21'), 'changed', '전제 — 결과를 모른다'); await K.withEdge(() => K.quiet(async () => { const v = await R.startVerify(op.id, {}); await v.done; })); assert.equal(stateOf(op, 'vm:vcA:vm-21'), 'changed'); return { op, before }; };

test('중앙은 첫 검증 묶음에만 바꾸기 전 값들의 지문을 싣는다 — 첫 칸이 바로 앞의 값이다. 변경 묶음에는 없고, 재검증 묶음에는 예전처럼 over 가 간다', async () => {
  const id = mon(21); const key = await L.edgeKey(); const em = (v) => L.edgeMark(key, v); const one = await lost('늦은 확정'); const [w] = sent('verify'); assert.equal(w.was.monitor[0], em(one.before), '원장에 아직 값이 없던 서버 — 사전 점검에서 통한 후보'); assert.equal(w.over, undefined); assert.ok(sent('change').length > 0 && sent('change').every((x) => x.was === undefined)); assert.ok(!JSON.stringify(w.was).includes(SHARED)); assert.equal(raw(id).password, box.get('10.8.0.21'));
  K.wire.length = 0; await K.withEdge(() => again(one.op)); assert.ok(sent('verify').length > 0 && sent('verify').every((x) => x.was === undefined && Array.isArray(x.over?.monitor)));
  // 두 번째 회차 — 바로 앞의 값은 원장의 현재 값이고, 그 앞의 값도 뒤에 있다
  await K.quiet(() => R.closeOp(one.op.id, { by: 'alice' })); const two = await lost('늦은 확정 2'); const list = sent('verify')[0].was.monitor; assert.equal(list[0], em(two.before)); assert.ok(list.indexOf(em(SHARED)) > 0); assert.ok(list.every((x) => typeof x === 'string' && x.length <= 22));
});

test('지문을 만드는 함수 — root 는 root 로 통한 후보를 먼저 본다 · 후보에 없는 지문이면 원장의 현재 값 · 아무것도 모르면 첫 칸이 비어 있다', async () => {
  const key = await L.edgeKey(); const em = (v) => L.edgeMark(key, v); const fp = (v) => L.fingerprint(v); const cands = [{ fp: await fp('Cand#Login-1'), value: 'Cand#Login-1' }, { fp: await fp('Cand#Root-2'), value: 'Cand#Root-2' }]; const combo = JSON.stringify({ a: 'monitor', fp: cands[0].fp, rfp: cands[1].fp });
  const run = async (k, c, accounts) => (await U.firstMarks(key, [{ key: k, combo: c, accounts }], cands)).get(k); const got = await run('vm:vcA:vm-900', combo, ['monitor', 'root', 'extra']); assert.deepEqual([got.monitor[0], got.root[0], got.extra], [em('Cand#Login-1'), em('Cand#Root-2'), ['']]);
  const cur = (await L.currentValue('vm:vcA:vm-21', 'monitor')).value; assert.equal((await run('vm:vcA:vm-21', '', ['monitor'])).monitor[0], em(cur)); assert.equal((await run('vm:vcA:vm-21', JSON.stringify({ a: 'monitor', fp: 'unknownfp' }), ['monitor'])).monitor[0], em(cur)); assert.equal((await run('vm:vcA:vm-21', combo, ['monitor'])).monitor[0], em('Cand#Login-1'), '방금 로그인에 통한 값이 원장보다 최근이다');
});
