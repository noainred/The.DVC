// 랙 실장도 — 2026-12-22 72회차 L 축(원장) R72L-1~7 의 회귀 + 그 재설계(rowIdentity.js — 등록 행이 어느 서버인가).
//   R72L-1(7b): 다른 법인의 **이름만 같은** 서버를 올리면 앞 법인의 서버가 등록부 · 엣지 배포에서 사라졌다.
//   R72L-2(7b): 같은 이름이 두 법인에 이미 있으면 마지막에 등록된 것만 봐, 등록 순서로 결과가 갈렸다.
//   R72L-3(① 7b · ② 70회차): 이름을 물려주는 한 파일에서 태그가 가리키는 서버의 항목을 이름을 쓰는 새 장비가 가져갔다(중앙 · 엣지).
//   R72L-4(iDRAC 쪽 70회차 · OS 쪽 71회차): 주소를 이어받는 행에 '앞 서버의 등록을 먼저 지우세요' — 그 서버는 이 파일이 옮기는 중이라 다시 올리면 되는데 지우라고 했다.
//   R72L-5: 이 서버만 따로 바꾼 iDRAC 비밀번호를 주소 이동 때 말없이 공통 계정 값으로 바꿨다 · R72L-6(70회차): 엣지로 옮기는 파일을 두 번 올리면 보관의 옛 주소와 견줘 거부했다.
//   R72L-7: OS 등록 상한을 분석이 말하지 않아 적용이 중간에 멈추고, 옮기던 서버가 두 곳에서 수집됐다.
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr72l-'));
process.env.CONFIG_DIR = tmp; process.env.DATA_SOURCE = 'live'; process.env.AUTH_ENABLED = 'false'; delete process.env.CENTRAL_URL;
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });
const VAULT = await import(`${S}/security/secretVault.js`); VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const ROW = await import(`${S}/bmusage/onboard/rowIdentity.js`);
const RUN = await import(`${S}/bmusage/onboard/onboardRun.js`); const EA = await import(`${S}/bmusage/onboard/edgeApply.js`); const ED = await import(`${S}/bmusage/onboard/edgeDeploy.js`);
const KS = await import(`${S}/bmusage/onboard/keyStore.js`); const HOLD = await import(`${S}/bmusage/onboard/moveHold.js`);
const BM = await import(`${S}/bmstor/registry.js`); const IDR = await import(`${S}/idrac/registry.js`);
const D = await RUN.defaultOnboardDeps();

/* ── 순수 — 어느 서버인가 ── */
const I = (name, vc, host, tag = '', id = tag || name) => ({ id, name, vcenterId: vc, host, serviceTag: tag }); const O = (name, vc, host, port = 22) => ({ id: `o-${name}-${vc}-${port}`, name, vcenterId: vc, host, port });
const rid = (idr, osr, o = {}) => ROW.makeRowIdentity({ idr, osr, idracKeyOf: (h) => String(h).toLowerCase(), hostKeyOf: (h) => String(h).toLowerCase(), ...o });
/** 한 행의 답을 짧게: 고칠 iDRAC · OS 등록의 id(그 행이 적은 쪽만 — 적지 않은 쪽은 이름으로 찾은 참고값이다) 와 함께 맞은 다른 등록. */
const ask = (R, q) => { const w = R.of({ tag: '', ik: '', oh: '', port: null, ...q }); return { i: (q.ik || q.tag) && w.exIdr ? w.exIdr.id : '', o: q.oh && w.exOs ? w.exOs.id : '', others: w.others.map((x) => x.e.id), box: w.box.map((x) => x.e.id), many: w.many, hidden: w.hidden }; };
const A = (i = '', o = '', more = {}) => ({ i, o, others: [], box: [], many: '', hidden: false, ...more });

test('R72L-1 · 2 이름 · 주소는 법인 안에서만 뜻이 있다 — 다른 법인의 같은 이름은 태그나 주소가 함께 맞을 때만 그 서버다 · 등록 순서로 갈리지 않는다', () => {
  const idr = [I('db01', 'C', '1.1', 'T1'), I('db01', 'F', '9.1', 'T2')]; const osr = [O('db01', 'C', '1.2'), O('db01', 'F', '9.2')];
  for (const flip of [false, true]) {
    const R = rid(flip ? [...idr].reverse() : idr, flip ? [...osr].reverse() : osr);
    assert.deepEqual(ask(R, { name: 'db01', vc: 'C', ik: '1.9' }), A('T1'), `주소를 바꾸는 행 — 자기 법인 것(${flip})`); assert.deepEqual(ask(R, { name: 'DB01', vc: 'F', oh: '9.7' }), A('', 'o-db01-F-22'));
    assert.deepEqual(ask(R, { name: 'db01', vc: 'E', ik: '5.1', oh: '5.2' }), A(), `셋째 법인의 같은 이름은 처음 보는 서버(${flip})`);
    assert.deepEqual(ask(R, { name: 'db01', vc: 'E', tag: 'T2' }), A('T2'), '태그가 맞으면 법인을 옮기는 행');
  }
  const one = rid([I('m1', 'C', '1.1', 'T1')], [O('m1', 'C', '1.2'), O('m2', 'C', '1.3', 2200)]);
  assert.deepEqual([ask(one, { name: 'm1', vc: 'F', ik: '1.1', oh: '1.2' }), ask(one, { name: 'm1', vc: 'F', oh: '1.2' }), ask(one, { name: 'm2', vc: 'F', oh: '1.3', port: 2222 }), ask(one, { name: 'm1', vc: 'F', ik: '1.5', oh: '1.5' })],
    [A('T1', 'o-m1-C-22'), A('', 'o-m1-C-22'), A('', 'o-m2-C-2200'), A()], '이름과 주소가 함께 맞으면 옮기는 행(짝도 · 포트는 바꿀 수 있다) · 이름뿐이면 다른 서버');
  assert.deepEqual(ask(one, { name: 'm1', vc: 'F', tag: 'T9', ik: '1.1', oh: '1.2' }), A(), '태그가 다르면 이름 · 주소가 같아도 다른 법인의 다른 서버');
  const both = rid([I('m1', 'C', '1.1', '', 'x1')], [O('m1', 'C', '1.2')], { inFile: (n, vc) => n === 'm1' && vc === 'C' }); assert.deepEqual(ask(both, { name: 'm1', vc: 'F', ik: '1.1', oh: '1.2' }), A(), '그 법인의 그 이름이 이 파일에도 있으면 두 서버다');
  // 미귀속은 같은 법인으로 본다(법인을 처음 정하는 행) · 자기 법인 것이 있으면 그쪽 · 엣지는 한 네트워크라 법인을 가리지 않는다
  assert.deepEqual([ask(rid([I('u', '', '1.1')], []), { name: 'u', vc: 'C', ik: '1.9' }), ask(rid([I('u', '', '1.1', '', 'n'), I('u', 'C', '1.4', '', 'c')], []), { name: 'u', vc: 'C', ik: '1.9' }), ask(rid(idr.slice(0, 1), [], { isEdge: true }), { name: 'db01', vc: 'F', ik: '7.7' })], [A('u'), A('c'), A('T1')]);
});

