// 랙 실장도 77회차 — 행 짝짓기 재설계의 되풀이 방지: 이 이름의 배포 행(배포에서 뺐으면 되돌아갈 보관)을 등록 하나로 놓고 고른다(rowIdentity 규칙 11 · 12).
//   ① 작은 세계를 모두 돌려 — 스캔이 미귀속으로 등록해 둔 것이 있어도 없을 때와 같은 서버를 고친다(다른 서버의 등록을 고치지 않는다). ② 배포한 서버의 행이 남의 등록을 가져가지 않는다.
//   ③ 이름과 사설 주소가 같은 다른 법인의 서버 — 자기 서버의 맞는 행을 거부하지 않고, 엣지가 이미 여는 장비를 중앙에 또 등록하지 않는다. ④ 이동을 취소하는 중인 서버(보관) — 그 서버의 행이 아니면 이어받지 않는다(이어받으면 보관한 등록 · 비밀번호가 지워진다).
//   ⑤ 한쪽(iDRAC · OS)만 배포한 서버 — 중앙에 남은 짝과 이름만 같은 다른 서버를 가른다. ⑥ 이 이름의 서버가 배포한 것 말고도 있으면 이름만 맞는 행은 묻는다.
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { pwRig } from './_pwRig.js';

const G = await pwRig('rackr77g', { edge: 'edge-a' }); const { S, KS, BM, IDR, ED, HOLD, up, look, addB, scan } = G; after(() => G.done());
await import(`${S}/bmusage/onboard/refs.js`); const { analyzeOnboardRows } = await import(`${S}/bmusage/onboard/importAnalyze.js`); const { canonIdracForm } = await import(`${S}/idrac/hostForm.js`);
for (const [n, k] of [['ci', 'idrac'], ['co', 'os']]) KS.saveAccount({ name: n, kind: k, username: 'svc-mon', password: 'CI-PW' }, { by: 't' });

// ── 순수 판정: 등록부 · 배포 행 · 보관을 손으로 놓고 한 행의 답을 본다
const A = '10.1.0.1'; const B = '10.1.0.2'; const OA = '10.2.0.1';
const I = (name, at, tag, corp, id) => ({ id, name, host: `https://${at}`, serviceTag: tag, vcenterId: corp, username: 'root' }); const O = (name, at, corp, id) => ({ id, name, host: at, port: 22, username: 'root', hasPassword: true, mounts: ['/'], vcenterId: corp });
const dep = (o) => ({ name: 'web01', corp: 'c', agent: 'edge-c', serviceTag: '', idracHost: '', idracCred: 'K', osHost: '', osPort: 22, osCred: o.osHost ? 'O' : '', bindOk: true, ...o }); const hold = (o) => ({ name: 'web01', corp: 'c', home: 'c', agent: 'edge-c', serviceTag: '', idracId: 'h0', idracHost: '', osHost: '', osPort: 22, ...o });
const R = (name, at, os, tag, corp, via) => ({ name, corp, idrac_host: at && `https://${at}`, idrac_cred: at ? 'K' : '', service_tag: tag, os_host: os, os_cred: os ? '개별:root' : '', collect_via: via });
const ask = (row, o = {}) => {
  const ctx = { corps: [{ id: 'c', name: 'C' }, { id: 'd', name: 'D' }], canView: () => true, canWrite: () => true, fullScope: true, isEdge: false, myCorps: ['c', 'd'], edgeOf: (vc) => ({ agent: `edge-${vc}`, online: true }), idracRegistry: o.idr || [], osRegistry: o.osr || [], edgeRows: o.edgeRows || [], edgeHeld: o.held || [], edgePending: o.pending || [],
    accountByName: (kind, name) => ({ id: name, name, kind, corp: '', username: 'root', keyRef: '', hasPassword: true }), ownerTier: true, idracIssue: (b) => ({ issue: null, host: canonIdracForm(b.host).host }), osIssue: () => null, idracCopyState: () => 'fresh', idracCopyName: () => 'K' };
  const x = analyzeOnboardRows([{ line: 2, cells: { ...row }, flags: {} }], ctx).rows[0]; const id = x.plan?.idrac?.existing ? x.plan.idrac.id : '';
  return { said: x.action === 'reject' ? x.code : x.action, at: x.action === 'reject' ? '' : id || (x.changes.includes('edge-row') || x.action === 'unchanged' ? '배포 행' : '새'), warn: x.warnings.map((w) => w.code), why: x.reason, x };
};

