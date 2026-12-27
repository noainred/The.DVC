// 랙 실장도 — 2026-12-23 75회차(비밀번호 변경): 이 서버를 **지금 누가 맡고 어느 장비인가** 를 한 자리에서 답한다(targets.execAt · deviceNow.js · nowAt.js).
//   R75L-1(74회차가 만듦 · 높음): 엣지에 맡긴 물리 서버(서버 등록의 agent)로 갈 비밀번호가 중앙에서 나갔다 — 중앙 망의 같은 사설 주소 장비가 바뀌고 '변경됨' 이 됐다.
//   R75S-1(74회차가 덜 고친 것): 등록에서 지운 vCenter 의 iDRAC 이 둘째 등록이면 옛 비밀번호가 말없이 남았다.
//   R75S-2(74회차가 덜 고친 것): 엣지가 맡은 iDRAC 의 장비 교체 — 엣지가 새 태그를 올려도 앞 장비의 지금 비밀번호를 보냈다.
//   R75S-3(main 부터): 담당 엣지를 바꾸거나 정할 수 없게 된 뒤에도, 도는 중에 바꿔도 앞 엣지로 보냈다.   R75S-5(74회차): 화면의 '실행 위치' 가 실제로 보낸 곳과 달랐다.
//   R75L-2(74회차): 관문이 뺀 서버는 주소를 되돌려도 그 회차에서 이어 할 길이 없었다.   R75S-6: 시험 공백 일곱 줄.
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pwRig } from './_pwRig.js';

const G = await pwRig('rackr75s', { edge: 'Edge-A' }); const { S, BM, IDR, R, C, V, L, St, DB, store, fleet, sent, hook, targets, note, mk, wait, run, close, reverify, addI, addB, scan, osOf, idracOf, tmp } = G;
const T = await import(`${S}/pwrotate/targets.js`); const N = await import(`${S}/pwrotate/nowAt.js`); const Q = await import(`${S}/pwrotate/edgeOps.js`); const W = await import(`${S}/agent/pwrotateWorker.js`);
const RI = await import(`${S}/collector/remoteInventory.js`); const CO = await import(`${S}/collector/registry.js`); const INVC = await import(`${S}/central/inventory.js`); const IINV = await import(`${S}/idrac/invCache.js`); const { deviceReader } = await import(`${S}/pwrotate/deviceNow.js`);
/* 엣지 둘(Edge-A · Edge-B)이 이 프로세스 안에서 일감을 꺼내 간다 — 누가 접속했는지는 via 가 적는다 */
const via = []; let who = '중앙'; const push = sent.push.bind(sent); sent.push = (x) => { via.push([who, x[0], x[2]]); return push(x); };
let busy = false; const work = async (edge) => { for (const j of Q.takeEdgeJobs(edge, { startAck: true })) { if (!Q.startEdgeJob(j.id, edge).go) continue; who = edge; try { Q.completeEdgeJob(j.id, edge, await W.runPwRotateJob(j, { receivedAt: Date.now(), _syncEdge: async () => null })); } finally { who = '중앙'; } } };
const pump = async () => { if (busy) return; busy = true; try { await work('Edge-A'); await work('Edge-B'); } finally { busy = false; } }; let tick = setInterval(pump, 5);
after(() => { clearInterval(tick); G.done(); });
const one = async (op, key) => (await targets(op)).get(key); const by = (h) => [...new Set(via.filter((x) => x[1] === h).map((x) => x[0]))]; const cur = async (key) => (await L.currentValue(key, 'root')).value;
const VC = path.join(tmp, 'vcenters.json'); const VC0 = fs.readFileSync(VC, 'utf8'); const vcs = (fn) => { const j = JSON.parse(VC0); fs.writeFileSync(VC, JSON.stringify({ vcenters: fn(j.vcenters) })); };
const assign = (agent, up = agent) => { vcs((l) => l.map((v) => (v.id === 'vcE' ? { ...v, remoteAgent: agent } : v))); if (up) INVC.setInventory('vcE', { hosts: [], vms: [] }, up, Date.now()); };
const back = () => { fs.writeFileSync(VC, VC0); INVC.dropInventory('vcE'); via.length = 0; sent.length = 0; };
const edgeSees = (agent, list) => RI.setCollectorServers(agent, agent, list.map(([ip, tag, reg = tag]) => ({ id: ip, name: ip, host: `https://${ip}`, vcenterId: 'vcE', serviceTag: reg, type: 'idrac', inv: tag ? { system: { serviceTag: tag }, collectedAt: Date.now() } : null })));

