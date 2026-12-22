// 랙 실장도 — 2026-12-22 69회차: 메인이 커밋 전에 돌린 '서버 이동 상태 기계' 퍼즈(이동 · 취소 · 다른 엣지 · 거부 · 일부 칸 · 이름 바꿈을 무작위 순서로)가 찾은 것의 회귀.
//   R69M-1(메인 재현 · 7b단계부터): 온보딩 CSV 를 다시 올릴 때 빈칸의 뜻이 자리마다 달랐다 — 계정 · 메모 · 켬/끔은 '그대로' 인데 service_tag 는 지워지고(랙 실장도 연결이 끊긴다) mounts 는 '/' 로 바뀌었고,
//          엣지 배포 행은 통째로 바뀌어 적지 않은 쪽(iDRAC · OS)의 등록 · 태그 · 메모를 지우고 꺼 둔 서버를 켰다. 옮기는 중이면 엣지가 등록한 적 없는 쪽의 중앙 비밀번호까지 지웠다.
//          역할만 적은 행은 지금 용도를, 용도만 적은 행은 지금 역할을 지웠다. 고침: 빈칸 = 지금 값 그대로 · 보관은 엣지 행이 담은 쪽만 지우고 나머지는 되살린다.
//   R69M-2(메인 재현 · 7b단계부터): 배포 행은 이름으로만 대조해, 이름을 바꿔 다시 올리면 같은 서버(태그 · 주소)가 두 배포 행 — 두 엣지 — 에 있었다. 고침: 등록부처럼 태그 · 주소로도 본다(같은 법인 · 같은 엣지).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr69m-'));
process.env.CONFIG_DIR = tmp; process.env.DATA_SOURCE = 'live';
delete process.env.CENTRAL_URL;
const VAULT = await import(`${S}/security/secretVault.js`);
VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const RUN = await import(`${S}/bmusage/onboard/onboardRun.js`);
const A = await import(`${S}/bmusage/onboard/importAnalyze.js`);
const ED = await import(`${S}/bmusage/onboard/edgeDeploy.js`);
const HOLD = await import(`${S}/bmusage/onboard/moveHold.js`);
const BM = await import(`${S}/bmstor/registry.js`);
const IDR = await import(`${S}/idrac/registry.js`);
const FT = await import(`${S}/insights/fleetTags.js`);
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });

const CORPS = [{ id: 'vcE', name: 'KR-EDGE' }, { id: 'vcF', name: 'US-EDGE' }, { id: 'vcC', name: 'KR-CENTRAL' }];
const EDGE = { vcE: 'edge-a', vcF: 'edge-f' };
const HDR = 'name,corp,idrac_host,idrac_cred,service_tag,os_host,os_port,os_cred,os_key,collect_via,mounts,enabled,note,class,purposes,role';
async function analyze(lines, o = {}) {
  const D = await RUN.defaultOnboardDeps();
  const see = (vc) => !o.scope || o.scope.includes(vc);
  const ctx = RUN.buildOnboardCtx({ D, corps: CORPS, isEdge: false, myCorps: [], edgeOf: (vc) => (EDGE[vc] ? { agent: o.agent || EDGE[vc], online: true } : null), rttOf: () => null,
    canView: see, canWrite: see, fullScope: !o.scope, ownerTier: true, tagTarget: o.tagTarget || null }).ctx;
  const a = await RUN.analyzeUpload(Buffer.from(`${[HDR, ...lines].join('\r\n')}\r\n`, 'utf8'), { ctx });
  return { D, rows: a.rows };
}
async function up(lines, o) {
  const { D, rows } = await analyze(lines, o);
  const ap = RUN.applyOnboard(rows, { D, by: 'adm' });
  assert.equal(ap.ok, true, JSON.stringify(ap));
  return rows;
}
const codes = (r) => (r.warnings || []).map((w) => w.code);
const idr = (n) => IDR.loadRegistry().find((x) => x.name === n);
const osv = (n) => BM.listBmServersRaw().find((x) => x.name === n);
const row = (n) => ED.allEdgeRows().find((x) => x.name === n);
const held = (n) => HOLD.holdSummary().find((x) => x.name === n);
const seedIdr = (n, host, vc, more = {}) => assert.equal(IDR.importServers([{ id: `T-${n}`, name: n, host, username: 'root', password: `IDR-PW-${n}`, serviceTag: `T-${n}`, vcenterId: vc, ...more }], 'merge').ok, true);
const seedOs = (n, host, vc, more = {}) => assert.equal(BM.saveBmServer({ name: n, host, username: 'mon', password: `OS-PW-${n}`, mounts: ['/data', '/db'], vcenterId: vc, note: `메모-${n}`, ...more }).ok, true);
const settle = async (agent, rejected = 0) => { const D = await RUN.defaultOnboardDeps(); const sig = ED.sigOf(ED.edgeRowsFor(agent)); ED.settlePending(agent, sig); return HOLD.settleHold(agent, { appliedSig: sig, rejected }, D); };   // 라우트와 같은 차례(제거 대기를 먼저 푼다)