test('① 스캔이 미귀속으로 등록해 둔 것이 하나 더 있어도 같은 서버를 고친다 — 아니면 묻거나(거부) 그 스캔 등록을 가져갈 뿐, 다른 등록을 고치지 않는다(배포 행 · 보관 · 등록 · 행 · 스캔의 모든 짝)', { timeout: 120_000 }, () => {
  const deps = [['없음', {}], ...['', 'TAGD'].flatMap((serviceTag) => [[`배포 ${serviceTag}`, { edgeRows: [dep({ idracHost: `https://${A}`, serviceTag, osHost: OA })] }], [`보관 ${serviceTag}`, { held: [hold({ idracHost: `https://${A}`, serviceTag, osHost: OA })] }]])];
  const regs = [[], [I('web01', A, '', 'c', 'c1')], [I('web01', A, 'TAGD', 'c', 'c1')], [I('web01', A, '', 'd', 'd1')], [I('web01', A, 'TAGN', 'd', 'd1')], [I('ml01', B, '', 'c', 'm1')]];
  const scans = ['web01', '', 'h9'].flatMap((n) => [A, B].flatMap((at) => ['TAGD', 'TAGN', 'TAGZ'].map((tag) => I(n || at, at, tag, '', 'sc'))));
  let n = 0; let same = 0; const seen = new Set();
  for (const [what, d] of deps) for (const idr of regs) for (const corp of ['c', 'd']) for (const tag of ['', 'TAGD', 'TAGN']) for (const at of [A, B]) for (const via of ['central', 'edge']) {
    const row = R('web01', at, '', tag, corp, via); const base = ask(row, { ...d, idr });
    for (const sc of scans) {
      n += 1; const now = ask(row, { ...d, idr: [...idr, sc] }); const why = `${what} · 등록 ${JSON.stringify(idr.map((e) => [e.name, e.host, e.serviceTag, e.vcenterId]))} · 스캔 ${sc.name}@${sc.host} ${sc.serviceTag} · 행 ${corp} ${tag || '-'}@${at} ${via}: ${base.said} ${base.at} → ${now.said} ${now.at} ${now.why}`;
      if (now.said === base.said && now.at === base.at) { same += 1; continue; }
      seen.add(`${base.at || base.said} → ${now.at || now.said}`);
      const refused = now.at === ''; const took = now.at === 'sc';
      assert.ok(refused || took, `다른 등록을 고친다 — ${why}`);
      if (took) assert.ok(base.at === '새' || corp !== (idr[0]?.vcenterId || 'c'), `이 법인의 서버가 있는데 스캔 등록을 가져간다 — ${why}`);   // 다른 법인의 서버 대신 · 처음 등록하는 행만
      // 이 법인의 서버가 이 행의 자리에 있고 스캔이 같은 자리에서 같은 태그를 읽었으면(태그가 어긋나지 않는다) 답은 그대로다
      const mine = [...idr, ...(d.edgeRows || d.held || []).map((x) => ({ ...x, vcenterId: 'c', host: x.idracHost }))].some((e) => e.name === 'web01' && e.vcenterId === corp && e.host === `https://${at}` && (!e.serviceTag || e.serviceTag === sc.serviceTag));
      assert.ok(!(mine && sc.host === `https://${at}` && (!tag || tag === sc.serviceTag)), `그 서버를 스캔이 다시 등록했을 뿐인데 답이 달라진다 — ${why}`);
    }
  }
  assert.deepEqual([n, same > n * 0.7, seen.size > 5], [12960, true, true], `${n} ${same} ${[...seen]}`);
});