test('R75L-1 엣지에 맡긴 물리 서버 — 사전 점검 · 변경 모두 그 엣지가 한다(이 포탈은 접속하지 않는다) · 중앙의 같은 사설 주소를 바꿔도 그 서버의 저장 비밀번호는 그대로다', async () => {
  const e = addB('edge-db01', '10.70.0.7', { vcenterId: 'vcE', agent: 'Edge-A' }); const op = await run('bm-edge', [e]); const t = await one(op, e); assert.deepEqual([t.state, t.exec, by('10.70.0.7')], ['changed', 'edge:Edge-A', ['Edge-A']]); assert.equal(osOf(e).password, fleet.get('10.70.0.7').root); await close(op);
  const c = addB('kr-db05', '10.70.0.5', { vcenterId: 'vcC' }); const x = addB('edge-db05', '10.70.0.5', { vcenterId: 'vcE', agent: 'Edge-A', password: 'EDGE-PW' }); via.length = 0;
  const op2 = await run('bm-same', [c]); assert.equal((await one(op2, c)).state, 'changed'); assert.deepEqual(by('10.70.0.5'), ['중앙']); assert.equal(osOf(x).password, 'EDGE-PW'); assert.equal(osOf(c).password, fleet.get('10.70.0.5').root); await close(op2); back();
});

test('R75L-1 누가 맡는가 — 대상 목록이 답하는 곳과 보내기 직전에 묻는 곳이 종류 · 설정마다 같다', async () => {
  const d = await DB.pwDb(); const ks = [addI('W1', '10.70.1.1'), addI('W2', '10.70.1.2', { vcenterId: 'vcE' }), addI('W3', '10.70.1.3', { vcenterId: '' }), addI('W4', '10.70.1.4', { vcenterId: 'vcGONE' }), addB('w5', '10.70.1.5'), addB('w6', '10.70.1.6', { vcenterId: 'vcE' }), addB('w7', '10.70.1.7', { vcenterId: 'vcE', agent: 'Edge-A' }), addB('w8', '10.70.1.8', { vcenterId: 'vcC', agent: 'Edge-B' })];
  for (const [id, agent] of [['x1', ''], ['x2', 'Edge-B']]) d.run('INSERT INTO extra_targets (id, corp, kind, name, host, port, agent, note, created_at) VALUES (?,?,?,?,?,?,?,?,?)', id, 'vcE', 'bm-linux', id, `10.70.1.2${id.slice(1)}`, 22, agent, '', 1);
  const keep = store.snapshot; const vm = (vc, n) => ({ id: `${vc}:vm-${n}`, name: `g${n}`, vcenterId: vc, moref: `vm-${n}`, guestOS: 'Ubuntu Linux (64-bit)', ipAddress: `10.70.2.${n}`, powerState: 'POWERED_ON', toolsStatus: 'RUNNING', instanceUuid: `u-${n}` }); const host = (vc, n) => ({ id: `${vc}:host-${n}`, name: `esx${n}`, vcenterId: vc, mgmtIp: `10.70.3.${n}`, serviceTag: `EX${n}` });
  store.snapshot = { ...keep, vms: [vm('vcC', 1), vm('vcE', 2)], hosts: [host('vcC', 1), host('vcE', 2)] }; const seen = {};
  const cfg = { 그대로: () => {}, '다른 엣지가 올림': () => INVC.setInventory('vcE', { hosts: [], vms: [] }, 'Edge-Z', Date.now()), '담당 엣지 없음': () => assign('', ''), '담당을 바꿈': () => assign('Edge-B'), '이 포탈이 맡음': () => vcs((l) => l.map(({ collectMode: _c, remoteAgent: _r, ...v }) => v)), '등록에서 뺌': () => vcs((l) => l.filter((v) => v.id !== 'vcE')) };
  try {
    for (const [name, set] of Object.entries(cfg)) {
      set(); const rows = [...(await T.loadTargets('os')).rows, ...(await T.loadTargets('idrac')).rows, ...(await T.loadTargets('esxi')).rows]; const idx = await N.nowIndex(d); const ref = (r) => JSON.stringify({ host: r.ip, port: r.port, uuid: r.uuid, vcenterId: r.vcenterId || r.corp });
      for (const r of rows) assert.equal(idx.exec({ key: r.key, ref: ref(r), channel: r.channel }), r.exec, `${name} ${r.key}`); for (const k of [...ks, 'x:x1', 'x:x2', 'vm:vcC:vm-1', 'vm:vcE:vm-2']) assert.ok(rows.some((r) => r.key === k), `${name} ${k}`);
      seen[name] = ['idrac:W2', 'vm:vcE:vm-2', ...ks.slice(5, 7)].map((k) => rows.find((r) => r.key === k).exec); if (name === '그대로') { assert.ok(rows.some((r) => r.key.startsWith('esxi:')), 'ESXi 도 견준다'); assert.deepEqual([ks[0], ks[2], ks[3], ks[4], ks[7], 'x:x1', 'x:x2'].map((k) => rows.find((r) => r.key === k).exec), ['local', 'local', 'local', 'local', 'edge:Edge-B', 'local', 'edge:Edge-B']); } back();
    }
  } finally { store.snapshot = keep; d.run('DELETE FROM extra_targets'); back(); }
  assert.deepEqual(seen, { 그대로: ['edge:Edge-A', 'edge:Edge-A', 'local', 'edge:Edge-A'], '다른 엣지가 올림': ['conflict', 'conflict', 'local', 'edge:Edge-A'], '담당 엣지 없음': ['none', 'none', 'local', 'edge:Edge-A'], '담당을 바꿈': ['edge:Edge-B', 'edge:Edge-B', 'local', 'edge:Edge-A'], '이 포탈이 맡음': ['local', 'local', 'local', 'edge:Edge-A'], '등록에서 뺌': ['local', 'none', 'local', 'edge:Edge-A'] });
});