test('R72L-3 근거의 세기 — 태그 › 이름 › 주소 · 약한 이름(새 장비가 이어받은 꼴)은 태그가 가리키는 행에 진다 · 등록 하나는 한 행만', () => {
  const R = rid([I('db01', 'C', '1.1', 'T1')], [O('db01', 'C', '1.2')]);
  const rename = R.of({ name: 'db01-old', vc: 'C', tag: 'T1', ik: '1.1', oh: '1.2', port: null }); const heir = R.of({ name: 'db01', vc: 'C', tag: 'T3', ik: '1.3', oh: '1.4', port: null });
  assert.deepEqual([rename.sIdr, rename.sOs, heir.sIdr, heir.sOs], [ROW.TAG, ROW.TAG, ROW.WEAK, ROW.WEAK]);
  for (const order of [[1, 2], [2, 1]]) { const Q = rid([I('db01', 'C', '1.1', 'T1')], [O('db01', 'C', '1.2')]); const rows = { 1: { name: 'db01-old', vc: 'C', tag: 'T1', ik: '1.1', oh: '1.2' }, 2: { name: 'db01', vc: 'C', tag: 'T3', ik: '1.3', oh: '1.4' } };
    for (const l of order) Q.claim(l, Q.of({ port: null, ...rows[l] }), rows[l]); const w = Q.of({ port: null, ...rows[2] }); assert.deepEqual([Q.takenBy('idrac', w.exIdr, 2), Q.takenBy('os', w.exOs, 2), Q.takenBy('idrac', w.exIdr, 1)], [1, 1, 0], `${order}`); }
  assert.deepEqual(ask(R, { name: 'db01', vc: 'C', tag: 'T3', ik: '1.1' }), A('T1'), '메인보드 교체(주소 · 이름 그대로 · 태그만 바뀜)는 그 서버');
  assert.deepEqual(ask(R, { name: 'zz', vc: 'C', tag: 'T3', ik: '1.1' }), A('', '', { box: ['T1'] }), '주소만 같고 이름 · 태그가 다르면 그 주소에 앞서 있던 다른 장비');
  assert.deepEqual(ask(R, { name: 'zz', vc: 'C', ik: '1.1', oh: '1.2' }), A('T1', 'o-db01-C-22'), '태그를 적지 않고 주소가 그대로면 이름을 바꾸는 행');
  assert.deepEqual(ask(R, { name: 'zz', vc: 'C', tag: 'T3', ik: '1.3', oh: '1.2' }), A('', '', { box: ['o-db01-C-22'] }), 'OS 주소만 이어받은 다른 서버');
  // 법인을 읽지 못한 행도 그 이름의 등록을 다른 행에 넘기지 않는다(이름의 세기로) · 태그가 가리키는 행에는 진다
  const N = rid([I('a', 'C', '1.1', 'T1')], [O('a', 'C', '1.2')]); N.claimName(5, 'A', { ik: 'x', oh: '' }); const e = N.of({ name: 'q', vc: 'C', tag: '', ik: '1.1', oh: '', port: null }); N.claim(6, e, { ik: '1.1' }); assert.equal(N.takenBy('idrac', e.exIdr, 6), 5);
  assert.equal(N.takenBy('os', N.osAt('1.2:22')[0], 6), 0, '적지 않은 쪽은 잡지 않는다'); const g = N.of({ name: 'q', vc: 'C', tag: 'T1', ik: '1.1', oh: '', port: null }); N.claim(7, g, { ik: '1.1' }); assert.equal(N.takenBy('idrac', g.exIdr, 7), 0);
});

test('R72L 짝이 엣지에 있는 OS 등록 — 태그(없으면 iDRAC 주소)가 같으면 이 서버, 다르면 다른 서버', () => {
  const R = (tag, vc = 'C') => rid([], [O('q1', 'C', '1.2')], { elsewhere: [{ name: 'Q1', vcenterId: vc, host: '1.1', serviceTag: tag }] }); const q = { name: 'q2', vc: 'C', oh: '1.2' };
  assert.deepEqual([ask(R('T1'), { ...q, tag: 'T1', ik: '1.9' }), ask(R('T1'), { ...q, tag: 'T2', ik: '1.1' }), ask(R(''), { ...q, tag: 'T2', ik: '1.1' }), ask(R(''), { ...q, ik: '1.9' }), ask(R('T1'), q), ask(R('T1', 'F'), { ...q, tag: 'T2', ik: '1.9' })],
    [A('', 'o-q1-C-22'), A('', '', { box: ['o-q1-C-22'] }), A('', 'o-q1-C-22'), A('', '', { box: ['o-q1-C-22'] }), A('', 'o-q1-C-22'), A('', 'o-q1-C-22')]);
});