const bare = (h) => String(h || '').replace('https://', '');
const reg = () => IDR.loadRegistry().map((e) => `${e.id} ${e.name}@${bare(e.host)} ${e.vcenterId || '미귀속'} ${e.serviceTag || '-'} ${e.password}`).sort(); const oss = () => BM.listBmServersRaw().map((e) => `${e.name}@${e.host} ${e.vcenterId}`).sort();
const rows = () => ED.allEdgeRows().map((r) => `${r.name} ${bare(r.idracHost)} ${r.serviceTag || '-'} ${r.osHost || '-'}`).sort(); const held = () => [...HOLD.heldEntries('idrac'), ...HOLD.heldEntries('os')].map((e) => `${e.name}@${bare(e.host)}`).sort();
const report = () => { const sig = ED.sigOf(ED.edgeRowsFor('edge-a')); ED.settlePending('edge-a', sig); return HOLD.settleHold('edge-a', { appliedSig: sig, rejected: 0 }, { ED, BM, IDR }); }; const drop = (name) => ED.applyEdgeChanges({ removes: [{ agent: 'edge-a', name }] }, { by: 't' });
const wipe = () => { for (const r of ED.allEdgeRows()) drop(r.name); report(); const a = IDR.loadRegistry().map((e) => e.id); if (a.length) IDR.removeServersBatch(a); const b = BM.listBmServersRaw().map((e) => e.id); if (b.length) BM.applyBmServerBatch([], { removeIds: b }); };
const addI = (id, name, at, vc, tag = '', password = 'P-OTHER') => { const r = IDR.addServer({ id, name, host: `https://${at}`, username: 'root', password, vcenterId: vc, serviceTag: tag }); assert.ok(r.ok, r.reason); };
const line = (at, tag, os = '', o = {}) => `${o.name || 'web01'},${o.corp || 'KR-EDGE'},${at ? `https://${at}` : ''},${at && o.cred !== '' ? 'ci' : ''},${tag},${os},,${os ? 'co' : ''},${o.via || 'edge'},`;
const said = (r) => `${r.rows[0].action} ${r.rows[0].code}`.trim(); const codes = (r) => r.rows[0].warnings.map((w) => w.code); const CLASH = /‘web01’\(엣지 배포\) · ‘ml01’/;

test('② 배포한 서버의 행은 이름이나 사설 주소만 같은 다른 서버의 등록을 가져가지 않는다 — 그대로 다시 올려도 · 칸 하나를 고쳐도 · 다른 서버의 자리로 옮겨도 등록부 · OS 계정 · 보관이 그대로다', { timeout: 60_000 }, async () => {
  const a = '10.9.71.1'; const b = '10.9.71.2'; const oa = '10.9.72.1'; const ob = '10.9.72.2'; const os = (name, at, vc) => addB(name, at, { password: 'OS-OTHER', vcenterId: vc });
  for (const [what, d, pre, row, want, why] of [
    ['다른 법인의 이름 · 주소가 같은 서버 · 그대로', { done: 1 }, () => addI('de', 'web01', a, 'vcD'), line(a, ''), 'unchanged'], ['… · OS 를 더함', { done: 1 }, () => addI('de', 'web01', a, 'vcD'), line(a, '', oa), 'update'],
    ['이 법인의 이름이 다른 등록이 그 자리에 · 그대로', {}, () => addI('ml', 'ml01', a, 'vcE'), line(a, ''), 'unchanged'], ['… · 태그를 더함', {}, () => addI('ml', 'ml01', a, 'vcE'), line(a, 'TAGNEW9'), 'update'], ['… · 그 등록에 태그가 있다', {}, () => addI('ml', 'ml01', a, 'vcE', 'TAGML9'), line(a, ''), 'unchanged'],
    ['OS 주소를 다른 서버의 자리로', { done: 1, os: oa }, () => os('ml01', ob, 'vcE'), line(a, '', ob), 'reject existing-conflict', CLASH], ['… · 그대로', { done: 1, os: oa }, () => os('ml01', ob, 'vcE'), line(a, '', oa), 'unchanged'], ['다른 법인의 이름 · OS 주소가 같은 서버 · 그대로', { done: 1, os: oa }, () => os('web01', oa, 'vcD'), line(a, '', oa), 'unchanged'],
    ['다른 법인의 이름이 같은 서버의 자리로', { done: 1 }, () => addI('de', 'web01', b, 'vcD'), line(b, ''), 'reject edge-name-taken'], ['… · 태그를 적음', { done: 1 }, () => addI('de', 'web01', b, 'vcD'), line(b, 'TAGMINE'), 'reject edge-name-taken'],
    ['이 법인의 이름이 다른 서버의 자리로', {}, () => addI('ml', 'ml01', b, 'vcE'), line(b, ''), 'reject existing-conflict', CLASH], ['… · 태그를 적음', {}, () => addI('ml', 'ml01', b, 'vcE'), line(b, 'TAGMINE'), 'reject existing-conflict', CLASH], ['… · 옮기는 서버의 태그를 안다', { tag: 'TAGMV1' }, () => addI('ml', 'ml01', b, 'vcE'), line(b, 'TAGMV1'), 'reject existing-conflict', CLASH]]) {
    wipe(); addI('mine', 'web01', a, 'vcE', d.tag || '', 'P1-OWN'); assert.equal(said(await up([line(a, d.tag || '', d.os || '')])), 'update', what); if (d.done) report(); pre(); const was = [reg(), oss(), held()];
    const r = await up([row]); assert.equal(said(r), want, `${what} — ${r.rows[0].reason}`); if (why) assert.match(r.rows[0].reason, why, what); assert.deepEqual([reg(), oss(), held()], was, what); assert.equal(rows().length, 1, what);
  }
});