test('R75S-3 맡은 곳을 정할 수 없으면 어느 쪽으로도 보내지 않는다 — 끝난 것으로 적지 않고 대기로 두어, 정해지면 이어서 한다', async () => {
  const k = addI('C1', '10.71.0.1', { vcenterId: 'vcE' }); const c = addI('C2', '10.71.0.2'); let n = 0;
  const op = await run('conf', [k, c], { between: () => { INVC.setInventory('vcE', { hosts: [], vms: [] }, 'Edge-Z', Date.now()); n = via.length; } }); let t = await one(op, k);
  assert.deepEqual([t.state, t.reason || '', t.wave, (await one(op, c)).state], ['pending', '', -1, 'changed']); assert.match(t.detail, /^변경 안 함 — 이 서버를 맡은 곳\(이 포탈이나 법인 엣지\)을 지금 정할 수 없습니다/); assert.match(await note(op), /맡은 곳\(이 포탈이나 법인 엣지\)을 정할 수 없는 서버에는 보내지 않았습니다/); assert.deepEqual([...new Set(via.slice(n).map((x) => x[1]))], ['10.71.0.2']);
  await wait(R.startPrecheck(op, { all: true })).catch(() => {}); t = await one(op, k); assert.equal(t.state, 'pending'); assert.match(t.detail, /^점검 안 함 — 이 서버를 맡은 곳/); assert.equal(by('10.71.0.1').includes('중앙'), false); assert.equal(sent.filter((x) => x[0] === '10.71.0.1').length, 1, '처음 점검 한 번뿐');
  back(); await wait(R.startPrecheck(op, { all: true })); t = await one(op, k); assert.deepEqual([t.state, t.detail || ''], ['pending', '']); await wait(R.startWave(op, { by: 'alice', ackAttention: true })); t = await one(op, k); assert.deepEqual([t.state, t.exec], ['changed', 'edge:Edge-A']); assert.deepEqual(by('10.71.0.1'), ['Edge-A']); await close(op);
  // 재검증도 — 사람이 누른 것은 까닭을 말한다
  INVC.setInventory('vcE', { hosts: [], vms: [] }, 'Edge-Z', Date.now()); sent.length = 0; await close(op).catch(() => {}); const re = await R.startVerify(op, { re: true }); assert.deepEqual([re.started, re.moved], [1, 1], '누른 사람에게 하지 않는 대수를 말한다'); await re.done; assert.equal(sent.filter((x) => x[0] === '10.71.0.1').length, 0); assert.match((await one(op, k)).detail, /재검증 안 함 — 이 서버를 맡은 곳/); back();
});

