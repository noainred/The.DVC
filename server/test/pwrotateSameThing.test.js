// ‘같은 장비 · 같은 서버인가’ — 대상 목록 · 저장 갱신 · 재검증 · 시작 전 안내 · 정책 현황이 storeEntry.js 의 판정 하나를 쓴다. 두 벌이던 판은 목록에서 뺀 줄을 저장하지 않거나, 다른 법인의 저장 비밀번호를 덮었다.
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as K from './_pwSplitKit.js';
import { sharedNotice, approvalNotice } from '../../web/src/views/tools/pwrotate/pwText.js';

const { acct, add, byRef, vm, rowsOf, ready, go, again, raw, box, poll, stopped, stateOf, detailOf, unsaved, shared, compose, BM, SHARED, SE, C, T, U, L, O } = K;
const I = await import('../src/idrac/registry.js'); const DC = await import('../src/datacenter/store.js'); const P = await import('../src/pwrotate/policyView.js');
// vcA · vcC = 중앙이 실행 · vcB = 법인 엣지(edge-a)가 실행. vcA · vcC 는 한국, vcB 는 폴란드
fs.writeFileSync(path.join(K.tmp, 'vcenters.json'), JSON.stringify({ vcenters: [{ id: 'vcA', name: 'KR-SEL', host: 'a' }, { id: 'vcC', name: 'KR-PUS', host: 'c' }, { id: 'vcB', name: 'PL-WAW', host: 'b', collectMode: 'site', remoteAgent: 'edge-a' }] }));
for (const [id, name] of [['kr', '한국'], ['pl', '폴란드']]) assert.equal(DC.addDatacenter({ id, name }).ok, true); for (const [vc, dc] of [['vcA', 'kr'], ['vcC', 'kr'], ['vcB', 'pl']]) DC.setVcenterDatacenter(vc, dc);
const { config, loadVcenterConfig } = await import('../src/config.js'); const { execTargets } = await import('../src/vmclone/dispatch.js'); const execMap = execTargets(loadVcenterConfig().vcenters, [], { mock: false }); config.dataSource = 'live'; assert.equal((await import('../src/mock/demo/flags.js')).isMockMode(), false); assert.deepEqual([execMap.get('vcA').where, execMap.get('vcB').where], ['local', 'edge'], '전제 — 데모에서는 실행 위치가 모두 이 노드다');
const dcOf = (id) => DC.datacenterOfVcenter(id);
const put = (rows) => { const r = I.importServers(rows.map((x) => ({ username: 'root', password: SHARED, ...x, name: x.name || x.id })), 'replace'); assert.equal(r.ok, true, JSON.stringify(r)); };
const pw = () => Object.fromEntries(I.loadRegistry().map((s) => [s.id, s.password]));
const list = () => T.composeTargets({ kind: 'idrac', idrac: I.loadRegistry(), execMap, dcOf, namedIps: I.namedHostIps });
/** 회차가 저장 갱신에 넘기는 행(ops.js ref → unsaved.js lightRow)과 같은 칸 */
const at = (id) => { const r = list().find((x) => x.key === `idrac:${id}`); return { key: r.key, vcenterId: r.vcenterId, family: r.family, host: r.ip, port: r.port, channel: 'idrac', exec: r.exec }; };
const sync = (id, value, over = {}, row = null) => C.syncStored(row || at(id), 'root', value, { opId: 'op1', ...over });
const codes = (r) => [r.updated.length, r.failed.length, r.skipped.map((x) => x.code)];
const sum = (s) => [s.hold, s.left, s.lines.length];

