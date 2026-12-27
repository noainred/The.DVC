// 같은 서버인가의 근거(v3.130) — 등록 항목의 법인 묶음(datacenterId)은 사람이 적은 글자다. vCenter 를 다른 법인으로 옮기거나 법인을 지우고 다시 만들면 낡는다: 그 글자로 ‘다른 서버’ 라고 단정하던 판은
//   같은 서버의 항목에 줄도 두지 않고 말도 하지 않아 공통 계정 전체가 멈췄다(재현). 물리적 사실은 하나다 — 같은 노드에서 같은 주소로 붙으면 같은 장비다.
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as K from './_pwSplitKit.js';

const { acct, add, byRef, vm, ready, go, again, raw, box, poll, stopped, stateOf, detailOf, unsaved, shared, BM, SHARED, SE, C, S, T, O } = K;
const I = await import('../src/idrac/registry.js'); const DC = await import('../src/datacenter/store.js');
// vcA · vcC(한국) · vcP(폴란드) = 중앙이 실행 · vcB(폴란드) = 법인 엣지가 실행
fs.writeFileSync(path.join(K.tmp, 'vcenters.json'), JSON.stringify({ vcenters: [{ id: 'vcA', name: 'KR-SEL', host: 'a' }, { id: 'vcC', name: 'KR-PUS', host: 'c' }, { id: 'vcP', name: 'PL-KRK', host: 'p' }, { id: 'vcB', name: 'PL-WAW', host: 'b', collectMode: 'site', remoteAgent: 'edge-a' }] }));
for (const [id, name] of [['kr', '한국'], ['pl', '폴란드']]) assert.equal(DC.addDatacenter({ id, name }).ok, true); for (const [vc, dc] of [['vcA', 'kr'], ['vcC', 'kr'], ['vcP', 'pl'], ['vcB', 'pl']]) DC.setVcenterDatacenter(vc, dc);
const { config, loadVcenterConfig } = await import('../src/config.js'); const { execTargets } = await import('../src/vmclone/dispatch.js'); config.dataSource = 'live'; const VCS = loadVcenterConfig().vcenters; const execMap = execTargets(VCS, [], { mock: false });
const dcOf = (id) => DC.datacenterOfVcenter(id); const dcKnown = (id) => DC.listDatacenters().some((d) => d.id === id);
const vmsOf = (names, vms) => T.composeTargets({ kind: 'os', vms, vcenters: VCS, execMap, bm: BM.listBmServersRaw(), dcOf, dcKnown }).filter((r) => names.includes(r.name));
const put = (rows) => { const r = I.importServers(rows.map((x) => ({ username: 'root', password: SHARED, ...x, name: x.name || x.id })), 'replace'); assert.equal(r.ok, true, JSON.stringify(r)); };
const pw = () => Object.fromEntries(I.loadRegistry().map((s) => [s.id, s.password]));
const list = (map = execMap) => T.composeTargets({ kind: 'idrac', idrac: I.loadRegistry(), execMap: map, dcOf, dcKnown, namedIps: I.namedHostIps });
const at = (id) => { const r = list().find((x) => x.key === `idrac:${id}`); return { key: r.key, vcenterId: r.vcenterId, family: r.family, host: r.ip, port: r.port, channel: 'idrac', exec: r.exec }; };
const codes = (r) => [r.updated.length, r.failed.length, r.skipped.map((x) => x.code)]; const sum = (s) => [s.hold, s.left, s.lines.length];
const mon = (n, over) => add(n, { username: 'monitor', password: SHARED, vcenterId: '', ...over });