test('R75S-3 담당 엣지가 비어도(none) 보내지 않는다 · VM 은 목록에 잠깐 없어도 그 vCenter 를 맡은 곳으로 답한다', async () => {
  const k = addI('N1', '10.71.4.1', { vcenterId: 'vcE' }); let n = 0; const op = await run('none', [k], { between: () => { assign('', ''); n = via.length; } }); const t = await one(op, k);
  assert.deepEqual([t.state, t.wave, via.length - n], ['pending', -1, 0]); assert.match(t.detail, /^변경 안 함 — 이 서버를 맡은 곳/); assert.doesNotMatch(await note(op), /실행 중 오류|가져가지 않았습니다/); back();
  const idx = await N.nowIndex(await DB.pwDb()); const vm = (vc) => ({ key: `vm:${vc}:vm-404`, channel: 'guest', ref: JSON.stringify({ host: '10.71.4.9', uuid: 'u-404', vcenterId: vc }) }); assert.deepEqual([idx.exec(vm('vcE')), idx.exec(vm('vcC')), idx.at(vm('vcE'))], ['edge:Edge-A', 'local', null]); await R.closeOp(op, { cancel: true });
});

test('R75S-3 보내기 직전 — 엣지가 가져가기를 기다리는 사이 · 앞 서버를 하는 사이 맡은 곳이 바뀌면 보내지 않는다', async () => {
  const k = addI('Q1', '10.71.5.1', { vcenterId: 'vcE' }); clearInterval(tick); let op;
  try {
    op = (await mk('queue', [k])).id; const p = await R.startPrecheck(op); let jobs = 0; for (let i = 0; i < 400 && !jobs; i += 1) { await new Promise((r) => { setTimeout(r, 5); }); jobs = Q.edgeQueueSize ? Q.edgeQueueSize('Edge-A') : Number(i > 20); }
    assign('Edge-B'); via.length = 0; await work('Edge-A'); await work('Edge-B'); assert.deepEqual(via, [], '앞 엣지가 뒤늦게 가져가도 아무 서버에도 접속하지 않는다'); await p.done; assert.match(await note(op), /맡은 곳/); assert.equal((await one(op, k)).pre_state ?? null, null);
  } finally { tick = setInterval(pump, 5); back(); }
  await R.closeOp(op, { cancel: true });
  const set = St.loadSettings(); St.saveSettings({ ...set, batchSize: 2, concurrency: 1 }); const [a, b] = [addI('L1', '10.71.5.2'), addI('L2', '10.71.5.3')];
  try { op = await run('late', [a, b], { during: () => { assert.equal(IDR.updateServer('L2', { vcenterId: 'vcE' }).ok, true); via.length = 0; } }); const t = await targets(op); assert.deepEqual([t.get(a).state, t.get(b).state, by('10.71.5.3')], ['changed', 'pending', []]); assert.match(t.get(b).detail, /^변경 안 함 — 이 서버를 맡은 곳/); await R.closeOp(op, { cancel: true }).catch(() => {}); } finally { St.saveSettings(set); back(); }
});