test('② 배포한 서버의 포트를 표준으로 되돌린 행 — 그 자리를 스캔이 먼저 등록해 두었어도 받는다(중앙 행과 같다) · 계정 칸이 비면 포트만 바뀌어도 새 접속처라 계정을 적으라고 한다', { timeout: 60_000 }, async () => {
  const at = '10.9.73.1'; for (const via of ['edge', 'central']) for (const [t1, t2] of [['', ''], ['', 'TAGN01'], ['TAGN01', 'TAGN01'], ['TAGN01', '']]) {
    wipe(); assert.equal(said(await up([line(`${at}:8443`, t1, '', { via })])), 'new'); report(); scan(at, 'TAGN01', '', 'S1'); const why = `${via} · 앞 ${t1 || '-'} · 이번 ${t2 || '-'}`;
    const r = await up([line(at, t2, '', { via })]); assert.equal(said(r), 'update', `${why} ${r.rows[0].reason}`); assert.ok(codes(r).includes(via === 'edge' ? 'scan-left-edge' : 'scan-left'), why); assert.ok(reg().some((x) => x.startsWith(`${at} ${at}@${at} 미귀속 TAGN01`)), why);
  }
  wipe(); await up([line(`${at}:8443`, 'TAGN01')]); report(); assert.equal(said(await look([line(`${at}:9443`, 'TAGN01', '', { cred: '' })])), 'reject idrac-cred-required'); assert.equal(said(await look([line(`${at}:8443`, 'TAGN01', '', { cred: '' })])), 'unchanged');
});

test('② 두 번 등록된 서버(사람 · 스캔)의 iDRAC 을 옮긴 행 — 태그를 적어도 안 적어도 사람의 등록을 고치고, 앞 자리의 스캔 등록이 남는다고 주소와 함께 말한다 · 주소가 그대로면 말하지 않는다', { timeout: 60_000 }, async () => {
  const at = '10.9.61.3'; for (const hn of ['web01', '']) {
    wipe(); addI('f1', 'web01', at, 'vcC', '', 'P1-OWN'); scan(at, 'TAGMT1', '', 'S1', hn); const o = { corp: 'KR-CENTRAL', via: 'central' };
    for (const [to, tag] of [['10.9.61.9', 'TAGMT1'], [`${at}:8443`, 'TAGMT1'], ['10.9.61.9', '']]) { const r = await look([line(to, tag, '', o)]); assert.deepEqual([said(r), r.rows[0].plan?.idrac?.id], ['update', 'f1'], `${hn} ${to} ${tag} ${r.rows[0].reason}`); assert.match(r.rows[0].warnings.find((w) => w.code === 'scan-left')?.text || '', hn ? /‘web01’\(10\.9\.61\.3\)/ : /‘10\.9\.61\.3’$/, `${hn} ${to}`); }
    const r = await look([line(at, 'TAGMT1', '', o)]); assert.deepEqual([said(r), r.rows[0].plan?.idrac?.id, codes(r).includes('scan-left')], ['update', 'f1', false]);
  }
});