test('iDRAC 판정표 — 서비스 태그가 가장 세다 · 태그로 못 가리면 실행 위치나 법인 · 그것도 모르면 ‘모름’ 이다', () => {
  const site = { dcOf, execOf: (v) => (v === 'vcB' ? 'edge:edge-a' : v === 'none' ? 'none' : 'local') }; const rel = (a, b) => { const x = SE.bmcRel(a, b, site); assert.equal(SE.bmcRel(b, a, site), x, '앞뒤를 바꿔도 같다'); return x; };
  const T1 = { serviceTag: 'ABCD123' }; const T1b = { serviceTag: 'abcd123 ' }; const T2 = { serviceTag: 'WXYZ789' }; const FAKE = { serviceTag: 'To Be Filled By O.E.M.' };
  const A = { vcenterId: 'vcA' }; const B = { vcenterId: 'vcB' }; const Cc = { vcenterId: 'vcC' }; const kr = { datacenterId: 'kr' }; const pl = { datacenterId: 'pl' };
  for (const [a, b, want, why] of [
    [{ ...T1, ...A }, { ...T1b, ...B }, 'same', '태그가 같으면 법인 칸 · 실행 위치가 달라도'], [{ ...T1, ...A }, { ...T2, ...A }, 'clash', '한 망의 같은 주소인데 태그가 다르다'], [{ ...T1, ...A }, { ...T2, ...B }, 'other', '다른 망 · 다른 태그'],
    [{}, {}, 'same', '둘 다 중앙'], [A, {}, 'same', '태그 · 법인을 몰라도 같은 망이다'], [A, Cc, 'clash', 'vCenter 가 서로 다르다고 적혀 있다'], [kr, A, 'same', '법인 묶음과 그 법인의 vCenter'], [pl, A, 'clash', '같은 망인데 법인이 다르다고 적혀 있다'],
    [pl, B, 'same', '온보딩 줄(vCenter → 엣지)과 스캔 줄(법인 묶음만 → 중앙)'], [kr, B, 'unsure', '법인 묶음만 다르다 — vCenter 를 옮기면 낡는 글자라 다른 장비라고 단정하지 않는다(예전 답 other 는 말없이 옛 값을 남겼다 — 재현)'], [A, B, 'other', 'vCenter 가 양쪽에 적혀 있고 다르다'], [{}, B, 'unsure', '가릴 재료가 없다'], [T1, B, 'unsure', '한쪽만 태그가 있다'], [{ ...FAKE, ...A }, { ...FAKE, ...B }, 'other', '자리표시 태그는 태그가 아니다'], [{ vcenterId: 'none' }, {}, 'unsure', '실행 위치를 모른다'], [{ exec: 'none' }, { exec: 'none' }, 'unsure', '둘 다 모르는 것은 같은 것이 아니다'], [{ exec: 'conflict' }, { exec: 'conflict' }, 'unsure', '실행 위치가 겹친 것도'],
  ]) assert.equal(rel(a, b), want, why);
});