test('R75S-3 한 묶음 안에서 맡은 곳이 갈리면 저마다 제 자리에서 한다 — 그 사이 멈추면 다음 자리는 하지 않는다', async () => {
  const set = St.loadSettings(); St.saveSettings({ ...set, batchSize: 2, concurrency: 1 });
  try {
    for (const stop of [false, true]) {
      const ip = (n) => `10.71.${stop ? 7 : 6}.${n}`; const ks = [1, 2, 3, 4].map((n) => addI(`${stop ? 'H' : 'G'}${n}`, ip(n))); const old = hook.change; let op2 = '';
      const op = await run(`split-${stop}`, ks, { between: (id) => { op2 = id; }, during: () => { assert.equal(IDR.updateServer(`${stop ? 'H' : 'G'}4`, { vcenterId: 'vcE' }).ok, true); via.length = 0; if (stop) hook.login = (h) => { if (h === ip(3)) R.stopOp(op2); return null; }; } }); hook.login = null; hook.change = old; const t = await targets(op);
      assert.deepEqual(by(ip(3)), ['중앙']); assert.deepEqual([by(ip(4)), t.get(ks[2]).state, t.get(ks[3]).state], stop ? [[], 'changed', 'pending'] : [['Edge-A'], 'changed', 'changed']); await R.closeOp(op, { cancel: true }).catch(() => {});
    }
    // 앞 자리가 엣지일 때도 — 엣지가 도는 동안 멈추면 이 포탈의 몫은 시작하지 않는다
    const ip = (n) => `10.71.8.${n}`; const ks = [1, 2, 3, 4].map((n) => addI(`J${n}`, ip(n))); let op3 = ''; const old = hook.change;
    const op = await run('split-edge', ks, { between: (id) => { op3 = id; }, during: () => { assert.equal(IDR.updateServer('J3', { vcenterId: 'vcE' }).ok, true); via.length = 0; hook.login = (h) => { if (h === ip(3)) R.stopOp(op3); return null; }; } }); hook.login = null; hook.change = old; const t = await targets(op);
    assert.deepEqual([by(ip(3)), by(ip(4)), t.get(ks[2]).state, t.get(ks[3]).state], [['Edge-A'], [], 'changed', 'pending']); await R.closeOp(op, { cancel: true }).catch(() => {});
  } finally { St.saveSettings(set); back(); }
});

test('보내지 않은 까닭의 글에는 메모의 칸을 가르는 글자가 없다 — 있으면 다음 결과가 거두지 못하고 조각이 쌓인다', () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, '../src/pwrotate/runner.js'), 'utf8'); const at = src.indexOf('const SKIP_WHY = Object.freeze({'); const texts = [...src.slice(at, src.indexOf('});', at)).matchAll(/^ {2}'?([\w-]+)'?: '([^']+)',$/gm)]; assert.deepEqual(texts.map((m) => m[1]).sort(), ['addr', 'device', 'edge-unread', 'gone', 'moving', 'sealed', 'silent', 'split', 'unread', 'where']);
  for (const [, k, v] of texts) assert.equal(v.includes(' · '), false, k);
});

test('R75S-3 도는 중에 담당 엣지를 바꾸면 남은 서버는 새 엣지로 간다 · R75S-5 화면의 실행 위치는 실제로 보낸 곳이다', async () => {
  const set = St.loadSettings(); St.saveSettings({ ...set, batchSize: 1, concurrency: 1 }); INVC.setInventory('vcE', { hosts: [], vms: [] }, 'Edge-A', Date.now());
  try {
    const ks = [1, 2, 3].map((n) => addI(`M${n}`, `10.71.1.${n}`, { vcenterId: 'vcE' })); let at = 0; const op = await run('mid', ks, { during: () => { assign('Edge-B'); at = via.length; } }); const t = await targets(op);
    assert.deepEqual(ks.map((k) => [t.get(k).state, t.get(k).exec]), [['changed', 'edge:Edge-A'], ['changed', 'edge:Edge-B'], ['changed', 'edge:Edge-B']]); assert.equal(via.slice(at).some((x) => x[0] === 'Edge-A' && x[1] !== '10.71.1.1'), false, '앞 엣지로는 가지 않는다'); await close(op);
  } finally { St.saveSettings(set); back(); }
  for (const [id, from, to, where] of [['S1', 'vcC', 'vcE', 'edge:Edge-A'], ['S2', 'vcE', 'vcC', 'local']]) { const k = addI(id, `10.71.2.${id.slice(1)}`, { vcenterId: from }); const op = await run('show', [k], { between: () => { assert.equal(IDR.updateServer(id, { vcenterId: to }).ok, true); via.length = 0; } }); const t = await one(op, k); assert.deepEqual([t.state, t.exec, by(`10.71.2.${id.slice(1)}`)], ['changed', where, [where === 'local' ? '중앙' : 'Edge-A']]); await close(op); }
  back();
});