test('③ 이름과 사설 주소가 같은 다른 법인의 서버 — 그 법인에 등록이 있으면 자기 서버다(배포 행 · 제거 대기 · 다른 법인의 등록 때문에 거부하지 않는다)', () => {
  const de = [I('web01', A, '', 'd', 'd1')]; const row = (tag = '') => R('web01', A, '', tag, 'd', 'central'); const e = dep({ idracHost: `https://${A}` });
  assert.deepEqual([ask(row(), { idr: de, edgeRows: [e] }).said, ask(row(), { idr: de, pending: [e] }).said], ['unchanged', 'unchanged']); const r = ask(row('TAGDE'), { idr: de, edgeRows: [e] }); assert.deepEqual([r.said, r.at], ['update', 'd1']);
  assert.equal(ask(row(), { edgeRows: [e] }).said, 'edge-to-central', '그 법인에 등록이 없으면 가려낼 수 없다'); assert.equal(ask(row(), { pending: [e] }).said, 'edge-to-central');
  // OS 등록만 있는 서버에 iDRAC 쪽을 더하는 행 — 다른 법인에 이름 · OS 사설 주소가 같은 서버가 있어도 자기 등록을 잇는다
  const o = { idr: [I('web01', '10.9.0.9', 'TAGDE', 'd', 'd1')], osr: [O('web01', OA, 'c', 'oc'), O('web01', OA, 'd', 'od')] }; for (const at of [A, '']) { const x = ask(R('web01', at, OA, '', 'c', 'central'), o); assert.deepEqual([x.x.action === 'reject', x.x.plan?.os?.id, x.at], [false, 'oc', '새'], x.why); }
});

test('③ 엣지가 이미 여는 장비를 스캔이 다시 등록해 두었다 — 다른 법인의 행이나 다른 이름의 행이 그 스캔 등록을 가져가 중앙에도 등록하지 않는다 · 스캔이 다른 장비를 읽었으면 다른 서버다', () => {
  const e = (serviceTag) => ({ edgeRows: [dep({ idracHost: `https://${A}`, serviceTag })] }); const sc = (tag, name = 'web01', at = A) => I(name, at, tag, '', 'sc'); const de = (at, tag = '') => R('web01', at, '', tag, 'd', 'central');
  for (const [what, o, row, want, at] of [['배포 행의 태그와 같다', { ...e('TAGD'), idr: [sc('TAGD')] }, de(A), 'edge-to-central'], ['배포 행이 태그를 모른다', { ...e(''), idr: [sc('TAGD')] }, de(A), 'edge-to-central'], ['장비가 옮겨 간 자리의 스캔', { ...e('TAGD'), idr: [sc('TAGD', 'web01', B)] }, de(B), 'edge-to-central'],
    ['제거 대기', { pending: e('TAGD').edgeRows, idr: [sc('TAGD', 'web01', B)] }, de(B), 'edge-to-central'], ['보관', { held: [hold({ idracHost: `https://${A}`, serviceTag: 'TAGD' })], idr: [sc('TAGD', 'web01', B)] }, de(B), 'edge-to-central'],
    ['스캔이 다른 장비를 읽었다', { ...e('TAGD'), idr: [sc('TAGZ')] }, de(A), 'update', 'sc'], ['행이 다른 태그를 적었다', { ...e('TAGD'), idr: [sc('TAGD', 'web01', B)] }, de(A, 'TAGN'), 'new', '새']]) { const x = ask(row, o); assert.deepEqual([x.said, x.at], [want, at || ''], `${what} ${x.why}`); if (at) assert.ok(x.warn.includes('name-other-corp'), what); }
  const x = ask(R('app77', A, '', '', 'c', 'central'), { ...e('TAGD'), idr: [sc('TAGD')] }); assert.equal(x.said, 'existing-conflict'); assert.match(x.why, /엣지 배포 목록/); assert.equal(ask(R('app77', A, '', '', 'c', 'central'), { idr: [sc('TAGD')] }).at, 'sc', '배포한 서버가 아니면 가져간다');
  // 태그를 모르는 두 번째 등록을 고른다 — 적은 태그와 다른 것을 읽은 스캔을 가져가면 그렇다고 말한다
  assert.deepEqual([ask(R('web01', A, '', 'TAGN', 'c', 'central'), { idr: [sc('TAGZ')] }).warn.includes('scan-other-tag'), ask(R('web01', A, '', 'TAGZ', 'c', 'central'), { idr: [sc('TAGZ')] }).warn.includes('scan-other-tag')], [true, false]);
});