test('다른 법인의 iDRAC 이 같은 사설 주소를 쓴다 — 어느 쪽을 바꿔도 다른 줄의 저장 비밀번호를 덮지 않고, 가릴 수 없던 줄은 말한다(예전에는 바꾸기 전 값도 보지 않고 덮었다)', async () => {
  put([{ id: 'hq-1', host: '10.9.1.5', password: 'HQ-Own#1' }, { id: 'pl-1', host: '10.9.1.5', vcenterId: 'vcB', password: 'PL-Own#1' }]);
  assert.deepEqual(list().map((r) => [r.key, r.exec, r.noChannel]), [['idrac:hq-1', 'local', ''], ['idrac:pl-1', 'edge:edge-a', '']], '실행 위치가 달라 두 장비로 본다');
  assert.deepEqual(codes(await sync('hq-1', 'New#hq')), [1, 0, ['same-bmc-unsure']]); assert.deepEqual(pw(), { 'hq-1': 'New#hq', 'pl-1': 'PL-Own#1' });
  assert.deepEqual(codes(await sync('pl-1', 'New#pl')), [1, 0, ['same-bmc-unsure']]); assert.deepEqual(pw(), { 'hq-1': 'New#hq', 'pl-1': 'New#pl' });
  // vCenter 가 양쪽에 적혀 있어 다른 장비인 것을 아는 줄은 말하지도 않는다 · 법인 묶음만 다른 줄은 덮지 않고 말한다(예전에는 이 줄도 말하지 않았다 — 옮긴 vCenter 의 옛 글자가 남은 같은 장비가 까닭 없이 거부됐다)
  put([{ id: 'hq-1', host: '10.9.1.5', vcenterId: 'vcA' }, { id: 'pl-1', host: '10.9.1.5', vcenterId: 'vcB', password: 'PL-Own#1' }]); assert.deepEqual(codes(await sync('hq-1', 'New#hq')), [1, 0, []]); assert.equal(pw()['pl-1'], 'PL-Own#1');
  put([{ id: 'hq-1', host: '10.9.1.5', datacenterId: 'kr' }, { id: 'pl-1', host: '10.9.1.5', vcenterId: 'vcB', password: 'PL-Own#1' }]); assert.deepEqual(codes(await sync('hq-1', 'New#hq')), [1, 0, ['same-bmc-unsure']]); assert.equal(pw()['pl-1'], 'PL-Own#1');
  // 도는 사이 대상 줄이 지워져도 대상 행의 법인 · 실행 위치로 견준다
  const row = at('pl-1'); put([{ id: 'hq-1', host: '10.9.1.5', datacenterId: 'kr', password: 'HQ-Own#1' }]); assert.deepEqual(codes(await sync('', 'New#pl', {}, row)), [0, 0, ['same-bmc-unsure']]); assert.equal(pw()['hq-1'], 'HQ-Own#1');
});

test('같은 iDRAC 이 두 줄 — 목록에서 ‘그 서버 쪽에서 바꾼다’ 고 뺀 줄은 저장도 함께 갱신한다: 태그가 같으면 법인 칸이 달라도 · 빈 포트 · 풀어 쓴 IPv6 · 온보딩 줄과 스캔 줄', async () => {
  for (const [rows, main] of [
    [[{ id: 'a', host: '10.9.1.6', serviceTag: 'ABCD123', vcenterId: 'vcA' }, { id: 'b', host: '10.9.1.6', serviceTag: 'ABCD123', vcenterId: 'vcC' }], 'a'],
    [[{ id: 'a', host: '10.9.1.6' }, { id: 'b', host: '10.9.1.6:' }], 'a'], [[{ id: 'a', host: 'https://[2001:db8::7]' }, { id: 'b', host: 'https://[2001:db8:0:0:0:0:0:7]:443/' }], 'a'],
    [[{ id: '10.9.1.7', host: '10.9.1.7', datacenterId: 'pl' }, { id: 'ob', host: '10.9.1.7', vcenterId: 'vcB' }], 'ob'],   // 스캔 줄이 먼저다 — 실행 위치를 아는 줄이 대표가 된다
  ]) {
    put(rows); const l = list(); const go1 = l.filter((r) => !r.noChannel); const dup = l.filter((r) => r.noChannel === 'duplicate-address'); assert.deepEqual([go1.map((r) => r.key), dup.map((r) => [r.dupOf, r.dupClash])], [[`idrac:${main}`], [[`idrac:${main}`, undefined]]], JSON.stringify(rows));
    assert.deepEqual(codes(await sync(main, 'Rnd#two')), [2, 0, []]); assert.deepEqual([...new Set(Object.values(pw()))], ['Rnd#two']);
  }
});

