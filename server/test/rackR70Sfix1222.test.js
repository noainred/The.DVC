// 랙 실장도 — 2026-12-22 70회차(69회차 수정분 반증) S 축 R70S-1~5 의 회귀.
//   R70S-1(메인 재현 · 보통): 엣지 배포 행의 iDRAC 주소에서 포트 · 스킴만 바꾸면 '묶음 아님 · 승인 안 이음' → 엣지가 저장 비밀번호를 버렸고 같은 CSV 는 '변화 없음'.
//   R70S-2(메인 재현 · 보통 · 7b부터): 엣지가 받기 전에 한쪽(OS)만 고치면 다른 쪽(iDRAC)의 승인까지 사라져 엣지가 거부 · 다시 올려도 낫지 않았다.
//     → 판정 하나(edgeNeedsApproval): 비밀을 쓰는 쪽마다 승인된 앞 행과 칸이 글자까지 같으면 잇고, 아니면 새 묶음(소유자 + OTP).
//   R70S-3(낮음): 빈칸으로 분석하면 범위 계정에게 가린 공통 계정 · 키 이름이 결과에 실렸다.
//   R70S-4(보통): 보관했다 되살린 서버의 계층 승인이 되살아나고, 그 사이의 공통 계정 저장은 보관 서버를 세지 않아 확인한 적 없는 비밀번호가 갔다.
//   R70S-5(낮음): A 이동 취소 → B 로 올림 → B 에서 뺌 — A 의 보고가 B 가 아직 여는 서버를 되살렸다. 되살리는 조건 = 배포 행에도 제거 대기에도 없음.
//   곁가지: 보관 항목의 법인을 새 법인으로 적어, 되살아날 곳(원래 법인)의 권한 없이 되살릴 수 있었다.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr70s-'));
process.env.CONFIG_DIR = tmp; process.env.DATA_SOURCE = 'live'; process.env.AUTH_ENABLED = 'true';
delete process.env.CENTRAL_URL;
const REGISTRY = [
  { id: 'vcE', name: 'KR-EDGE', host: 'e.invalid', collectMode: 'site', remoteAgent: 'Edge-A' },
  { id: 'vcF', name: 'KR-EDGE2', host: 'f.invalid', collectMode: 'site', remoteAgent: 'Edge-B' },
  { id: 'vcC', name: 'KR-CENTRAL', host: 'c.invalid' },
];
fs.writeFileSync(path.join(tmp, 'vcenters.json'), JSON.stringify({ vcenters: REGISTRY }));
const VAULT = await import(`${S}/security/secretVault.js`);
VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const { store } = await import(`${S}/store.js`);
store.snapshot = { ...store.get(), vcenters: REGISTRY.map((v) => ({ id: v.id, name: v.name })) };
const RUN = await import(`${S}/bmusage/onboard/onboardRun.js`);
const A = await import(`${S}/bmusage/onboard/importAnalyze.js`);
const ED = await import(`${S}/bmusage/onboard/edgeDeploy.js`);
const EA = await import(`${S}/bmusage/onboard/edgeApply.js`);
const HOLD = await import(`${S}/bmusage/onboard/moveHold.js`);
const REFS = await import(`${S}/bmusage/onboard/refs.js`);
const KS = await import(`${S}/bmusage/onboard/keyStore.js`);
const BM = await import(`${S}/bmstor/registry.js`);
const IDR = await import(`${S}/idrac/registry.js`);
const { registerBmOnboard } = await import(`${S}/routes/api/bmOnboard.js`);
const express = (await import('express')).default;

