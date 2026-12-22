// 랙 실장도 — 2026-12-22 70회차(69회차 수정분 반증) W 축 R70W-1 · 5~9 의 회귀 + 메인이 재현하다 찾은 R70M-3.
//   (R70W-2 · 4 는 L 축 R70L-2 · 5, R70W-3 은 S 축 R70S-5 와 같은 결함 — rackR70Lfix1222 · rackR70Sfix1222)
//   R70W-1(W · 메인 재현 · 보통): 이동을 취소할 때 **다른 법인**의 같은 사설 주소가 등록부에 있으면 되살리지 않고 보관(비밀번호)까지 지우면서 '되살렸습니다' 라고 했다.
//   R70M-3(메인이 그 재현에서 찾음 · 보통 · 7b 부터): CSV 한 줄이 다른 법인의 같은 주소 등록을 이 서버로 바꿔, 앞 서버가 목록에서 사라졌다(엣지 배포 행이면 남의 중앙 항목을 뺐다).
//   R70W-5(낮음): 태그 칸을 비운 이동 행은 'class 는 적용하지 않습니다' 라고 한 뒤 엣지가 적용했다 — 전체 범위만 바꾸는 class 가 그 길로 지나갔다(메인).
//   R70W-6(낮음): 엣지 화면이 '배포가 만들지 않은 항목' 을 '서로 다른 서버를 가리킵니다' 라고 했다.
//   R70W-7(낮음): '비밀번호를 그대로 둡니다' 와 '잇지 않습니다' 가 한 행에 함께 붙었다.
//   R70W-8(낮음): 이름만 바꾼 행에서 os_port 를 비우면 같은 서버의 OS 항목이 하나 더 생겼다.
//   R70W-9(시험 공백): 보관 · 다시 보기의 안전 갈래(⑨ ~ ⑬).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr70w-'));
process.env.CONFIG_DIR = tmp; process.env.DATA_SOURCE = 'live'; process.env.AUTH_ENABLED = 'false';
delete process.env.CENTRAL_URL;
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });
const VAULT = await import(`${S}/security/secretVault.js`); VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const { planRestore } = await import(`${S}/bmusage/onboard/restorePlan.js`);
const RUN = await import(`${S}/bmusage/onboard/onboardRun.js`);
const A = await import(`${S}/bmusage/onboard/importAnalyze.js`);
const ED = await import(`${S}/bmusage/onboard/edgeDeploy.js`);
const EA = await import(`${S}/bmusage/onboard/edgeApply.js`);
const HOLD = await import(`${S}/bmusage/onboard/moveHold.js`);
const KS = await import(`${S}/bmusage/onboard/keyStore.js`);
const BM = await import(`${S}/bmstor/registry.js`);
const IDR = await import(`${S}/idrac/registry.js`);
const D = await RUN.defaultOnboardDeps();
for (const [name, kind] of [['c-idr', 'idrac'], ['c-os', 'os']]) assert.equal(KS.saveAccount({ name, kind, corp: '', username: 'u', password: `PW-${name}` }).ok, true);

const AGENT = { vcE: 'edge-a', vcP: 'edge-b', vcF: 'edge-a' };
const CORPS = [{ id: 'vcE', name: 'KR' }, { id: 'vcP', name: 'PL' }, { id: 'vcF', name: 'KR2' }];
const ctxOf = (o = {}) => RUN.buildOnboardCtx({ D, corps: CORPS, isEdge: false, myCorps: [], edgeOf: (vc) => ({ agent: AGENT[vc], online: true }), rttOf: () => null, canView: o.canView || (() => true), canWrite: o.canWrite || (() => true),
  fullScope: o.fullScope !== false, ownerTier: o.owner !== false, tagTarget: o.tagTarget }).ctx;
const cellsOf = (c) => ({ corp: 'KR', collect_via: 'central', os_key: c.os_host ? 'password' : '', ...(c.os_host ? { os_cred: 'c-os' } : {}), ...(c.idrac_host ? { idrac_cred: 'c-idr' } : {}), ...c });
const look = (rows, o) => A.analyzeOnboardRows(rows.map((c, i) => ({ line: i + 2, cells: cellsOf(c), flags: {} })), ctxOf(o)).rows;
const put = (rows, o) => { const r = look(rows, o); const ap = RUN.applyOnboard(r, { D, by: 'adm' }); assert.equal(ap.ok, true, JSON.stringify(ap)); return r; };
const warns = (r) => r.warnings.map((w) => w.code);
const osv = (n) => BM.listBmServersRaw().find((x) => x.name === n); const idr = (n) => IDR.loadRegistry().find((x) => x.name === n);
const held = (n) => HOLD.holdSummary().find((x) => x.name === n); const dep = (n) => ED.allEdgeRows().find((x) => x.name === n);
const settle = (agent, rejected = 0, sig = ED.sigOf(ED.edgeRowsFor(agent)), deps = D) => { ED.settlePending(agent, sig); const { each, ...r } = HOLD.settleHold(agent, { appliedSig: sig, rejected }, deps); if (each) assert.equal(each.filter((x) => x.os || x.idrac).length, r.restored, '서버마다의 결과(74회차 R74W-5)와 센 수가 같다'); return r; };
const drop = (n) => assert.equal(ED.applyEdgeChanges({ removes: [{ agent: dep(n).agent, name: n }] }, { by: 'adm' }).ok, true);
const drop0 = (n) => assert.equal(BM.removeBmServer(osv(n).id)?.ok !== false, true);
const EF = path.join(tmp, 'bm-onboard-edge.json'); const HF = path.join(tmp, HOLD.HOLD_FILE_NAME);
/** 파일 자리에 폴더를 둬 '읽기 오류' 를 만든다(없음 · 손상과 다르다) — fn 뒤에 되돌린다. */
const unreadable = async (file, reset, fn) => { fs.renameSync(file, `${file}.keep`); fs.mkdirSync(file); reset(); try { await fn(); } finally { fs.rmdirSync(file); fs.renameSync(`${file}.keep`, file); reset(); } };