test('법인 관계의 답은 네 가지다 — 단정은 vCenter 가 양쪽에 적혀 있을 때만, 법인 묶음으로만 다르면 maybe, 지금 목록에 없는 법인은 모름이다', () => {
  const site = { dcOf, dcKnown }; const rel = (a, b, o = site) => { const x = SE.corpRel(a, b, o); assert.equal(SE.corpRel(b, a, o), x, '앞뒤를 바꿔도 같다'); return x; };
  const A = { vcenterId: 'vcA' }; const Cc = { vcenterId: 'vcC' }; const kr = { datacenterId: 'kr' }; const pl = { datacenterId: 'pl' };
  for (const [a, b, want, why] of [[A, A, 'same', 'vCenter 가 같다'], [A, Cc, 'other', 'vCenter 가 다르다(같은 법인이어도)'], [{ ...A, ...pl }, { ...A, ...kr }, 'same', 'vCenter 가 양쪽에 있으면 법인 묶음은 보지 않는다'], [kr, A, 'same', '법인 묶음과 그 법인의 vCenter'], [kr, kr, 'same', '법인 묶음끼리'],
    [pl, A, 'maybe', '법인 묶음으로만 다르다'], [pl, kr, 'maybe', '법인 묶음끼리 다르다'], [{ datacenterId: 'gone' }, A, '', '지운 법인 — 모름'], [{ datacenterId: 'gone' }, { datacenterId: 'gone' }, '', '둘 다 지운 법인'], [{}, A, '', '적혀 있지 않다'], [kr, { vcenterId: 'vcZ' }, '', '법인을 모르는 vCenter'],
    [{ datacenterId: 'pl', vcenterId: 'vcA' }, kr, 'same', '줄에 남은 옛 법인 묶음보다 vCenter 의 지금 법인이 맞으면 같은 법인이다'], [{ datacenterId: 'KR' }, A, 'same', '대소문자는 가르지 않는다']]) assert.equal(rel(a, b), want, why);
  assert.equal(rel(kr, A, { dcOf: () => '', dcKnown: () => false }), '', '법인 목록을 못 읽었으면 모름'); for (const [a, b] of [[pl, A], [{}, A], [kr, A]]) assert.equal(SE.otherCorp(a, b, site), false, 'maybe 와 모름은 ‘다름’ 이 아니다'); assert.equal(SE.otherCorp(A, Cc, site), true);
});

test('법인 목록을 못 읽는 동안에는 항목에 적힌 법인도 모름이다(siteOf)', async () => {
  const f = path.join(K.tmp, 'datacenters.json'); assert.equal((await T.siteOf()).dcKnown('kr'), true); assert.equal((await T.siteOf()).dcKnown('gone'), false);
  const op = fs.openSync; const rd = fs.readFileSync; const boom = () => { throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); }; const t = new Date(Date.now() + 5_000); fs.utimesSync(f, t, t);
  fs.readFileSync = (p, ...a) => (p === f ? boom() : rd(p, ...a)); fs.openSync = (p, ...a) => (p === f ? boom() : op(p, ...a));
  try { await K.quiet(async () => assert.equal((await T.siteOf()).dcKnown('kr'), false)); } finally { fs.readFileSync = rd; fs.openSync = op; const u = new Date(Date.now() + 90_000); fs.utimesSync(f, u, u); }
  const now = Date.now; Date.now = () => now() + 120_000; try { assert.equal((await T.siteOf()).dcKnown('kr'), true, '다시 읽히면 돌아온다'); } finally { Date.now = now; }
});

test('vCenter 를 다른 법인으로 옮긴 뒤 등록 항목에 남은 옛 법인 묶음 — 공통 계정이 멈추지 않는다: 줄은 두고 값은 그대로 두며 말한다. 시작 전 안내의 대수와 실제로 둔 줄이 같다', async () => {
  const acc = acct({ corp: '' }); const old = { vcenterId: '', datacenterId: 'kr' }; const a = byRef(1, acc, old); const b = byRef(2, acc, old); const own = mon(3, old); assert.equal(DC.addDatacenter({ id: 'kr-sel', name: '한국 서울' }).ok, true); assert.equal(DC.setVcenterDatacenter('vcA', 'kr-sel').ok, true);
  try {
    const op = await ready('법인을 옮김', vmsOf(['vm1', 'vm3'], [vm(1), vm(3)])); const sh = await shared(op); assert.deepEqual([sh.n, sh.unsureN, sh.heldN], [1, 2, 0]);
    await go(op); assert.equal(stateOf(op, 'vm:vcA:vm-1'), 'changed'); assert.equal(raw(a).split?.password, SHARED, '이 서버만의 비밀번호 줄은 두되 값은 지금 값 그대로다'); assert.equal(raw(own).password, SHARED); assert.deepEqual(sum(await unsaved(op)), [2, 0, 1]); assert.match(detailOf(op, 'vm:vcA:vm-3'), /같은 서버인지 확인하지 못함/);
    assert.deepEqual(await poll(a, b), ['전용 거부', '공통 통과']); assert.equal(stopped(acc), false, '같은 계정을 쓰는 다른 서버는 계속 붙는다');
    await again(op); assert.deepEqual([raw(a).split?.password, raw(own).password], [SHARED, SHARED], '재검증도 덮지 않는다'); assert.deepEqual(sum(await unsaved(op)), [2, 0, 1]);
    // 같은 서버였다 — 사람이 새 값을 넣으면 더 말하지 않는다
    assert.equal(BM.saveBmServer({ ...raw(own), password: box.get('10.8.0.3') }).ok, true); assert.equal((await unsaved(op)).hold, 1);
  } finally { DC.setVcenterDatacenter('vcA', 'kr'); }
});