// ── 이름이 같은 서버가 둘이거나 한쪽만 배포한 꼴 — 앞 판(76회차)이 묻던 것을 받지 않는다. 배포 · 보관을 같은 표로 본다
const OB = '10.2.0.2'; const OC = '10.2.0.3'; const C = '10.1.0.3'; const u = (h) => (h ? `https://${h}` : '');
const has = (kind, at, os, tag, o = {}) => (kind === '배포' ? { edgeRows: [dep({ idracHost: u(at), osHost: os, serviceTag: tag, ...o })] } : { held: [hold({ idracHost: u(at), osHost: os, serviceTag: tag, ...o })] });
const said2 = (row, o) => { const r = ask(row, o); return r.at ? `${r.said} ${r.at}` : r.said; };

test('⑥ 이 법인에 이름이 같은 서버가 배포한(되돌아갈) 것 말고 중앙에도 있다 — 이름만 맞는 행은 어느 서버인지 모른다(거부) · 하나뿐이면 그 서버다', () => {
  for (const kind of ['배포', '보관']) for (const t0 of ['', 'TAG0']) for (const [rn, at, os, t1] of [['OS 만', '', OC, ''], ['OS 만 · 태그', '', OC, 'TAG1'], ['iDRAC 만', C, '', ''], ['iDRAC 만 · 태그', C, '', 'TAG1'], ['iDRAC 만 · 중앙 것의 다른 포트', `${B}:8443`, '', ''], ['두 쪽', C, OC, '']]) {
    const row = R('web01', at, os, t1, 'c', 'edge'); const d = has(kind, A, OA, t0); const why = `${kind}(${t0 || '-'}) · ${rn}`;
    for (const [cn, more] of [['iDRAC', { idr: [I('web01', B, '', 'c', 'x1')] }], ['iDRAC(태그 있음)', { idr: [I('web01', B, 'TAG1', 'c', 'x1')] }], ['OS', { osr: [O('web01', OB, 'c', 'o1')] }]]) assert.equal(ask(row, { ...d, ...more }).said, 'edge-name-taken', `${why} · 중앙에 ${cn}`);
    assert.equal(ask(row, d).said, kind === '배포' ? 'update' : t0 && t1 ? 'edge-name-taken' : 'new', `${why} · 중앙에 없음`);   // 되돌아갈 보관은 새 장비(다른 태그)가 이어받는 이름이 아니다
  }
});

test('③ 배포한 서버와 이름 · 사설 주소가 같은 다른 법인의 행 — 그 법인에 이 이름의 등록이 따로 있으면 그 법인의 서버다(엣지 행은 이름이 겹쳐 거부 · 중앙 행은 받는다) · 태그가 배포한 장비의 것이면 그 장비다', () => {
  for (const t0 of ['', 'TAG0']) for (const t1 of ['', 'TAG3', 'TAG0']) for (const [cn, more] of [['OS', { osr: [O('web01', OB, 'd', 'o1')] }], ['iDRAC', { idr: [I('web01', B, 'TAG3', 'd', 'd1')] }], ['없음', {}]]) {
    const same = !!t0 && t1 === t0; const want = same ? [cn === 'iDRAC' ? 'existing-conflict' : 'update 배포 행', 'edge-to-central'] : cn === '없음' && !(t0 && t1) ? ['update 배포 행', 'edge-to-central'] : ['edge-name-taken', cn === 'iDRAC' ? 'update d1' : 'new 새'];
    assert.deepEqual(['edge', 'central'].map((via) => said2(R('web01', A, '', t1, 'd', via), { ...has('배포', A, '', t0), ...more })), want, `배포(${t0 || '-'}) · 그 법인에 ${cn} · 행 ${t1 || '-'}`);
  }
  // 배포한 법인(c)이 그 서버를 중앙에 다시 등록해 두었다 — 다른 법인(d)의 행이 그 등록을 가져가지 않는다(중앙 행은 엣지가 놓은 뒤에)
  for (const extra of [[], [I('web01', A, 'TAG3', '', 'sc')]]) for (const os of ['', OB, OA]) assert.deepEqual(['edge', 'central'].map((via) => said2(R('web01', A, os, '', 'd', via), { ...has('배포', A, '', ''), idr: [I('web01', A, '', 'c', 'c1'), ...extra], osr: [O('web01', OB, 'd', 'o1')] })), ['edge-name-taken', 'edge-to-central'], `다시 등록 · 스캔 ${extra.length} · OS ${os || '-'}`);
  assert.equal(said2(R('web01', '', OA, '', 'd', 'central'), { ...has('배포', A, '', ''), idr: [I('web01', B, '', 'd', 'd1')], osr: [O('web01', OA, 'c', 'o1')] }), 'edge-to-central', 'c 에 남은 OS 등록');
});

