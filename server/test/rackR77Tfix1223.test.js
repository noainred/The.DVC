// 랙 실장도 77회차 — 다섯 번째 커밋 전 점검(행 짝짓기 축)의 되풀이 방지. 스캔이 이미 등록된(또는 엣지로 옮긴) 서버를 다시 등록해 두었을 때:
//   행 짝짓기 규칙 11 · 12(스캔이 없을 때와 같은 답 · 배포한 서버의 행이 이름만 같은 다른 서버의 등록을 옮기지 않는다) · 이동 취소가 보관한 이름 · 법인 · 비밀번호를 버리지 않는다 · 주기 스캔이 사람이 적은 것을 되돌리지 않는다.
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { pwRig } from './_pwRig.js';

const G = await pwRig('rackr77t', { edge: 'edge-a' }); const { S, KS, BM, IDR, ED, HOLD, up, look, addB, scan } = G; after(() => G.done());
await import(`${S}/bmusage/onboard/refs.js`); const { planRestore } = await import(`${S}/bmusage/onboard/restorePlan.js`);
for (const [n, k] of [['ci', 'idrac'], ['co', 'os']]) KS.saveAccount({ name: n, kind: k, username: 'svc-mon', password: 'CI-PW' }, { by: 't' });

const bare = (h) => String(h || '').replace('https://', '');
const addI = (id, host, o = {}) => { const r = IDR.addServer({ id, name: 'srv1', host: `https://${host}`, username: 'root', password: 'P1-OWN', vcenterId: 'vcE', serviceTag: 'TAGAAA1', ...o }); assert.ok(r.ok, r.reason); };
const reg = () => IDR.loadRegistry().map((e) => `${e.id} ${e.name}@${bare(e.host)} ${e.vcenterId || '미귀속'} ${e.serviceTag || '-'} ${e.username}/${e.password}`).sort();
const rows = () => ED.allEdgeRows().map((r) => `${r.name} ${bare(r.idracHost)} ${r.serviceTag || '-'} ${r.osHost || '-'}`).sort(); const held = () => HOLD.heldEntries('idrac').map((e) => `${e.name}@${bare(e.host)} ${e.password}`).sort();
/** 엣지가 지금 판을 거부 없이 반영했다고 알린다. */
const report = () => { const sig = ED.sigOf(ED.edgeRowsFor('edge-a')); ED.settlePending('edge-a', sig); return HOLD.settleHold('edge-a', { appliedSig: sig, rejected: 0 }, { ED, BM, IDR }); };
const wipe = () => { for (const r of ED.allEdgeRows()) ED.applyEdgeChanges({ removes: [{ agent: r.agent, name: r.name }] }, { by: 't' }); report(); const a = IDR.loadRegistry().map((e) => e.id); if (a.length) IDR.removeServersBatch(a); const b = BM.listBmServersRaw().map((e) => e.id); if (b.length) BM.applyBmServerBatch([], { removeIds: b }); };
const said = (r) => { const x = r.rows[0]; return `${x.action} ${x.code}`.trim(); }; const codes = (r) => r.rows[0].warnings.map((w) => w.code); const warn = (r, c) => r.rows[0].warnings.find((w) => w.code === c)?.text || '';
const line = (o = {}) => { const x = { name: 'srv1', corp: 'KR-EDGE', ih: 'https://10.9.1.1', ic: 'ci', tag: 'TAGAAA1', oh: '', oc: '', via: 'edge', ...o }; return `${x.name},${x.corp},${x.ih},${x.ic},${x.tag},${x.oh},,${x.oc},${x.via},`; };
/** 등록 순서를 바꿔 가며 같은 답인지 본다. */
const both = async (make, f) => { for (const flip of [0, 1]) { wipe(); const l = make(); for (const g of flip ? [...l].reverse() : l) g(); await f(flip); } };