test('같은 망의 같은 주소인데 태그가 다른 두 줄 — 두 번 바꾸지 않되 같은 장비라고 하지 않는다: 저장하지 않고, 제외 까닭과 정책 현황이 따로 말한다', async () => {
  put([{ id: 'old', host: '10.9.1.8', serviceTag: 'OLDTAG1', vcenterId: 'vcA' }, { id: 'new', host: '10.9.1.8', serviceTag: 'NEWTAG2', vcenterId: 'vcA' }]); const l = list(); assert.deepEqual(l.map((r) => [r.key, r.noChannel, r.dupOf || '', r.dupClash === true]), [['idrac:old', '', '', false], ['idrac:new', 'duplicate-unsure', 'idrac:old', true]]);
  assert.deepEqual(codes(await sync('old', 'Rnd#8')), [1, 0, ['same-bmc-unsure']]); assert.equal(pw().new, SHARED);
  const op = await O.createOp({ campaign: '태그 다름', kind: 'idrac', method: 'random', candidates: [SHARED], scope: { includeNoChannel: true } }, { by: 'alice', _targets: { rows: l } }); const d = K.db.get('SELECT detail FROM op_targets WHERE op_id = ? AND key = ?', op.id, 'idrac:new')?.detail || ''; assert.match(d, /서비스 태그나 법인이 서로 다르거나 적혀 있지 않아 같은 장비인지 알 수 없습니다/); assert.doesNotMatch(d, /그 서버 쪽에서 바꿉니다/);
  // 태그를 모르는 줄이 대상이면 태그가 다른 두 줄 가운데 어느 쪽인지 모른다 — 고르지 않는다
  put([{ id: 'bare', host: '10.9.1.8' }, { id: 'x', host: '10.9.1.8', serviceTag: 'OLDTAG1' }, { id: 'y', host: '10.9.1.8', serviceTag: 'NEWTAG2' }]); assert.deepEqual(codes(await sync('bare', 'Rnd#9')), [1, 0, ['same-bmc-unsure']]); assert.deepEqual(pw(), { bare: 'Rnd#9', x: SHARED, y: SHARED });
});

test('이름(DNS)으로 등록한 iDRAC 과 주소로 등록한 줄 — 이름 칸의 주소와 서비스 태그가 모두 맞을 때만 한 장비로 잇는다', async () => {
  put([{ id: 'dns', host: 'idrac-7.corp', hostNames: ['10.9.1.9'], serviceTag: 'NAMTAG1' }, { id: 'ip', host: '10.9.1.9', serviceTag: 'NAMTAG1' }]); assert.deepEqual(list().map((r) => r.noChannel), ['', 'duplicate-address']); assert.deepEqual(codes(await sync('dns', 'Rnd#n')), [2, 0, []]); put(I.loadRegistry().map((s) => ({ ...s, password: SHARED }))); assert.deepEqual(codes(await sync('ip', 'Rnd#m', {}, { ...at('dns'), key: 'idrac:ip', host: '10.9.1.9' })), [2, 0, []]);
  // 이름 칸의 주소만 맞고 태그를 모르면 잇지 않는다(그 주소는 서버 OS 의 것일 수 있다) — 두 번 바꾸지 않게 하려고 말하지는 않는다
  put([{ id: 'dns', host: 'idrac-7.corp', hostNames: ['10.9.1.9'] }, { id: 'ip', host: '10.9.1.9' }]); assert.deepEqual(list().map((r) => r.noChannel), ['', '']); assert.deepEqual(codes(await sync('dns', 'Rnd#n')), [1, 0, []]);
  put([{ id: 'dns', host: 'idrac-7.corp', hostNames: ['10.9.1.9'], serviceTag: 'NAMTAG1' }, { id: 'ip', host: '10.9.1.9' }, { id: 'ip2', host: '10.9.1.9', serviceTag: 'OTHTAG2' }]); assert.deepEqual(codes(await sync('dns', 'Rnd#n')), [1, 0, []]); assert.deepEqual(pw(), { dns: 'Rnd#n', ip: SHARED, ip2: SHARED }, '이름 줄에만 태그가 있어도 잇지 않는다');
});

