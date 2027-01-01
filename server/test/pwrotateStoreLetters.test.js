// 등록 항목에 적힌 글자(지운 vCenter 번호 · 법인 묶음)와 가운데 줄 — 낡은 글자로 ‘다른 서버’ · ‘같은 장비’ 라고 단정하던 네 자리(v3.128 반증 — 모두 재현):
//   가운데 줄로만 이어진 **다른 장비**의 iDRAC 이 대상에서 빠짐 · 겹친 주소에서 법인 묶음만 보고 다른 VM 의 저장 비밀번호를 덮음 · 지운 vCenter 번호가 적힌 항목이 말없이 남아 공통 계정 전체가 멈춤 · 적지도 말하지도 않은 줄을 ‘그 서버 쪽에서 바꾼다’ 고 함.
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as K from './_pwSplitKit.js';

const { acct, add, byRef, vm, ready, go, again, raw, box, poll, stopped, stateOf, detailOf, unsaved, shared, BM, SHARED, SE, C, S, T, O, U } = K;
const I = await import('../src/idrac/registry.js'); const DC = await import('../src/datacenter/store.js');
// vcA · vcC(한국) · vcP(폴란드) = 중앙이 실행 · vcB(폴란드) = 법인 엣지가 실행. vcGone = 지운 vCenter(법인 배정은 남는다)
const REG = path.join(K.tmp, 'vcenters.json'); fs.writeFileSync(REG, JSON.stringify({ vcenters: [{ id: 'vcA', name: 'KR-SEL', host: 'a' }, { id: 'vcC', name: 'KR-PUS', host: 'c' }, { id: 'vcP', name: 'PL-KRK', host: 'p' }, { id: 'vcB', name: 'PL-WAW', host: 'b', collectMode: 'site', remoteAgent: 'edge-a' }] }));
for (const [id, name] of [['kr', '한국'], ['pl', '폴란드']]) assert.equal(DC.addDatacenter({ id, name }).ok, true); for (const [vc, dc] of [['vcA', 'kr'], ['vcC', 'kr'], ['vcP', 'pl'], ['vcB', 'pl']]) DC.setVcenterDatacenter(vc, dc);
const { config, loadVcenterConfig } = await import('../src/config.js'); const { execTargets } = await import('../src/vmclone/dispatch.js'); config.dataSource = 'live'; const VCS = loadVcenterConfig().vcenters; const execMap = execTargets(VCS, [], { mock: false });
const dcOf = (id) => DC.datacenterOfVcenter(id); const dcKnown = (id) => DC.listDatacenters().some((d) => d.id === id); const vcKnown = (id) => VCS.some((v) => v.id === id); const mid = { dcOf, dcKnown, vcKnown };
const vmsOf = (names, vms) => T.composeTargets({ kind: 'os', vms, vcenters: VCS, execMap, bm: BM.listBmServersRaw(), ...mid }).filter((r) => names.includes(r.name));
const listOf = (idrac, map = execMap) => T.composeTargets({ kind: 'idrac', idrac, execMap: map, ...mid, namedIps: I.namedHostIps });
const put = (rows) => { const r = I.importServers(rows.map((x) => ({ username: 'root', password: SHARED, ...x, name: x.name || x.id })), 'replace'); assert.equal(r.ok, true, JSON.stringify(r)); }; const pw = () => Object.fromEntries(I.loadRegistry().map((s) => [s.id, s.password]));
const at = (id) => { const r = listOf(I.loadRegistry()).find((x) => x.key === `idrac:${id}`); return { key: r.key, vcenterId: r.vcenterId, family: r.family, host: r.ip, port: r.port, channel: 'idrac', exec: r.exec }; };
const codes = (r) => [r.updated.length, r.failed.length, r.skipped.map((x) => x.code)]; const mon = (n, over) => add(n, { username: 'monitor', password: SHARED, ...over });
/** 줄마다 한 낱말 — 대상@실행 위치 · 까닭 · 대표(함께 뺌 · 모름) */
const brief = (l) => Object.fromEntries(l.map((r) => [r.key.slice(6), r.channel === 'idrac' ? `대상@${r.exec}` : r.dupOf ? `${r.dupOf.slice(6)}${r.dupStuck ? '(함께 뺌)' : ''}${r.dupClash ? '(모름)' : ''}` : r.noChannel]));
const orders = (l) => (l.length < 2 ? [l] : l.flatMap((x, i) => orders([...l.slice(0, i), ...l.slice(i + 1)]).map((r) => [x, ...r]))); const with_ = (id, tg) => new Map(execMap).set(id, tg);
const detailFor = async (rows, key) => { const op = await O.createOp({ campaign: `글-${key}-${Math.random()}`, kind: 'idrac', method: 'random', candidates: [SHARED], scope: {} }, { by: 'alice', _targets: { rows } }); return K.db.get('SELECT reason, detail FROM op_targets WHERE op_id = ? AND key = ?', op.id, key); };