test('④ 다른 법인의 엣지 행은 이름 · 사설 주소가 같다는 것만으로 되돌아갈 보관을 이어받지 않는다(태그가 같을 때만) · 보관이 담은 쪽을 중앙에 새로 등록하는 행은 엣지가 반영한 뒤에', () => {
  const own = (cn) => ({ idr: cn === 'iDRAC' ? [I('web01', A, '', 'd', 'd1')] : [], osr: cn === 'OS' ? [O('web01', OB, 'd', 'o1')] : [] });
  for (const t0 of ['', 'TAG0']) for (const t1 of ['', 'TAG0', 'TAG3']) for (const cn of ['없음', 'OS', 'iDRAC']) {
    const same = !!t0 && t1 === t0; const other = !!t0 && !!t1 && !same;
    const edge = same ? (cn === 'iDRAC' ? 'existing-conflict' : 'new 새') : 'edge-name-taken'; const central = same || (cn === '없음' && !other) ? 'edge-to-central' : cn === 'iDRAC' ? (t1 ? 'update d1' : 'unchanged d1') : 'new 새';
    assert.deepEqual(['edge', 'central'].map((via) => said2(R('web01', A, '', t1, 'd', via), { ...has('보관', A, '', t0), ...own(cn) })), [edge, central], `보관(${t0 || '-'}) · 그 법인에 ${cn} · 행 ${t1 || '-'}`);
  }
  // 이 법인: 한쪽을 중앙에 두고 있어도, 보관이 담은 다른 쪽을 중앙에 새로 등록하면 보관한 비밀번호가 '이미 등록됨' 으로 버려진다
  const x1 = { idr: [I('web01', A, 'TAG0', 'c', 'x1')] }; const o1 = { osr: [O('web01', OA, 'c', 'o1')] };
  for (const [what, d, more, at, os, want] of [['OS 만 보관 · 두 쪽', ['', OA], x1, A, OA, 'edge-to-central'], ['OS 만 보관 · iDRAC 만', ['', OA], x1, A, '', 'unchanged x1'], ['iDRAC 만 보관 · 두 쪽', [A, ''], o1, A, OA, 'edge-to-central'], ['iDRAC 만 보관 · OS 만', [A, ''], o1, '', OA, 'update 새']])
    assert.equal(said2(R('web01', at, os, at ? 'TAG0' : '', 'c', 'central'), { ...has('보관', d[0], d[1], 'TAG0'), ...more }), want, what);
});