test('규칙 11 — 옮겨 갈 자리를 스캔이 먼저 등록해 두었어도, IP 를 옮긴 서버의 행은 이 서버의 등록을 고친다(이름을 함께 바꿔도 · 중앙 · 엣지 · 등록 순서 무관) · 스캔 등록은 남았다고 말한다', { timeout: 60_000 }, async () => {
  for (const [name, hn] of [['srv1', ''], ['srv1', 'srv1'], ['new0', 'srv1']]) for (const via of ['central', 'edge']) await both(() => [() => addI('own', '10.9.1.4'), () => scan('10.9.1.6', 'TAGAAA1', '', 'S-SCAN', hn)], async (flip) => {
    addB('srv1', '10.8.1.2', { password: 'B-Os', vcenterId: 'vcE' }); const why = `${name} · 스캔 이름 ${hn || '주소'} · ${via} · 순서 ${flip}`;
    const r = await up([line({ name, ih: 'https://10.9.1.6', oh: '10.8.1.2', oc: via === 'edge' ? 'co' : '', via })]);
    assert.equal(said(r), 'update', `${why} ${r.rows[0].reason}`); const c = via === 'edge' ? 'scan-left-edge' : 'scan-left'; assert.match(warn(r, c), hn ? /‘srv1’/ : /‘10\.9\.1\.6’/, why); assert.ok(r.rows[0].changes.includes('idrac_host'), why);
    const s = `10.9.1.6 ${hn || '10.9.1.6'}@10.9.1.6 미귀속 TAGAAA1 root/S-SCAN`;
    if (via === 'edge') { assert.deepEqual(reg(), [s], why); assert.deepEqual(rows(), [`${name} 10.9.1.6 TAGAAA1 10.8.1.2`], why); assert.deepEqual(held(), ['srv1@10.9.1.4 P1-OWN'], why); }
    else assert.deepEqual(reg(), [s, `own ${name}@10.9.1.6 vcE TAGAAA1 svc-mon/CI-PW`], why);
    assert.equal(said(await up([line({ name, ih: 'https://10.9.1.6', oh: '10.8.1.2', oc: via === 'edge' ? 'co' : '', via })])), 'unchanged', `${why} — 같은 파일을 다시`);
  });
});

test('규칙 11 — 적은 태그의 장비가 다른 주소에 등록되어 있으면, 그 자리의 스캔이 있든 없든 어느 서버인지 묻는다(예전에는 앞 장비의 등록을 고쳤다) · 새 장비의 등록이 없으면 이 이름의 등록에 새 태그를 적는다', { timeout: 60_000 }, async () => {
  for (const hn of [null, '', 'srv1']) for (const via of ['central', 'edge']) for (const fresh of [true, false]) await both(() => [() => addI('old', '10.9.1.3', { serviceTag: 'TAGOLD1' }), ...(fresh ? [() => addI('new', '10.9.1.9', { serviceTag: 'TAGNEW1' })] : []), ...(hn === null ? [] : [() => scan('10.9.1.3', 'TAGNEW1', '', 'S-SCAN', hn)])], async (flip) => {
    const r = await look([line({ ih: 'https://10.9.1.3', tag: 'TAGNEW1', via })]); const why = `스캔 ${hn ?? '없음'} · ${via} · 새 장비 등록 ${fresh} · 순서 ${flip}`;
    if (fresh) { assert.equal(said(r), 'reject existing-conflict', why); assert.match(r.rows[0].reason, /‘srv1’\(10\.9\.1\.9\) · ‘srv1’\(10\.9\.1\.3\)/, why); }
    else if (hn !== null) { assert.equal(said(r), 'update', `${why} ${r.rows[0].reason}`); assert.equal(r.rows[0].plan?.idrac?.id ?? 'old', 'old', why); assert.ok(r.rows[0].changes.includes('service_tag'), why); }
  });
});