test('새 비밀번호를 적지 않는 iDRAC 줄 — 평문(http) · OME · 회차를 만든 뒤 다른 주소로 고친 줄의 태그로 견주지 않는다', async () => {
  put([{ id: 'a', host: '10.9.1.10' }, { id: 'web', host: 'http://10.9.1.10:443' }, { id: 'ome', host: '10.9.1.10', type: 'ome' }]); assert.deepEqual(codes(await sync('a', 'Rnd#a')), [1, 0, []]); assert.deepEqual(pw(), { a: 'Rnd#a', web: SHARED, ome: SHARED }, '다음 수집이 평문으로 보내거나, 장비가 아니라 관리 서버의 계정이다');
  put([{ id: 'a', host: '10.9.1.11', serviceTag: 'MOVTAG1' }, { id: 'b', host: '10.9.1.11', serviceTag: 'MOVTAG1' }]); const row = at('a'); put([{ id: 'a', host: '10.9.1.50', serviceTag: 'MOVTAG1' }, { id: 'b', host: '10.9.1.11', serviceTag: 'NEWTAG9' }]);
  const r = await sync('a', 'Rnd#b', {}, row); assert.deepEqual(pw(), { a: SHARED, b: 'Rnd#b' }, `로그인한 주소의 줄이 답이다 — 옮겨 간 줄의 태그는 그 장비의 것이 아니다 ${JSON.stringify(r)}`);
});

test('법인 엣지의 WinRM — 등록의 SSH 포트를 함께 실어 엣지가 자기 항목을 알아본다(22 가 아닌 하나뿐인 항목에 새 값을 적지 않아 수집이 거부됐다)', async () => {
  const acc = acct({ os: 'windows', logon: 'local' }); const id = byRef(70, acc, { os: 'windows', port: 2222 }); const [row] = rowsOf(['s70']); assert.deepEqual([row.channel, row.sshPort], ['winrm', 2222]);
  const op = await ready('엣지 WinRM', [row]); const ref = JSON.parse(K.db.get('SELECT ref FROM op_targets WHERE op_id = ?', op.id).ref); assert.equal(ref.sshPort, 2222);
  const r = await K.edgeJob('10.8.0.70', { key: 'bm:central-id', value: 'Edge#70-abcDEF1', row: { channel: 'winrm', family: 'windows', port: 5986, sshPort: 2222 } }); assert.equal(r.result.credsync.updated, 1, JSON.stringify(r.result.credsync)); assert.equal(raw(id).split.password, 'Edge#70-abcDEF1');
  assert.equal(rowsOf(['s71'], [], {}).length, 0); const linux = byRef(71, acct(), { port: 2222 }); assert.equal(rowsOf(['s71'])[0].sshPort, undefined, 'SSH 로 바꾸는 서버는 접속 포트가 곧 그 포트다'); void linux;
});

test('회차가 엣지로 보내는 묶음에 가릴 재료가 실린다 — WinRM 대상의 등록 SSH 포트 · 같은 주소를 쓰는 켜진 VM 이 둘 이상이라는 표지', async () => {
  const far = { where: { where: 'edge', agent: 'edge-a' } }; const seen = (key) => K.wire.flatMap((o) => (o.args || o).targets || []).filter((t) => t.key === key);
  const win = add(76, { os: 'windows', port: 2222, agent: 'edge-a', username: 'monitor', password: SHARED }); const op = await K.withEdge(() => ready('엣지 WinRM 묶음', rowsOf(['s76'], [], far))); await K.withEdge(() => go(op)); assert.equal(stateOf(op, `bm:${win}`), 'changed'); assert.ok(seen(`bm:${win}`).length > 0); for (const t of seen(`bm:${win}`)) assert.equal(t.sshPort, 2222);
  add(77, { username: 'monitor', password: SHARED }); const op2 = await K.withEdge(() => ready('엣지 복제본 묶음', rowsOf(['vm77'], [vm(77), vm(177, '10.8.0.77')], far))); await K.withEdge(() => go(op2)); assert.equal(stateOf(op2, 'vm:vcA:vm-77'), 'changed'); for (const t of seen('vm:vcA:vm-77')) assert.equal(t.sameIp, 'vc'); assert.ok(seen('vm:vcA:vm-77').length > 0);
});