const scope = (v, w) => ({ vcenters: v, ...(w ? { writeVcenters: w } : {}) });
const USERS = { full: { username: 'full', role: 'admin', scope: null }, eadm: { username: 'eadm', role: 'admin', scope: scope(['vcE']) }, fadm: { username: 'fadm', role: 'admin', scope: scope(['vcF']) }, efr: { username: 'efr', role: 'admin', scope: scope(['vcE', 'vcF'], ['vcF']) } };
const app = express(); app.use(express.json({ limit: '5mb' }));
const api = express.Router(); registerBmOnboard(api, { edgeOfFactory: async () => (vc) => (AGENT[vc] ? { agent: AGENT[vc], online: true } : null) });
app.use((req, _r, next) => { req.user = USERS[req.headers['x-u']] || null; next(); });
app.use('/api', api);
const srv = http.createServer(app);
const port = await new Promise((r) => { srv.listen(0, '127.0.0.1', () => r(srv.address().port)); });
after(() => { srv.close(); try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });
const call = async (u, method, p, body) => {
  const r = await fetch(`http://127.0.0.1:${port}/api${p}`, { method, headers: { 'x-u': u, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { s: r.status, j: await r.json().catch(() => ({})) };
};

const AGENT = { vcE: 'edge-a', vcF: 'edge-b' };
const HDR = 'name,corp,idrac_host,idrac_cred,service_tag,os_host,os_port,os_cred,os_key,collect_via,mounts,enabled,note';
const csv = (lines) => Buffer.from(`${[HDR, ...lines].join('\r\n')}\r\n`, 'utf8');
async function analyze(lines, { owner = true } = {}) {
  const D = await RUN.defaultOnboardDeps();
  const ctx = RUN.buildOnboardCtx({ D, corps: REGISTRY.map((v) => ({ id: v.id, name: v.name })), isEdge: false, myCorps: [],
    edgeOf: (vc) => (AGENT[vc] ? { agent: AGENT[vc], online: true } : null), rttOf: () => null, canView: () => true, canWrite: () => true, fullScope: true, ownerTier: owner }).ctx;
  return { D, a: await RUN.analyzeUpload(csv(lines), { ctx }) };
}
const one = async (line, o) => (await analyze([line], o)).a.rows[0];
async function up(line, o) {
  const { D, a } = await analyze([line], o); const r = a.rows[0];
  assert.notEqual(r.action, 'reject', `${r.code} ${r.reason}`);
  const ap = RUN.applyOnboard(a.rows, { D, by: 'adm' }); assert.equal(ap.ok, true, JSON.stringify(ap));
  return r;
}
const dep = (agent, name) => ED.edgeRowsFor(agent).find((x) => x.name === name);
const idr = (n) => IDR.loadRegistry().find((x) => x.name === n);
const osv = (n) => BM.listBmServersRaw().find((x) => x.name === n);
const held = (n) => HOLD.holdSummary().find((x) => x.name === n);
/** 중앙 인출 라우트와 같은 차례 — 제거 대기를 풀고 보관을 정리한다. */
const settle = async (agent, rejected = 0, sig = ED.sigOf(ED.edgeRowsFor(agent))) => { ED.settlePending(agent, sig); return HOLD.settleHold(agent, { appliedSig: sig, rejected }, await RUN.defaultOnboardDeps()); };
let seq = 0;
function seed(name, vc = 'vcE', extra = {}) {
  seq += 1;
  assert.equal(IDR.importServers([{ id: `T-${name}`, name, host: `https://10.80.1.${seq}`, username: 'root', password: `IDR-${name}`, serviceTag: `T-${name}`, vcenterId: vc }]).ok, true);
  assert.equal(BM.saveBmServer({ name, host: `10.80.2.${seq}`, username: 'mon', password: `OS-${name}`, mounts: ['/data'], vcenterId: vc, ...extra }).ok, true);
  return { i: `https://10.80.1.${seq}`, o: `10.80.2.${seq}` };
}

test('R70S-1 ① 포트 · 스킴 · 경로만 바꿔도 새 묶음 — 소유자에게는 승인된 행이 나가고, 비소유자는 거부된다(승인 없는 행이 조용히 배포되지 않는다)', async () => {
  const row = (h) => `p1,KR-EDGE,${h},edge-idrac,TP1,10.81.2.1,,edge-os,,edge,/data,,`;
  assert.equal((await up(row('10.81.1.1'))).plan.binds, true); assert.equal(dep('edge-a', 'p1').bindOk, true);
  for (const h of ['10.81.1.1:8443', 'https://10.81.1.1:8443', 'https://10.81.1.1:8443/x']) {
    const no = await one(row(h), { owner: false }); assert.deepEqual([no.action, no.code], ['reject', 'bind-owner-only'], h);
    const r = await up(row(h)); assert.equal(r.plan.binds, true, h); assert.deepEqual([dep('edge-a', 'p1').idracHost, dep('edge-a', 'p1').bindOk], [h, true], h);
    assert.equal((await one(row(h), { owner: false })).action, 'unchanged', '같은 CSV — 승인이 남아 있다');
  }
});

test('R70S-1 ② 엣지까지 — 포트만 바꾼 행을 적용해도 iDRAC 공통 계정이 다시 붙는다(비밀번호가 비지 않는다)', async () => {
  assert.equal(KS.saveAccount({ name: 'edge-idrac', kind: 'idrac', corp: 'vcE', username: 'ro', password: 'E-IDR' }).ok, true);
  assert.equal(KS.saveAccount({ name: 'edge-os', kind: 'os', corp: 'vcE', username: 'ops', password: 'E-OS' }).ok, true);
  const run = async () => { const rows = ED.edgeRowsFor('edge-a').filter((x) => x.name === 'e1'); return EA.applyEdgeDeployment(rows, { sig: ED.sigOf(rows), D: await RUN.defaultOnboardDeps(), corps: [{ id: 'vcE', name: 'KR-EDGE' }], myCorps: ['vcE'], pending: [] }); };
  await up('e1,KR-EDGE,10.81.1.9,edge-idrac,TE1,10.81.2.9,,edge-os,,edge,/data,,');
  let r = await run(); assert.deepEqual([r.ok, r.rejected], [true, 0], JSON.stringify(r)); assert.equal(idr('e1').password, 'E-IDR');
  await up('e1,KR-EDGE,10.81.1.9:8443,edge-idrac,TE1,10.81.2.9,,edge-os,,edge,/data,,');
  r = await run(); assert.deepEqual([r.ok, r.rejected], [true, 0], JSON.stringify(r));
  assert.match(idr('e1').host, /10\.81\.1\.9:8443/); assert.equal(idr('e1').password, 'E-IDR');
  BM.removeBmServer(osv('e1').id); IDR.deleteServers([idr('e1').id]);
});

test('R70S-2 ① 한쪽만 고치면 그 쪽만 다시 본다 — 비밀을 쓰지 않게 바꾼 쪽 때문에 다른 쪽의 승인을 잃지 않는다', async () => {
  const row = (o, h = '10.82.1.1') => `q1,KR-EDGE,${h},edge-idrac,TQ1,${o},edge,/data,,`;
  await up(row('10.82.2.1,,edge-os,'));
  const r = await up(row('10.82.2.1,,개별:mon,'), { owner: false });   // OS 는 비밀을 떼기 — 소유자가 아니어도 된다
  assert.equal(r.plan.binds, false); assert.deepEqual([dep('edge-a', 'q1').osUser, dep('edge-a', 'q1').osCred, dep('edge-a', 'q1').bindOk], ['mon', '', true], 'iDRAC 의 승인은 그대로');
  assert.equal((await one(row('10.82.2.1,,edge-os,'), { owner: false })).code, 'bind-owner-only', 'OS 를 다시 공통 계정으로 — 앞 행의 OS 칸과 다르다');
  assert.equal((await one(row('10.82.2.1,,개별:mon,', '10.82.1.2'), { owner: false })).code, 'bind-owner-only');
  assert.equal((await one(row('10.82.2.7,2222,개별:mon,'), { owner: false })).action, 'update', '비밀을 쓰지 않는 쪽의 주소 · 포트는 누구나');
});

test('R70S-2 ② 승인이 빠진 채 남은 행(앞 판이 만든 것)은 같은 CSV 로 낫는다 — 변화 없음이 아니라 소유자 승인을 묻는다', async () => {
  const l = 'q2,KR-EDGE,10.82.1.5,edge-idrac,TQ2,,,,,edge,,true,';
  await up(l); const good = dep('edge-a', 'q2');
  ED.applyEdgeChanges({ upserts: [{ agent: 'edge-a', row: { ...good, bindOk: false } }] }, { by: 'adm' }); assert.equal(dep('edge-a', 'q2').bindOk, false);
  assert.equal((await one(l, { owner: false })).code, 'bind-owner-only');
  const before = ED.sigOf(ED.edgeRowsFor('edge-a'));
  const r = await up(l); assert.deepEqual([r.action, r.plan.binds], ['update', true]); assert.equal(dep('edge-a', 'q2').bindOk, true);
  assert.notEqual(ED.sigOf(ED.edgeRowsFor('edge-a')), before, '엣지가 다시 적용한다'); assert.equal((await one(l)).action, 'unchanged');
});

test('R70S-1 · 2 판정 함수 — 칸 하나하나 · 승인은 엄격한 true 만 · 비밀을 쓰지 않는 행은 승인이 필요 없다', () => {
  const full = { idracHost: 'h', idracCred: 'c', osHost: 'o', osPort: 22, osCred: 'a', osUser: '', osKey: 'k', bindOk: true };
  assert.equal(A.edgeNeedsApproval(full, full), false); assert.equal(A.edgeNeedsApproval(null, full), true);
  for (const k of ['idracHost', 'idracCred', 'osHost', 'osPort', 'osCred', 'osUser', 'osKey']) assert.equal(A.edgeNeedsApproval(full, { ...full, [k]: k === 'osPort' ? 23 : 'x' }), true, k);
  for (const b of [false, undefined, null, 1, 'true']) assert.equal(A.edgeNeedsApproval({ ...full, bindOk: b }, full), true, String(b));
  const none = { idracHost: 'h', idracCred: '', osHost: 'o', osPort: 22, osCred: '', osUser: 'mon', osKey: 'password' };
  assert.equal(A.edgeUsesSecret(none), false); assert.equal(A.edgeNeedsApproval(null, none), false);
  assert.equal(A.edgeUsesSecret({ osHost: 'o', osKey: 'my-key' }), true); assert.equal(A.edgeUsesSecret({ osKey: 'my-key', idracCred: 'c' }), false, '주소 없는 이름은 묶음이 아니다');
});

test('R70S-3 — 빈칸 행의 결과(화면 · 결과 CSV)에 배포 행의 공통 계정 · 키 이름을 싣지 않는다 · 사람이 적은 이름은 그대로', async () => {
  await up('s1,KR-EDGE,10.83.1.1,SECRETNAME-idr,TS1,10.83.2.1,,SECRETNAME-os,SECRETNAME-key,edge,/data,,');
  const post = (u, l) => call(u, 'POST', '/tools/bm-usage/onboard/analyze', { fileName: 'x.csv', data: csv([l]).toString('base64') });
  for (const u of ['eadm', 'full']) {
    const r = await post(u, 's1,KR-EDGE,10.83.1.1,,TS1,10.83.2.1,,,,edge,/data,,새 메모');
    assert.equal(r.s, 200, JSON.stringify(r.j)); assert.equal(r.j.rows[0].action, 'update', JSON.stringify(r.j.rows[0]));
    assert.equal(JSON.stringify(r.j).includes('SECRETNAME'), false, u); assert.equal(r.j.rows[0].cred, '(지금 값 그대로)'); assert.equal(r.j.rows[0].key, '(지금 값 그대로)');
  }
  const typed = await one('s1,KR-EDGE,10.83.1.1,SECRETNAME-idr,TS1,10.83.2.1,,,,edge,/data,,새 메모');
  assert.equal(typed.cred, 'SECRETNAME-idr · (지금 값 그대로)');
});

test('R70S-4 ① 되살린 OS 항목의 계층 승인은 잠든다 — 승인하지 않은 계정의 비밀번호를 물려받지 않는다 · 다른 칸은 그대로', async () => {
  seed('h1'); const id = osv('h1').id;
  assert.equal(BM.setBmServerInherit(id, { clearOwn: true, by: 'own' }).ok, true); assert.equal(BM.inheritActive(osv('h1')), true);
  const before = structuredClone(osv('h1'));
  const n = seq; await up(`h1,KR-EDGE,https://10.80.1.${n},edge-idrac,T-h1,10.80.2.${n},,edge-os,,edge,/data,,`); assert.equal(osv('h1'), undefined);
  assert.equal((await call('full', 'DELETE', '/tools/bm-usage/onboard/edge-rows?agent=edge-a&name=h1')).s, 200);
  const r = await call('full', 'POST', '/tools/bm-usage/onboard/held/restore', { name: 'h1' });
  assert.equal(r.s, 200, JSON.stringify(r.j)); assert.equal(r.j.inheritAsleep, 1, '다시 승인할 서버 수를 알린다');
  // main v3.111 작업 기록 규칙(병합) — 전 · 후 값을 싣는다(비밀 · 주소 없이)
  const line = (await import('../src/audit.js')).listAudit({ limit: 50 }).items.find((x) => x.action === 'bm-usage.onboard.held-restore' && x.target === 'h1');
  assert.deepEqual([line?.before, line?.after].map((x) => JSON.parse(x)), [{ held: true, osRegistered: false, idracRegistered: false }, { held: false, osRegistered: true, idracRegistered: true }]);
  assert.doesNotMatch(JSON.stringify(line), /OS-h1|10\.80\./);
  const back = osv('h1'); assert.equal(back.id, id); assert.equal(BM.inheritActive(back), false); assert.equal(back.inherit.by, before.inherit.by, '누가 승인했는지는 남는다');
  assert.deepEqual({ ...back, inherit: 0 }, { ...before, inherit: 0 });
  // 승인이 없던 서버는 세지 않는다
  const m = seed('h2'); await up(`h2,KR-EDGE,${m.i},edge-idrac,T-h2,${m.o},,edge-os,,edge,/data,,`);
  ED.applyEdgeChanges({ removes: [{ agent: 'edge-a', name: 'h2' }] }, { by: 'adm' }); await settle('edge-a');
  assert.equal(osv('h2').password, 'OS-h2'); assert.equal(osv('h2').inherit, undefined);
});

test('R70S-4 ② 공통 계정 저장의 서버 대조는 보관 중인 서버도 센다 · 보관을 못 읽으면 저장하지 않는다(503)', async () => {
  assert.equal(KS.saveAccount({ name: 'c-os', kind: 'os', corp: 'vcC', username: 'ops', password: 'C-1' }).ok, true);
  const acc = KS.accountByName('os', 'c-os');
  assert.equal(BM.saveBmServer({ name: 'k1', host: '10.84.2.1', username: 'ops', credRef: acc.id, mounts: ['/'], vcenterId: 'vcC', bindApproved: true }).ok, true);
  const move = { id: acc.id, name: 'c-os', kind: 'os', corp: 'vcF', username: 'ops' };
  const issue = () => REFS.accountUseIssue(acc, move);
  const seen = issue(); assert.equal(!!seen, true, '등록부에 있을 때 — 다른 법인으로 옮기지 못한다');
  await up('k1,KR-EDGE,,,,10.84.2.1,,edge-os,,edge,/,,'); assert.equal(osv('k1'), undefined);
  const heldIssue = issue(); assert.deepEqual([heldIssue?.code, heldIssue?.status], [seen.code, seen.status], '보관 중에도 같은 거절');
  const f = path.join(tmp, 'bm-onboard-hold.json'); const ok = fs.readFileSync(f);
  fs.writeFileSync(f, '{"items":[{"name":"x"'); HOLD._resetMoveHoldForTest();
  try { const u = issue(); assert.deepEqual([u.code, u.status], ['registry-unreadable', 503]); assert.match(u.reason, /bm-onboard-hold\.json/); }
  finally { for (const x of fs.readdirSync(tmp)) if (x.startsWith('bm-onboard-hold.json')) fs.rmSync(path.join(tmp, x)); fs.writeFileSync(f, ok, { mode: 0o600 }); HOLD._resetMoveHoldForTest(); }
  assert.ok(held('k1'));
});

test('R70S-5 ① A 이동 취소 → B 로 올림 → B 에서 뺌 — A 의 보고로는 되살리지 않는다(B 가 아직 연다) · 마지막 엣지가 반영하면 되살린다', async () => {
  const m = seed('t1'); const row = (corp) => `t1,${corp},${m.i},edge-idrac,T-t1,${m.o},,edge-os,,edge,/data,,`;
  await up(row('KR-EDGE')); const old = ED.sigOf(ED.edgeRowsFor('edge-a'));
  ED.applyEdgeChanges({ removes: [{ agent: 'edge-a', name: 't1' }] }, { by: 'adm' });
  await up(row('KR-EDGE2')); assert.ok(dep('edge-b', 't1')); assert.ok(held('t1'));
  ED.applyEdgeChanges({ removes: [{ agent: 'edge-b', name: 't1' }] }, { by: 'adm' });
  assert.equal((await settle('edge-a', 0, old)).restored, 0, '옛 판');
  assert.equal((await settle('edge-a')).restored, 0, 'B 의 제거 대기가 남았다'); assert.equal(idr('t1'), undefined); assert.ok(held('t1'));
  assert.equal((await settle('edge-b')).restored, 1); assert.equal(idr('t1').password, 'IDR-t1'); assert.equal(osv('t1').password, 'OS-t1'); assert.equal(held('t1'), undefined);
});

test('R70S-5 ② A 가 먼저 반영하지 못해도(꺼짐) B 만 반영하면 기다린다 — A 도 받은 적 있는 배포다 · 관리자는 바로 되살릴 수 있다', async () => {
  const m = seed('t2'); const row = (corp) => `t2,${corp},${m.i},edge-idrac,T-t2,${m.o},,edge-os,,edge,/data,,`;
  await up(row('KR-EDGE')); await up(row('KR-EDGE2')); ED.applyEdgeChanges({ removes: [{ agent: 'edge-b', name: 't2' }] }, { by: 'adm' });
  assert.equal((await settle('edge-b')).restored, 0); assert.ok(held('t2'));
  const h = (await call('full', 'GET', '/tools/bm-usage/onboard/edge-rows')).j.held.find((x) => x.name === 't2'); assert.deepEqual([h.agent, h.onRow], ['edge-a', false], '남은 엣지를 말한다');
  assert.equal((await call('full', 'POST', '/tools/bm-usage/onboard/held/restore', { name: 't2' })).s, 200); assert.equal(osv('t2').password, 'OS-t2');
  await settle('edge-a');
});

test('R70S-5 ③ 행이 한쪽만 담으면 — 담은 쪽은 지우고, 담지 않은 쪽은 다른 엣지의 제거 대기까지 끝난 뒤 되살린다', async () => {
  const m = seed('t3');
  await up(`t3,KR-EDGE,${m.i},edge-idrac,T-t3,${m.o},,edge-os,,edge,/data,,`);
  ED.applyEdgeChanges({ removes: [{ agent: 'edge-a', name: 't3' }] }, { by: 'adm' });
  await up(`t3,KR-EDGE2,${m.i},edge-idrac,T-t3,,,,,edge,,,`);
  assert.equal((await settle('edge-b', 1)).dropped, 0, '거부가 있으면 그대로'); assert.deepEqual([held('t3').os, held('t3').idrac], [true, true]);
  const r = await settle('edge-b'); assert.deepEqual([r.dropped, r.restored], [0, 0]);
  assert.deepEqual([held('t3').os, held('t3').idrac], [true, false], 'iDRAC 은 B 가 받았다 · OS 는 A 가 아직 열 수 있다'); assert.equal(osv('t3'), undefined);
  assert.equal((await settle('edge-a')).restored, 0, '행이 B 에 있으므로 B 의 다음 인출이 되살린다'); assert.equal((await settle('edge-b')).restored, 1); assert.equal(osv('t3').password, 'OS-t3'); assert.equal(idr('t3'), undefined); assert.equal(held('t3'), undefined);
});

test('R70S 곁가지 — 보관 항목은 되살아날 곳(원래 등록의 법인)의 권한으로 보인다: 새 법인의 관리자는 보지도 되살리지도 못한다', async () => {
  const m = seed('v1', 'vcE');
  await up(`v1,KR-EDGE2,${m.i},edge-idrac,T-v1,${m.o},,edge-os,,edge,/data,,`); ED.applyEdgeChanges({ removes: [{ agent: 'edge-b', name: 'v1' }] }, { by: 'adm' });
  assert.deepEqual([held('v1').corp, held('v1').corps], ['vcE', ['vcE']]);
  const see = async (u) => (await call(u, 'GET', '/tools/bm-usage/onboard/edge-rows')).j.held.some((x) => x.name === 'v1');
  assert.deepEqual([await see('full'), await see('eadm'), await see('fadm')], [true, true, false]);
  const R = (u) => call(u, 'POST', '/tools/bm-usage/onboard/held/restore', { name: 'v1' });
  assert.equal((await R('fadm')).s, 404); assert.equal((await R('efr')).s, 403, '조회는 되지만 원래 법인에 쓰지 못한다'); assert.equal(idr('v1'), undefined);
  assert.equal((await R('eadm')).s, 200); assert.equal(idr('v1').vcenterId, 'vcE');
  // OS · iDRAC 이 다른 법인으로 등록돼 있었으면 두 법인 모두 · 귀속 없는 등록은 전체 범위만
  const raw = (name, a, b) => HOLD.addHold([{ name, corp: 'vcE', agent: 'edge-a', os: { ...osv('v1'), id: `o-${name}`, name, host: `os-${name}.test`, vcenterId: a }, idrac: { ...idr('v1'), id: `i-${name}`, name, host: `https://i-${name}.test`, serviceTag: '', vcenterId: b } }]);
  assert.equal(raw('v2', 'vcE', 'vcF').ok, true); assert.equal(raw('v3', '', '').ok, true);
  const list = async (u) => (await call(u, 'GET', '/tools/bm-usage/onboard/edge-rows')).j.held.map((x) => x.name).filter((n) => /^v[23]$/.test(n)).sort();
  assert.deepEqual([await list('full'), await list('eadm'), await list('fadm'), await list('efr')], [['v2', 'v3'], [], [], ['v2']]);
  const R2 = async (u, name) => (await call(u, 'POST', '/tools/bm-usage/onboard/held/restore', { name })).s;
  assert.deepEqual([await R2('eadm', 'v2'), await R2('efr', 'v2'), await R2('efr', 'v3'), await R2('eadm', 'v3')], [404, 403, 404, 404]); assert.deepEqual([await R2('full', 'v2'), await R2('full', 'v3')], [200, 200]);
});