test('법인을 지우고 다시 만든 뒤 — 항목에 남은 지운 법인은 모름이라, 바꾸기 전 값과 같으면 새 값을 적는다', async () => {
  assert.equal(DC.addDatacenter({ id: 'tmp', name: '임시' }).ok, true); const own = mon(5, { datacenterId: 'tmp' }); assert.equal(DC.removeDatacenter('tmp').ok, true); assert.equal(raw(own).datacenterId, 'tmp', '전제 — 항목에는 남는다');
  const op = await ready('지운 법인', vmsOf(['vm5'], [vm(5)])); await go(op); assert.equal(raw(own).password, box.get('10.8.0.5')); assert.deepEqual((await unsaved(op)).lines, []);
});

test('다른 법인이라고 적힌 항목은 덮지 않는다 — 값이 바꾸기 전의 값일 때만 말하고, 정말 다른 서버(값이 다름)는 말하지 않는다. SSH 포트가 22 가 아니어도 같다', async () => {
  const same = mon(7, { datacenterId: 'pl' }); const far = mon(8, { datacenterId: 'pl', password: 'PL-Own#8' }); const port = mon(9, { datacenterId: 'pl', port: 2222 }); const op = await ready('폴란드라고 적음', vmsOf(['vm7', 'vm8', 'vm9'], [vm(7), vm(8), vm(9)])); await go(op);
  assert.deepEqual([raw(same).password, raw(far).password, raw(port).password], [SHARED, 'PL-Own#8', SHARED], '포트를 먼저 보면 옛 값과 같은 폴란드 서버의 비밀번호를 덮는다'); assert.deepEqual(sum(await unsaved(op)), [2, 0, 1]);
  assert.match(detailOf(op, 'vm:vcA:vm-7'), /같은 서버인지 확인하지 못함/); assert.doesNotMatch(detailOf(op, 'vm:vcA:vm-8'), /bmstor/, '값이 다르면 다른 서버다'); await again(op); assert.deepEqual([raw(same).password, raw(far).password, raw(port).password], [SHARED, 'PL-Own#8', SHARED]);
});

test('법인이 다르게 적힌 항목의 줄을 사람이 지우면(공통 비밀번호로 되돌림) 다시 두지 않고 더 말하지 않는다', async () => {
  const acc = acct({ corp: '' }); const id = byRef(10, acc, { vcenterId: '', datacenterId: 'pl' }); const op = await ready('줄을 지움', vmsOf(['vm10'], [vm(10)])); await go(op); assert.equal(raw(id).split?.password, SHARED); assert.equal((await unsaved(op)).hold, 1);
  assert.equal(BM.dropBmServerSplit(id, { expect: { acct: raw(id).split.acct, at: raw(id).split.at }, expectAddr: K.addrOf(raw(id)) }).ok, true); assert.deepEqual((await unsaved(op)).lines, []); await again(op); assert.equal(raw(id).split, undefined);
});