test('같은 서버인지 모르는 항목의 줄을 도는 사이 사람이 지웠다 — 공통 비밀번호로 되돌린 것이다: 새 값으로 줄을 다시 두지 않는다', async () => {
  const id = byRef(78, acct(), { port: 2222 }); const [row] = rowsOf(['vm78'], [vm(78)]).map((r) => ({ key: r.key, vcenterId: r.vcenterId, family: r.family, host: r.ip, channel: r.channel, exec: r.exec })); assert.equal(raw(id).split, undefined);
  const r = await C.syncStored(row, 'monitor', 'New#78', { split: true, was: SHARED }); assert.deepEqual(codes(r), [0, 0, ['same-host-unsure']]); assert.equal(raw(id).split, undefined);
});

test('엣지 — 적지 않는 자리가 있어도: 재검증은 적지 못했다고 알려 온 계정이어도 그 자리를 덮지 않고 다시 알린다 · 함께 바꾼 게스트 설정을 쓰지 못한 것은 따로 회신한다', async () => {
  const G = await import('../src/gpu/settings.js'); const own = add(79, { username: 'monitor', password: SHARED }); const key = 'vm:vcA:vm-79'; vm(79); const KEY = 'k'.repeat(43); const t = { key, channel: 'guest', family: 'linux', host: '10.8.0.79', vcenterId: 'vcA', sameIp: 'vc' };
  const run = (mode, sec) => K.quiet(() => C.syncEdgeStored({ mode, enabled: true, split: true, markKey: KEY, targets: [{ ...t, ...(mode === 'change' ? { tries: [{ account: 'monitor', value: SHARED, fp: 'f1' }] } : {}) }], results: [{ key, state: 'changed', accounts: [{ account: 'monitor', state: 'changed', oldFp: 'f1' }] }], secrets: { [key]: sec } }));
  const x = await run('verify', { verify: [{ account: 'monitor', value: 'New#79' }], over: { monitor: [L.edgeMark(KEY, SHARED), ''] } }); assert.deepEqual([x.updated, x.unsaved], [0, [{ key, account: 'monitor', code: 'same-host-unsure' }]]); assert.equal(raw(own).password, SHARED);
  G.saveGpuGuestSettings({ vcenters: { vcA: { enabled: true, username: 'monitor', password: SHARED } } }); const file = path.join(K.tmp, 'gpu-guest.json'); const mv = fs.renameSync; fs.renameSync = (a, b) => { if (b === file) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); return mv(a, b); }; let y; try { y = await run('change', { plan: { monitor: 'New#79b' } }); } finally { fs.renameSync = mv; C._resetGuestCopyQueueForTest(); }
  assert.deepEqual(y.unsaved.map((u) => u.code).sort(), ['same-host-unsure', 'write-failed'], JSON.stringify(y)); assert.equal(raw(own).password, SHARED); G.saveGpuGuestSettings({ vcenters: {} });
});