/* ── 가운데 줄 ────────────────────────────────────────────────────────── */
test('두 법인이 같은 사설 주소의 iDRAC 을 하나씩 — 법인 묶음만 적힌 예전 스캔 줄이 둘을 이어도 두 장비가 모두 대상이다(등록 차례와 상관없이). 담당 엣지를 정하지 못한 동안에도 본사 장비는 빠지지 않는다', async () => {
  const ip = '10.9.8.2'; const old = { id: 'old', host: ip, datacenterId: 'pl' }; const pl = { id: 'pl', host: ip, vcenterId: 'vcB' }; const hq = { id: 'hq', host: ip, vcenterId: 'vcA' }; const tag = (x, t) => ({ ...x, serviceTag: t });
  for (const [why, rows] of [['태그 없음', [hq, old, pl]], ['태그가 서로 다름', [tag(hq, 'HQTAG01'), tag(old, 'PLTAG01'), tag(pl, 'PLTAG01')]], ['본사 줄에 vCenter 가 없음', [tag({ id: 'hq', host: ip }, 'HQTAG01'), tag(old, 'PLTAG01'), tag(pl, 'PLTAG01')]]]) for (const l of orders(rows)) {
    assert.deepEqual(brief(listOf(l)), { hq: '대상@local', old: 'pl', pl: '대상@edge:edge-a' }, `${why} ${l.map((x) => x.id)}`);
    for (const where of ['conflict', 'none']) assert.deepEqual(brief(listOf(l, with_('vcB', { where }))), { hq: '대상@local', old: 'pl(함께 뺌)', pl: `exec-${where}` }, `${why} ${where} ${l.map((x) => x.id)}`);
  }
  // 예전 줄은 이어 준 장비(폴란드)의 새 값만 받는다 — 본사 장비를 바꿀 때는 적지 않고 말한다
  put([hq, old, pl]); assert.deepEqual(codes(await C.syncStored(at('hq'), 'root', 'Hq#1', {})), [1, 0, ['same-bmc-unsure']]); assert.deepEqual(codes(await C.syncStored(at('pl'), 'root', 'Pl#1', {})), [2, 0, []]); assert.deepEqual(pw(), { hq: 'Hq#1', old: 'Pl#1', pl: 'Pl#1' });
});

test('두 장비의 줄과 저마다 ‘같다’ 고 나오는 줄 — 어느 쪽의 새 값도 적지 않고 말한다(두 대가 모두 대상이라, 적으면 나중에 끝난 장비의 값이 남는다). 태그가 같으면 그 장비의 줄이다', async () => {
  const ip = '10.9.8.4'; const hq = { id: 'hq', host: ip, serviceTag: 'HQTAG01' }; const pl = { id: 'pl', host: ip, vcenterId: 'vcB', serviceTag: 'PLTAG01' }; const mixed = { id: 'mid', host: ip, datacenterId: 'pl' };
  put([hq, mixed, pl]); const l = brief(listOf(I.loadRegistry())); assert.deepEqual([l.hq, l.pl, l.mid], ['대상@local', '대상@edge:edge-a', 'hq(모름)']); for (const id of ['hq', 'pl']) assert.deepEqual(codes(await C.syncStored(at(id), 'root', `${id}#1`, {})), [1, 0, ['same-bmc-unsure']]); assert.deepEqual(pw(), { hq: 'hq#1', mid: SHARED, pl: 'pl#1' });
  put([{ id: 'hq', host: ip, vcenterId: 'vcA' }, { ...mixed, datacenterId: '', serviceTag: 'PLTAG01' }, pl]); assert.deepEqual(brief(listOf(I.loadRegistry())), { hq: '대상@local', mid: 'pl', pl: '대상@edge:edge-a' }); assert.deepEqual(codes(await C.syncStored(at('hq'), 'root', 'hq#2', {})), [1, 0, ['same-bmc-unsure']]); assert.deepEqual(codes(await C.syncStored(at('pl'), 'root', 'pl#2', {})), [2, 0, []]); assert.equal(pw().mid, 'pl#2');
});