test('규칙 12 — 이미 배포한 서버의 행을 그대로 다시 올리면 바꿀 것이 없다: 이름만 같은 다른 서버의 iDRAC · OS 등록을 엣지로 옮기지 않는다 · 배포 행의 다른 칸을 고쳐도 배포 행만 바뀐다', { timeout: 60_000 }, async () => {
  for (const [what, tag, vc, os, sc] of [['태그 있음 + OS', 'TAGBBB2', 'vcE', true, false], ['태그 없음', '', 'vcE', false, false], ['태그 있음', 'TAGBBB2', 'vcE', false, false], ['미귀속 스캔', 'TAGBBB2', '', false, true]]) {
    wipe(); assert.equal(said(await up([line()])), 'new', what); report();
    if (sc) scan('10.9.1.2', tag, vc, 'P-OTHER', 'srv1'); else addI('w2', '10.9.1.2', { serviceTag: tag, vcenterId: vc, password: 'P-OTHER' }); if (os) addB('srv1', '10.8.1.2', { password: 'B-Os', vcenterId: vc });
    const was = [reg(), BM.listBmServersRaw().map((e) => e.name), rows()];
    for (const t of ['TAGAAA1', '']) { const r = await up([line({ tag: t })]); assert.equal(said(r), 'unchanged', `${what} · 태그 칸 ${t || '빈칸'} — ${r.rows[0].reason} ${r.rows[0].changes}`); assert.deepEqual([reg(), BM.listBmServersRaw().map((e) => e.name), rows()], was, what); }
    const r = await up([line({ tag: '', oh: '10.8.1.77', oc: 'co' })]); assert.equal(said(r), 'update', `${what} ${r.rows[0].reason}`); assert.deepEqual(rows(), ['srv1 10.9.1.1 TAGAAA1 10.8.1.77'], what); assert.deepEqual([reg(), BM.listBmServersRaw().map((e) => e.name), held()], [was[0], was[1], []], `${what} — 다른 서버의 등록은 그대로`);
  }
  // 배포 행의 자리를 다른 장비(태그가 다르다)의 스캔이 등록해 두었다 — 그것도 옮기지 않고, 중앙에 남는다고도 하지 않는다(다른 장비다)
  wipe(); await up([line()]); report(); scan('10.9.1.1', 'TAGBBB2', '', 'P-OTHER', 'db09'); const r = await up([line({ tag: '', oh: '10.8.1.77', oc: 'co' })]);
  assert.deepEqual([said(r), codes(r).includes('scan-left-edge'), reg(), held()], ['update', false, ['10.9.1.1 db09@10.9.1.1 미귀속 TAGBBB2 root/P-OTHER'], []]);
});

test('배포한 그 서버의 행(태그 · iDRAC 접속처 · OS 주소 가운데 하나가 배포 행과 맞는다)은 ‘이름을 다른 서버가 쓴다’ 고 거부하지 않는다 · 하나도 맞지 않으면 거부한다', { timeout: 60_000 }, async () => {
  const other = () => addI('w2', '10.9.1.2', { serviceTag: 'TAGBBB2', password: 'P-OTHER' });
  for (const [what, o, want] of [['iDRAC 을 옮김 · 태그가 맞음', { ih: 'https://10.9.1.5' }, 'update'], ['장비를 바꿈 · iDRAC 접속처가 맞음', { tag: 'TAGCCC3' }, 'update'], ['다른 서버의 행', { ih: 'https://10.9.1.2', tag: 'TAGBBB2' }, 'reject edge-name-taken']]) {
    wipe(); await up([line()]); report(); other(); const r = await up([line(o)]); assert.equal(said(r), want, `${what} ${r.rows[0].reason}`); assert.ok(reg().includes('w2 srv1@10.9.1.2 vcE TAGBBB2 root/P-OTHER'), what);
  }
});

test('다시 올려도 바꿀 것이 없는 행 — 고치지 않는 쪽(주소를 적지 않은 OS)의 등록은 옮길 것이 아니다 · 포트를 표준으로 바꾸며 옮긴 서버를 다시 올려도 스캔 등록을 옮겨 보관해 둔 비밀번호를 덮지 않는다', { timeout: 60_000 }, async () => {
  wipe(); addB('srv1', '10.8.1.2', { password: 'B-Os', vcenterId: 'vcE' }); const r0 = await up([line()]); assert.deepEqual([said(r0), codes(r0).includes('edge-move'), r0.rows[0].changes], ['new', false, []]);
  for (let i = 0; i < 2; i += 1) { const r = await up([line()]); assert.deepEqual([said(r), r.rows[0].changes, codes(r).includes('edge-move'), codes(r).includes('via-moved')], ['unchanged', [], false, false]); } assert.equal(BM.listBmServersRaw().length, 1);
  for (const [regTag, tag] of [['', ''], ['', 'TAGAAA1'], ['TAGAAA1', 'TAGAAA1']]) {
    wipe(); addI('own', '10.9.1.1:8443', { serviceTag: regTag }); scan('10.9.1.1', 'TAGAAA1', '', 'S-SCAN'); const why = `등록 태그 ${regTag || '없음'} · 행 태그 ${tag || '없음'}`;
    for (const want of ['update', 'unchanged', 'unchanged']) { const r = await up([line({ tag })]); assert.equal(said(r), want, `${why} ${r.rows[0].reason} ${r.rows[0].changes}`); assert.match(warn(r, 'scan-left-edge'), /‘10\.9\.1\.1’/, why); assert.deepEqual(held(), ['srv1@10.9.1.1:8443 P1-OWN'], why); }
  }
});