test('R70W-1 ① 되살리기 판정 — 같은 서버(태그 · 같은 법인의 이름 · 같은 법인의 주소)만 넣지 않는다 · 다른 법인 · 귀속 모름 · 껍데기는 막지 않는다 · 남의 id 는 피한다', () => {
  const opt = { addrOf: (e) => e.host, isStub: (e) => e.stub === true };
  const e = { id: 'T1', name: 's1', serviceTag: 'T1', vcenterId: 'vcE', host: 'h1' };
  const plan = (cur, x = e) => { const p = planRestore(cur, [x], opt); return p.add.length ? p.add[0].id : 'same'; };
  assert.equal(plan([]), 'T1');
  assert.equal(plan([{ id: 'x', name: 'x9', serviceTag: 'X9', vcenterId: 'vcP', host: 'h1' }]), 'T1', '다른 법인의 같은 주소');
  assert.equal(plan([{ id: 'x', name: 'x9', vcenterId: '', host: 'h1' }]), 'T1', '귀속을 모르는 항목의 같은 주소로 버리지 않는다');
  assert.equal(plan([{ id: 'x', name: 'x9', vcenterId: 'vcE', host: 'h1' }]), 'same', '같은 법인의 그 주소는 지금 등록부의 서버 것이다');
  assert.equal(plan([{ id: 'x', name: 'x9', vcenterId: 'vcE', host: 'h1', stub: true }]), 'T1', '주소만 적은 항목 때문에 자격을 버리지 않는다');
  assert.equal(plan([{ id: 'x', name: 'x9', vcenterId: 'vcE', host: 'h2' }]), 'T1');
  assert.equal(plan([{ id: 'x', name: 'S1', vcenterId: 'vcE', host: 'h9' }]), 'same'); assert.equal(plan([{ id: 'x', name: 's1', vcenterId: '', host: 'h9' }]), 'same'); assert.equal(plan([{ id: 'x', name: 's1', vcenterId: 'vcP', host: 'h9' }]), 'T1', '다른 법인의 같은 이름');
  assert.equal(plan([{ id: 'x', name: 'z', serviceTag: 't1', vcenterId: 'vcP', host: 'h9' }]), 'same', '태그는 장비 하나다');
  assert.equal(plan([{ id: 'T1', name: 's1', serviceTag: '', vcenterId: 'vcP', host: 'h9' }]), 'same');
  assert.equal(plan([{ id: 'T1', name: 'x9', serviceTag: 'X9', vcenterId: 'vcP', host: 'h9' }]), 'T1-2', '남의 항목이 이 태그를 id 로 갖고 있다 — 덮지도 버리지도 않는다');
  assert.equal(plan([{ id: 'T1', name: 'x9', serviceTag: 'X9', vcenterId: 'vcP', host: 'h9' }, { id: 'T1-2', name: 'x8', serviceTag: 'X8', vcenterId: 'vcP', host: 'h8' }]), 'T1-3');
  assert.equal(plan([{ id: 'T1', name: 's1', serviceTag: 'NEW1', vcenterId: 'vcP', host: 'h9' }]), 'same', '이름이 같으면 태그만 바뀐 같은 서버(메인보드 교체)'); assert.equal(plan([{ id: 'T1', name: 's1', vcenterId: 'vcE', host: 'h1', stub: true }]), 'T1-2', '같은 id 의 껍데기도 자격을 버릴 까닭이 아니다');
  // 72회차 R72M-3: 태그 없이 등록한 항목의 id 는 이름이다 — 다른 법인의 같은 id 는 이름 · 주소가 함께 같을 때만 같은 서버
  const w = { ...e, id: 'web', name: 'web', serviceTag: '' }; const far = { id: 'web', name: 'web', serviceTag: '', vcenterId: 'vcP', host: 'h9' };
  assert.deepEqual([far, { ...far, serviceTag: 'X9' }, { ...far, name: 'z', host: 'h1' }, { ...far, host: 'h1' }, { ...far, vcenterId: '' }, { ...far, name: 'z', vcenterId: 'vcE' }, { ...far, name: 'z', vcenterId: '' }].map((x) => plan([x], w)), ['web-2', 'web-2', 'web-2', 'same', 'same', 'same', 'same']);
  assert.equal(plan([{ ...far, id: 'X9', serviceTag: 'X9' }], { ...w, id: 'X9' }), 'same', '한쪽의 태그가 그 id 다');
  // 73회차 R73S-2: 주소에서 온 이름은 이름이 아니다 — id 가 태그여도 태그가 다르면 다른 장비다
  const ip = { ...e, name: '10.1.1.1', host: 'https://10.1.1.1' }; assert.equal(plan([{ ...ip, serviceTag: 'NEW1', vcenterId: 'vcP' }], ip), 'T1-2'); assert.equal(plan([{ ...ip, name: 's1', serviceTag: 'NEW1', vcenterId: 'vcP' }], { ...ip, name: 's1' }), 'same');
  assert.equal(plan([], { ...e, vcenterId: '' }), 'T1'); assert.equal(plan([{ id: 'x', name: 'x9', vcenterId: 'vcE', host: 'h1' }], { ...e, vcenterId: '' }), 'T1');
  // 한 번에 여러 건 — 보관끼리도 겹치지 않는다 · 원본은 바꾸지 않는다
  const p = planRestore([], [e, { ...e, id: 'T9' }, { ...e, id: 'T7', name: 's7', serviceTag: 'T7' }], opt); assert.deepEqual([p.add.map((x) => x.id), p.same], [['T1'], ['T9', 'T7']]); assert.notEqual(p.add[0], e);
});