test('줄 세 개의 모든 조합과 차례 — 한 실행 위치에서 한 번만 바꾸고, 같은 장비를 두 번 바꾸지 않고, 빠진 줄의 대표는 ‘다른 장비’ 가 아니며, ‘그 서버 쪽에서 바꾼다’ 고 한 줄은 실제로 새 값을 받는다', () => {
  const kinds = []; for (const serviceTag of ['', 'TAGAAA1', 'TAGBBB2']) for (const over of [{}, { datacenterId: 'pl' }, { vcenterId: 'vcA' }, { vcenterId: 'vcB' }, { vcenterId: 'vcGone' }, { vcenterId: 'vcX' }]) kinds.push({ serviceTag, ...over });
  const map = with_('vcX', { where: 'conflict' }); const site = { ...mid, vcKnown: (v) => v === 'vcX' || vcKnown(v), execOf: (v) => { const t = v ? map.get(v) : null; return !t ? 'local' : t.where === 'edge' ? `edge:${t.agent}` : t.where; } }; const id = (r) => r.key.slice(6); let n = 0;
  for (const a of kinds) for (const b of kinds) for (const c of kinds) {
    const rows = [a, b, c].map((x, i) => ({ id: `r${i}`, host: '10.9.9.9', username: 'root', ...x })); const by = new Map(rows.map((r) => [r.id, r])); const l = T.composeTargets({ kind: 'idrac', idrac: rows, execMap: map, ...site }); const on = l.filter((r) => r.channel === 'idrac'); const why = () => JSON.stringify([[a, b, c], brief(l)]); n += 1;
    const find = SE.bmcFinder(rows, 'key', site); const got = on.map((r) => find({ key: r.key, host: r.ip, vcenterId: r.vcenterId, exec: r.exec }).rest.map((x) => x.id)); const rel = (x, y) => SE.bmcRel(by.get(x), by.get(y), site);
    if (new Set(on.map((r) => r.exec)).size !== on.length) assert.fail(`한 실행 위치에서 두 번 ${why()}`); if (on.some((x) => on.some((y) => x !== y && rel(id(x), id(y)) === 'same'))) assert.fail(`같은 장비를 두 번 ${why()}`);
    if (rows.some((r) => got.filter((g) => g.includes(r.id)).length > 1)) assert.fail(`두 장비의 값을 차례로 받는 줄 ${why()}`);
    for (const r of l) if (r.dupOf) { if (rel(r.dupOf.slice(6), id(r)) === 'other') assert.fail(`다른 장비 때문에 빠짐 ${why()}`); if (!r.dupClash && !r.dupStuck && !got[on.findIndex((x) => x.key === r.dupOf)].includes(id(r))) assert.fail(`바꾼다고 했지만 적지 않는 줄 ${why()}`); }
  }
  assert.equal(n, 5_832);
});

test('같은 실행 위치에서 부딪히면 먼저 등록된 줄이 바꾸고, 진 쪽은 다른 실행 위치의 줄로 바꾼다', () => {
  const ip = '10.9.8.6'; const hq = { id: 'hq', host: ip, vcenterId: 'vcA', serviceTag: 'HQTAG01' }; const p = { id: 'p', host: ip, vcenterId: 'vcP', serviceTag: 'PLTAG01' }; const b = { id: 'b', host: ip, vcenterId: 'vcB', serviceTag: 'PLTAG01' };
  assert.deepEqual(brief(listOf([hq, p, b])), { hq: '대상@local', p: 'b', b: '대상@edge:edge-a' }); assert.deepEqual(brief(listOf([p, hq, b])), { p: '대상@local', hq: 'p(모름)', b: 'p' });
  // 태그가 다른 두 줄이 한 엣지에 있으면 먼저 등록된 줄이 바꾸고, 태그 없는 예전 줄은 그 줄과 함께 새 값을 받는다(저장 갱신과 같은 답)
  const l = [{ id: 'old', host: ip, datacenterId: 'pl' }, { ...b, id: 'b1' }, { ...b, id: 'b2', serviceTag: 'PLTAG02' }]; assert.deepEqual(brief(listOf(l)), { old: 'b1', b1: '대상@edge:edge-a', b2: 'b1(모름)' });
  // 실행 위치를 모르는 줄이 먼저 등록돼 있어도, 그 위치를 아는 두 장비를 밀어내지 않는다
  const two = new Map([['vcA', { where: 'edge', agent: 'edge-k' }], ['vcC', { where: 'edge', agent: 'edge-c' }]]); assert.deepEqual(brief(listOf([{ id: 'old', host: ip, datacenterId: 'kr' }, { ...hq, serviceTag: '' }, { id: 'pus', host: ip, vcenterId: 'vcC' }], two)), { old: 'hq(모름)', hq: '대상@edge:edge-k', pus: '대상@edge:edge-c' });
  // 지운 vCenter 의 줄로 이어졌어도, 실행 위치를 아는 줄과 태그가 부딪히는 줄이 먼저 등록됐다는 까닭만으로 대표가 되지 않는다
  assert.deepEqual(brief(listOf([{ id: 'scan', host: ip, datacenterId: 'kr', serviceTag: 'OTHER01' }, { id: 'gone', host: ip, vcenterId: 'vcGone' }, hq])), { scan: 'hq(모름)', gone: 'hq', hq: '대상@local' });
  // 먼저 정한 대표와는 같은 장비인지 모르지만 다른 대표와 같은 장비로 나온 줄은, 새 값을 받는 쪽을 까닭으로 말한다
  assert.deepEqual(brief(listOf([{ id: 'old', host: ip }, b, { id: 'hub', host: ip, vcenterId: 'vcA' }, { id: 'scan', host: ip, serviceTag: 'PLTAG01' }])), { old: 'hub', b: '대상@edge:edge-a', hub: '대상@local', scan: 'b' });
});