test('⑤ 한쪽만 배포한(되돌아갈) 서버 — 중앙에 남은 짝은 함께 고치고, 이름만 같은 다른 장비 · 이 행의 자리에 등록된 다른 장비는 가져가지 않는다(빈칸을 배포 행의 값으로 채워도 엇갈림이 사라지지 않는다)', () => {
  const x = (at, tag, corp = 'c', id = 'x1', name = 'web01') => I(name, at, tag, corp, id); const row = (at, os, tag, via = 'edge') => R('web01', at, os, tag, 'c', via); const EDGE = 'edge-name-taken'; const CLASH2 = 'existing-conflict';
  for (const kind of ['배포', '보관']) for (const [what, d, more, r, want, why] of [
    ['OS 만(TAG0) · 중앙 iDRAC 태그 모름 · 그 주소에 다른 태그', ['', OA, 'TAG0'], { idr: [x(A, '')] }, row(A, '', 'TAG1'), EDGE], ['… · OS 주소까지 맞다(장비를 바꿨다)', ['', OA, 'TAG0'], { idr: [x(A, '')] }, row(A, OA, 'TAG1'), 'update x1'], ['… · 태그를 적지 않음', ['', OA, 'TAG0'], { idr: [x(A, '')] }, row(A, '', ''), 'update x1'],
    ['iDRAC 만(TAG0) · 중앙 OS · 그 주소에 다른 태그', [A, '', 'TAG0'], { osr: [O('web01', OA, 'c', 'o1')] }, row('', OA, 'TAG1'), EDGE], ['… · 새 iDRAC 주소까지', [A, '', 'TAG0'], { osr: [O('web01', OA, 'c', 'o1')] }, row(B, OA, 'TAG1'), EDGE],
    ['이 행의 자리를 스캔이 다른 장비로 읽었다(주소로)', ['', OA, 'TAG0'], { idr: [x(A, 'TAG3', '', 'sc', A)] }, row(A, '', ''), CLASH2, /‘10\.1\.0\.1’ · ‘web01’\(엣지/], ['… (이름으로)', ['', OA, 'TAG0'], { idr: [x(A, 'TAG3', '', 'sc')] }, row(A, '', ''), CLASH2, /미귀속\) · ‘web01’\(엣지/], ['… 이 법인의 다른 서버가 있다', ['', OA, 'TAG0'], { idr: [x(A, 'TAG3', 'c', 'm1', 'ml01')] }, row(A, '', ''), CLASH2, /‘ml01’ · ‘web01’\(엣지/],
    ['중앙의 같은 이름이 다른 장비다(TAG0)', ['', OA, 'TAG1'], { idr: [x(B, 'TAG0')] }, row(A, OA, 'TAG1'), kind === '배포' ? 'update 배포 행' : 'new 새'], ['… 배포 행이 태그를 모른다', ['', OA, ''], { idr: [x(B, 'TAG0')] }, row(A, OA, 'TAG1'), kind === '배포' ? 'update 배포 행' : 'new 새'], ['중앙의 같은 이름이 태그를 모른다', ['', OA, 'TAG1'], { idr: [x(B, '')] }, row(A, OA, 'TAG1'), 'update x1'],
    ['… 그 자리에 다른 태그의 등록이 하나 더 있다(다른 장비다)', ['', OA, 'TAG1'], { idr: [x(B, ''), x(B, 'TAG0', 'c', 'x2', 'ml01')] }, row(A, OA, 'TAG1'), kind === '배포' ? 'update 배포 행' : 'new 새'],
    ['한 iDRAC 이 한 번 등록', ['', OA, ''], { idr: [x(A, '')], osr: [O('web01', OA, 'c', 'o1')] }, row(A, '', ''), 'update x1'], ['… 두 번 등록', ['', OA, ''], { idr: [x(A, ''), x(A, '', 'c', 'x2')], osr: [O('web01', OA, 'c', 'o1')] }, row(A, '', ''), 'update x1'],
    ['배포한 장비의 태그를 다른 법인이 등록해 두었다', ['', OA, 'TAG0'], { idr: [x(A, 'TAG0', 'd')] }, row(A, '', ''), 'update x1'], ['중앙에 같은 이름의 다른 OS 가 있다 — 태그로 배포한 서버인 것을 안다(그 OS 등록은 건드리지 않는다)', ['', OA, 'TAG0'], { idr: [x(A, 'TAG0')], osr: [O('web01', OC, 'c', 'o1')] }, row(A, '', ''), 'update x1']]) {
    const o = { ...has(kind, ...d), ...more }; const got = ask(r, o); assert.equal(got.at ? `${got.said} ${got.at}` : got.said, want, `${kind} · ${what} ${got.why}`); if (why) assert.match(got.why, why, `${kind} · ${what}`);
  }
  for (const e of [x(A, 'TAG3', '', 'sc'), x(A, 'TAG3', 'c', 'm1', 'ml01')]) assert.deepEqual(['배포', '보관'].map((kind) => ask(row(A, '', '', 'central'), { ...has(kind, '', OA, 'TAG0'), idr: [e] }).said), ['edge-to-central', CLASH2], e.id);
});