test('R70W-1 ② 이동 취소 — 다른 법인에 같은 사설 주소의 서버가 있어도 되살린다(비밀번호 그대로 · 그 서버는 그대로) · 센 수는 실제 되살린 수', () => {
  put([{ name: 's1', service_tag: 'T1', idrac_host: '10.1.1.1', os_host: '10.1.2.1' }]); const before = { i: idr('s1'), o: osv('s1') };
  put([{ name: 's1', service_tag: 'T1', idrac_host: '10.1.1.1', os_host: '10.1.2.1', collect_via: 'edge' }]); assert.ok(held('s1')); assert.equal(idr('s1'), undefined);
  const x = put([{ name: 'x9', corp: 'PL', service_tag: 'X9', idrac_host: '10.1.1.1', os_host: '10.1.2.1' }]); assert.equal(x[0].action, 'new'); const x9 = { i: idr('x9'), o: osv('x9') };
  drop('s1'); assert.deepEqual(settle('edge-a'), { ok: true, dropped: 0, restored: 1, skipped: 0 });
  assert.equal(held('s1'), undefined); assert.deepEqual([idr('s1').password, osv('s1').host, idr('s1').id], [before.i.password, before.o.host, before.i.id]);
  assert.deepEqual([idr('x9'), osv('x9')], [x9.i, x9.o]);
  // 같은 법인의 같은 주소를 그 사이 다른 이름으로 등록했으면 지금 등록부가 진실 — 넣지 않은 수를 따로 말하고, 되살린 수에 세지 않는다
  put([{ name: 's2', service_tag: 'T2', idrac_host: '10.1.1.2', os_host: '10.1.2.2' }]); put([{ name: 's2', service_tag: 'T2', idrac_host: '10.1.1.2', os_host: '10.1.2.2', collect_via: 'edge' }]);
  assert.equal(BM.saveBmServer({ name: 's2b', host: '10.1.2.2', username: 'm', password: 'N', mounts: ['/'], vcenterId: 'vcE' }).ok, true);
  assert.equal(IDR.importServers([{ id: 'N2', name: 's2b', host: '10.1.1.2', username: 'm', password: 'N', vcenterId: 'vcE' }]).ok, true);
  drop('s2'); assert.deepEqual(settle('edge-a'), { ok: true, dropped: 0, restored: 0, skipped: 2 }); assert.equal(held('s2'), undefined); assert.equal(osv('s2'), undefined);
  assert.equal(HOLD.settleText({ dropped: 0, restored: 0 }), ''); assert.match(HOLD.settleText({ dropped: 0, restored: 0, skipped: 2 }), /넣지 않은 등록 2건/); assert.equal(HOLD.settleText({ dropped: 1, restored: 2, skipped: 0 }), '옮긴 중앙 항목 1대 지움 · 이동 취소 2대 되살림');
  // '주소만' 적은 항목(자격 없음)이 그 주소에 있어도 보관한 자격을 버리지 않는다
  put([{ name: 's4', os_host: '10.1.2.4' }]); put([{ name: 's4', os_host: '10.1.2.4', collect_via: 'edge' }]); assert.equal(BM.saveBmServer({ name: 's4', host: '10.1.2.4', mounts: ['/'], vcenterId: 'vcE', addrOnly: true }).ok, true); assert.equal(osv('s4').addrOnly, true);
  drop('s4'); assert.deepEqual(settle('edge-a'), { ok: true, dropped: 0, restored: 1, skipped: 0 }); assert.equal(BM.listBmServersRaw().filter((x) => x.name === 's4' && x.password === 'PW-c-os' || x.credRef).length > 0, true);
  // 같은 주소 · 다른 포트는 다른 접속처다
  put([{ name: 's3', os_host: '10.1.2.3' }]); put([{ name: 's3', os_host: '10.1.2.3', collect_via: 'edge' }]); put([{ name: 's3x', os_host: '10.1.2.3', os_port: '2222' }]);
  drop('s3'); assert.deepEqual(settle('edge-a'), { ok: true, dropped: 0, restored: 1, skipped: 0 }); assert.ok(osv('s3') && osv('s3x'));
});