test('iDRAC 판정표 — 태그로 못 가리고 법인 묶음만 다르면: 실행 위치가 같으면 clash(한 번만 바꾸고 적지 않는다), 다르면 unsure(말한다). 엣지는 법인 칸을 보지 않는다', () => {
  const site = { dcOf, dcKnown, execOf: (v) => (v === 'vcB' ? 'edge:edge-a' : 'local') }; const rel = (a, b, o = site) => { const x = SE.bmcRel(a, b, o); assert.equal(SE.bmcRel(b, a, o), x); return x; };
  const T1 = { serviceTag: 'ABCD123' }; const T2 = { serviceTag: 'WXYZ789' }; const A = { vcenterId: 'vcA' }; const B = { vcenterId: 'vcB' }; const P = { vcenterId: 'vcP' }; const kr = { datacenterId: 'kr' }; const pl = { datacenterId: 'pl' };
  for (const [a, b, want] of [[pl, A, 'clash'], [kr, pl, 'clash'], [kr, B, 'unsure'], [A, P, 'clash'], [A, B, 'other'], [{ ...T1, ...pl }, { ...T1, ...A }, 'same'], [{ ...T1, ...A }, { ...T2, ...B }, 'other'], [{ datacenterId: 'gone' }, A, 'same'], [{ datacenterId: 'gone' }, B, 'unsure'], [pl, B, 'same']]) assert.equal(rel(a, b), want, JSON.stringify([a, b]));
  const edge = { host: true, execOf: () => 'edge', dcOf, dcKnown }; for (const [a, b, want] of [[A, B, 'same'], [pl, kr, 'same'], [pl, A, 'same'], [{ ...T1, ...A }, { ...T2, ...A }, 'clash'], [{ ...T1, ...A }, B, 'same']]) assert.equal(rel(a, b, edge), want, `엣지 ${JSON.stringify([a, b])}`);
});

test('법인 엣지의 iDRAC — 한 망의 한 주소는 한 장비다: 줄마다 법인 칸이 달라도 모두 새 값을 적는다 · 태그가 서로 다르면 적지 않고 말한다', async () => {
  const row = { key: 'idrac:central', vcenterId: 'vcB', family: 'device', host: '10.9.2.1', port: 443, channel: 'idrac' }; const sync = (v) => C.syncStored(row, 'root', v, { match: 'host', opId: 'x' });
  put([{ id: 'a', host: '10.9.2.1', vcenterId: 'vcB' }, { id: 'b', host: '10.9.2.1', vcenterId: 'vcC' }, { id: 'c', host: '10.9.2.1', datacenterId: 'kr' }]); assert.deepEqual(codes(await sync('Edge#1')), [3, 0, []]); assert.deepEqual(pw(), { a: 'Edge#1', b: 'Edge#1', c: 'Edge#1' });
  put([{ id: 'a', host: '10.9.2.1', serviceTag: 'TAGAAA1' }, { id: 'b', host: '10.9.2.1', serviceTag: 'TAGBBB2' }, { id: 'c', host: '10.9.2.1' }]); assert.deepEqual(codes(await sync('Edge#2')), [1, 0, ['same-bmc-unsure']]); assert.deepEqual(pw(), { a: SHARED, b: SHARED, c: 'Edge#2' });
});

test('vCenter 를 옮긴 뒤의 iDRAC — 옛 법인 묶음이 남은 스캔 줄은 다른 장비라고 단정하지 않고 말한다', async () => {
  const rows = [{ id: '10.9.2.2', host: '10.9.2.2', datacenterId: 'pl' }, { id: 'ob', host: '10.9.2.2', vcenterId: 'vcB' }]; put(rows); assert.deepEqual(codes(await C.syncStored(at('ob'), 'root', 'Rnd#1', {})), [2, 0, []]);
  assert.equal(DC.addDatacenter({ id: 'pl-waw', name: '폴란드 바르샤바' }).ok, true); DC.setVcenterDatacenter('vcB', 'pl-waw'); try { put(rows); assert.deepEqual(codes(await C.syncStored(at('ob'), 'root', 'Rnd#2', {})), [1, 0, ['same-bmc-unsure']]); assert.equal(pw()['10.9.2.2'], SHARED); } finally { DC.setVcenterDatacenter('vcB', 'pl'); }
});