test('R69M-1 ① 중앙 행 — 빈 service_tag · mounts · 메모 · 켬/끔은 저장값 그대로(예전에는 태그를 지우고 mounts 를 / 로 바꿨다)', async () => {
  seedIdr('c1', 'https://10.71.1.1', 'vcC', { enabled: false }); seedOs('c1', '10.71.2.1', 'vcC', { enabled: false });
  const r = (await up(['c1,KR-CENTRAL,https://10.71.1.1,,,10.71.2.1,,,,central,,,새 메모,,,']))[0];
  assert.equal(r.action, 'update'); assert.equal(codes(r).includes('mounts-default'), false);
  assert.equal(idr('c1').serviceTag, 'T-c1', '서비스 태그가 남는다'); assert.equal(idr('c1').enabled, false); assert.equal(idr('c1').password, 'IDR-PW-c1');
  assert.deepEqual(osv('c1').mounts, ['/data', '/db']); assert.equal(osv('c1').note, '새 메모'); assert.equal(osv('c1').enabled, false); assert.equal(osv('c1').password, 'OS-PW-c1');
  await up(['c1,KR-CENTRAL,https://10.71.1.1,,T-new,10.71.2.1,,,,central,/x,true,,,,']);
  assert.equal(idr('c1').serviceTag, 'T-new', '적은 값은 바뀐다'); assert.deepEqual(osv('c1').mounts, ['/x']); assert.equal(osv('c1').enabled, true);
  // 새 서버는 예전 그대로 — mounts 는 / 하나(경고) · 태그 없음
  const n = (await up(['c2,KR-CENTRAL,,,,10.71.2.2,,개별:mon,,central,,,,,,']))[0];
  assert.ok(codes(n).includes('mounts-default')); assert.deepEqual(osv('c2').mounts, ['/']);
});

test('R69M-1 ② 엣지 배포 행 — 적지 않은 칸 · 적지 않은 쪽(OS)은 지금 배포 행 그대로 · 다 비우면 변화 없음', async () => {
  await up(['e1,KR-EDGE,https://10.72.1.1,edge-idrac,TE1,10.72.2.1,2222,edge-os,edge-key,edge,/data;/db,false,메모,,,']);
  const before = structuredClone(row('e1')); assert.equal(before.osHost, '10.72.2.1'); assert.equal(before.enabled, false);
  let r = (await up(['e1,KR-EDGE,https://10.72.1.1,new-idrac,,,,,,edge,,,,,,']))[0];
  assert.equal(r.action, 'update');
  assert.deepEqual({ ...row('e1'), bindOk: true }, { ...before, idracCred: 'new-idrac', bindOk: true }, 'iDRAC 계정만 바뀐다');
  r = (await up(['e1,KR-EDGE,,,,10.72.2.1,2222,,,edge,,,다른 메모,,,']))[0];
  assert.deepEqual({ ...row('e1'), bindOk: true }, { ...before, idracCred: 'new-idrac', note: '다른 메모', bindOk: true }, 'OS 쪽만 적은 행 — 계정 · 키 · 마운트 · iDRAC 그대로');
  r = (await analyze(['e1,KR-EDGE,https://10.72.1.1,,,,,,,edge,,,,,,'])).rows[0];
  assert.equal(r.action, 'unchanged', JSON.stringify(r.changes));
  // 적은 값은 바뀐다 · 켜기도 된다
  await up(['e1,KR-EDGE,https://10.72.1.1,,TE1b,,,,,edge,,true,,,,']);
  assert.equal(row('e1').serviceTag, 'TE1b'); assert.equal(row('e1').enabled, true);
});