/* ── 지운 vCenter ─────────────────────────────────────────────────────── */
test('지운 vCenter 번호는 모름이다 — 단정은 두 vCenter 가 모두 지금 등록부에 있을 때만. 남은 법인 배정은 ‘다르게 적혀 있다’ 까지만 말하고, 등록부를 못 읽는 동안에는 다르다고도 같다고도 하지 않는다', () => {
  DC.setVcenterDatacenter('vcGonePl', 'pl'); DC.setVcenterDatacenter('vcGoneKr', 'kr'); const rel = (a, b, o = mid) => { const x = SE.corpRel(a, b, o); assert.equal(SE.corpRel(b, a, o), x); return x; }; const A = { vcenterId: 'vcA' };
  for (const [b, want, why] of [[{ vcenterId: 'vcC' }, 'other', '둘 다 있다'], [{ vcenterId: 'vcGone' }, '', '지운 vCenter'], [{ vcenterId: 'vcGoneKr' }, '', '배정이 같다는 것은 같은 서버라는 근거가 아니다'], [{ vcenterId: 'vcGonePl' }, 'maybe', '지울 때의 법인이 다르다'], [{ vcenterId: 'vcGone', datacenterId: 'kr' }, 'same', '법인 묶음은 따로 본다'], [{ vcenterId: 'vcGone', datacenterId: 'pl' }, 'maybe', '법인 묶음이 다르다']]) assert.equal(rel(A, b), want, why);
  assert.equal(rel({ vcenterId: 'vcGone' }, { vcenterId: 'vcGone' }), 'same', '글자가 같으면 같은 vCenter 다'); const blind = { ...mid, vcKnown: () => null }; assert.equal(rel(A, { vcenterId: 'vcC' }, blind), 'maybe'); assert.equal(rel(A, A, blind), 'same'); assert.equal(rel(A, { datacenterId: 'kr' }, blind), 'same');
  assert.equal(rel(A, { vcenterId: 'vcGone' }, { dcOf, dcKnown }), 'other', '목록을 주지 않은 옛 호출은 그대로');
});

test('vCenter 를 다른 번호로 다시 등록한 뒤 — 지운 번호가 남은 항목도 새 비밀번호를 받고 공통 계정이 멈추지 않는다. 값이 다르면 덮지 않고 말한다 · 지울 때의 법인이 다르면 값이 같아도 덮지 않는다', async () => {
  const acc = acct({ corp: '' }); const gone = { vcenterId: 'vcGone' }; const a = byRef(1, acc, gone); const b = byRef(2, acc, gone); const own = mon(3, gone); const diff = mon(4, { ...gone, password: 'Own#Only-4' }); const far = mon(5, { vcenterId: 'vcGonePl' }); assert.equal(raw(own).vcenterId, 'vcGone', '전제 — 지울 때 항목은 정리되지 않는다');
  const op = await ready('다시 등록', vmsOf(['vm1', 'vm3', 'vm4', 'vm5'], [1, 3, 4, 5].map((n) => vm(n)))); assert.equal((await shared(op)).n, 1); await go(op); assert.equal(stateOf(op, 'vm:vcA:vm-1'), 'changed'); assert.deepEqual([raw(a).split?.password, raw(own).password], [box.get('10.8.0.1'), box.get('10.8.0.3')]);
  assert.equal(raw(diff).password, 'Own#Only-4'); assert.match(detailOf(op, 'vm:vcA:vm-4'), /같은 서버인지 확인하지 못함/); assert.equal(raw(far).password, SHARED); assert.equal((await unsaved(op)).hold, 1);
  assert.deepEqual(await poll(a, own, b), ['전용 통과', '전용 통과', '공통 통과']); assert.equal(stopped(acc), false); await again(op); assert.deepEqual([raw(diff).password, raw(far).password], ['Own#Only-4', SHARED]);
});