test('R70M-3 ① 다른 법인의 같은 주소는 다른 서버다 — 새로 등록하고 말한다 · 앞 서버는 그대로 · 엣지 배포 행이 남의 중앙 항목을 빼지 않는다', () => {
  put([{ name: 'm1', service_tag: 'TM1', idrac_host: '10.2.1.1', os_host: '10.2.2.1' }]); const a = { i: idr('m1'), o: osv('m1') };
  const [n] = put([{ name: 'm9', corp: 'PL', service_tag: 'TM9', idrac_host: '10.2.1.1', os_host: '10.2.2.1' }]);
  assert.equal(n.action, 'new'); assert.match(n.warnings.find((w) => w.code === 'addr-other-corp').text, /: m1$/); assert.deepEqual([idr('m1'), osv('m1')], [a.i, a.o]); assert.ok(idr('m9') && osv('m9'));
  assert.equal(warns(look([{ name: 'm9', corp: 'PL', service_tag: 'TM9', idrac_host: '10.2.1.1', os_host: '10.2.2.1' }])[0]).includes('addr-other-corp'), false, '이미 그 주소인 항목의 갱신에는 다시 말하지 않는다');
  put([{ name: 'm2', os_host: '10.2.2.2' }, { name: 'm5', os_host: '10.2.2.5' }]); const m2 = osv('m2');
  const [e] = put([{ name: 'm8', corp: 'PL', os_host: '10.2.2.2', collect_via: 'edge' }]);
  assert.deepEqual([e.action, e.plan.moveToEdge, warns(e).includes('addr-other-corp')], ['new', false, false]); assert.deepEqual([osv('m2'), held('m8')], [m2, undefined], '예전에는 m2 의 항목이 m8 이 되어 엣지로 옮겨졌다');
  // 범위 계정에게는 볼 수 없는 법인의 등록이 있다는 말도, 막힘도 없다(직접 등록과 같은 결과)
  const [s] = look([{ name: 'm7', corp: 'PL', os_host: '10.2.2.1', os_cred: '개별:u' }], { fullScope: false, canView: (c) => c === 'vcP', canWrite: (c) => c === 'vcP' });
  assert.deepEqual([s.action, s.plan?.hidden], ['update', false], '자기 법인의 같은 주소(m9)는 이름을 바꾸는 것'); assert.equal(JSON.stringify(s).includes('m1'), false);
  const hid = look([{ name: 'm6', corp: 'PL', os_host: '10.2.2.5', os_cred: '개별:u' }], { fullScope: false, canView: (c) => c === 'vcP', canWrite: (c) => c === 'vcP' })[0]; assert.deepEqual([hid.action, warns(hid).includes('addr-other-corp')], ['new', false], '볼 수 없는 법인에 같은 주소가 있다는 사실도 말하지 않는다');
});

test('R70M-3 ② 같은 서버로 보는 길은 그대로 — 같은 법인 · 귀속 없는 항목 · 이름 · 태그(법인을 옮긴 서버는 OS 항목도 따라간다)', () => {
  put([{ name: 'k1', service_tag: 'TK1', idrac_host: '10.3.1.1', os_host: '10.3.2.1' }]);
  assert.deepEqual([look([{ name: 'k1b', idrac_host: '10.3.1.1' }])[0].action, look([{ name: 'k1b', idrac_host: '10.3.1.1' }])[0].changes], ['update', ['name']]);
  assert.equal(IDR.importServers([{ id: 'nocorp', name: 'scan-1', host: '10.3.1.7', username: 'm', password: 'N' }]).ok, true);
  assert.deepEqual(look([{ name: 'k7', corp: 'PL', idrac_host: '10.3.1.7' }])[0].changes, ['name', 'corp', 'idrac_cred'], '귀속 없는 항목에 법인을 채운다');
  const [r] = put([{ name: 'k1-pl', corp: 'PL', service_tag: 'TK1', idrac_host: '10.3.1.1', os_host: '10.3.2.1' }]);
  assert.equal(r.action, 'update'); assert.deepEqual([osv('k1'), osv('k1-pl').vcenterId, idr('k1-pl').vcenterId, BM.listBmServersRaw().filter((x) => x.host === '10.3.2.1').length], [undefined, 'vcP', 'vcP', 1]);
  // 엣지(한 네트워크)에서는 법인이 달라도 같은 주소 = 같은 장비다
  const eg = RUN.buildOnboardCtx({ D, corps: CORPS, isEdge: true, myCorps: ['vcE', 'vcP'], canView: () => true, canWrite: () => true, fullScope: true, ownerTier: true }).ctx;
  assert.equal(A.analyzeOnboardRows([{ line: 2, cells: cellsOf({ name: 'other', os_host: '10.3.2.1', collect_via: 'edge' }), flags: {} }], eg).rows[0].action, 'update');
});