test('같은 주소를 쓰는 켜진 VM — 겹친 상대의 법인을 모두 알고 모두 다르면 dc: 항목의 법인 묶음으로 가릴 수 있다 · 하나라도 모르거나 같은 법인이면 any', async () => {
  const ip = '10.8.0.20'; const o = (n, vc) => vm(n, ip, { vcenterId: vc }); const tag = (vms, name = 'vm20') => vmsOf([name], vms)[0].sameIp;
  assert.equal(tag([vm(20), o(120, 'vcP')]), 'dc'); assert.equal(tag([vm(20), o(120, 'vcP')], 'vm120'), 'dc', '상대 쪽도'); assert.equal(tag([vm(20), o(120, 'vcP'), o(121, 'vcC')]), 'any', '같은 법인의 다른 vCenter 가 하나라도 있다'); assert.equal(tag([vm(20), o(120, 'vcP'), o(121, 'vcA')]), 'vc');
  assert.equal(tag([vm(20), o(120, 'vcP')].map((v) => (DC.setVcenterDatacenter('vcP', ''), v))), 'any', '상대의 법인을 모른다'); DC.setVcenterDatacenter('vcA', ''); assert.equal(tag([vm(20), o(120, 'vcP')]), 'any', '이 VM 의 법인을 모른다'); DC.setVcenterDatacenter('vcP', 'pl'); assert.equal(tag([vm(20), o(120, 'vcP')]), 'any'); DC.setVcenterDatacenter('vcA', 'kr');
  assert.equal(T.composeTargets({ kind: 'os', vms: [vm(20), o(120, 'vcP')], vcenters: VCS, execMap, dcOf, dcKnown: () => false }).find((r) => r.name === 'vm20').sameIp, 'any', '법인 목록을 못 읽었으면 모름이다');
  // 항목의 법인 묶음이 이 VM 의 법인이면 이 VM 의 것이다 → 적는다 · 폴란드 VM 을 바꾸면 그 항목을 덮지 않는다 · 적혀 있지 않으면 누구 것인지 모른다
  const kr = mon(20, { datacenterId: 'kr' }); const none = mon(21, {}); const vms = [vm(20), o(120, 'vcP'), vm(21), vm(122, '10.8.0.21', { vcenterId: 'vcP' })]; const op = await ready('다른 법인과 겹침', vmsOf(['vm20', 'vm21'], vms)); await go(op); const v = box.get(ip); assert.equal(raw(kr).password, v); assert.equal(raw(none).password, SHARED); assert.equal((await unsaved(op)).hold, 1);
  box.set(ip, SHARED); assert.equal(BM.saveBmServer({ ...raw(kr), password: SHARED }).ok, true); const op2 = await ready('폴란드 쪽', vmsOf(['vm120'], vms)); await go(op2); assert.equal(raw(kr).password, SHARED); assert.equal((await unsaved(op2)).hold, 1);
});

test('겹침 표지의 뜻 — 엣지는 법인을 몰라 dc 를 any 처럼 읽고(항목의 vCenter 가 같을 때만 가린다), 모르는 표지(?)는 언제나 막는다', () => {
  const x = (over) => ({ id: 'e', host: '10.1.1.1', port: 22, ...over }); const why = (row, sv, match, site) => { const f = SE.bmFinder([sv], match, site)({ key: 'vm:vcA:vm-1', vcenterId: 'vcA', family: 'linux', host: '10.1.1.1', channel: 'guest', ...row }); return f.rest.length ? f.unsure(sv) : 'none'; };
  const mid = { dcOf, dcKnown }; const edge = { host: true, execOf: () => 'edge' };
  for (const [s, sv, central, host] of [['', { vcenterId: 'vcA' }, '', ''], ['', { datacenterId: 'kr' }, '', 'corp'], ['', { datacenterId: 'pl' }, 'dc', 'corp'], ['', { datacenterId: 'pl', port: 2222 }, 'dc', 'port'], ['dc', { datacenterId: 'kr' }, 'corp', 'copy'], ['dc', { datacenterId: 'pl' }, 'copy', 'copy'], ['dc', { vcenterId: 'vcA' }, '', ''], ['dc', {}, 'copy', 'copy'],
    ['any', { datacenterId: 'kr' }, 'copy', 'copy'], ['any', { vcenterId: 'vcA' }, '', ''], ['vc', { vcenterId: 'vcA' }, 'copy', 'copy'], ['?', { vcenterId: 'vcA' }, 'copy', 'copy'], ['', { vcenterId: 'vcC' }, 'none', 'none']]) assert.deepEqual([why({ sameIp: s }, x(sv), 'key', mid), why({ sameIp: s }, x(sv), 'host', edge)], [central, host], JSON.stringify([s, sv]));
  for (const w of ['copy', 'dc']) for (const common of [true, false]) assert.equal(SE.holdsBack(w, common), true); assert.deepEqual([SE.holdsBack('port', true), SE.holdsBack('port', false), SE.holdsBack('corp', true), SE.holdsBack('', true)], [true, false, false, false]);
});