test('등록부를 실제로 읽는다(siteOf) — 못 읽으면 모름 · 법인 엣지도 자기 등록부에 없는 vCenter 번호로 다른 서버라고 단정하지 않는다', async () => {
  for (const host of [false, true]) { const s = await T.siteOf({ host }); assert.deepEqual([s.vcKnown('vcA'), s.vcKnown('vcGone')], [true, false]); }
  const keep = fs.readFileSync(REG); fs.writeFileSync(REG, '{'); try { await K.quiet(async () => { for (const o of [{}, { host: true }, { exec: true }]) assert.equal((await T.siteOf(o)).vcKnown('vcA'), null, JSON.stringify(o)); const { execOf } = await T.siteOf({ exec: true }); assert.deepEqual([execOf('vcA'), execOf('')], ['', 'local'], '실행 위치도 모른다'); }); } finally { fs.writeFileSync(REG, keep); } assert.equal((await T.siteOf()).vcKnown('vcA'), true);
  fs.writeFileSync(REG, '{"vcenters":[]}'); try { assert.equal((await T.siteOf()).vcKnown('vcA'), true, 'vCenter 가 하나도 없는 등록부 — 적힌 글자를 그대로 둔다'); } finally { fs.writeFileSync(REG, keep); }
  const { store } = await import('../src/store.js'); const snap = store.snapshot; store.snapshot = { ...store.get(), vcenters: [{ id: 'vcDemo', name: 'DEMO' }] }; config.dataSource = 'mock'; try { const s = await T.siteOf(); assert.deepEqual([s.vcKnown('vcDemo'), s.vcKnown('vcGone')], [true, false], '데모는 수집 스냅샷의 vCenter 를 센다'); } finally { config.dataSource = 'live'; store.snapshot = snap; }
  box.set('10.8.0.8', SHARED); const own = mon(8, { vcenterId: 'vcGone' }); const other = mon(9, { host: '10.8.0.8', vcenterId: 'vcC' }); const row = { key: 'vm:vcA:vm-8', channel: 'guest', family: 'linux', port: 0, vcenterId: 'vcA', sameIp: '' };
  await K.edgeJob('10.8.0.8', { key: row.key, row, value: 'Edge#New-8xyz' }); assert.deepEqual([raw(own).password, raw(other).password], ['Edge#New-8xyz', SHARED]);
});