test('R70M-3 ③ 한 파일 안 — 두 법인의 같은 사설 주소는 함께 받고 · 같은 법인이거나 같은 엣지면 뒤 행을 거부한다', () => {
  const r = look([{ name: 'f1', os_host: '10.4.2.1', idrac_host: '10.4.1.1', collect_via: 'edge' }, { name: 'f2', corp: 'PL', os_host: '10.4.2.1', idrac_host: '10.4.1.1', collect_via: 'edge' },
    { name: 'f3', os_host: '10.4.2.1' }, { name: 'f4', corp: 'KR2', os_host: '10.4.2.1', collect_via: 'edge' }, { name: 'f5', idrac_host: '10.4.1.1' }, { name: 'f6', corp: 'KR2', idrac_host: '10.4.1.1', collect_via: 'edge' }]);
  assert.deepEqual(r.map((x) => [x.name, x.action, x.code]), [['f1', 'new', ''], ['f2', 'new', ''], ['f3', 'reject', 'dup-os'], ['f4', 'reject', 'dup-os'], ['f5', 'reject', 'dup-idrac'], ['f6', 'reject', 'dup-idrac']]);
  assert.match(r[3].reason, /\(2행\)$/);
});

test('서비스 태그는 장비 하나 — 이름과 법인을 함께 바꿔 다시 올리면 앞 배포 행과 겹친다고 말한다(두 엣지에 남지 않는다)', () => {
  put([{ name: 't1', service_tag: 'TT1', idrac_host: '10.5.1.1', collect_via: 'edge' }]);
  const [r] = look([{ name: 't1-pl', corp: 'PL', service_tag: 'tt1', idrac_host: '10.5.1.99', collect_via: 'edge' }]); assert.deepEqual([r.action, r.code], ['reject', 'existing-conflict']); assert.match(r.reason, /앞 이름의 행을 배포에서 먼저 빼고/);
  assert.equal(look([{ name: 't2-pl', corp: 'PL', service_tag: 'TT2', idrac_host: '10.5.1.1', collect_via: 'edge' }])[0].action, 'new', '다른 법인 · 다른 엣지의 같은 주소는 겹침이 아니다');
});

test('R70W-5 태그 칸을 비운 이동 행의 분류 · 용도 — 배포 행에 실릴 태그로 판정한다(말과 적용이 같다 · class 는 전체 범위만)', () => {
  put([{ name: 'w5', service_tag: 'TW5', idrac_host: '10.6.1.5' }]);
  const mv = { name: 'w5', idrac_host: '10.6.1.5', collect_via: 'edge' }; const tagTarget = (tag) => ({ vcenterId: 'vcE', common: false, purposeKey: tag, clearPair: '' });
  const [r] = look([{ ...mv, class: 'exclude', purposes: 'gpdb' }], { tagTarget });
  assert.equal(warns(r).includes('purpose-no-tag'), false); assert.deepEqual([r.plan.edgeRow.serviceTag, r.plan.edgeRow.cls, r.plan.edgeRow.apps], ['TW5', 'exclude', ['gpdb']]);
  const [s] = look([{ ...mv, class: 'exclude' }], { fullScope: false }); assert.deepEqual([s.action, s.code], ['reject', 'class-full-scope'], '예전에는 태그를 비우면 지나갔다');
  // 태그를 정말 모르면 말한 대로 싣지 않는다
  const [n] = look([{ name: 'w5n', idrac_host: '10.6.1.6', collect_via: 'edge', class: 'exclude', purposes: 'gpdb' }], { tagTarget }); assert.equal(warns(n).includes('purpose-no-tag'), true); assert.deepEqual([n.plan.edgeRow.serviceTag, n.plan.edgeRow.cls, n.plan.edgeRow.apps], ['', '', []]);
  const [c] = look([{ ...mv, collect_via: 'central', class: 'exclude' }]); assert.equal(warns(c).includes('purpose-no-tag'), true, '중앙 행은 예전 그대로(적지 않은 태그로 적용하지 않는다)'); assert.equal(c.plan.tag, '');
});