test('‘중앙과 엣지가 같은 iDRAC 을 함께 엽니다’ 는 사실일 때만 말한다 — 태그가 다른 장비 · 꺼 둔 등록은 아니다', { timeout: 60_000 }, async () => {
  for (const [what, f, want] of [['태그가 다르다', () => scan('10.9.1.1', 'TAGBBB2', '', 'P', 'db09'), false], ['꺼 두었다', () => addI('off', '10.9.1.1', { name: 'srv1-old', enabled: false }), false], ['같은 태그의 스캔', () => scan('10.9.1.1', 'TAGAAA1', '', 'P'), true]]) {
    wipe(); addI('own', '10.9.1.1'); f(); const r = await look([line()]); assert.equal(said(r), 'update', what); assert.equal(codes(r).includes('scan-left-edge'), want, what);
  }
});

test('엣지로 옮긴 뒤 스캔이 같은 장비를 다시 등록했다 — 다시 올려도 보관은 그대로이고, 이동을 취소하면 이름 · 법인 · 따로 바꾼 비밀번호가 돌아온다(번호가 겹치면 다음 번호로 · 스캔 등록은 남는다)', { timeout: 60_000 }, async () => {
  for (const id of ['own', '10.9.1.1']) for (const again of [true, false]) {
    wipe(); addI(id, '10.9.1.1'); assert.equal(said(await up([line()])), 'update'); assert.deepEqual(reg(), []); scan('10.9.1.1', 'TAGAAA1', '', 'S-SCAN');
    if (again) assert.equal(said(await up([line()])), 'unchanged'); assert.deepEqual(held(), ['srv1@10.9.1.1 P1-OWN'], `${id} ${again}`);
    ED.applyEdgeChanges({ removes: [{ agent: 'edge-a', name: 'srv1' }] }, { by: 't' }); const r = report(); assert.deepEqual([r.restored, r.skipped], [1, 0]);
    assert.deepEqual(reg(), ['10.9.1.1 10.9.1.1@10.9.1.1 미귀속 TAGAAA1 root/S-SCAN', `${id === 'own' ? 'own' : '10.9.1.1-2'} srv1@10.9.1.1 vcE TAGAAA1 root/P1-OWN`].sort(), `${id} ${again}`);
  }
  // 그 사이 사람이 그 스캔 등록을 이 서버로 만들었으면(법인을 정했다 · 이름을 붙였다) 지금 등록부가 맞다
  for (const o of [{ vcenterId: 'vcE' }, { name: 'srv1' }]) { wipe(); addI('own', '10.9.1.1'); await up([line()]); scan('10.9.1.1', 'TAGAAA1', '', 'S-SCAN'); assert.ok(IDR.updateServer('10.9.1.1', o).ok); ED.applyEdgeChanges({ removes: [{ agent: 'edge-a', name: 'srv1' }] }, { by: 't' }); const r = report(); assert.deepEqual([r.restored, r.skipped, reg().length], [0, 1, 1], JSON.stringify(o)); }
});