test('지운 vCenter 가 적힌 태그 없는 옛 iDRAC 줄 — ‘그 서버 쪽에서 바꿉니다’ 라고 하지 않고, 적지 않은 것을 말한다', async () => {
  const ip = '10.9.8.3'; const rows = [{ id: 'x0', host: ip, vcenterId: 'vcGone' }, { id: 'x1', host: ip, serviceTag: 'PLTAG03' }, { id: 'x2', host: ip, vcenterId: 'vcB', serviceTag: 'PLTAG03' }]; put(rows); const l = listOf(I.loadRegistry()); assert.deepEqual(brief(l), { x0: 'x2(모름)', x1: 'x2', x2: '대상@edge:edge-a' });
  const { reasonText } = await import('../src/pwrotate/classify.js'); const t = await detailFor(l, 'idrac:x0'); assert.match(t.detail, /같은 장비인지 알 수 없습니다. 등록을 확인하세요/); assert.doesNotMatch(`${reasonText(t.reason)} ${t.detail}`, /그 서버 쪽에서 바꿉니다|[`*]/); assert.match((await detailFor(l, 'idrac:x1')).detail, /그 서버 쪽에서 바꿉니다/);
  assert.deepEqual(brief((await T.loadTargets('idrac')).rows), brief(l), '제품의 목록도 같은 답이다'); assert.deepEqual(codes(await C.syncStored(at('x2'), 'root', 'Rnd#3', {})), [2, 0, ['same-bmc-unsure']]); assert.deepEqual(pw(), { x0: SHARED, x1: 'Rnd#3', x2: 'Rnd#3' });
  // 담당 엣지를 정하지 못한 묶음에 가릴 수 없는 줄이 끼어 있으면 ‘같은 장비’ 라고 하지 않는다
  const stuck = listOf([{ id: 'n', host: ip }, { id: 'old', host: ip, datacenterId: 'pl' }, { id: 'pl', name: 'pl', host: ip, vcenterId: 'vcB' }], with_('vcB', { where: 'none' })); assert.deepEqual(brief(stuck), { n: 'pl(함께 뺌)(모름)', old: 'pl(함께 뺌)', pl: 'exec-none' });
  assert.match((await detailFor(stuck, 'idrac:n')).detail, /^같은 주소로 등록된 ‘pl’ 의 실행 위치를 정하지 못해 함께 뺐습니다 — 담당 엣지를 확인하세요$/); assert.match((await detailFor(stuck, 'idrac:old')).detail, /^같은 장비로 등록된 ‘pl’ 의/);
});

/* ── 겹친 주소 · 법인 묶음 ─────────────────────────────────────────────── */
test('다른 법인의 VM 과 주소가 겹칠 때 항목의 법인 묶음만 맞으면 — 값이 바꾸기 전의 값일 때만 적는다: 옮긴 vCenter 의 옛 글자면 다른 VM 의 하나뿐인 비밀번호다. 사람이 되돌리면 재검증도 덮지 않는다', async () => {
  const ip = '10.8.0.20'; const mine = mon(20, { vcenterId: '', datacenterId: 'kr', password: 'B-Only#Pass-77' }); const vms = [vm(20), vm(120, ip, { vcenterId: 'vcP' })]; const rows = vmsOf(['vm20'], vms); assert.equal(rows[0].sameIp, 'dc');
  const op = await ready('옮긴 vCenter', rows); await go(op); assert.equal(raw(mine).password, 'B-Only#Pass-77'); assert.match(detailOf(op, 'vm:vcA:vm-20'), /같은 서버인지 확인하지 못함/); await again(op); assert.equal(raw(mine).password, 'B-Only#Pass-77');
  // 값이 바꾸기 전의 값이면 적는다 · 되돌린 뒤에는 말만 한다 · vCenter 까지 적혀 있으면 확실하다
  const same = mon(21, { vcenterId: '', datacenterId: 'kr' }); const sure = mon(22, { vcenterId: 'vcA', password: 'Old#Wrong-22' }); const op2 = await ready('값이 같음', vmsOf(['vm21', 'vm22'], [21, 22].flatMap((n) => [vm(n), vm(100 + n, `10.8.0.${n}`, { vcenterId: 'vcP' })]))); await go(op2); assert.deepEqual([raw(same).password, raw(sure).password], [box.get('10.8.0.21'), box.get('10.8.0.22')]);
  assert.equal(BM.saveBmServer({ ...raw(same), password: SHARED }).ok, true); await again(op2); assert.equal(raw(same).password, SHARED); assert.equal((await unsaved(op2)).hold, 1);
});

/* ── 말 ──────────────────────────────────────────────────────────────── */
test('적지 않은 자리의 안내 — 공통 계정의 줄이면 다른 서버일 때 되돌리는 길을 말한다(그대로 두면 공통 비밀번호를 바꿔도 따라가지 않는다). 자기 비밀번호면 그대로 두라고 한다', async () => {
  const id = byRef(30, acct({ corp: '' }), { vcenterId: '', datacenterId: 'pl' }); mon(31, { vcenterId: '', datacenterId: 'pl' }); const op = await ready('다른 서버', vmsOf(['vm30', 'vm31'], [vm(30), vm(31)])); await go(op); assert.equal(raw(id).split?.password, SHARED);
  const m = await U.unsavedOf(await O.opRow(op.id)); const note = (n) => m.get(`vm:vcA:vm-${n}`).notes.join(' '); assert.match(note(30), /다른 서버면 ‘공통 비밀번호로 되돌리기’ 로 이 서버만의 비밀번호를 지우세요/); assert.doesNotMatch(note(31), /되돌리기/); assert.match(note(31), /다른 서버면 그대로 두세요/);
  const sum = U.unsavedSummary(m); assert.equal(sum.hold, 2); assert.match(sum.text, /공통 계정을 쓰는 서버면 ‘공통 비밀번호로 되돌리기’ 로 이 서버만의 비밀번호를 지우세요/); assert.doesNotMatch(`${sum.text}${note(30)}${note(31)}`, /[`*]/);
  // 엣지가 적지 않았다고 알린 것 — 엣지의 등록부는 포탈에서 볼 수 없어 두 경우를 함께 말한다. iDRAC 은 공통 계정이 없다. 겹치는지 아직 모르면 기다리라고 한다
  const say = async (key, code) => { K.db.run("UPDATE op_targets SET exec = 'edge:edge-a', edge_unsaved = ? WHERE op_id = ? AND key = ?", JSON.stringify({ monitor: code }), op.id, key); return (await U.unsavedOf(await O.opRow(op.id))).get(key).notes.find((x) => /법인 엣지 edge-a/.test(x)); }; const key = 'vm:vcA:vm-31';
  assert.match(await say(key, 'same-host-unsure'), /공통 계정을 쓰는 다른 서버면 그 엣지에서 이 서버만의 비밀번호를 지우세요/); K.db.run("UPDATE op_targets SET ref = json_remove(ref, '$.sameIp') WHERE op_id = ? AND key = ?", op.id, key); assert.match(await say(key, 'same-host-unsure'), /아직 확인하지 못해/);
  for (const tb of ['op_targets', 'ledger', 'ledger_hist']) K.db.run(`UPDATE ${tb} SET key = 'idrac:z31' WHERE key = ?`, key); const z = await say('idrac:z31', 'same-bmc-unsure'); assert.match(z, /다른 서버면 그대로 두세요\)$/); assert.doesNotMatch(z, /공통 계정/);
});