test('R70W-7 소유자가 아닌 관리자가 공통 계정을 적고 iDRAC 주소를 옮기면 — 버린다는 말만 붙는다(주소가 그대로면 그대로 둔다는 말만)', () => {
  put([{ name: 'w7', service_tag: 'TW7', idrac_host: '10.7.1.7' }]);
  const [keep] = look([{ name: 'w7', service_tag: 'TW7', idrac_host: '10.7.1.7' }], { owner: false }); assert.deepEqual(warns(keep).filter((c) => c.startsWith('idrac-cred')), ['idrac-cred-owner']);
  const [mv] = look([{ name: 'w7', service_tag: 'TW7', idrac_host: '10.7.1.7:8443' }], { owner: false }); assert.deepEqual(warns(mv).filter((c) => c.startsWith('idrac-cred')), ['idrac-cred-dropped']);
  const text = mv.warnings.find((w) => w.code === 'idrac-cred-dropped').text; assert.match(text, /잇지 않습니다/); assert.match(text, /설정 소유자만/); assert.doesNotMatch(text, /공통 계정 이름을 적어 주세요/);
  const [blank] = look([{ name: 'w7', service_tag: 'TW7', idrac_host: '10.7.1.7:8443', idrac_cred: '' }]); assert.match(blank.warnings.find((w) => w.code === 'idrac-cred-dropped').text, /공통 계정 이름을 적어 주세요/);
});

test('R70W-8 os_port 빈칸 — iDRAC 으로 이어진 서버의 이름을 바꿔도 지금 포트 · 이어지는 근거가 없으면 22 로 두고 말한다(중앙 등록 · 엣지 배포 행 모두)', () => {
  put([{ name: 'p1', service_tag: 'TP1', idrac_host: '10.8.1.1', os_host: '10.8.2.1', os_port: '2222' }]);
  const [r] = put([{ name: 'p1-new', service_tag: 'TP1', idrac_host: '10.8.1.1', os_host: '10.8.2.1' }]);
  assert.equal(r.action, 'update'); assert.deepEqual(BM.listBmServersRaw().filter((x) => x.host === '10.8.2.1').map((x) => [x.name, x.port]), [['p1-new', 2222]]); assert.equal(warns(r).includes('os-port-other'), false);
  const [o] = look([{ name: 'p9', os_host: '10.8.2.1' }]); assert.equal(o.action, 'new'); assert.match(o.warnings.find((w) => w.code === 'os-port-other').text, /p1-new\(2222\)$/);
  assert.equal(warns(look([{ name: 'p9', os_host: '10.8.2.1', os_port: '22' }])[0]).includes('os-port-other'), false, '포트를 적었으면 묻지 않는다');
  assert.equal(warns(look([{ name: 'p9', corp: 'PL', os_host: '10.8.2.1' }])[0]).includes('os-port-other'), false, '다른 법인의 등록');
  put([{ name: 'p2', os_host: '10.8.2.2', os_port: '2222', collect_via: 'edge' }]);
  assert.match(look([{ name: 'p2-new', os_host: '10.8.2.2', collect_via: 'edge' }])[0].warnings.find((w) => w.code === 'os-port-other').text, /p2\(2222\)$/);
  put([{ name: 'p1-22', os_host: '10.8.2.1', os_port: '22' }]); assert.equal(warns(look([{ name: 'p9', os_host: '10.8.2.1' }])[0]).includes('os-port-other'), false, '22 로 등록된 것도 있으면 22 가 그 서버다'); drop0('p1-22');
  assert.equal(dep('p2').osPort, 2222); assert.equal(warns(look([{ name: 'p2', os_host: '10.8.2.2', collect_via: 'edge' }])[0]).includes('os-port-other'), false, '배포 행 자신은 지금 포트를 잇는다');
  drop('p2'); assert.match(look([{ name: 'p2', os_host: '10.8.2.2', collect_via: 'edge' }])[0].warnings.find((w) => w.code === 'os-port-other').text, /p2\(2222\)$/, '배포에서 뺐다가 다시 올리면 이을 행이 없다 — 말한다'); settle('edge-a');
  // 같은 엣지를 쓰는 다른 법인의 배포 행 — 전체 범위에는 말하고, 그 법인을 볼 수 없는 계정에는 이름도 포트도 말하지 않는다
  put([{ name: 'p7', corp: 'KR2', os_host: '10.8.2.7', os_port: '2222', collect_via: 'edge' }]); const q = [{ name: 'p7x', os_host: '10.8.2.7', collect_via: 'edge' }];
  assert.match(look(q)[0].warnings.find((w) => w.code === 'os-port-other').text, /p7\(2222\)$/);
  const hid = look(q, { canView: (vc) => vc === 'vcE', canWrite: (vc) => vc === 'vcE', fullScope: false })[0]; assert.equal(warns(hid).includes('os-port-other'), false); assert.equal(JSON.stringify(hid.warnings).includes('p7('), false);
  drop('p7'); settle('edge-a');
});

