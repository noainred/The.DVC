import './_isolateConfig.js';
/**
 * Monitoring 설정 연동 · 쉬운 등록 — 결함 반복 점검 2회차(2026-12-05 · 5축 + 반증) 회귀 시험.
 *   후보 · 재현 스크립트는 docs/design/monitoring-autoreg/README.md §14.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripComments } from './_stripComments.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = (p) => stripComments(fs.readFileSync(path.join(HERE, '..', 'src', p), 'utf8'));

const S = await import('../src/svcmon/store.js');
const TRI = await import('../src/svcmon/trial.js');
const AU = await import('../src/audit.js');

const okSync = (agents) => agents.map((agent) => ({ agent, ok: true }));
const edgeDeps = { executes: false, assignments: [], sync: okSync };
const tcp = (name, port, extra = {}) => ({ name, type: 'tcp', port, intervalSec: 60, ...extra });
function seed(rows) {
  const r = S.bulkAddTargets(rows.map((x) => ({ kind: 'infra', path: 'R2', host: '10.0.0.1', enabled: false, ...x })), { dedup: false });
  assert.equal(r.committed, true, JSON.stringify(r.errors));
  S.flushStore();
  const byName = new Map(S.listTargets().map((x) => [x.name, x]));
  return rows.map((x) => byName.get(x.name));
}
const auditSince = (at) => (AU.listAudit({ limit: 500 }).items || []).filter((e) => e.at >= at);

/* ── 라우트 하니스 ── */
let server; let base; let who = null;
before(async () => {
  const express = (await import('express')).default;
  const { svcmonRouter } = await import('../src/routes/svcmon.js');
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = who; next(); });
  app.use('/api/svcmon', svcmonRouter);
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/svcmon`;
});
after(() => { try { server?.close(); } catch { /* */ } });
const ADMIN = { username: 'alice', role: 'admin' };
const call = async (method, p, user, body) => {
  who = user;
  const r = await fetch(`${base}${p}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  let json = null; try { json = await r.json(); } catch { /* */ }
  return { status: r.status, json };
};

test('A2-2 — 사람 수정 여럿은 판정별로 묶어 취소한다(되돌림 · 엣지 배정 굳히기가 묶음마다 1회 — 대상마다 부르면 겹친 수만큼 다시 썼다)', () => {
  TRI._resetTrialForTest();
  const N = 40;
  const xs = seed(Array.from({ length: N }, (_, i) => ({ name: `r22-${i}`, agent: `edge-r22-${i % 4}`, tests: [tcp('TCP 22', 22)] })));
  TRI.startTrial(xs.map((x) => x.id), { deps: edgeDeps });
  assert.equal(TRI.pendingTrials().length, N);
  assert.ok(xs.every((x) => S.getTarget(x.id).enabled !== false), '시험이 켰다');
  // 30개는 주소 변경(되돌림) · 5개는 사람이 끔(사용/중지) · 5개는 이름만(잇기)
  const pairs = xs.map((x, i) => {
    const bf = structuredClone(S.getTarget(x.id));
    if (i < 30) S.updateTarget(x.id, { host: `10.9.0.${i + 1}` });
    else if (i < 35) S.setEnabledMany({ targets: [x.id], enabled: false, human: true });
    else S.updateTarget(x.id, { name: `r22-renamed-${i}` });
    return [bf, S.getTarget(x.id)];
  });
  let syncCalls = 0; let setCalls = 0;
  const deps = { sync: (agents) => { syncCalls += 1; return okSync(agents); }, setEnabled: (a) => { setCalls += 1; return S.setEnabledMany(a); } };
  const at = new Date().toISOString();
  const n = TRI.noteHumanEditMany(pairs, { actor: 'alice', deps });
  assert.equal(n, 35, '되돌림 30 + 사용/중지 5 · 이름만 5 는 잇는다');
  assert.equal(syncCalls, 1, '엣지 배정 굳히기는 묶음당 한 번');
  assert.equal(setCalls, 1, '중지로 되돌리기는 묶음당 한 번');
  assert.equal(TRI.pendingTrials().length, 5, '이름만 바뀐 5건은 시험을 잇는다');
  assert.ok(xs.slice(0, 30).every((x) => S.getTarget(x.id).enabled === false), '주소가 바뀐 대상은 시험 전처럼 중지');
  assert.match(TRI.trialOf(xs[0].id)?.reason || '', /중지로 되돌렸습니다/);
  // A1-1: 되돌림 감사는 조작한 사람 이름으로(시한 초과 되돌림의 'system' 과 가른다)
  const rev = auditSince(at).filter((e) => e.action === 'svcmon.trial.revert');
  assert.equal(rev.length, 1, '되돌림 감사도 묶음당 한 줄');
  assert.equal(rev[0].user, 'alice');
  assert.match(rev[0].detail, /사람의 수정으로 멈춘 시험 30건/);
});