test('새 회차는 겹치지 않는다는 답도 적는다 — 칸이 없는 옛 회차와 가른다', async () => {
  const op = await ready('빈 값', vmsOf(['vm23', 'vm24'], [vm(23), vm(24), vm(124, '10.8.0.24')])); const ref = (k) => JSON.parse(K.db.get('SELECT ref FROM op_targets WHERE op_id = ? AND key = ?', op.id, k).ref); assert.equal(ref('vm:vcA:vm-23').sameIp, ''); assert.equal(ref('vm:vcA:vm-24').sameIp, 'vc');
});

test('법인 엣지가 수집하는 같은 주소 — 법인 묶음만 다른 항목도 시작 전에 말한다(다르다고 단정하지 않는다) · vCenter 가 다르면 세지 않는다', async () => {
  mon(25, { datacenterId: 'pl', agent: 'edge-b' }); mon(26, { vcenterId: 'vcC', agent: 'edge-b' }); const light = vmsOf(['vm25', 'vm26'], [vm(25), vm(26)]).map((r) => ({ key: r.key, vcenterId: r.vcenterId, family: r.family, host: r.ip, channel: r.channel, exec: r.exec, sameIp: '' })); assert.equal((await S.elsewhereUse(light, () => ['monitor'])).edgeSame, 1);
});

/* ── 같은 장비로 묶인 iDRAC 줄의 대표 ─────────────────────────────────── */
const brief = (l) => l.map((r) => [r.key.slice(6), r.noChannel ? (r.dupOf ? `${r.dupOf.slice(6)}${r.dupStuck ? '(함께 뺌)' : ''}${r.dupClash ? '(모름)' : ''}` : r.noChannel) : '대상']);

test('iDRAC 대표 줄 — 지워진 vCenter 가 적힌 옛 줄이 먼저 있어도, 실행 위치를 실제로 아는 줄이 대표다(예전에는 중앙이 닿지 못하는 장비를 중앙에서 바꾸려다 못 바꿨다)', () => {
  const t = { serviceTag: 'ABCD123' }; const old = { id: 'old', host: '10.9.3.1', vcenterId: 'vcGone', ...t }; const ob = { id: 'ob', host: '10.9.3.1', vcenterId: 'vcB', ...t };
  for (const rows of [[old, ob], [ob, old]]) { put(rows); assert.deepEqual(Object.fromEntries(brief(list())), { old: 'ob', ob: '대상' }); assert.equal(list().find((r) => r.key === 'idrac:ob').exec, 'edge:edge-a'); }
  put([old, { ...old, id: 'old2' }]); assert.deepEqual(brief(list()), [['old', '대상'], ['old2', 'old']], '아는 줄이 없으면 먼저 등록된 줄이다(표에 없는 vCenter 는 중앙)'); put([{ id: 'n1', host: '10.9.3.2' }, { id: 'n2', host: '10.9.3.2' }]); assert.deepEqual(brief(list()), [['n1', '대상'], ['n2', 'n1']]);
  put([{ id: 'p', host: '10.9.3.3', vcenterId: 'vcP', ...t }, { id: 'b', host: '10.9.3.3', vcenterId: 'vcB', ...t }]); assert.deepEqual(brief(list()), [['p', '대상'], ['b', 'p']], '아는 줄이 여럿이면 먼저 등록된 줄');
  // 같은 곳에서 도는 줄끼리는 먼저 등록된 줄이 그대로 대표다 — 앞서 바꾼 비밀번호가 그 줄의 원장에 있다(대표가 바뀌면 다음 회차가 로그인하지 못한다)
  put([{ id: 'n1', host: '10.9.3.7' }, { id: 'n2', host: '10.9.3.7', vcenterId: 'vcA' }]); assert.deepEqual(brief(list()), [['n1', '대상'], ['n2', 'n1']]);
});