test('R70W-9 ① 보관 · 되살리기의 못 읽음 — 배포 목록이나 등록부를 못 읽으면 지우지도 되살리지도 않는다(보관 그대로) · 관리자 되살리기는 503', async () => {
  put([{ name: 'h1', service_tag: 'TH1', idrac_host: '10.9.1.1', os_host: '10.9.2.1' }]); put([{ name: 'h1', service_tag: 'TH1', idrac_host: '10.9.1.1', os_host: '10.9.2.1', collect_via: 'edge' }]);
  const sig = ED.sigOf(ED.edgeRowsFor('edge-a'));
  await unreadable(EF, () => ED._resetEdgeDeployForTest(), () => {
    assert.ok(ED.edgeDeployLoadError()); assert.equal(settle('edge-a', 0, sig).code, 'registry-unreadable'); assert.deepEqual([HOLD.restoreHeld('h1', D).status, HOLD.restoreHeld('h1', D).code], [503, 'registry-unreadable']); assert.ok(held('h1'));
  });
  await unreadable(HF, () => HOLD._resetMoveHoldForTest(), () => {
    assert.ok(HOLD.holdLoadError()); assert.equal(settle('edge-a').code, 'registry-unreadable'); assert.deepEqual([HOLD.restoreHeld('h1', D).status, HOLD.restoreHeld('h1', D).code], [503, 'registry-unreadable'], '없는 항목(404)이 아니라 못 읽음이다');
  });
  assert.ok(held('h1')); drop('h1');
  // 한 등록부를 못 읽으면 되살렸다고 하지 않고 보관을 남긴다 — 다음 보고가 나머지를 되살린다
  const bad = { ...D, IDR: { ...D.IDR, restoreServersRaw: () => ({ ok: false, code: 'registry-unreadable', reason: '못 읽음' }) } };
  assert.deepEqual(settle('edge-a', 0, undefined, bad), { ok: false, dropped: 0, restored: 0, code: 'registry-unreadable' }); assert.ok(held('h1')); assert.equal(HOLD.restoreHeld('h1', bad).status, 503); assert.ok(held('h1'));
  const r = settle('edge-a'); assert.deepEqual([r.ok, r.restored], [true, 1]); assert.ok(idr('h1').password && osv('h1')); assert.equal(held('h1'), undefined); assert.equal(BM.listBmServersRaw().filter((x) => x.name === 'h1').length, 1);
});

test('R70W-9 ② 보관 파일이 풀리면(권한 · 디스크) 다시 읽는다 — 재시작 없이', async () => {
  put([{ name: 'h2', os_host: '10.9.2.2' }]); put([{ name: 'h2', os_host: '10.9.2.2', collect_via: 'edge' }]);
  fs.renameSync(HF, `${HF}.keep`); fs.mkdirSync(HF); HOLD._resetMoveHoldForTest(); assert.ok(HOLD.holdLoadError());
  fs.rmdirSync(HF); fs.renameSync(`${HF}.keep`, HF);
  const now = Date.now; Date.now = () => now() + 60_000;   // 다시 읽기는 30초 간격
  try { assert.equal(HOLD.holdLoadError(), null); assert.ok(held('h2')); } finally { Date.now = now; }
  drop('h2'); assert.equal(settle('edge-a').restored, 1);
});

test('보관할 것이 없으면(중앙 항목이 없는 행) 앞에서 보관한 것을 건드리지 않는다 · 시각도 그대로', () => {
  put([{ name: 'h3', os_host: '10.9.2.3' }]); put([{ name: 'h3', os_host: '10.9.2.3', collect_via: 'edge' }]); const was = held('h3');
  const r = HOLD.addHold([{ name: 'h3', agent: 'edge-b', os: null, idrac: null }, { name: 'zz', agent: 'edge-b' }, { name: '', os: { id: 1, host: 'x' } }], { now: 5 }); assert.deepEqual([r.ok, r.added], [true, 0]);
  assert.deepEqual([held('h3'), held('zz')], [was, undefined]); drop('h3'); assert.equal(settle('edge-a').restored, 1);
});

test('R70W-9 ③ 두 번에 나눠 옮긴 서버 — 먼저 보관한 쪽을 버리지 않는다(양쪽 차례 모두)', () => {
  for (const [n, first, second] of [['g1', 'idrac', 'os'], ['g2', 'os', 'idrac']]) {
    const c = { idrac: { service_tag: `T-${n}`, idrac_host: `10.9.1.${n === 'g1' ? 11 : 12}` }, os: { os_host: `10.9.2.${n === 'g1' ? 11 : 12}` } };
    put([{ name: n, ...c.idrac, ...c.os }]); put([{ name: n, ...c[first], collect_via: 'edge' }]); put([{ name: n, ...c[second], collect_via: 'edge' }]);
    assert.deepEqual([held(n).os, held(n).idrac], [true, true], n); drop(n); assert.equal(settle('edge-a').restored, 1); assert.ok(idr(n)?.password && osv(n), n);
  }
});