test('A2-2 — 적용 · 사용/중지 라우트는 묶음 함수를 한 번 부른다(소스) · 트리 수정은 조작자를 싣는다', () => {
  const sync = SRC('routes/svcmon/settingsSync.js');
  assert.match(sync, /const trialsStopped = noteHumanEditMany\(\[\.\.\.before\]\.map\(\(\[id, bf\]\) => \[bf, getTarget\(id\)\]\), \{ reason: [^}]*actor: user \}\);/);
  assert.doesNotMatch(sync, /for \(const \[id, bf\] of before\)/, '대상마다 부르지 않는다');
  const tri = SRC('routes/svcmon/trial.js');
  assert.match(tri, /cancelled \+= noteHumanEditMany\(\[\.\.\.before\]\.map\(\(\[id, bf\]\) => \[bf, getTarget\(id\)\]\), \{ actor: user \}\);/);
  const tree = SRC('routes/svcmon/tree.js');
  assert.equal((tree.match(/noteHumanEdit\([^)]*\), \{ actor: req\.user\?\.username \}\)|noteHumanEdit\(before, (t|null), \{ actor: req\.user\?\.username \}\)/g) || []).length, 5);
});

test('A1-2 · A1-3 — 점검만 바꾼 요청은 점검으로 감사 · 바뀐 것 없이 시험만 멈춘 요청도 감사에 남는다', async () => {
  TRI._resetTrialForTest();
  const [w, v] = seed([
    { name: 'r2a-w', agent: '', tests: [tcp('TCP 22', 22), tcp('TCP 80', 80)], enabled: true },
    { name: 'r2a-v', agent: 'edge-r2a', tests: [tcp('TCP 22', 22)] },
  ]);
  let at = new Date().toISOString();
  const r1 = await call('POST', '/targets/enabled', ADMIN, { enabled: false, tests: [{ targetId: w.id, testId: S.getTarget(w.id).tests[1].id }] });
  assert.equal(r1.status, 200);
  assert.equal(S.getTarget(w.id).enabled, true, '대상은 그대로 사용 중');
  let lines = auditSince(at).filter((e) => e.action.startsWith('svcmon.t'));
  assert.equal(lines.length, 1, JSON.stringify(lines));
  assert.equal(lines[0].action, 'svcmon.test.disable');
  assert.equal(lines[0].target, 'r2a-w › TCP 80');
  // 시험이 켠 대상에 '사용'(바뀜 0) — 시험을 멈추고 사람이 고른 상태로 확정한다 → 감사에 남긴다
  TRI.startTrial([v.id], { deps: edgeDeps });
  assert.equal(S.getTarget(v.id).enabled, true);
  at = new Date().toISOString();
  const r2 = await call('POST', '/targets/enabled', ADMIN, { enabled: true, targets: [v.id] });
  assert.equal(r2.json.changed, 0);
  assert.equal(r2.json.trialsCancelled, 1);
  lines = auditSince(at).filter((e) => e.action === 'svcmon.target.enable');
  assert.equal(lines.length, 1, '바뀐 것이 없어도 시험을 멈췄으면 남긴다');
  assert.match(lines[0].detail, /시험 멈춤 1/);
  assert.equal(lines[0].target, 'r2a-v');
});