test('R72L 가려내지 못하면 고르지 않는다 — 한 법인에 같은 이름 둘 · 화이트박스 태그 · 볼 수 없는 등록은 숨김 표시만 · 읽을 수 없는 포트는 그대로', () => {
  const two = rid([I('w', 'C', '1.1', '', 'a'), I('w', 'C', '1.2', '', 'b')], [O('w', 'C', '2.1'), O('w', 'C', '2.2')]);
  assert.deepEqual([ask(two, { name: 'w', vc: 'C', ik: '1.9' }), ask(two, { name: 'w', vc: 'C', ik: '1.2' }), ask(two, { name: 'w', vc: 'C', oh: '2.9' }), ask(two, { name: 'w', vc: 'C', oh: '2.2' })], [A('', '', { many: 'idrac' }), A('b'), A('', '', { many: 'os' }), A('', 'o-w-C-22')]);
  const box = rid([I('p1', 'C', '1.1', 'SAME', 'x1'), I('p2', 'C', '1.2', 'SAME', 'x2')], []); assert.deepEqual([ask(box, { name: 'p2', vc: 'C', tag: 'SAME', ik: '1.9' }), ask(box, { name: 'p3', vc: 'C', tag: 'SAME', ik: '1.9' })], [A('x2'), A()], '여럿이 같은 태그면 태그는 근거가 아니다');
  const old = rid([I('n', 'C', '1.1', '', 'T7')], []); assert.deepEqual([ask(old, { name: 'nn', vc: 'C', tag: 'T7', ik: '1.9' }), ask(old, { name: 'nn', vc: 'C', tag: 'T7', oh: '3.1' })], [A('T7'), A()], 'id 가 태그인 옛 등록은 iDRAC 을 적은 행만');
  const hid = rid([I('h', 'C', '1.1', 'T1')], [O('h', 'C', '1.2'), O('s', 'C', '1.5', 2200)], { hiddenEntry: (e) => e.name === 'h' }); assert.deepEqual([ask(hid, { name: 'h', vc: 'C', ik: '1.9' }), ask(hid, { name: 'z', vc: 'C', ik: '4.4' })], [A('', '', { hidden: true }), A()]);
  assert.deepEqual([hid.of({ name: 's', vc: 'C', tag: '', ik: '', oh: '1.5', port: null }).osPort, Number.isNaN(hid.of({ name: 's', vc: 'C', tag: '', ik: '', oh: '1.5', port: NaN }).osPort), hid.of({ name: 's', vc: 'C', tag: '', ik: '', oh: '7.7', port: null }).osPort], [2200, true, 22]);
  assert.deepEqual([...ROW.waitCycles(new Map([[1, 2], [2, 3], [3, 2], [4, 1], [5, 6]]))].sort(), [2, 3], '고리 안의 행만'); assert.equal(ROW.waitCycles(new Map([[1, 2], [2, 3]])).size, 0);
});

test('R72L 법인 · 짝 · 세기의 모서리 — 엣지는 주소도 법인을 가리지 않는다 · 미귀속은 어느 쪽이든 같은 법인 · 자기 법인의 OS 등록이 옮겨 오는 짝보다 먼저 · 겹치지 않는 볼 수 없는 짝은 막지 않는다', () => {
  assert.deepEqual([ask(rid([I('a', 'C', '1.1', 'T1')], [], { isEdge: true }), { name: 'b', vc: 'F', ik: '1.1' }), ask(rid([I('u', '', '1.1')], []), { name: 'v', vc: 'C', ik: '1.1' }), ask(rid([I('u', 'C', '1.1')], []), { name: 'v', vc: '', ik: '1.1' })], [A('T1'), A('u'), A('u')]);
  const mv = rid([I('m1', 'C', '1.1', 'T1')], [O('m1', 'C', '1.2'), O('m1', 'F', '3.2')]); assert.deepEqual([ask(mv, { name: 'm1', vc: 'F', ik: '1.1', oh: '3.2' }), ask(rid([I('m1', 'C', '1.1', 'T1')], [O('m1', 'C', '1.2')]), { name: 'm1', vc: 'F', ik: '1.9', oh: '1.2' })], [A('', 'o-m1-F-22'), A('T1', 'o-m1-C-22')], '이 법인에 그 이름 · OS 주소의 서버가 따로 있으면, 다른 법인에 두 쪽 다 등록된 서버는 이름과 사설 주소만 같은 다른 서버다(77회차 — 예전에는 엇갈린다고 거부) · iDRAC 주소까지 바꾸며 옮기는 행도 그 서버의 짝을 찾는다');
  assert.deepEqual(ask(rid([I('h', '', '1.1')], [O('h', 'C', '1.2')], { hiddenEntry: (e) => !e.vcenterId }), { name: 'z', vc: 'C', oh: '1.2' }), A('', 'o-h-C-22'));
  // 같은 이름이 둘이어도 적은 주소가 짝을 가려내고, 그 짝은 태그만큼 세다
  const w = rid([I('w', 'C', '1.1', 'TA1'), I('w', 'C', '1.2', 'TB1')], [O('w', 'C', '2.1', 22), O('w', 'C', '2.2', 2200)]).of({ name: 'w2', vc: 'C', tag: 'TA1', ik: '1.1', oh: '2.1', port: null }); assert.deepEqual([w.exIdr.id, w.exOs.id, w.sOs], ['TA1', 'o-w-C-22', ROW.TAG]);
  // 세기가 같으면 앞 행 · 적지 않은 쪽은 잡지 않는다
  const R = rid([I('a', 'C', '1.1', 'T1')], [O('a', 'C', '1.2')]); const q = { name: 'a', vc: 'C', tag: '', ik: '1.1', oh: '', port: null }; const x = R.of(q); R.claim(1, x, q); R.claim(2, x, q);
  assert.ok(x.exOs); assert.deepEqual([R.takenBy('idrac', x.exIdr, 2), R.takenBy('idrac', x.exIdr, 1), R.takenBy('os', x.exOs, 2)], [1, 0, 0]);
});