test('R69M-1 ③ 엣지 배포 행 — 접속처(주소 · 포트)가 바뀌었는데 계정 칸이 비면 앞 계정을 잇지 않는다(거부) · 키만 바꾸면 계정은 잇는다', async () => {
  await up(['e2,KR-EDGE,https://10.72.1.2,edge-idrac,TE2,10.72.2.2,,edge-os,edge-key,edge,/data,,,,,']);
  const code = async (l) => (await analyze([l])).rows[0].code;
  assert.equal(await code('e2,KR-EDGE,https://10.72.1.99,,,,,,,edge,,,,,,'), 'idrac-cred-required');
  assert.equal(await code('e2,KR-EDGE,,,,10.72.2.99,,,,edge,,,,,,'), 'os-cred-empty');
  assert.equal(await code('e2,KR-EDGE,,,,10.72.2.2,2222,,,edge,,,,,,'), 'os-cred-empty', '포트가 달라도 다른 접속처');
  const r = (await up(['e2,KR-EDGE,,,,10.72.2.2,,,other-key,edge,,,,,,']))[0]; assert.equal(r.code, '');
  assert.equal(row('e2').osCred, 'edge-os'); assert.equal(row('e2').osKey, 'other-key');
  await up(['e2,KR-EDGE,,,,10.72.2.2,,개별:mon,,edge,,,,,,']);
  assert.equal(row('e2').osCred, ''); assert.equal(row('e2').osUser, 'mon'); assert.equal(row('e2').osKey, '', '계정을 새로 적은 행의 빈 os_key 는 그 계정의 기본(예전 규칙)');
  await up(['e2,KR-EDGE,,,,10.72.2.2,,,,edge,,,메모,,,']);
  assert.equal(row('e2').osUser, 'mon', '개별 계정명도 그대로'); assert.equal(row('e2').note, '메모', '행이 적용됐다');
});

test('R69M-1 ④ 중앙 → 엣지로 옮기는 행 — 빈칸 대신 중앙 항목의 태그 · 메모 · 마운트 · 켬/끔을 싣는다 · 한쪽만 꺼져 있으면 켠 채로 보낸다고 말한다', async () => {
  seedIdr('m1', 'https://10.73.1.1', 'vcE', { enabled: false }); seedOs('m1', '10.73.2.1', 'vcE', { enabled: false });
  const r = (await up(['m1,KR-EDGE,https://10.73.1.1,edge-idrac,,10.73.2.1,,edge-os,,edge,,,,,,']))[0];
  assert.equal(codes(r).includes('edge-enabled-mixed'), false);
  const x = row('m1'); assert.equal(x.serviceTag, 'T-m1'); assert.deepEqual(x.mounts, ['/data', '/db']); assert.equal(x.note, '메모-m1'); assert.equal(x.enabled, false, '꺼 둔 서버를 켜지 않는다');
  seedIdr('m2', 'https://10.73.1.2', 'vcE', { enabled: false }); seedOs('m2', '10.73.2.2', 'vcE');
  for (const en of ['true', 'false']) {
    const w = (await analyze([`m2,KR-EDGE,https://10.73.1.2,edge-idrac,,10.73.2.2,,edge-os,,edge,,${en},,,,`])).rows[0];
    assert.equal(codes(w).includes('edge-enabled-mixed'), false, '사람이 적었으면 말하지 않는다'); assert.equal(w.plan.edgeRow.enabled, en === 'true');
  }
  const m = (await up(['m2,KR-EDGE,https://10.73.1.2,edge-idrac,,10.73.2.2,,edge-os,,edge,,,,,,']))[0];
  assert.ok(codes(m).includes('edge-enabled-mixed')); assert.equal(row('m2').enabled, true);
  // 이미 켜진 배포 행(iDRAC)에 꺼 둔 중앙 OS 항목을 더해도 배포 행을 끄지 않는다(말한다)
  await up(['m3,KR-EDGE,https://10.73.1.3,edge-idrac,TM3,,,,,edge,,,,,,']);
  seedOs('m3', '10.73.2.3', 'vcE', { enabled: false });
  const m3 = (await up(['m3,KR-EDGE,,,,10.73.2.3,,edge-os,,edge,,,,,,']))[0];
  assert.ok(codes(m3).includes('edge-enabled-mixed')); assert.equal(row('m3').enabled, true); assert.equal(row('m3').idracHost, 'https://10.73.1.3');
});