test('사람이 손대지 않은 스캔 등록만 ‘이미 등록되어 있다’ 에서 뺀다 — 다른 법인 · 공통 계정 · 이름을 붙였거나 번호를 사람이 지은 등록이 있으면 지금 등록부가 맞다', () => {
  const kept = { id: 'own', name: 'srv1', host: 'https://10.9.1.1', type: 'idrac', username: 'root', password: 'P1-OWN', vcenterId: 'vcE', serviceTag: 'TAGAAA1', hostNames: [], enabled: true }; const by = (o, hn = '') => () => { scan('10.9.1.1', 'TAGAAA1', '', 'S-SCAN', hn); if (o) assert.ok(IDR.updateServer('10.9.1.1', o).ok); };
  for (const [what, make, want] of [['스캔 그대로', by(null), 1], ['장비가 말한 이름', by(null, 'host-a'), 1], ['태그로 붙인 이름(옛 판)', by({ name: 'TAGAAA1' }), 1], ['다음 번호', () => addI('10.9.1.1-2', '10.9.1.1', { name: '10.9.1.1', vcenterId: '' }), 1],
    ['다른 법인으로 정했다', by({ vcenterId: 'vcC' }), 0], ['공통 계정을 붙였다', by({ username: 'svc-mon', password: 'CI-PW', [IDR.CRED_COPY]: 'idrac:ci' }), 0], ['이름을 붙였다', by({ name: 'web-1' }), 0], ['번호를 지었다', () => addI('n1', '10.9.1.1', { name: '10.9.1.1', vcenterId: '' }), 0]]) {
    wipe(); make(); const r = IDR.restoreServersRaw([kept]); assert.deepEqual([r.ok, r.restored.length, r.skipped.length], [true, want, 1 - want], what);
  }
});

test('되살리기의 판정(순수) — 스캔이 만든 등록은 ‘이미 등록되어 있다’ 가 아니다(태그 · 이름 · 번호가 같아도) · 보관한 것도 스캔이 만든 그대로면 넣지 않는다 · 이름이 같은 다른 서버로도 세지 않는다', () => {
  const opt = { addrOf: (s) => s.host, isScan: (s) => s.scan === true }; const e = { id: '10.1.1.1', name: 'app', host: 'h1', vcenterId: 'k', serviceTag: 'TAGAAA1' }; const s = { id: '10.1.1.1', name: 'app', host: 'h1', vcenterId: '', serviceTag: 'TAGAAA1', scan: true };
  const plan = (l, x) => { const p = planRestore(l, [x], opt); return [p.add.map((y) => y.id), p.same, p.renamed, p.twins]; };
  assert.deepEqual(plan([s], e), [['10.1.1.1-2'], [], [['10.1.1.1', '10.1.1.1-2']], []]); assert.deepEqual(plan([{ ...s, id: 'z' }], e), [['10.1.1.1'], [], [], []]); assert.deepEqual(plan([{ ...s, id: 'z', serviceTag: '' }], e), [['10.1.1.1'], [], [], []]);
  assert.deepEqual(plan([{ ...s, scan: false }], e), [[], ['10.1.1.1'], [], []]); assert.deepEqual(plan([s], { ...e, vcenterId: '', scan: true }), [[], ['10.1.1.1'], [], []]); assert.deepEqual(plan([{ ...s, id: 'z', serviceTag: 'TAGBBB2' }], { ...e, vcenterId: '' }), [['10.1.1.1'], [], [], []]);
  assert.deepEqual(plan([s, { ...e, id: 'n', vcenterId: 'k' }], e), [[], ['10.1.1.1'], [], []]);
});

const auto = (ip, tag, o = {}) => { const { hn = '', user = 'root', pw = 'S-SCAN', mode = 'merge', vc = '', dc = 'DC1', by = { auto: true } } = o; const r = IDR.registerScanned([{ ip, serviceTag: tag, hostName: hn }], user, pw, mode, vc, dc, { scanRangeId: 'r1', scanRanges: '10.9.2.0/24', ...by }); assert.ok(r.ok, r.reason); return r; };
const one = (id) => IDR.loadRegistry().find((e) => e.id === id);