test('R70W-9 ④ 계정만 바꾼 OS 행 — 저장 비밀번호가 버려지므로 인증 수단이 없다고 말한다(접속처 = 주소 · 포트 · 계정) · 같은 계정이면 말하지 않는다', () => {
  assert.equal(BM.saveBmServer({ name: 'u1', host: '10.9.2.31', username: 'old', password: 'P', mounts: ['/'], vcenterId: 'vcE' }).ok, true);
  const row = { name: 'u1', os_host: '10.9.2.31', os_key: '' };
  assert.equal(warns(look([{ ...row, os_cred: '개별:old' }])[0]).includes('os-no-auth'), false);
  assert.equal(warns(put([{ ...row, os_cred: '개별:new' }])[0]).includes('os-no-auth'), true); assert.deepEqual([osv('u1').username, osv('u1').password || ''], ['new', ''], '말과 적용이 같다');
});

test('R70W-6 · 9 ⑤ 엣지 — 손으로 둔 같은 서버는 그렇다고 말하고(법인을 맞추면 받는다) · 적용이 실패하면 새 판의 서명을 알리지 않으며 · 대문자 이름 행도 다시 본다 · 버전이 바뀌면 다시 본다', async () => {
  for (const x of BM.listBmServersRaw()) BM.removeBmServer(x.id); IDR.removeServersBatch(IDR.loadRegistry().map((x) => x.id));
  const row = (name, i, o = {}) => ({ name, corp: 'vcE', serviceTag: `T-${name}`, idracHost: `https://10.10.1.${i}`, idracCred: 'c-idr', osHost: '', osPort: 22, osCred: '', osUser: '', osKey: '', mounts: [], enabled: true, bindOk: true, ...o });
  const apply = (rows, o = {}) => EA.applyEdgeDeployment(rows, { sig: ED.sigOf(rows), D: o.D || D, corps: [{ id: 'vcE', name: 'KR' }], myCorps: ['vcE'], pending: [] });
  const AF = path.join(tmp, 'bm-onboard-applied.json'); const state = () => JSON.parse(fs.readFileSync(AF, 'utf8'));
  assert.equal(IDR.importServers([{ id: 'T-n1', name: 'n1', host: '10.10.1.1', username: 'm', password: 'HAND', serviceTag: 'T-n1' }]).ok, true);
  let r = await apply([row('n1', 1)]); assert.equal(r.rejected, 1); assert.equal(idr('n1').password, 'HAND');
  const why = EA.edgeAppliedSummary().rejects[0].reason; assert.match(why, /이미 있는 등록입니다\(중앙 배포가 만들지 않은 항목/); assert.doesNotMatch(why, /서로 다른 서버/);
  assert.equal(IDR.updateServer('T-n1', { vcenterId: 'vcE' }).ok, true); r = await apply([row('n1', 1)]); assert.deepEqual([r.ok, r.rejected], [true, 0], '문구가 말한 대로 법인을 맞추면 받는다'); assert.equal(idr('n1').password, 'PW-c-idr');
  for (const code of ['os-invalid', 'idrac-invalid']) assert.ok(A.ROW_CODE[code].length > 10);
  // 실패한 적용
  const s0 = EA.readAppliedState().state.sig; const next = [row('n1', 1), row('N2', 2, { idracCred: 'late-idr' }), row('n3', 3)];
  const bad = { ...D, IDR: { ...D.IDR, importServers: () => ({ ok: false, reason: '디스크' }) } };
  assert.equal((await apply(next, { D: bad })).ok, false); assert.notEqual(EA.readAppliedState().state.sig, ED.sigOf(next)); assert.ok(s0);
  r = await apply(next); assert.deepEqual([r.ok, r.rejected], [true, 1]); assert.equal(state().rejects[0].name, 'N2');
  assert.equal(KS.saveAccount({ name: 'late-idr', kind: 'idrac', corp: '', username: 'u', password: 'L' }).ok, true);
  r = await apply(next); assert.deepEqual([r.skipped, r.rejected], [undefined, 0]); assert.equal(idr('N2').password, 'L');
  // 거부가 남은 채 포탈을 올리면 한 번 다시 본다(받을 수 있는 값이 늘었을 수 있다)
  const last = [...next, row('n4', 4, { idracCred: 'never' })]; assert.equal((await apply(last)).rejected, 1); assert.equal((await apply(last)).skipped, true);
  const st = state(); const { currentVersion } = await import(`${S}/config.js`); assert.ok(currentVersion() !== '0.0.0');
  fs.writeFileSync(AF, JSON.stringify({ ...st, retryGen: 'other-version' })); assert.equal((await apply(last)).skipped, undefined); assert.equal(state().retryGen, st.retryGen);
  assert.match(fs.readFileSync(new URL(`${S}/bmusage/onboard/edgeApply.js`, import.meta.url), 'utf8'), /JSON\.stringify\(\[currentVersion\(\), regGenOf\(/);
});