test('R69M-1 ⑤ 옮기는 중(보관) — 한쪽만 다시 올려도 엣지 행이 두 쪽을 다 담는다 · 배포에서 뺐다가 한쪽만 올리면 담기지 않은 쪽은 비밀번호째 되살린다', async () => {
  seedIdr('h1', 'https://10.74.1.1', 'vcE'); seedOs('h1', '10.74.2.1', 'vcE');
  await up(['h1,KR-EDGE,https://10.74.1.1,edge-idrac,,10.74.2.1,,edge-os,,edge,,,,,,']);
  await up(['h1,KR-EDGE,https://10.74.1.1,edge-idrac,,,,,,edge,,,,,,']);
  assert.equal(row('h1').osHost, '10.74.2.1');
  assert.deepEqual(await settle('edge-a', 1), { ok: true, dropped: 0, restored: 0 }); assert.ok(held('h1'));
  ED.applyEdgeChanges({ removes: [{ agent: 'edge-a', name: 'h1' }] }, { by: 'adm' });
  await up(['h1,KR-EDGE,https://10.74.1.1,edge-idrac,,,,,,edge,,,,,,']);
  assert.equal(row('h1').osHost, '', '배포에서 뺀 뒤에는 새 행이다 — 적은 쪽만');
  assert.deepEqual(await settle('edge-a', 2), { ok: true, dropped: 0, restored: 0 }, '거부가 있으면 아무것도 지우지 · 되살리지 않는다'); assert.equal(osv('h1'), undefined);
  const s = await settle('edge-a', 0); assert.equal(s.ok, true); assert.equal(s.restored, 1);
  assert.equal(osv('h1').password, 'OS-PW-h1', 'OS 등록은 비밀번호째 중앙으로'); assert.equal(idr('h1'), undefined, 'iDRAC 은 엣지가 등록했다 — 두 곳이 열지 않는다'); assert.equal(held('h1'), undefined);
});

test('R69M-1 ⑥ 용도 · 역할 — 역할만 적은 행은 지금 용도를, 용도만 적은 행은 지금 역할을 그대로 둔다(중앙 · 엣지 배포 행)', async () => {
  const D = await RUN.defaultOnboardDeps(); const [app1, app2] = D.PROF.APP_IDS; const [role1, role2] = D.CAT.ROLES;
  seedIdr('p1', 'https://10.75.1.1', 'vcC');
  const tagTarget = (tag) => ({ vcenterId: tag === 'TP2' ? 'vcE' : 'vcC', common: false, purposeKey: tag, clearPair: `vcC|${tag}` });
  const opt = { knownApps: [...D.PROF.APP_IDS], knownRoles: [...D.CAT.ROLES], by: 'x' };
  const L = (apps, role) => `p1,KR-CENTRAL,https://10.75.1.1,,T-p1,,,,,central,,,,,${apps},${role}`;
  await up([L(app1, role1)], { tagTarget });
  await up([L('', role2)], { tagTarget });
  assert.deepEqual([FT.fleetPurposeOf('T-p1').apps, FT.fleetPurposeOf('T-p1').role], [[app1], role2]);
  await up([L(app2, '')], { tagTarget });
  assert.deepEqual([FT.fleetPurposeOf('T-p1').apps, FT.fleetPurposeOf('T-p1').role], [[app2], role2]);
  // 이 서버의 쌍 행이 있으면 지금 값은 그것이다(읽기 순서와 같이) — 전역 열쇠로 옮기며 쌍 행은 지운다
  assert.equal(FT.setFleetPurpose('vcC|T-p1', { apps: [app1], role: role1 }, opt).ok, true);
  await up([L('', role2)], { tagTarget });
  assert.deepEqual([FT.fleetPurposeOf('T-p1').apps, FT.fleetPurposeOf('T-p1').role], [[app1], role2]); assert.equal(FT.fleetPurposeOf('vcC|T-p1'), null);
  // 엣지 배포 행
  const E = (cls, apps, role) => `p2,KR-EDGE,https://10.75.1.2,edge-idrac,TP2,,,,,edge,,,,${cls},${apps},${role}`;
  await up([E('baremetal', app1, role1)], { tagTarget });
  assert.deepEqual([row('p2').cls, row('p2').apps, row('p2').role], ['baremetal', [app1], role1]);
  await up([E('', '', role2)], { tagTarget }); assert.deepEqual([row('p2').cls, row('p2').apps, row('p2').role], ['baremetal', [app1], role2]);
  await up([E('exclude', app2, '')], { tagTarget }); assert.deepEqual([row('p2').cls, row('p2').apps, row('p2').role], ['exclude', [app2], role2]);
  // 대상이 해석되지 않으면 '적용하지 않습니다' — 앞 배포 값을 지우지도 않는다
  const u = (await up([E('', app1, '')], { tagTarget: () => null }))[0]; assert.ok(codes(u).includes('purpose-unresolved')); assert.deepEqual(row('p2').apps, [app2]);
});