test('사람이 누르지 않은 스캔은 사람이 그 등록에 적은 이름 · 법인 · 사용 여부 · 공통 계정 · 호스트 이름을 되돌리지 않는다(병합 · 교체) — 같은 파일을 다시 올리면 바꿀 것이 없다', { timeout: 60_000 }, async () => {
  const csv = line({ corp: 'KR-CENTRAL', ih: 'https://10.9.2.1', tag: 'TAGRS1', via: 'central' });
  for (const mode of ['merge', 'replace-datacenter']) {
    wipe(); auto('10.9.2.1', 'TAGRS1', { hn: 'idrac-abc', mode }); assert.equal(said(await up([csv])), 'update'); IDR.updateServer('10.9.2.1', { enabled: false, hostNames: ['idrac-abc', '10.9.2.1', 'esx01'] });
    auto('10.9.2.1', 'TAGRS1', { hn: 'idrac-abc', mode }); const e = one('10.9.2.1');
    assert.deepEqual([e.name, e.vcenterId, e.username, e.password, !!e.credCopy, e.enabled, e.hostNames, e.datacenterId], ['srv1', 'vcC', 'svc-mon', 'CI-PW', true, false, ['idrac-abc', '10.9.2.1', 'esx01'], 'DC1'], mode); assert.equal(said(await up([csv])), 'unchanged', mode); assert.equal(IDR.loadRegistry().length, 1);
    auto('10.9.2.1', '', { hn: 'renamed', mode, dc: '' }); const f = one('10.9.2.1'); assert.deepEqual([f.name, f.serviceTag, f.hostNames, f.datacenterId], ['srv1', 'TAGRS1', ['renamed', '10.9.2.1'], 'DC1'], '못 읽은 태그 · 빈 법인은 지우지 않는다 · 새 호스트명은 받는다');
  }
});

test('공통 계정을 붙인 등록 — 대역의 계정이 그 계정이면 스캔이 방금 로그인한 비밀번호가 맞다(다른 계정이면 공통 계정을 둔다)', async () => {
  wipe(); auto('10.9.2.3', 'TAGRS3'); assert.equal(said(await up([line({ corp: 'KR-CENTRAL', ih: 'https://10.9.2.3', tag: 'TAGRS3', via: 'central' })])), 'update'); assert.deepEqual([one('10.9.2.3').username, one('10.9.2.3').password, !!one('10.9.2.3').credCopy], ['svc-mon', 'CI-PW', true]);
  auto('10.9.2.3', 'TAGRS3', { user: 'root', pw: 'S-NEW' }); assert.deepEqual([one('10.9.2.3').username, one('10.9.2.3').password], ['svc-mon', 'CI-PW']); auto('10.9.2.3', 'TAGRS3', { user: 'svc-mon', pw: 'S-NEW' }); assert.deepEqual([one('10.9.2.3').username, one('10.9.2.3').password, !!one('10.9.2.3').credCopy], ['svc-mon', 'S-NEW', false]);
});

test('스캔이 적은 것은 스캔이 고친다 — 같은 계정의 비밀번호(방금 로그인한 값) · 주소 · 태그 · 장비 호스트명으로 붙인 이름 · 법인을 정한 등록의 이름은 사람의 것이다 · 다른 장비(태그)가 들어왔으면 새로 적는다 · 사람이 누른 등록은 그대로 덮는다', () => {
  wipe(); auto('10.9.2.2', 'TAGRS2'); auto('10.9.2.2', 'TAGRS2', { hn: 'host-a', pw: 'S-NEW' }); let e = one('10.9.2.2'); assert.deepEqual([e.name, e.password], ['host-a', 'S-NEW']); auto('10.9.2.2', 'TAGRS2', { hn: 'host-b', user: 'other', pw: 'O' }); e = one('10.9.2.2'); assert.deepEqual([e.name, e.username, e.password], ['host-b', 'other', 'O'], '사람이 고르지 않은 계정은 대역의 계정을 따른다');
  IDR.updateServer('10.9.2.2', { name: 'TAGRS2' }); auto('10.9.2.2', 'TAGRS2', { hn: 'host-b' }); assert.equal(one('10.9.2.2').name, 'host-b', '옛 판이 태그로 붙인 이름');
  IDR.updateServer('10.9.2.2', { vcenterId: 'vcC' }); auto('10.9.2.2', 'TAGRS2', { hn: 'host-c' }); assert.deepEqual([one('10.9.2.2').name, one('10.9.2.2').vcenterId], ['host-b', 'vcC']);
  auto('10.9.2.2', 'TAGNEW9', { hn: 'host-d' }); assert.deepEqual([one('10.9.2.2').name, one('10.9.2.2').vcenterId, one('10.9.2.2').serviceTag], ['host-d', '', 'TAGNEW9'], '다른 장비다');
  IDR.updateServer('10.9.2.2', { name: 'mine', vcenterId: 'vcC', enabled: false }); auto('10.9.2.2', 'TAGNEW9', { by: {} }); assert.deepEqual([one('10.9.2.2').name, one('10.9.2.2').vcenterId, one('10.9.2.2').enabled], ['10.9.2.2', '', true], '사람이 누른 등록');
  auto('10.9.2.2', 'TAGNEW9', { vc: 'vcD' }); assert.equal(one('10.9.2.2').vcenterId, 'vcD', '대역이 정한 법인');
});