test('D3 — 중계 토폴로지 IRS 는 토폴로지 규칙대로 중계 엣지 주소 : 중계 포트로 싣는다(IRS 자기 주소:22 는 중앙에서 닿지 않는다)', async () => {
  const RT = await import('../src/relaytopo/store.js');
  const OPS = await import('../src/relaytopo/ops.js');
  const LINKS = await import('../src/linkcheck/settingsLinks.js');
  RT.saveTopology({
    main: { name: 'Main', publicIp: '10.40.0.1', ssh: { port: 22 } },
    sites: [
      { dc: 'PL', edge: { publicIp: '10.40.1.10', privateIp: '192.168.10.10', ssh: { port: 22 } }, irs: { privateIp: '192.168.10.20', ssh: { port: 22 } } },
      { dc: 'US', irs: { privateIp: '192.168.20.20', ssh: { port: 22 } } },   // 엣지 주소가 없으면 직접(규칙과 같게)
    ],
  });
  const raw = RT.loadTopologyRaw();
  const want = OPS.resolveNodeAccess(raw, raw.sites[0], 'irs');
  const built = await LINKS.buildSettingsTargets({ snapshot: { vcenters: [] }, vcenters: [], nsx: [], horizon: [], collectors: [], deploy: [], idrac: [], bmstor: [], gpuPhysical: [], storage: [], sanswitch: [], pdu: [], cvp: [], veeam: [], veeamEm: [], bareos: {}, isidu: {}, llm: {}, remote: {}, capture: [], credentials: [], mail: {}, alerts: {}, ad: {}, upgrade: {}, packages: {}, agentConfig: {} });
  const pl = built.targets.find((x) => x.kind === 'set:relaytopo' && x.ref === 'PL:irs');
  assert.equal(`${pl?.host}:${pl?.port}`, `${want.host}:${want.port}`, '접속 규칙(resolveNodeAccess)과 같은 경로');
  assert.equal(want.port, 4067);
  assert.match(pl.facts.via, /중계 엣지 10\.40\.1\.10:4067/);
  const us = built.targets.find((x) => x.kind === 'set:relaytopo' && x.ref === 'US:irs');
  assert.equal(`${us?.host}:${us?.port}`, '192.168.20.20:22', '엣지가 없는 사이트는 IRS 직접');
  const edge = built.targets.find((x) => x.kind === 'set:relaytopo' && x.ref === 'PL:edge');
  assert.equal(`${edge?.host}:${edge?.port}`, '10.40.1.10:22', '엣지 노드는 그대로');
});

test('A1-4 · A1-5 — 옵션 저장 실패 감사는 시도한 값과 실패를 적는다 · 배너 확인은 409 본문을 실패로 본다(소스)', async () => {
  const route = SRC('routes/svcmon/settingsSync.js');
  assert.match(route, /next\.saved \? `자동 등록 [^`]*` : `자동 등록 \$\{before\.autoKinds\.join\(','\) \|\| '없음'\} → \$\{tried\.join\(','\) \|\| '없음'\} 시도 · 저장 실패\(그대로 둠\)`/);
  // 실제 실패: 상태 파일 저장을 실패하게 — 폴더 자리에 파일을 놓아 원자 쓰기의 rename 이 실패하게 한다
  const SYNC = await import('../src/svcmon/settingsSync.js');
  const { config } = await import('../src/config.js');
  const fsx = await import('node:fs');
  const st = path.join(config.configDir, 'svcmon-settings-sync.json');
  SYNC.getOptions();
  const orig = fsx.default.renameSync;
  fsx.default.renameSync = (a, b) => { if (String(b) === st) { const e = new Error('EIO'); e.code = 'EIO'; throw e; } return orig(a, b); };
  const at = new Date().toISOString();
  let r;
  try { r = await call('PUT', '/settings-sync/options', ADMIN, { autoKinds: ['set:idrac'] }); }
  finally { fsx.default.renameSync = orig; }
  assert.equal(r.status, 500, '저장 실패를 흉내 냈다(util/atomicWrite.js 가 fs.renameSync 로 교체)');
  const line = auditSince(at).find((e) => e.action === 'svcmon.settings-sync.options');
  assert.match(line?.detail || '', /없음 → set:idrac 시도 · 저장 실패/);
  assert.deepEqual(SYNC.getOptions().autoKinds, [], '값은 그대로(1회차 S8)');
  const web = fs.readFileSync(path.join(HERE, '..', '..', 'web', 'src', 'views', 'SvcMonitor.jsx'), 'utf8');
  assert.match(web, /const ackDrift = async \(\) => \{ try \{ requireChanged\(await postJson\('\/svcmon\/settings-sync\/ack', \{\}\)\);/);
});