test('R69M-2 ① 다른 이름으로 같은 서버(태그 · iDRAC 주소 · OS 주소)를 다시 올리면 거부 — 엣지 배포 행 · 옮기는 중인 중앙 항목 둘 다', async () => {
  await up(['r1,KR-EDGE,https://10.76.1.1,edge-idrac,TR1,10.76.2.1,,edge-os,,edge,/data,,,,,']);
  const code = async (l, o) => { const r = (await analyze([l], o)).rows[0]; return [r.code, r.reason]; };
  for (const [why, l] of [
    ['태그', 'rx,KR-EDGE,https://10.76.1.9,edge-idrac,tr1,,,,,edge,,,,,,'],
    ['iDRAC 주소(꼴이 달라도)', 'rx,KR-EDGE,10.76.1.1,edge-idrac,,,,,,edge,,,,,,'],
    ['OS 주소', 'rx,KR-EDGE,,,,10.76.2.1,22,edge-os,,edge,,,,,,'],
    ['중앙 행으로', 'rx,KR-EDGE,,,,10.76.2.1,22,개별:mon,,central,,,,,,'],
  ]) { const [c, reason] = await code(l); assert.equal(c, 'existing-conflict', why); assert.match(reason, /엣지 배포 목록/, why); }
  assert.equal((await code('rx,KR-EDGE,,,,10.76.2.1,2222,edge-os,,edge,,,,,,'))[0], '', '포트가 다르면 다른 접속처');
  assert.equal((await code('r1,KR-EDGE,https://10.76.1.1,edge-idrac,TR1,,,,,edge,,,,,,', { agent: 'edge-b' }))[0], '', '같은 이름은 옮기는 행(다른 엣지로)');
  // 배포에서 뺐지만 엣지가 아직 반영하지 않은 이동(보관) — 다른 이름으로 올리면 되살릴 것과 겹친다
  seedIdr('r2', 'https://10.76.1.2', 'vcE'); seedOs('r2', '10.76.2.2', 'vcE');
  await up(['r2,KR-EDGE,https://10.76.1.2,edge-idrac,,10.76.2.2,,edge-os,,edge,,,,,,']);
  ED.applyEdgeChanges({ removes: [{ agent: 'edge-a', name: 'r2' }] }, { by: 'adm' });
  for (const l of ['ry,KR-EDGE,https://10.76.1.2,edge-idrac,,,,,,edge,,,,,,', 'ry,KR-EDGE,,,,10.76.2.2,,개별:mon,,central,,,,,,', 'ry,KR-EDGE,https://10.76.1.8,edge-idrac,T-r2,,,,,edge,,,,,,']) assert.equal((await code(l))[0], 'existing-conflict', l);
  assert.equal((await settle('edge-a', 0)).restored, 1); assert.equal(osv('r2').password, 'OS-PW-r2');
  const back = (await up(['ry,KR-EDGE,https://10.76.1.2,edge-idrac,T-r2,10.76.2.2,,edge-os,,edge,,,,,,']))[0];
  assert.equal(back.code, '', '되살아난 뒤에는 이름을 바꿔 옮길 수 있다'); assert.equal(held('ry').idrac && held('ry').os, true); assert.equal(idr('r2'), undefined);
});