test('같은 주소를 쓰는 켜진 VM 이 둘(고정 IP 를 그대로 가진 복제본) — 등록 항목을 덮지 않고 따로 말한다: 복제본을 바꿔도 운영 서버의 저장 값이 그대로고, 재검증도 덮지 않는다', async () => {
  const acc = acct(); const own = add(72, { username: 'monitor', password: SHARED }); const twin = vm(172, '10.8.0.72', { powerState: 'POWERED_ON' }); const orig = vm(72, '10.8.0.72'); const rows = rowsOf(['vm172'], [orig, twin]); assert.equal(rows[0].sameIp, 'vc');
  assert.equal(rowsOf(['vm72'], [orig, vm(172, '10.8.0.72', { powerState: 'POWERED_OFF' })])[0].sameIp, undefined, '꺼진 VM 은 세지 않는다'); assert.equal(rowsOf(['vm72'], [orig, { ...twin, guestOS: 'Microsoft Windows Server 2019 (64-bit)' }])[0].sameIp, undefined, 'OS 가 다르면 그 항목이 누구 것인지 안다');
  const op = await ready('복제본', rows); await go(op); assert.equal(stateOf(op, 'vm:vcA:vm-172'), 'changed'); assert.equal(raw(own).password, SHARED, '옛 비밀번호까지 같아 바꾸기 전 값과 같다는 것은 증거가 아니다'); assert.match(detailOf(op, 'vm:vcA:vm-172'), /같은 주소를 쓰는 VM 이 둘 이상/); assert.deepEqual(sum(await unsaved(op)), [1, 0, 1]);
  await again(op); assert.equal(raw(own).password, SHARED); assert.deepEqual(sum(await unsaved(op)), [1, 0, 1]);
  // 공통 계정으로 붙는 항목 — 줄은 두되(공통 계정이 멈추지 않게) 값은 그대로다
  const ref = byRef(73, acc); const other = byRef(74, acc); const op2 = await ready('복제본 공통', rowsOf(['vm173'], [vm(73), vm(173, '10.8.0.73')])); assert.equal((await shared(op2)).unsureN, 1); await go(op2); assert.equal(raw(ref).split?.password, SHARED); await poll(ref, other); assert.equal(stopped(acc), false);
  // 다른 vCenter 의 VM 과만 겹치면 항목에 적힌 vCenter 로 가린다
  const list2 = [vm(75), vm(175, '10.8.0.75', { vcenterId: 'vcC' })]; const mine = add(75, { username: 'monitor', password: SHARED }); const [r75] = T.composeTargets({ kind: 'os', vms: list2, vcenters: loadVcenterConfig().vcenters, execMap, bm: BM.listBmServersRaw(), dcOf }).filter((r) => r.name === 'vm75'); assert.equal(r75.sameIp, 'any'); const op3 = await ready('다른 센터', [r75]); await go(op3); assert.equal(raw(mine).password, box.get('10.8.0.75')); assert.deepEqual((await unsaved(op3)).lines, []);
});

test('법인 묶음만 적힌 등록 항목(스토리지 화면의 등록) — VM 의 vCenter 가 속한 법인과 견준다: 다르게 적혀 있으면 덮지 않고 말하며, 같은 법인이면 확실하다 · 끝까지 모르면 저장한 뒤 되돌아간 값을 말하기만 한다', async () => {
  const reg = (n, over) => add(n, { username: 'monitor', password: SHARED, vcenterId: '', ...over });
  const pl = reg(80, { datacenterId: 'pl' }); assert.equal(raw(pl).datacenterId, 'pl', '전제'); const op = await ready('다른 법인', rowsOf(['vm80'], [vm(80)])); await go(op); assert.equal(raw(pl).password, SHARED); assert.deepEqual(sum(await unsaved(op)), [1, 0, 1], '바꾸기 전의 값이 그대로다 — 법인 묶음은 낡을 수 있는 글자라 말은 한다(예전에는 말하지 않았다)'); assert.match(detailOf(op, 'vm:vcA:vm-80'), /bmstor — 주소가 같은 등록 서버가 같은 서버인지 확인하지 못함/);
  const kr = reg(81, { datacenterId: 'kr' }); const op2 = await ready('같은 법인', rowsOf(['vm81'], [vm(81)])); await go(op2); const v = box.get('10.8.0.81'); assert.equal(raw(kr).password, v); const back = (id, p) => assert.equal(BM.saveBmServer({ ...raw(id), split: undefined, password: p }).ok, true); back(kr, SHARED); assert.equal((await unsaved(op2)).back, 1); await again(op2); assert.equal(raw(kr).password, v, '같은 서버인 것을 아니 되돌아간 값을 고친다');
  const no = reg(82, {}); const op3 = await ready('모름', rowsOf(['vm82'], [vm(82)])); await go(op3); assert.equal(raw(no).password, box.get('10.8.0.82'), '바꾸기 전 값과 같으면 적는다'); back(no, SHARED); assert.deepEqual(sum(await unsaved(op3)), [1, 0, 1]); await again(op3); assert.equal(raw(no).password, SHARED, '사람이 다른 서버라고 고친 것일 수 있다 — 덮지 않는다'); assert.deepEqual(sum(await unsaved(op3)), [1, 0, 1]);
});