test('R75S-3 vCenter 등록부를 못 읽는 동안은 보내지 않는다 — 엣지가 맡은 법인의 서버를 이 포탈의 것으로 보지 않는다', async () => {
  const k = addI('U1', '10.71.3.1', { vcenterId: 'vcE' }); const op = (await mk('unr', [k])).id; const d = await DB.pwDb(); fs.writeFileSync(VC, '{깨짐');
  try { const idx = await N.nowIndex(d); assert.throws(() => idx.exec({ key: k }), (e) => e.status === 503 && /vCenter 등록부\(vcenters\.json\)를 읽지 못해/.test(e.message)); assert.equal(idx.device({ ...idracOf(k), serviceTag: 'UREG1' }).tag, 'ureg1', '어느 장비인지는 이 포탈이 아는 것으로 답한다(보내는 것은 위에서 막힌다)'); await wait(R.startPrecheck(op)).catch(() => {}); assert.deepEqual(by('10.71.3.1'), []); assert.equal((await one(op, k)).state, 'pending'); } finally { back(); }
  await R.closeOp(op, { cancel: true });
});

test('R75S-2 엣지가 맡은 iDRAC 의 장비 교체 — 엣지가 올린 태그로 알아보고, 앞 장비의 지금 비밀번호를 보내지 않는다', async () => {
  const ip = '10.72.0.1'; const k = addI('E1', ip, { vcenterId: 'vcE', serviceTag: 'TAGAAA1' }); edgeSees('Edge-A', [[ip, 'TAGAAA1']]); const op = await run('swap', [k]); await close(op); const old = fleet.get(ip).root;
  fleet.set(ip, { root: 'FACT-9' }); edgeSees('Edge-A', [[ip, 'TAGBBB2']]); IINV.setInventory('E1', { system: { serviceTag: 'TAGBBB2' }, collectedAt: Date.now() });   // 이 시험의 엣지는 같은 프로세스라 등록부도 같다 — 엣지가 자기 장비에서 읽은 것
  assert.equal(idracOf(k).serviceTag, 'TAGAAA1', '중앙 등록부의 태그는 그대로다'); assert.equal((await V.targetsWithStatus('idrac')).rows.find((r) => r.key === k).ledger.moved, 'device'); sent.length = 0;
  assert.match((await reverify(op)).err, /재검증할 서버가 없습니다/); assert.equal(sent.length, 0); const op2 = await run('swap2', [k], { candidates: ['FACT-9'] }); assert.equal((await one(op2, k)).state, 'changed'); assert.equal(sent.some((x) => x[2] === old), false); await close(op2); back();
});

test('R75S-2 · 77회차 어느 장비인가 — 맡은 엣지의 목록에서 같은 접속처 것만 듣는다 · 장비가 답한 새 태그가 이기고, 앞뒤를 모르는데 다르면 답하지 않는다(옛 엣지 — dev 칸이 없다)', () => {
  const say = (host, exec, list = []) => { const d = deviceReader({ list: () => list, place: () => exec })({ id: 'q1', host, serviceTag: 'REG1' }); return d.split ? `갈림:${[...d.tags].sort()}` : d.tag; }; const t = Date.now();
  const rows = (l) => l.map(([ip, tag, reg = tag, at = t]) => ({ id: ip, name: ip, host: `https://${ip}`, vcenterId: 'vcE', serviceTag: reg, type: 'idrac', inv: tag ? { system: { serviceTag: tag }, collectedAt: at } : null }));
  RI.setCollectorServers('Edge-A', 'Edge-A', rows([['10.72.1.1', 'EA1'], ['10.72.1.2', '', 'EAREG'], ['10.72.1.3', 'P1'], ['10.72.1.3', 'P2'], ['10.72.1.4', '0000000', 'To Be Filled By O.E.M.'], ['10.72.1.5', 'RD1', 'RD0'], ['10.72.1.6', 'OLD6', 'OLD6', t - 60_000], ['10.72.1.6', 'NEW6']])); RI.setCollectorServers('Edge-B', 'Edge-B', rows([['10.72.1.1', 'EB1']]));
  const T0 = [['그 엣지의 것', 'https://10.72.1.1', 'edge:Edge-A', 'ea1'], ['다른 엣지의 같은 사설 주소', 'https://10.72.1.1', 'edge:Edge-B', 'eb1'], ['이 포탈이 맡은 것', 'https://10.72.1.1', 'local', 'reg1'], ['엣지가 아직 읽지 못함 — 적힌 것끼리 다르다', 'https://10.72.1.2', 'edge:Edge-A', '갈림:eareg,reg1'], ['장비가 답한 것이 먼저', 'https://10.72.1.5', 'edge:Edge-A', 'rd1'], ['같은 때 읽은 둘로 갈림', 'https://10.72.1.3', 'edge:Edge-A', '갈림:p1,p2,reg1'], ['둘 다 읽었으면 나중 것', 'https://10.72.1.6', 'edge:Edge-A', 'new6'], ['공장 기본 태그', 'https://10.72.1.4', 'edge:Edge-A', 'reg1'], ['엣지가 모르는 주소', 'https://10.72.1.9', 'edge:Edge-A', 'reg1'], ['다른 포트', 'https://10.72.1.1:8443', 'edge:Edge-A', 'reg1'], ['목록이 없는 엣지', 'https://10.72.1.1', 'edge:Edge-Q', 'reg1'], ['정할 수 없음', 'https://10.72.1.1', 'conflict', 'reg1'], ['주소 없음', '', 'edge:Edge-A', 'reg1']];
  for (const [name, host, exec, want] of T0) assert.equal(say(host, exec), want, name);
  // 수집 서버의 번호가 엣지 이름과 다른 보통 등록 — 이름으로 찾아 그 번호의 목록을 본다 · OME(관리 서버) 항목의 태그는 장비의 것이 아니다
  const c = CO.addCollector({ id: 'col-named', name: 'Edge-Named', url: 'https://10.72.9.1:8443', token: 'tok-1234567890abcdef' }, { transport: 'push' }); assert.equal(c.ok, true, JSON.stringify(c)); const id = CO.findCollectorByName('Edge-Named').id; assert.notEqual(id, 'Edge-Named');
  RI.setCollectorServers(id, 'Edge-Named', [...rows([['10.72.9.2', 'NM1']]), { id: 'o', name: 'o', host: 'https://10.72.9.3', type: 'ome', serviceTag: 'OME1', inv: null }]); assert.deepEqual([say('https://10.72.9.2', 'edge:Edge-Named'), say('https://10.72.9.3', 'edge:Edge-Named')], ['nm1', 'reg1']);
});