test('등록 번호(주소)가 같아도 사람이 다른 접속처로 옮긴 등록은 덮지 않는다 — 그 자리의 새 장비는 다음 번호로 등록하고 다음 스캔도 그 번호를 고친다 · 옮겨 온 스캔 등록이 있으면 하나 더 만들지 않는다', () => {
  for (const [what, to, by, reuse] of [['주기 스캔', '10.9.2.7', { auto: true }, true], ['사람이 누른 등록', '10.9.2.7', {}, false], ['포트를 바꾼 등록', '10.9.2.5:8443', { auto: true }, false]]) {
    wipe(); auto('10.9.2.5', 'TAGMV1'); assert.ok(IDR.updateServer('10.9.2.5', { host: `https://${to}`, name: 'moved', vcenterId: 'vcC', password: 'P-MOVED' }).ok);
    for (let i = 0; i < 2; i += 1) { auto('10.9.2.5', 'TAGNEW9', { by }); assert.deepEqual(reg(), [`10.9.2.5 moved@${to} vcC TAGMV1 root/P-MOVED`, '10.9.2.5-2 10.9.2.5@10.9.2.5 미귀속 TAGNEW9 root/S-SCAN'].sort(), `${what} ${i}`); }
    if (to === '10.9.2.7') { auto('10.9.2.7', 'TAGMV1', { by, pw: 'P-NOW' }); assert.deepEqual(reg().filter((x) => x.includes('@10.9.2.7')), reuse ? ['10.9.2.5 moved@10.9.2.7 vcC TAGMV1 root/P-NOW'] : ['10.9.2.5 moved@10.9.2.7 vcC TAGMV1 root/P-MOVED', '10.9.2.7 10.9.2.7@10.9.2.7 미귀속 TAGMV1 root/P-NOW'], what); }
  }
  // 번호가 주소가 아닌 등록(사람이 지은 번호 · CSV 의 태그)은 스캔이 고치지 않는다 — 앞 판처럼 하나 더 등록한다
  wipe(); addI('TAGOWN1', '10.9.2.8', { serviceTag: 'TAGOWN1' }); auto('10.9.2.8', 'TAGOWN1'); assert.deepEqual(reg(), ['10.9.2.8 10.9.2.8@10.9.2.8 미귀속 TAGOWN1 root/S-SCAN', 'TAGOWN1 srv1@10.9.2.8 vcE TAGOWN1 root/P1-OWN']);
  wipe(); auto('10.9.2.5', 'TAGMV1'); assert.ok(IDR.updateServer('10.9.2.5', { host: 'https://10.9.2.7', name: 'moved', vcenterId: 'vcC', password: 'P-MOVED' }).ok);
  // 주소 일괄 등록도 같다 · 전체 교체는 남길 등록이 없으니 번호도 처음부터다
  const bulk = (mode) => { const r = IDR.bulkAddByIps({ ips: '10.9.2.5', username: 'root', password: 'B', mode }); assert.ok(r.ok, r.reason); }; bulk('merge'); assert.ok(reg().some((x) => x.startsWith('10.9.2.5 moved@')), '옮긴 등록은 그대로'); assert.deepEqual(reg().filter((x) => x.includes('@10.9.2.5 ')).length, 1); bulk('replace'); assert.deepEqual(reg(), ['10.9.2.5 10.9.2.5@10.9.2.5 미귀속 - root/B']);
});