test('시작 전 안내 — 새 비밀번호를 적지 않을 등록 서버의 수를 시작 상자와 승인 상자가 말한다(막지 않는다) · 등록된 물리 서버를 대상으로 고르면 0대다', async () => {
  const acc = acct(); const a = byRef(90, acc, { port: 2222 }); const own = add(91, { port: 2222, username: 'monitor', password: SHARED }); const op = await ready('안내', rowsOf(['vm90', 'vm91'], [vm(90), vm(91)])); const sh = await shared(op); assert.deepEqual([sh.n, sh.unsureN, sh.heldN], [1, 1, 0], '자기 비밀번호 항목은 바꾸기 전 값과 같으면 적는다 — 세지 않는다');
  for (const v of [sharedNotice(sh), approvalNotice(sh)]) { assert.equal(v.block, false); assert.match(v.notes.join(' '), /같은 서버인지 알 수 없는 등록 서버가 1대/); assert.doesNotMatch(v.notes.join(' '), /`/); } for (const mode of ['single', 'nosync']) assert.equal((sharedNotice({ ...sh, mode })?.notes || []).length, 0, mode);
  byRef(92, acct({ username: 'admin' }), { port: 2222 }); byRef(93, acct(), { port: 2222 }); assert.equal((await shared(await ready('다른 계정', rowsOf(['vm92', 'vm93'], [vm(92), vm(93)])))).unsureN, 1, '이번에 바꾸지 않는 계정으로 붙는 항목은 세지 않는다');
  const op2 = await ready('물리', rowsOf(['s90', 's91'])); assert.equal((await shared(op2)).unsureN, 0); await go(op2); assert.equal(raw(a).split.password, box.get('10.8.0.90')); assert.equal(raw(own).password, box.get('10.8.0.91'));
});

test('엣지 회신의 ‘적지 않은 자리’ — 중앙은 저장 실패로 세지 않고(멈추지 않는다) 따로 말하며, 재검증이 다시 묻는다: 엣지에 직접 넣으면 사라진다', async () => {
  const acc = acct(); const id = byRef(95, acc, { port: 2222 }); const vms = [vm(95)]; const rows = rowsOf(['vm95'], vms, { where: { where: 'edge', agent: 'edge-a' } }); assert.equal(rows[0].exec, 'edge:edge-a'); const op = await K.withEdge(() => ready('엣지 말하기', rows));
  await K.withEdge(() => go(op)); assert.equal(stateOf(op, 'vm:vcA:vm-95'), 'changed'); assert.equal(raw(id).split?.password, SHARED); let u = await unsaved(op); assert.deepEqual(sum(u), [1, 0, 1], JSON.stringify(u)); const note = async () => U.withNotes(detailOf(op, 'vm:vcA:vm-95'), (await U.unsavedOf(await O.opRow(op.id))).get('vm:vcA:vm-95')); assert.match(await note(), /같은 서버인지 알 수 없어 .*법인 엣지 edge-a/);
  await K.withEdge(() => again(op)); u = await unsaved(op); assert.deepEqual(sum(u), [1, 0, 1]); assert.equal(raw(id).split.password, SHARED);
  const e = (await U.unsavedOf(await O.opRow(op.id))).get('vm:vcA:vm-95'); assert.deepEqual([[...e.kinds], [...e.again], [...e.edge], [...e.look]], [['hold'], [], [], ['monitor']], '다시 저장할 것이 아니라 다시 물을 것이다');
  assert.equal(BM.saveBmServer({ ...raw(id), split: undefined, password: box.get('10.8.0.95') }, { toSplit: true }).ok, true); await K.withEdge(() => again(op)); assert.deepEqual((await unsaved(op)).lines, []); assert.equal(raw(id).split.password, box.get('10.8.0.95'));
});
void compose; void P;