test('R75S-1 같은 iDRAC 의 둘째 등록 — 어느 쪽의 vCenter 가 등록에서 빠졌어도 새 비밀번호를 함께 적는다', async () => {
  let n = 0; for (const [a, b] of [['vcC', 'vcX'], ['vcX', 'vcC'], ['vcX', 'vcY'], ['vcC', ''], ['vcC', 'vcC'], ['vcD', 'vcC']]) for (const tag of ['TAGDUP', '']) { n += 1; const ip = `10.73.0.${n}`; const x = addI(`D${n}a`, ip, { vcenterId: a, serviceTag: tag && tag + n }); const y = addI(`D${n}b`, ip, { vcenterId: b, serviceTag: tag && tag + n }); const op = await run('dup', [x]); assert.deepEqual([idracOf(x).password, idracOf(y).password], [fleet.get(ip).root, fleet.get(ip).root], `${a} ${b} ${tag}`); await close(op); }
  // 셋째 · 넷째 등록까지(iDRAC · OS) — 엣지에 맡긴 같은 사설 주소는 다른 장비다
  const ip = '10.73.1.1'; const x = [1, 2, 3, 4].map((i) => addI(`T${i}`, ip)); const e = addI('T5', ip, { vcenterId: 'vcE' }); let op = await run('many', [x[0]]); assert.deepEqual(x.map((k) => idracOf(k).password === fleet.get(ip).root), [true, true, true, true]); assert.equal(idracOf(e).password, 'OLD-1'); await close(op);
  const h = '10.73.1.2'; const y = [1, 2, 3, 4].map((i) => addB(`t${i}`, h)); const f = addB('t5', h, { vcenterId: 'vcE', agent: 'Edge-A' }); op = await run('many', [y[0]]); assert.deepEqual(y.map((k) => osOf(k).password === fleet.get(h).root), [true, true, true, true]); assert.equal(osOf(f).password, 'OLD-1'); await close(op); back();
});

test('R75S-1 회차가 도는 사이 맡은 곳을 정할 수 없게 되면 — 같은 법인의 둘째 등록에만 적는다(정할 수 없는 두 법인의 같은 주소는 다른 장비일 수 있다)', async () => {
  const ip = '10.73.2.1'; const x = addI('UL1', ip); const same = addI('UL2', ip); const other = addI('UL3', ip, { vcenterId: 'vcD' }); const lost = (l) => l.map((v) => (v.id === 'vcE' ? v : { ...v, collectMode: 'site', remoteAgent: '' }));
  try { const op = await run('lost', [x], { during: () => vcs(lost) }); assert.equal((await N.nowIndex(await DB.pwDb())).exec({ key: x }), 'none'); assert.deepEqual([x, same, other].map((k) => idracOf(k).password === fleet.get(ip).root), [true, true, false]); await close(op); } finally { back(); }
});