test('같은 서버인지 모르는 항목의 셈을 없애는 길 — VM 과 주소가 겹친 다른 법인의 서버면 등록 파일의 corp 열에 그 법인을(collect_via 는 central) 적으라고 하고, 적으면 그 자리에서 사라진다(7차 재현 — 안내대로 두면 회차를 닫은 뒤에도 남는데 푸는 길을 말하지 않았다 · 8차 재현 — 엣지가 맡은 법인이면 collect_via 를 비운 행이 거부돼 그대로 남았다). 스토리지 화면의 ‘법인’ 으로는 사라지지 않는다 · VM 이 아니거나 엣지의 등록부에 있는 항목이면 말하지 않는다(적힌 대로 하면 엣지 배포 목록에 있는 서버라 거부된다)', async () => {
  const WAY = /VM 과 주소가 겹친 다른 법인의 서버면, 베어메탈 사용률의 ‘CSV · Excel 로 서버 등록’ 에서 그 항목의 corp 열에 그 법인을, collect_via 열에 central 을 적으면 이 표시가 사라집니다\(스토리지 화면의 ‘법인’ 칸으로는 사라지지 않습니다\)\. 법인 엣지의 서버는/;
  const RUN = await import('../src/bmusage/onboard/onboardRun.js'); const { TEMPLATE_COLUMNS } = await import('../src/bmusage/onboard/importParse.js'); const D = await RUN.defaultOnboardDeps();
  const file = async (n, edge) => { const { ctx } = RUN.buildOnboardCtx({ D, corps: VCS.map((v) => ({ id: v.id, name: v.name })), edgeOf: (vc) => (edge && vc === 'vcP' ? { agent: edge, online: true } : null), canView: () => true, canWrite: () => true, fullScope: true, ownerTier: true }); const a = await RUN.analyzeUpload(Buffer.from(`name,corp,os_host,os_port,collect_via\r\ns${n},PL-KRK,10.8.0.${n},22,central\r\n`), { ctx }); assert.deepEqual(a.rows.map((r) => r.action), ['update'], JSON.stringify(a.rows)); const r = await K.quiet(() => RUN.applyOnboard(a.rows, { D, by: 'own' })); assert.equal(r.ok, true, JSON.stringify(r)); };
  // 45 = 스토리지 화면에서 폴란드라고 적은 줄 · 46 = 법인을 적지 않았고 폴란드의 VM 과 주소가 겹친 줄
  const a = mon(45, { vcenterId: '', datacenterId: 'pl' }); const b = mon(46, { vcenterId: '' }); const op = await ready('푸는 길', vmsOf(['vm45', 'vm46'], [vm(45), vm(46), vm(146, '10.8.0.46', { vcenterId: 'vcP' })])); await go(op);
  const told = (n, code, exec = 'edge:edge-a') => K.db.run("UPDATE op_targets SET exec = ?, edge_by = 'edge-a', edge_unsaved = ? WHERE op_id = ? AND key = ?", exec, code && JSON.stringify({ monitor: code }), op.id, `vm:vcA:vm-${n}`);
  const hold = async () => { const s = await unsaved(op); assert.equal(WAY.test(s.text), s.hold > 0); assert.doesNotMatch(s.text, /[`*]/); return s.hold; }; assert.equal(await hold(), 2); await again(op); assert.equal(await hold(), 2);
  assert.equal(BM.saveBmServer({ ...raw(b), password: '', datacenterId: 'pl' }).ok, true); await again(op); assert.equal(await hold(), 2, '스토리지 화면의 ‘법인’ 을 적어도 그대로다');
  await file(45); assert.equal(await hold(), 1); await K.R.closeOp(op.id, {}); assert.equal(await hold(), 1); told(46, 'same-host-unsure', 'local'); U._setDutyForTest(async () => () => ({ exec: 'edge:edge-a' })); assert.equal(await hold(), 1, '담당이 엣지로 돌아갔고 그 등록부에도 모르는 항목이 있다 — 이 포탈의 항목에는 듣는 길이다'); U._setDutyForTest(); told(46, '', 'local'); await file(46, 'edge-p'); assert.equal(await hold(), 0, '그 법인을 엣지가 맡고 있어도 적은 대로 된다'); for (const id of [a, b]) assert.deepEqual([raw(id).vcenterId, raw(id).password], ['vcP', SHARED], '그 서버의 비밀번호는 그대로다');
  // 말한 자리가 화면과 파일에 실제로 있다
  assert.match(fs.readFileSync(new URL('../../web/src/views/tools/BmOnboardPanel.jsx', import.meta.url), 'utf8'), /<h4>CSV · Excel 로 서버 등록<\/h4>/); for (const col of ['corp', 'collect_via']) assert.ok(TEMPLATE_COLUMNS.includes(col), col);
  const say = (...list) => U.unsavedSummary(new Map(list.map(([key, o]) => [key, { kinds: new Set(['hold']), ...o }]))).text; const [box1, idrac, slow] = [['bm:1', { held: true }], ['idrac:1', { held: true }], ['vm:vcA:vm-1', { wait: true }]];
  assert.doesNotMatch(say(box1, idrac, slow), /corp 열/, 'Windows 물리 서버 · iDRAC 의 줄은 그 칸으로 갈리지 않는다 · 겹치는지 아직 모르는 VM 은 기다리면 풀린다'); assert.match(say(box1, ['vm:vcA:vm-2', { held: true }]), WAY);
  told(45, 'same-host-unsure'); const far = await unsaved(op); assert.deepEqual([far.hold, /같은 서버인지 알 수 없어 새 비밀번호를 적지 않은 등록 항목이 있는 서버 1대/.test(far.text), /corp 열/.test(far.text)], [1, true, false], '엣지의 항목'); assert.match(say(['vm:vcA:vm-3', { held: 'edge' }], ['vm:vcA:vm-2', { held: true }]), WAY, '중앙의 항목도 함께 있으면 말한다');
});

test('시작 전에 세는 ‘같은 서버인지 모르는 등록 서버’ 는 바꾼 뒤에 말할 것만 — 법인이 다르게 적혔고 비밀번호도 바꾸기 전의 값과 다르면 다른 서버다. 견줄 값을 모르면 센다', async () => {
  const far = { vcenterId: '', datacenterId: 'pl' }; mon(40, { ...far, password: 'C-Only#Pass-88' }); mon(41, far); mon(42, { ...far, password: 'C-Only#Pass-89', port: 2222 }); const ids = [40, 41, 42]; const op = await ready('안내의 수', vmsOf(ids.map((n) => `vm${n}`), ids.map((n) => vm(n))));
  assert.equal((await shared(op)).unsureN, 1); const light = vmsOf(['vm40'], [vm(40)]).map((r) => ({ key: r.key, vcenterId: r.vcenterId, family: r.family, host: r.ip, channel: r.channel, exec: r.exec, sameIp: '' })); assert.equal((await S.sharedUse(light, () => ['monitor'])).unsureN, 1, '견줄 값을 주지 않으면 센다');
  // 사전 점검이 확인한 값이 없으면 모르는 것이다 — 원장의 현재 값은 낡았을 수 있다(sudo 로 바꿀 root 를 사람이 그 사이 바꿨다): 그 값으로 견주던 판은 같은 서버의 줄을 다른 서버라며 막지도 말하지도 않았다. 이 계정이 지나온 값이면 다른 서버라는 근거가 아니다
  const blank = async () => { const pv = await K.R.previewWave(op.id); return (await K.R.waveShared(pv.op, pv.rows.map((r) => ({ ...r, combo: null })))).unsureN; }; assert.equal(await blank(), 3); const rows0 = (await K.R.previewWave(op.id)).rows.map((r) => ({ ...r, combo: null }));
  await go(op); assert.equal((await unsaved(op)).hold, 1); const op2 = await ready('안내의 수 2', vmsOf(['vm43'], [vm(43)])); for (const n of [40, 41, 42]) K.db.run('UPDATE ledger SET plan_op = ?, plan = cur WHERE key = ?', op2.id, `vm:vcA:vm-${n}`); assert.equal((await K.R.waveShared(await O.opRow(op2.id), rows0)).unsureN, 3);
  // root 는 su 로 통한 값으로 견준다
  const pv43 = (await K.R.previewWave(op2.id)).rows; add(43, { ...far, username: 'root', password: 'R-Only#Pass-90' }); K.db.run("UPDATE ledger SET account = 'root' WHERE key = 'vm:vcA:vm-43'"); const fp = await K.L.fingerprint; const su = async (v) => (await K.R.waveShared(await O.opRow(op2.id), pv43.map((r) => ({ ...r, combo: JSON.stringify({ a: 'monitor', fp: 'x', rfp: v }) })))).unsureN; assert.deepEqual([await su(await fp(SHARED)), await su(await fp('R-Only#Pass-90'))], [0, 1]);
});

test('값이 달라 세지 않는 것은 다른 법인의 주소일 때뿐이다 — 그 밖의 모름은 바꾼 뒤에도 말하므로 센다. 기다리면 풀릴 것(waitN)은 겹치는지 아직 모르는 VM 만이다', async () => {
  const own = mon(50, { password: 'D-Only#Pass-91' }); const op = await ready('겹친 주소', vmsOf(['vm50'], [vm(50), vm(150, '10.8.0.50')])); assert.equal((await shared(op)).unsureN, 1); await go(op); assert.match(detailOf(op, 'vm:vcA:vm-50'), /같은 서버인지 확인하지 못함/); assert.equal(raw(own).password, 'D-Only#Pass-91');
  const n = async (sameIp) => { const r = await S.sharedUse([{ key: 'vm:vcA:vm-50', vcenterId: 'vcA', family: 'linux', host: '10.8.0.50', channel: 'guest', exec: 'local', sameIp }], () => ['monitor'], { waits: new Set(['local']) }); return [r.unsureN, r.waitN]; }; assert.deepEqual([await n('vc'), await n('?')], [[1, 0], [1, 1]]);
});