/* ── 분석 → 적용 ── */
const acct = (name, kind, password, corp = '') => { const r = KS.saveAccount({ name, kind, corp, username: `u-${name}`, password }, { by: 't' }); assert.equal(r.ok, true, JSON.stringify(r)); return r.account.id; };
acct('ci', 'idrac', 'COMMON-I'); acct('co', 'os', 'COMMON-O');
const CORPS = [{ id: 'vcC', name: 'KR-CENTRAL' }, { id: 'vcD', name: 'DE' }, { id: 'vcE', name: 'KR-EDGE' }, { id: 'vcP', name: 'PL-EDGE' }]; const HDR = 'name,corp,idrac_host,idrac_cred,service_tag,os_host,os_port,os_cred,os_key,collect_via,mounts,note'.split(',');
/** 행 하나 — 번호로 주소를 만든다(i = iDRAC · o = OS). */
const row = (name, corp, tag, i, o, via = 'central', more = {}) => ({ name, corp, service_tag: tag, ...(i ? { idrac_host: `10.1.1.${i}`, idrac_cred: 'ci' } : {}), ...(o ? { os_host: `10.1.2.${o}`, os_cred: 'co' } : {}), collect_via: via, ...more });
async function csv(rows, { owner = true, dry = false, tweak = () => {}, ...o } = {}) {
  const { ctx, unread } = RUN.buildOnboardCtx({ D, corps: CORPS, isEdge: false, myCorps: [], canView: () => true, canWrite: () => true, fullScope: true, ownerTier: owner, rttOf: () => ({ rttMs: 10, fresh: true }), edgeOf: (vc) => (vc === 'vcE' ? { agent: 'edge-a', online: true } : vc === 'vcP' ? { agent: 'edge-b', online: true } : null), ...o });
  assert.deepEqual(unread, []); tweak(ctx); const a = await RUN.analyzeUpload(Buffer.from([HDR.join(','), ...rows.map((r) => HDR.map((k) => r[k] ?? '').join(','))].join('\r\n')), { ctx }); assert.equal(a.ok, true, a.reason);
  if (!dry) { const r = RUN.applyOnboard(a.rows, { D, by: 't' }); assert.equal(r.ok, true, JSON.stringify(r)); a.rows.applied = r.applied; }
  return a.rows;
}
const acts = (rows) => rows.map((r) => r.code || r.action); const codes = (r) => r.warnings.map((w) => w.code); const textOf = (r, code) => r.warnings.find((w) => w.code === code)?.text || '';
const show = () => ({ i: IDR.loadRegistry().map((e) => `${e.id}:${e.name}/${e.vcenterId}/${e.host.replace('https://10.1.1.', '')}`).sort(), o: BM.listBmServersRaw().map((e) => `${e.name}/${e.vcenterId}/${e.host.replace('10.1.2.', '')}`).sort() });
const dep = (agent) => ED.edgeRowsFor(agent).map((r) => `${r.name}/${r.corp}/${r.serviceTag || ''}`).sort();
const FILES = ['bm-onboard-edge.json', 'bm-onboard-hold.json', 'bm-onboard-applied.json'];
const wipe = () => { for (const x of BM.listBmServersRaw()) BM.removeBmServer(x.id); IDR.removeServersBatch(IDR.loadRegistry().map((x) => x.id)); for (const f of FILES) fs.rmSync(path.join(tmp, f), { force: true }); HOLD._resetMoveHoldForTest(); ED._resetEdgeDeployForTest?.(); };

test('R72L-1 다른 법인의 이름만 같은 서버 — 중앙이면 새로 등록하고 말한다 · 앞 법인의 등록은 그대로 · 범위 계정에는 그 법인을 말하지 않는다 · 옮기는 행은 말하고 옮긴다', async () => {
  await csv([row('db01', 'KR-CENTRAL', 'T1', 1, 1)]);
  let [r] = await csv([row('db01', 'DE', 'T2', 2, 2)]); assert.equal(r.action, 'new'); assert.match(textOf(r, 'name-other-corp'), /다른 서버로 보고 그 등록은 바꾸지 않습니다.*KR-CENTRAL$/);
  assert.deepEqual(show(), { i: ['T1:db01/vcC/1', 'T2:db01/vcD/2'], o: ['db01/vcC/1', 'db01/vcD/2'] });
  [r] = await csv([row('db01', 'DE', 'T2', 5, 2)]); assert.deepEqual([r.action, codes(r).includes('name-other-corp')], ['update', false], '자기 법인의 갱신에는 다시 말하지 않는다'); assert.deepEqual(show().i, ['T1:db01/vcC/1', 'T2:db01/vcD/5']);
  await csv([row('sv1', 'KR-CENTRAL', '', 0, 7)]); const de = { fullScope: false, canView: (v) => v === 'vcD', canWrite: (v) => v === 'vcD' }; [r] = await csv([row('sv1', 'DE', '', 0, 8)], { ...de, dry: true }); assert.deepEqual([r.action, r.plan.hidden, JSON.stringify(r.warnings).includes('KR-CENTRAL')], ['new', false, false]);
  // 법인을 옮긴다: 태그가 맞으면(주소가 달라도) · 태그가 없으면 이름과 주소가 함께 맞을 때 — 둘 다 말한다. 같은 파일에 그 법인의 그 이름이 따로 있으면 두 서버다
  [r] = await csv([row('db01', 'KR-EDGE', 'T1', 9, 9)]); assert.deepEqual([r.action, r.changes.includes('corp')], ['update', true]); assert.match(textOf(r, 'corp-moves'), /KR-CENTRAL$/);
  [r] = await csv([row('sv1', 'DE', '', 0, 7)], { dry: true }); assert.deepEqual([r.action, codes(r).includes('corp-moves')], ['update', true]);
  const two = await csv([row('sv1', 'KR-CENTRAL', '', 0, 7), row('sv1', 'DE', '', 0, 7)]); assert.deepEqual(acts(two), ['unchanged', 'new']); assert.deepEqual(codes(two[1]).filter((c) => /corp/.test(c)), ['addr-other-corp', 'name-other-corp']); assert.deepEqual(show().o, ['db01/vcD/2', 'db01/vcE/9', 'sv1/vcC/7', 'sv1/vcD/7']); wipe();
});