test('R75L-2 단계가 뺀 서버 — 주소를 되돌리면 이 회차에서 다시 대기로 돌려 이어 한다 · 다른 까닭으로 뺀 것은 아니다', async () => {
  const a = addI('Z1', '10.74.0.1'); const b = addI('Z2', '10.74.0.2'); fleet.set('10.74.0.9', { root: 'OLD-1' }); const op = await run('again', [a, b], { between: () => IDR.updateServer('Z1', { host: 'https://10.74.0.9', password: 'OLD-1' }) }); assert.deepEqual([(await one(op, a)).state, (await one(op, a)).reason], ['excluded', 'endpoint-moved']);
  assert.equal(IDR.updateServer('Z1', { host: 'https://10.74.0.1', password: 'OLD-1' }).ok, true); assert.equal((await R.retryTargets(op, [a, b])).reset, 1); let t = await one(op, a); assert.deepEqual([t.state, t.reason || ''], ['pending', '']); await wait(R.startPrecheck(op, { all: true })); await wait(R.startWave(op, { by: 'alice', ackAttention: true })); t = await one(op, a); assert.equal(t.state, 'changed', JSON.stringify(t)); assert.equal(await cur(a), fleet.get('10.74.0.1').root);
  (await DB.pwDb()).run("UPDATE op_targets SET state = 'excluded', reason = 'manual' WHERE op_id = ? AND key = ?", op, b); assert.equal((await R.retryTargets(op, [b])).reset, 0); await R.closeOp(op, {});
});

test('R75S-6 직접 적은 서버(추가 대상) — 지웠거나 포트를 바꾸면 보내지 않는다', async () => {
  const d = await DB.pwDb(); const add = (id, port = 22) => { d.run('INSERT INTO extra_targets (id, corp, kind, name, host, port, agent, note, created_at) VALUES (?,?,?,?,?,?,?,?,?)', id, 'vcC', 'bm-linux', id, `10.75.0.${id.slice(1)}`, port, '', '', 1); fleet.set(`10.75.0.${id.slice(1)}`, { root: 'OLD-1' }); return `x:${id}`; };
  const ks = [add('y1'), add('y2'), add('y3')]; let n = 0; const op = await run('extra', ks, { between: () => { d.run("DELETE FROM extra_targets WHERE id = 'y1'"); d.run("UPDATE extra_targets SET port = 2222 WHERE id = 'y2'"); n = sent.length; } }); const t = await targets(op);
  assert.deepEqual(ks.map((k) => [t.get(k).state, t.get(k).reason || '']), [['excluded', 'target-gone'], ['excluded', 'endpoint-moved'], ['changed', '']]); assert.deepEqual([...new Set(sent.slice(n).map((x) => x[0]))], ['10.75.0.3']); await close(op); d.run('DELETE FROM extra_targets');
});

test('R75S-6 장비 번호를 채우는 주기 — 한 종류의 등록부를 못 읽어도 나머지는 채운다', async () => {
  const d = await DB.pwDb(); const k = scan('10.76.0.1', '', 'vcC'); fleet.set('10.76.0.1', { root: 'OLD-1' }); const op = await run('learn', [k]); await close(op); const ep = () => JSON.parse(d.get('SELECT cur_ep FROM ledger WHERE key = ?', k).cur_ep).u; assert.equal(ep(), '');
  const bad = { at: (t) => { if (t.key === k) return { ep: { ...JSON.parse(d.get('SELECT cur_ep FROM ledger WHERE key = ?', k).cur_ep), u: 'learned1' } }; throw new Error('등록부를 못 읽음'); } }; d.run("INSERT INTO ledger (key, account, cur, cur_ep, phase, updated_at) SELECT 'idrac:AA-zz', account, cur, cur_ep, phase, updated_at FROM ledger WHERE key = ?", k);
  await N.learnDevices(d, bad); assert.equal(ep(), 'learned1'); d.run("DELETE FROM ledger WHERE key = 'idrac:AA-zz'");
});