test('R69M-2 ② 사설 주소는 법인끼리 겹친다 — 다른 법인 · 다른 엣지면 같은 주소라도 다른 서버 · 볼 수 없는 행과 겹치면 까닭을 말하지 않고 막는다', async () => {
  await up(['q1,KR-EDGE,https://10.77.1.1,edge-idrac,TQ1,10.77.2.1,,edge-os,,edge,/data,,,,,']);
  const f = (await analyze(['q2,US-EDGE,https://10.77.1.1,edge-idrac,TQ2,10.77.2.1,,edge-os,,edge,/data,,,,,'])).rows[0];
  assert.equal(f.code, '', f.reason); assert.equal(f.plan.hidden, false);
  // 같은 엣지가 두 법인을 맡으면(그 엣지에서는 한 주소다) 겹침
  const same = (await analyze(['q2,US-EDGE,https://10.77.1.1,edge-idrac,TQ2,,,,,edge,/data,,,,,'], { agent: 'edge-a' })).rows[0];
  assert.equal(same.code, 'existing-conflict');
  // 범위 계정(vcF 만) — 안 보이는 행과 겹쳐도 새 서버와 같은 판정 · 적용만 막는다(plan.hidden)
  const s = (await analyze(['q2,US-EDGE,https://10.77.1.1,edge-idrac,TQ2,,,,,edge,/data,,,,,', 'q3,US-EDGE,https://10.77.1.3,edge-idrac,TQ3,,,,,edge,/data,,,,,'], { agent: 'edge-a', scope: ['vcF'] })).rows;
  assert.deepEqual([s[0].code, s[0].action, codes(s[0])], [s[1].code, s[1].action, codes(s[1])]); assert.equal(s[0].plan.hidden, true); assert.equal(s[1].plan.hidden, false);
  // 이름이 같은 안 보이는 행 — 그 값을 이어 받지 않는다(다른 법인의 주소 · 계정 이름이 새지 않는다)
  const n = (await analyze(['q1,US-EDGE,https://10.77.1.4,,,,,,,edge,,,,,,'], { scope: ['vcF'] })).rows[0];
  assert.equal(n.code, 'idrac-cred-required'); assert.equal(JSON.stringify(n).includes('10.77.2.1'), false);
  const n2 = (await analyze(['q1,US-EDGE,https://10.77.1.4,edge-idrac,,,,,,edge,,,,,,'], { scope: ['vcF'] })).rows[0];
  assert.equal(n2.plan.edgeRow.osHost, ''); assert.equal(n2.plan.edgeRow.serviceTag, ''); assert.equal(n2.plan.hidden, true);
});

test('R69M-1 ⑧ 빈 os_port — 이미 등록된 이름 · 같은 주소면 지금 포트 그대로(예전에는 22 로 바꿔 저장 비밀번호를 버렸다) · 새 서버 · 다른 주소는 22', async () => {
  seedOs('o1', '10.78.2.1', 'vcC', { port: 2222 });
  const r = (await up(['o1,KR-CENTRAL,,,,10.78.2.1,,,,central,,,메모,,,']))[0];
  assert.equal(r.code, ''); assert.equal(osv('o1').port, 2222); assert.equal(osv('o1').password, 'OS-PW-o1'); assert.equal(codes(r).includes('os-cred-dropped'), false); assert.deepEqual(r.changes.includes('os_host'), false);
  const n = (await analyze(['o1,KR-CENTRAL,,,,10.78.2.9,,,,central,,,,,,', 'o2,KR-CENTRAL,,,,10.78.2.2,,개별:mon,,central,,,,,,'])).rows;
  assert.deepEqual(n.map((x) => x.plan.os.port), [22, 22]);
  await up(['o1,KR-CENTRAL,,,,10.78.2.1,22,,,central,,,,,,']); assert.equal(osv('o1').port, 22, '적은 포트는 바뀐다');
  // 범위 밖 서버의 포트는 쓰지 않는다(이름이 같은 새 서버와 같은 판정)
  seedOs('o3', '10.78.2.3', 'vcC', { port: 2223 });
  assert.equal((await analyze(['o3,US-EDGE,,,,10.78.2.3,,개별:mon,,central,,,,,,'], { scope: ['vcF'] })).rows[0].plan.os.port, 22);
  // 엣지 배포 행
  await up(['o4,KR-EDGE,,,,10.78.2.4,2224,edge-os,,edge,,,,,,']);
  await up(['o4,KR-EDGE,,,,10.78.2.4,,,,edge,,,메모,,,']); assert.equal(row('o4').osPort, 2224); assert.equal(row('o4').osCred, 'edge-os'); assert.equal(row('o4').note, '메모');
});