test('iDRAC 대표 줄 — 담당 엣지를 정하지 못한 vCenter 의 줄이 있으면 다른 줄로 대신 바꾸지 않는다: 모두 빠지고 까닭을 바르게 말한다', async () => {
  const bad = { conflict: new Map(execMap).set('vcB', { where: 'conflict' }), none: new Map(execMap).set('vcB', { where: 'none' }) }; const scan = { id: 'scan', host: '10.9.3.4', datacenterId: 'pl' }; const ob = { id: 'ob', host: '10.9.3.4', vcenterId: 'vcB', name: '바르샤바 7호' };
  for (const [name, map] of Object.entries(bad)) for (const rows of [[scan, ob], [ob, scan]]) { put(rows); assert.deepEqual(Object.fromEntries(brief(list(map))), { ob: 'no-channel', scan: 'ob(함께 뺌)' }, name); assert.ok(list(map).every((r) => r.channel === 'none')); }
  put([scan, ob]); assert.deepEqual(Object.fromEntries(brief(list())), { ob: '대상', scan: 'ob' }, '담당 엣지가 정해져 있으면 그 줄이 대표다');
  put([scan, ob]); const rows = list(bad.conflict); const op = await O.createOp({ campaign: '담당 엣지 모름', kind: 'idrac', method: 'random', candidates: [SHARED], scope: { includeNoChannel: true } }, { by: 'alice', _targets: { rows } }); const t = K.db.get('SELECT state, reason, detail FROM op_targets WHERE op_id = ? AND key = ?', op.id, 'idrac:scan');
  assert.equal(t.state, 'excluded'); assert.match(t.detail, /같은 장비로 등록된 ‘바르샤바 7호’ 의 실행 위치를 정하지 못해 함께 뺐습니다 — 담당 엣지를 확인하세요/); const { reasonText } = await import('../src/pwrotate/classify.js'); assert.doesNotMatch(`${t.detail} ${reasonText(t.reason)}`, /그 서버 쪽에서 바꿉니다|[`*]/, '바꾸지 않는 서버를 바꾼다고 하지 않는다');
  // 태그가 같은 다른 vCenter 의 줄이 실행 위치를 알면 그 줄이 대표다
  put([{ ...ob, serviceTag: 'SAMETG1' }, { id: 'k', host: '10.9.3.4', vcenterId: 'vcA', serviceTag: 'SAMETG1' }]); assert.deepEqual(Object.fromEntries(brief(list(bad.none))), { ob: 'no-channel', k: '대상' });
});

test('iDRAC 대표 줄 — 이어진 줄은 한 장비다: 가운데 줄로만 이어진 두 줄도 한 번만 바꾼다 · 태그가 다른 줄이 끼면 같은 장비라고 하지 않는다', () => {
  // z(엣지 · 태그) ─ m(중앙 · 같은 태그) ─ d(중앙 · 태그 없음): z 와 d 는 서로 가릴 재료가 없지만 m 이 둘을 잇는다
  const z = { id: 'z', host: '10.9.3.5', vcenterId: 'vcB', serviceTag: 'MIDTAG1' }; const m = { id: 'm', host: '10.9.3.5', vcenterId: 'vcA', serviceTag: 'MIDTAG1' }; const d = { id: 'd', host: '10.9.3.5' };
  for (const rows of [[z, d, m], [d, m, z], [m, d, z]]) { put(rows); const l = brief(list()); assert.equal(l.filter(([, v]) => v === '대상').length, 1, JSON.stringify(l)); }
  put([d, z, m]); assert.deepEqual(brief(list()).find(([, v]) => v === '대상'), ['z', '대상'], '이어진 차례가 아니라 등록한 차례로 고른다');
  put([{ id: 'x', host: '10.9.3.6', serviceTag: 'TAGXXX1' }, { id: 'y', host: '10.9.3.6', serviceTag: 'TAGYYY2', vcenterId: 'vcA' }]); assert.deepEqual(brief(list()), [['x', '대상'], ['y', 'x(모름)']]);
});

test('앞 판이 대상 메모에 적어 둔 같은 까닭(괄호 안의 설명이 다르다)은 화면에 두 번 싣지 않는다', () => {
  const old = '저장 계정 갱신 안 함(bmstor — 주소가 같은 등록 서버가 같은 서버인지 확인하지 못함(SSH 포트가 다르거나, 같은 주소를 쓰는 VM 이 둘 이상이거나, 법인을 알 수 없음 — 저장된 값을 그대로 두었습니다. 같은 서버면 새 비밀번호를 직접 넣으세요))';
  assert.equal(K.U.withNotes(`재검증 통과 · ${old}`, { notes: ['지금 판정'], kinds: new Set(['hold']), where: new Set() }), '지금 판정 · 재검증 통과'); assert.equal(K.U.withNotes(old, null), old);
});