test('R72L-1 엣지 배포 — 이름이 같은 다른 법인의 서버는 거부한다(배포 목록 · 보관은 이름으로 구분) · 앞 법인의 배포는 남는다 · 같은 서버(태그)를 옮기는 행은 옮긴다', async () => {
  await csv([row('db01', 'KR-EDGE', 'T1', 1, 1, 'edge')]); let [r] = await csv([row('db01', 'PL-EDGE', 'T2', 2, 2, 'edge')]);
  assert.deepEqual([r.code, dep('edge-a'), dep('edge-b')], ['edge-name-taken', ['db01/vcE/T1'], []]); assert.match(r.reason, /name 을 다르게 적으세요.*\(KR-EDGE\)$/);
  [r] = await csv([row('db01', 'KR-CENTRAL', 'T3', 3, 3)]); assert.equal(r.action, 'new', '중앙이 직접 수집하면 이름이 겹쳐도 된다'); assert.deepEqual([dep('edge-a'), show().i], [['db01/vcE/T1'], ['T3:db01/vcC/3']]);
  // 범위 계정: 볼 수 없는 법인의 배포 행과 이름이 겹치면 말하지 않고 막는다
  const pl = { fullScope: false, canView: (v) => v === 'vcP', canWrite: (v) => v === 'vcP' }; [r] = await csv([row('db01', 'PL-EDGE', 'T2', 2, 2, 'edge')], { ...pl, dry: true }); assert.deepEqual([r.action, r.plan.hidden, JSON.stringify(r).includes('KR-EDGE')], ['new', true, false]);
  [r] = await csv([row('db01', 'PL-EDGE', 'T1', 1, 1, 'edge')]); assert.deepEqual([r.action, dep('edge-a'), dep('edge-b')], ['update', [], ['db01/vcP/T1']], '태그가 같으면 그 서버');
  // 한 파일의 두 법인에 같은 이름: 중앙이면 둘 다 · 둘 다 엣지면 뒤 행을 거부 · 거부된 앞 행은 이름을 잡지 않는다
  wipe(); assert.deepEqual(acts(await csv([row('web', 'KR-CENTRAL', 'W1', 11, 11), row('web', 'DE', 'W2', 12, 12)])), ['new', 'new']);
  const e2 = await csv([row('app', 'KR-EDGE', 'P1', 21, 21, 'edge'), row('app', 'PL-EDGE', 'P2', 22, 22, 'edge')]); assert.deepEqual(acts(e2), ['new', 'dup-name']); assert.match(e2[1].reason, /\(2행 — 엣지로 배포하는 서버는 법인이 달라도/);
  const e3 = await csv([row('app2', 'KR-EDGE', 'W1', 31, 31, 'edge'), row('app2', 'PL-EDGE', 'P4', 32, 32, 'edge')], { edgeOf: (vc) => (vc === 'vcP' ? { agent: 'edge-b', online: true } : null) }); assert.deepEqual(acts(e3), ['no-edge', 'new']);
  // 엣지로 옮기는 중(보관)인 이름도 같다 · 중앙 행에는 상관없다
  wipe(); await csv([row('mv', 'KR-EDGE', 'M1', 41, 41)]); await csv([row('mv', 'KR-EDGE', 'M1', 41, 41, 'edge')]); assert.equal(HOLD.heldEntries('os').length, 1); ED.applyEdgeChanges({ removes: [{ agent: 'edge-a', name: 'mv' }] }, { by: 't' });
  [r] = await csv([row('mv', 'PL-EDGE', 'M2', 42, 42, 'edge')], { dry: true }); assert.equal(r.code, 'edge-name-taken'); assert.match(r.reason, /이동을 취소하는 중/); assert.equal((await csv([row('mv', 'DE', 'M2', 42, 42)], { dry: true }))[0].action, 'new'); wipe();
});

test('R72L-3 · 4 이름 · 주소를 물려주는 한 파일 — 태그가 가리키는 서버가 자기 항목을 지킨다 · 이어받는 행은 "그 행을 반영한 뒤 다시" · 두 번째에 끝난다 · 맞바꾸는 파일은 까닭을 말한다', async () => {
  for (const order of [0, 1]) {
    await csv([row('db01', 'KR-CENTRAL', 'T1', 1, 1)]); assert.equal(IDR.updateServer('T1', { password: 'OWN-T1' }).ok, true);
    const file = [row('db01-old', 'KR-CENTRAL', 'T1', 1, 1), row('db01', 'KR-CENTRAL', 'T3', 3, 3)]; if (order) file.reverse(); const heir = order ? 0 : 1;
    let r = await csv(file); assert.equal(r[heir].code, 'existing-conflict'); assert.match(r[heir].reason, new RegExp(`\\(${order ? 3 : 2}행이 고치는 항목 — 그 행을 반영한 뒤 이 행을 다시 올리세요\\)$`)); assert.equal(/먼저 지우/.test(r[heir].reason), false); assert.deepEqual(show(), { i: ['T1:db01-old/vcC/1'], o: ['db01-old/vcC/1'] });
    r = await csv(file); assert.deepEqual([r[heir].action, r[1 - heir].action], ['new', 'unchanged']); assert.deepEqual(show(), { i: ['T1:db01-old/vcC/1', 'T3:db01/vcC/3'], o: ['db01-old/vcC/1', 'db01/vcC/3'] }); assert.equal(IDR.loadRegistry().find((x) => x.id === 'T1').password, 'OWN-T1', '앞 장비의 비밀번호는 앞 장비에');
    wipe();
  }
  for (const part of ['i', 'o']) {   // iDRAC · OS 주소 이어받기(R72L-4)
    await csv([row('old1', 'KR-CENTRAL', 'T1', 1, 1)]); const file = [part === 'i' ? row('old1', 'KR-CENTRAL', 'T1', 9, 1) : row('old1', 'KR-CENTRAL', 'T1', 1, 9), part === 'i' ? row('new1', 'KR-CENTRAL', 'T3', 1, 3) : row('new1', 'KR-CENTRAL', 'T3', 3, 1)];
    let r = await csv(file); assert.match(r[1].reason, /\(2행이 고치는 항목 — 그 행을 반영한 뒤/, part); r = await csv(file); assert.deepEqual(acts(r), ['unchanged', 'new'], part); assert.equal(show().i.length + show().o.length, 4); wipe();
  }
  await csv([row('x1', 'KR-CENTRAL', 'T1', 1, 1), row('x2', 'KR-CENTRAL', 'T2', 2, 2)]); const swap = await csv([row('x2', 'KR-CENTRAL', 'T1', 1, 1), row('x1', 'KR-CENTRAL', 'T2', 2, 2)]); assert.deepEqual(acts(swap), ['existing-conflict', 'existing-conflict']); assert.match(swap[0].reason, /3행과 이름이나 주소를 서로 맞바꿉니다 — 한쪽을 임시 이름/);
  // 비켜 줄 행이 없으면 예전대로 사람이 정한다
  const [alone] = await csv([row('new9', 'KR-CENTRAL', 'T9', 1, 9)]); assert.match(alone.reason, /앞 서버의 등록을 먼저 지우세요/); wipe();
});

test('R72L 배포 행 — 다른 법인의 이름만 같은 행은 그 배포 행의 칸을 잇지 않는다 · 태그가 있으면 태그로(주소가 같아도 다른 서버 · 달라도 같은 서버) · 짝으로만 이은 OS 등록을 다른 행이 고치면 까닭을 말한다', async () => {
  await csv([row('db01', 'KR-EDGE', 'T1', 1, 1, 'edge')]); let [r] = await csv([row('db01', 'DE', 'T2', 2, 0)]); assert.equal(r.action, 'new'); assert.deepEqual(show(), { i: ['T2:db01/vcD/2'], o: [] }, '앞 법인의 OS 주소를 물려받지 않는다'); assert.deepEqual(dep('edge-a'), ['db01/vcE/T1']);
  [r] = await csv([row('db01', 'KR-CENTRAL', 'T9', 1, 1)], { dry: true }); assert.deepEqual([r.action, codes(r).includes('name-other-corp')], ['new', true], '주소가 같아도 태그가 다르다');
  [r] = await csv([row('db01', 'KR-CENTRAL', 'T1', 9, 9)], { dry: true }); assert.equal(r.code, 'edge-to-central', '태그가 같으면 주소가 달라도 그 배포 행의 서버다(배포에서 먼저 뺀다)');
  // 태그 없이 두 법인이 같은 사설 주소를 쓰고, 두 행이 한 파일에 있으면 두 서버다
  wipe(); const both = [row('sv', 'KR-EDGE', '', 1, 1, 'edge'), row('sv', 'KR-CENTRAL', '', 1, 1)]; await csv(both.slice(0, 1)); assert.deepEqual([acts(await csv(both)), dep('edge-a'), show().o], [['unchanged', 'new'], ['sv/vcE/'], ['sv/vcC/1']]);
  // 한 서버의 iDRAC(주소만 — 이름을 바꾸는 행)과 OS(옛 이름의 행)를 두 행이 따로 고친다
  wipe(); await csv([row('a', 'KR-CENTRAL', '', 1, 1)]); const split = await csv([row('a2', 'KR-CENTRAL', '', 1, 9), row('a', 'KR-CENTRAL', '', 0, 1)], { dry: true }); assert.deepEqual(acts(split), ['existing-conflict', 'unchanged']); assert.match(split[0].reason, /\(3행이 같은 서버 ‘a’ 의 OS 등록을 고칩니다 — 같은 서버면 한 행에 적고/); wipe();
});

test('R72L-3 엣지 — 새 장비가 이름을 이어받아도 앞 장비의 항목은 새 이름으로 남는다(엣지에서 고친 비밀번호 유지) · 배포에서 빼면 지운다', async () => {
  const er = (name, tag, n) => ({ name, corp: 'vcE', serviceTag: tag, idracHost: `https://10.1.1.${n}`, idracCred: 'ci', osHost: `10.1.2.${n}`, osPort: 22, osCred: 'co', osKey: 'password', mounts: ['/'], enabled: true, bindOk: true, cls: '' });
  const put = (ups, rms = []) => assert.equal(ED.applyEdgeChanges({ upserts: ups.map((r) => ({ agent: 'e', row: r })), removes: rms.map((name) => ({ agent: 'e', name })) }, { by: 'x' }).ok, true);
  const pull = async () => { ED.settlePending('e', EA.readAppliedState().state.sig); const d = ED.deployFor('e', { verified: true }); const r = await EA.applyEdgeDeployment(d.rows, { sig: d.sig, corps: [{ id: 'vcE', name: 'KR-EDGE' }], myCorps: ['vcE'], pending: d.pending, D, currentTargets: () => ({ targets: [], skipped: [] }) }); assert.deepEqual([r.ok, r.rejected], [true, 0], JSON.stringify(r)); };
  put([er('s1', 'T1', 1)]); await pull(); assert.equal(IDR.updateServer('T1', { password: 'OWN-E' }).ok, true);
  put([er('s1-old', 'T1', 1), er('s1', 'T3', 3)]); await pull(); await pull();
  assert.deepEqual(show(), { i: ['T1:s1-old/vcE/1', 'T3:s1/vcE/3'], o: ['s1-old/vcE/1', 's1/vcE/3'] }); assert.equal(IDR.loadRegistry().find((x) => x.id === 'T1').password, 'OWN-E');
  put([], ['s1-old', 's1']); await pull(); assert.deepEqual(show(), { i: [], o: [] });
  // OS 만 있는 서버: 배포에서 빠진 서버의 주소를 태그가 다른 새 서버가 이어받으면 새 항목이다(앞 서버의 id = 사용량 이력을 잇지 않는다)
  const only = (name, tag) => ({ ...er(name, tag, 7), idracHost: '', idracCred: '' }); put([only('p1', 'P1')]); await pull(); const was = BM.listBmServersRaw()[0].id; put([only('p2', 'P2')], ['p1']); await pull(); await pull(); const [now] = BM.listBmServersRaw(); assert.deepEqual([show().o, now.id === was], [['p2/vcE/7'], false]); wipe();
});

test('R72L-5 · 6 따로 바꾼 iDRAC 비밀번호가 새 주소로 가지 않으면 말한다 · 엣지로 옮기는 파일은 두 번 올려도 같다(보관의 옛 주소와 견주지 않는다)', async () => {
  await csv([row('s1', 'KR-CENTRAL', 'T1', 1, 0)]); assert.equal(IDR.updateServer('T1', { password: 'OWN-S1' }).ok, true); let [r] = await csv([row('s1', 'KR-CENTRAL', 'T1', 1, 0)]); assert.deepEqual([r.action, codes(r).includes('idrac-cred-own'), codes(r).includes('idrac-cred-own-moved')], ['unchanged', true, false]);
  [r] = await csv([row('s1', 'KR-CENTRAL', 'T1', 9, 0)]); assert.deepEqual(codes(r).filter((c) => /own/.test(c) && c !== 'needs-owner'), ['idrac-cred-own-moved']); assert.equal(IDR.loadRegistry()[0].password, 'COMMON-I'); [r] = await csv([row('s1', 'KR-CENTRAL', 'T1', 8, 0)], { dry: true }); assert.equal(codes(r).includes('idrac-cred-own-moved'), false, '사본 그대로면 말하지 않는다'); wipe();
  await csv([row('r1', 'KR-EDGE', 'R1', 1, 1), row('s2', 'KR-EDGE', 'S2', 2, 2)]); const move = [row('r1', 'KR-EDGE', 'R1', 6, 6, 'edge'), row('s2', 'KR-EDGE', 'S2', 2, 1, 'edge')]; const first = await csv(move);
  assert.deepEqual(acts(first), ['update', 'existing-conflict']); assert.match(first[1].reason, /2행이 고치는 항목/); assert.deepEqual([HOLD.heldEntries('os').length, acts(await csv(move)), acts(await csv(move))], [1, ['unchanged', 'update'], ['unchanged', 'unchanged']], '두 번째에 끝난다 — 보관의 옛 주소(r1 의 .1)와 견주지 않는다'); assert.equal(HOLD.heldEntries('os').length, 2);
  wipe(); await csv([row('r1', 'KR-CENTRAL', 'R1', 1, 1), row('s2', 'KR-CENTRAL', 'S2', 2, 2)]); assert.deepEqual([acts(await csv(move)), acts(await csv(move))], [['update', 'update'], ['unchanged', 'unchanged']], '법인을 옮기며 엣지로 — 한 번에 끝나고 두 번째도 같다');
  // 배포 행이 그 쪽을 담지 않으면 보관이 지금 사실이다 — 그 주소를 쓰는 다른 서버는 거부한다
  wipe(); await csv([row('q1', 'KR-EDGE', 'Q1', 1, 1)]); await csv([row('q1', 'KR-EDGE', 'Q1', 1, 0, 'edge')]); [r] = await csv([row('q2', 'KR-EDGE', 'Q2', 2, 1, 'edge')], { dry: true }); assert.deepEqual([HOLD.heldEntries('os').length, HOLD.heldEntries('idrac').length, show().o, r.code], [0, 1, ['q1/vcE/1'], 'existing-conflict'], 'iDRAC 만 엣지로 옮긴 서버의 OS 등록은 그 서버의 것이다'); assert.match(r.reason, /이름이 다른 서버가 iDRAC 과 함께/);
  assert.equal((await csv([row('q2', 'KR-EDGE', '', 0, 1)], { dry: true }))[0].action, 'update', 'iDRAC 도 태그도 적지 않은 행은 이름을 바꾸는 것으로 보고 말한다'); [r] = await csv([row('q1', 'KR-EDGE', 'Q1', 1, 1, 'edge')], { dry: true }); assert.equal(r.action, 'update'); wipe();
});

test('R72L-7 OS 등록 상한 — 분석이 넘는 행을 거부하고 나머지는 적용한다 · 분석 뒤 가득 찼으면 아무것도 쓰지 않는다 · 옮겨 나가는 서버의 자리는 센다', async () => {
  const cap = (n) => (ctx) => { assert.equal(ctx.osCap, BM.MAX_BM_SERVERS); ctx.osCap = n; };
  await csv([row('c1', 'KR-EDGE', 'C1', 1, 1)]); const r = await csv([row('c2', 'KR-CENTRAL', 'C2', 2, 2), row('c3', 'KR-CENTRAL', 'C3', 3, 3), row('c4', 'KR-CENTRAL', 'C4', 4, 0)], { tweak: cap(2) });
  assert.deepEqual(acts(r), ['new', 'os-full', 'new'], 'iDRAC 만 있는 서버는 상한과 상관없다'); assert.match(r[1].reason, /상한 2대/); assert.equal(r[1].plan, undefined); assert.deepEqual(show().o, ['c1/vcE/1', 'c2/vcC/2']);
  const mv = await csv([row('c1', 'KR-EDGE', 'C1', 1, 1, 'edge'), row('c3', 'KR-CENTRAL', 'C3', 3, 3)], { tweak: cap(2) }); assert.deepEqual(acts(mv), ['update', 'new'], '엣지로 나가는 만큼 빈다'); assert.deepEqual(show().o, ['c2/vcC/2', 'c3/vcC/3']);
  const up = await csv([row('c2', 'KR-CENTRAL', 'C2', 2, 2, 'central', { note: '메모' }), row('c3', 'KR-CENTRAL', 'C3', 3, 3)], { tweak: cap(2), dry: true }); assert.deepEqual(acts(up), ['update', 'unchanged'], '이미 있는 등록은 자리를 더 쓰지 않는다');
  wipe(); await csv([row('c2', 'KR-CENTRAL', 'C2', 2, 2)]); assert.deepEqual(acts(await csv([row('c2', 'KR-CENTRAL', 'C2', 2, 2, 'central', { note: '메모' }), row('c3', 'KR-CENTRAL', 'C3', 3, 3)], { tweak: cap(2) })), ['update', 'new']);
  // 이미 상한을 넘긴 등록부(상한이 컸던 판)도 늘리지 않는 적용은 한다
  const same = await csv([row('c2', 'KR-CENTRAL', 'C2', 2, 2, 'central', { note: '메모 2' })], { dry: true }); assert.equal(RUN.applyOnboard(same, { D: { ...D, BM: { ...BM, MAX_BM_SERVERS: 1 } }, by: 't' }).ok, true);
  // 분석과 적용 사이에 다른 사람이 채웠다: 등록 · 배포 · 보관 어디에도 쓰지 않는다
  wipe(); await csv([row('d1', 'KR-EDGE', 'D1', 1, 1)]); const late = await csv([row('d1', 'KR-EDGE', 'D1', 1, 1, 'edge'), ...[2, 3].map((n) => row(`d${n}`, 'KR-CENTRAL', `D${n}`, n, n))], { dry: true }); const before = JSON.stringify([show(), dep('edge-a')]);
  const small = { ...D, BM: { ...BM, MAX_BM_SERVERS: 1 } }; const no = RUN.applyOnboard(late, { D: small, by: 't' }); assert.deepEqual([no.ok, no.code, no.status], [false, 'os-full', 409]); assert.match(no.reason, /적용하면 2대가 되어 아무것도 바꾸지 않았습니다/); assert.equal(JSON.stringify([show(), dep('edge-a')]), before); assert.equal(HOLD.heldEntries('os').length, 0);
  assert.equal(RUN.applyOnboard(late, { D: { ...D, BM: { ...BM, MAX_BM_SERVERS: 2 } }, by: 't' }).ok, true); wipe();
});

test('R72M-3 옮기는 중인 서버와 이름이 같은 다른 법인 서버(태그 없음)를 새로 등록해도 — 이동을 취소하면 앞 서버의 iDRAC 항목과 비밀번호가 그대로 돌아온다', async () => {
  wipe();
  await csv([row('web', 'KR-EDGE', '', 1, 1)]); assert.equal(IDR.updateServer('web', { password: 'OWN-E' }).ok, true); await csv([row('web', 'KR-EDGE', '', 1, 1, 'edge')]);
  const passOf = () => IDR.loadRegistry().map((x) => [x.id, x.vcenterId, x.password]).sort();
  assert.deepEqual(acts(await csv([row('web', 'PL-EDGE', '', 2, 2)])), ['new']); assert.deepEqual(passOf(), [['web-2', 'vcP', 'COMMON-I']], '보관 항목의 id 를 새 서버가 가져가지 않는다(회차 · 사본 기록이 섞이지 않게)');
  assert.equal(ED.applyEdgeChanges({ removes: [{ agent: 'edge-a', name: 'web' }] }, { by: 't' }).ok, true);
  assert.deepEqual(acts(await csv([row('web', 'PL-EDGE', '', 2, 2, 'edge')])), ['edge-name-taken'], '이동을 취소하는 중 — 보관은 이름으로 찾는다');
  const r = HOLD.restoreHeld('web', { ED, BM, IDR }); assert.deepEqual([r.ok, r.os, r.idrac, r.skipped], [true, 1, 1, 0]); assert.deepEqual(passOf(), [['web', 'vcE', 'OWN-E'], ['web-2', 'vcP', 'COMMON-I']]); assert.equal(HOLD.heldEntries('idrac').length, 0);
});