test('R69M-1 ⑨ 주소가 빈 쪽에 적은 값은 쓰지 않고 그렇게 말한다(예전에는 말없이 버렸다) — 중앙 행 · 엣지 배포 행', async () => {
  seedIdr('w1', 'https://10.79.1.1', 'vcC'); seedOs('w1', '10.79.2.1', 'vcC');
  const said = (r) => r.warnings.find((w) => w.code === 'cells-unused')?.text.split(': ')[0].length ? r.warnings.find((w) => w.code === 'cells-unused').text.replace(/^.*:\s*/, '').split(' · ') : [];
  let r = (await up(['w1,KR-CENTRAL,https://10.79.1.1,,,,2222,개별:x,password,central,/x,,메모,,,']))[0];
  assert.deepEqual(said(r), ['os_port', 'os_cred', 'os_key', 'mounts', 'note']); assert.deepEqual(osv('w1').mounts, ['/data', '/db']); assert.equal(osv('w1').username, 'mon');
  r = (await up(['w1,KR-CENTRAL,,개별,T-w1,10.79.2.1,,,,central,,,,,,']))[0]; assert.deepEqual(said(r), ['idrac_cred']);
  r = (await up(['w1,KR-CENTRAL,,,T-other,10.79.2.1,,,,central,,,,,,']))[0]; assert.deepEqual(said(r), ['service_tag']); assert.equal(idr('w1').serviceTag, 'T-w1');
  r = (await up(['w1,KR-CENTRAL,https://10.79.1.1,,,10.79.2.1,,,,central,/x,,메모,,,']))[0]; assert.deepEqual(said(r), []); assert.deepEqual(osv('w1').mounts, ['/x']);
  await up(['w2,KR-EDGE,https://10.79.1.2,edge-idrac,TW2,10.79.2.2,,edge-os,,edge,/data,,,,,']);
  r = (await up(['w2,KR-EDGE,https://10.79.1.2,,,,,,,edge,/y,,메모,,,']))[0]; assert.deepEqual(said(r), ['mounts']); assert.deepEqual(row('w2').mounts, ['/data']); assert.equal(row('w2').note, '메모', '메모는 배포 행 한 칸이라 쓴다');
  // 옮기지 않는 쪽(중앙에 남는 OS)의 메모는 배포 행에 옮겨 적지 않는다
  seedIdr('w3', 'https://10.79.1.3', 'vcE'); seedOs('w3', '10.79.2.3', 'vcE');
  await up(['w3,KR-EDGE,https://10.79.1.3,edge-idrac,,,,,,edge,,,,,,']); assert.equal(row('w3').note, ''); assert.equal(row('w3').serviceTag, 'T-w3'); assert.equal(osv('w3').note, '메모-w3');
  seedIdr('w4', 'https://10.79.1.4', 'vcE'); seedOs('w4', '10.79.2.4', 'vcE');
  await up(['w4,KR-EDGE,,,,10.79.2.4,,edge-os,,edge,,,,,,']); assert.equal(row('w4').serviceTag, ''); assert.equal(idr('w4').serviceTag, 'T-w4');
});

test('R69M-1 ⑦ cellsKeepingEdgeRow — 원본 칸을 바꾸지 않는다 · 배포 행에 없는 쪽은 지어내지 않는다', () => {
  const cells = { name: 'x', idrac_host: '', os_host: '10.1.1.1', os_cred: '', mounts: '' }; const copy = { ...cells };
  const c = A.cellsKeepingEdgeRow(cells, { idracHost: '', osHost: '', mounts: [], enabled: true });
  assert.deepEqual(cells, copy); assert.equal(c.idrac_host, ''); assert.equal(c.idrac_cred, ''); assert.equal(c.os_cred, ''); assert.equal(c.mounts, ''); assert.equal(c.enabled, undefined, '켜진 행의 빈칸은 빈칸 그대로(지금 값과 같다)');
});

test('R69M-1 ⑩ 엣지로 옮기는 행의 바뀌는 칸 — 수집 경로만(중앙 항목의 공통 계정 · 키는 이 행이 떼는 것이 아니라 항목째 보관된다)', async () => {
  const KS = (await RUN.defaultOnboardDeps()).KS;
  assert.equal(KS.saveAccount({ name: 'co-m', kind: 'os', username: 'mon', password: 'OS-SHARED' }, { by: 't' }).ok, true);
  await up(['mc1,KR-EDGE,,,,10.79.2.1,,co-m,password,central,/,,,,,']); assert.ok(osv('mc1').credRef);
  const r = (await analyze(['mc1,KR-EDGE,,,,10.79.2.1,,edge-os,,edge,/,,,,,'])).rows[0];
  assert.deepEqual([r.action, r.changes], ['update', ['collect_via']]);
});
