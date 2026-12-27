import './_isolateConfig.js';
// v3.111 작업 기록 설계 정렬(구조 제안서 4판 '법인 포탈 작업 기록(전수)' · 결정 D11 · D12) — 설계와 다르던 곳을 고친 것을 고정한다.
//   A2  전 · 후 값 없는 감사 호출은 목록으로 고정(줄기만 — 새 호출이 전 · 후 값 없이 들어오면 실패)
//   A3  쓰기 경로가 있는 모든 사용자 라우터 마운트는 감사 미들웨어 아래(기계 경로는 근거와 함께 따로)
//   A4  인증 앞 단계(401 · 403 · 429 · 400)의 거부도 남는다
//   A6  합친 줄에 대상 목록 · IP 목록 · 첫 · 마지막 시각
//   A8  Content-Disposition: attachment 응답은 경로와 상관없이 내려받기로 남는다 — 첨부를 만드는 곳 전수
//   A10 앞 줄 해시 잇기 · 변조 탐지
//   A12 기간 조회(보관 파일 포함)
//   A15 보관 기간 하한 1,095일
//   A18 묶음 번호 · 사유
//   A1 · A2 실제 라우트(사용자 · 비밀번호)의 전 · 후 값과 비밀 '바뀜'
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { stripComments } from './_stripComments.js';
import { auditCalls } from './_auditCallScan.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(HERE, '..', 'src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');
const walkJs = (dir) => {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walkJs(p)); else if (p.endsWith('.js')) out.push(p);
  }
  return out;
};

let audit; let FILE; let ARCHIVE; let srv; let base;

before(async () => {
  audit = await import('../src/audit.js');
  const { config } = await import('../src/config.js');
  FILE = path.join(config.configDir, 'audit.ndjson');
  ARCHIVE = path.join(config.configDir, 'audit-archive');
  const app = express();
  app.use(express.json());
  // 실제 index.js 처럼: 인증 앞 단계 기록 → (인증 · 요청 제한 — 여기서는 머리말로 흉내) → 감사 미들웨어 → 라우트
  app.use(audit.auditEarlyMiddleware);
  app.use((req, res, next) => {
    const st = Number(req.headers['x-early']);
    if (st) return res.status(st).json({ ok: false });
    req.user = { username: String(req.headers['x-u'] || 'u1') };
    return next();
  });
  app.use('/api', audit.auditMiddleware);
  app.post('/api/t/ok', (_req, res) => res.json({ ok: true }));
  app.post('/api/t/two', (_req, res) => { audit.logAudit({ user: 'u1', action: '첫 줄' }); audit.logAuditMany([{ user: 'u1', action: '둘째' }, { user: 'u1', action: '셋째' }]); res.json({ ok: true }); });
  app.post('/api/t/fail/:id', (_req, res) => res.status(400).json({ ok: false }));
  app.get('/api/t/report', (req, res) => { res.setHeader('Content-Disposition', req.query.inline ? 'inline; filename="r.html"' : 'attachment; filename="r.html"'); res.send('x'); });
  app.get('/api/t/plain', (_req, res) => res.json({ ok: true }));
  app.post('/api/tool-usage', (_req, res) => res.status(400).json({ ok: false }));
  srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(() => { try { srv?.close(); } catch { /* */ } });
beforeEach(() => {
  try { fs.rmSync(FILE, { force: true }); } catch { /* */ }
  try { fs.rmSync(ARCHIVE, { recursive: true, force: true }); } catch { /* */ }
  audit._resetAuditFailWindow();
  audit._resetAuditChainForTest();
});

const raw = () => { try { return fs.readFileSync(FILE, 'utf8').split('\n').filter(Boolean); } catch { return []; } };
const lines = () => raw().map((l) => JSON.parse(l));
const settle = () => new Promise((r) => setTimeout(r, 40));
const call = (method, p, { u = 'u1', early = 0, body } = {}) => fetch(base + p, {
  method, headers: { 'x-u': u, 'content-type': 'application/json', ...(early ? { 'x-early': String(early) } : {}) },
  body: method === 'GET' ? undefined : JSON.stringify(body || {}),
}).then((r) => r.status);

// ───────────────────────────── A3 쓰기 경로 전수 ─────────────────────────────

/** 라우터 스택 순회 — [{ method, path }] (express 4 레이어 모양). */
function routesOf(router) {
  const out = [];
  const walk = (stack, prefix) => {
    for (const l of stack || []) {
      if (l.route) { for (const m of Object.keys(l.route.methods)) out.push({ method: m.toUpperCase(), path: prefix + l.route.path }); continue; }
      if (l.handle && Array.isArray(l.handle.stack)) {
        const p = l.regexp?.fast_slash ? '' : String(l.regexp?.source || '').replace(/^\^/, '').replace(/\\\/\?\(\?=\\\/\|\$\)$/i, '').replace(/\\\//g, '/');
        walk(l.handle.stack, prefix + p);
      }
    }
  };
  walk(router.stack, '');
  return out;
}

// index.js 의 라우터 마운트 — 이름 → [파일, 내보낸 이름]. 새 마운트가 생기면 아래 '마운트 표 전수' 시험이 실패한다(여기에 더할 것).
const ROUTERS = {
  authRouter: ['routes/auth.js', 'authRouter'],
  upgradeRouter: ['routes/upgrade.js', 'upgradeRouter'],
  adminRouter: ['routes/admin.js', 'adminRouter'],
  remoteRouter: ['routes/remote.js', 'remoteRouter'],
  insightsRouter: ['routes/insights.js', 'insightsRouter'],
  svcmonRouter: ['routes/svcmon.js', 'svcmonRouter'],
  capacityRouter: ['routes/capacity.js', 'capacityRouter'],
  pingRouter: ['routes/ping.js', 'pingRouter'],
  api: ['routes/api.js', 'api'],
  collectorRouter: ['routes/collector.js', 'collectorRouter'],
  bmEventsRouter: ['routes/bmEvents.js', 'bmEventsRouter'],
  centralRouter: ['routes/central.js', 'centralRouter'],
  publicApiRouter: ['routes/publicApi.js', 'default'],
  dlSourceRouter: ['routes/dlsource.js', 'dlSourceRouter'],
  metricsExportRouter: ['routes/metricsExport.js', 'metricsExportRouter'],
};
// 사용자 계정이 없는 기계 경로 — 감사 미들웨어(사용자 · 결과)를 달지 않는다. 근거를 적은 것만.
const MACHINE_MOUNTS = {
  collectorRouter: '엣지가 중앙의 수집 토큰으로 받는 명령 — 상태를 바꾸는 명령은 핸들러가 직접 남긴다(아래 수집기 시험이 경로마다 고정) · 거부는 logCollectorDeny',
  bmEventsRouter: '장비(iDRAC) 이벤트 수신 — 경로의 비밀로 받는 기계 신호(사람의 작업 아님)',
  centralRouter: '엣지 ↔ 중앙 개별 토큰 통신 — 엣지 보고 · 회신(사람의 작업은 엣지 쪽 감사와 중앙 관리자 라우트가 남긴다)',
  publicApiRouter: '공개 API(v1) — 연동 키(사람 계정 아님)로 부른다. 쓰기 여섯은 publicApiActions.js 의 문(door)이 거절까지 직접 남긴다(v3.140 — 아래 시험이 경로와 문을 고정)',
  dlSourceRouter: '업그레이드 번들 공개 내려받기 — 쓰기 경로 0 · 사용자 데이터가 아님',
  metricsExportRouter: 'Prometheus 익스포터 — 쓰기 경로 0',
};
const AUDIT_MW = /\b(auditMiddleware|auditRouteOwnedMiddleware|auditSensitiveReadMiddleware)\b/;

test('A3 — index.js 마운트 표 전수: 사용자 라우터는 모두 감사 미들웨어 아래 · 기계 경로는 근거 목록에만', () => {
  const src = stripComments(read('index.js'));
  const mounts = [...src.matchAll(/app\.use\(\s*'([^']+)'\s*,([^;]*?)\);/g)]
    .map((m) => ({ at: m[1], args: m[2], router: (m[2].match(/(\w+)\s*$/) || [])[1] }))
    .filter((m) => /Router$|^api$/.test(m.router || ''));
  const names = mounts.map((m) => m.router).sort();
  assert.deepEqual(names, Object.keys(ROUTERS).sort(), `마운트 표가 바뀌었다 — 이 시험의 ROUTERS 를 갱신하고 감사 판단을 적을 것: ${names.join(', ')}`);
  for (const m of mounts) {
    if (MACHINE_MOUNTS[m.router]) { assert.doesNotMatch(m.args, AUDIT_MW, `${m.at}: 기계 경로로 적었는데 감사 미들웨어가 있다 — 목록을 고칠 것`); continue; }
    assert.match(m.args, AUDIT_MW, `${m.at} (${m.router}) 에 감사 미들웨어가 없다 — 쓰기 · 거부가 기록되지 않는다`);
  }
  // 인증 앞 단계 기록(A4)은 전역 요청 제한 앞에 있어야 한다(429 도 남긴다).
  const iEarly = src.indexOf('app.use(auditEarlyMiddleware)');
  const iRate = src.indexOf('app.use(rateLimit(');
  assert.ok(iEarly > 0 && iRate > 0 && iEarly < iRate, 'auditEarlyMiddleware 는 rateLimit 앞에');
});

test('A3 — 라우터 스택 순회: 감사 없는 마운트의 쓰기 경로는 근거 목록과 정확히 같다(새 경로는 실패)', async () => {
  const writes = {};
  for (const [name, [file, exp]] of Object.entries(ROUTERS)) {
    const mod = await import(path.join(SRC, file));
    writes[name] = routesOf(mod[exp]).filter((r) => r.method !== 'GET' && r.method !== 'HEAD').map((r) => `${r.method} ${r.path}`);
  }
  // 감사 미들웨어 아래 마운트는 쓰기 경로가 있어야 의미가 있다(순회가 비어 버리면 이 시험이 아무것도 안 보는 것 — 순회 자체를 고정).
  for (const n of ['adminRouter', 'api', 'authRouter', 'insightsRouter', 'svcmonRouter', 'remoteRouter', 'upgradeRouter', 'pingRouter']) {
    assert.ok(writes[n].length > 0, `${n} 의 쓰기 경로를 하나도 찾지 못했다(순회 고장)`);
  }
  assert.ok(writes.api.length > 300, `api 쓰기 경로 수 ${writes.api.length}`);
  assert.deepEqual(writes.capacityRouter, [], '/api/capacity 는 쓰기가 없어 민감 조회 판만 단다 — 쓰기가 생기면 auditMiddleware 로 바꿀 것');
  // v3.140: 연동 키의 쓰기 — 경로마다 문(door — 어디서 끝나든 logAudit 한 줄)을 지나는 것만. 동작 · 거절이 실제로 남는지는 publicApiWrite 시험이 본다.
  const { ACTIONS } = await import(path.join(SRC, 'publicapi/allowlist.js'));
  assert.deepEqual(writes.publicApiRouter, ['POST /actions/alarm-mutes', 'DELETE /actions/alarm-mutes/:id', 'POST /actions/issues', 'POST /actions/ping-check', 'POST /actions/backup-jobs/:id/run', 'POST /actions/vm-clone-jobs/:id/run']);
  assert.deepEqual(writes.publicApiRouter, ACTIONS.map((a) => `${a.method} ${a.path.replace('{id}', ':id')}`));
  const pub = (await import(path.join(SRC, 'routes/publicApi.js'))).default;
  const gates = [];
  const walk = (stack) => { for (const l of stack || []) { if (l.route) { if (!l.route.methods.get) gates.push(l.route.stack.at(-1).handle.gate?.kind || `문 없음 ${l.route.path}`); } else if (Array.isArray(l.handle?.stack)) walk(l.handle.stack); } };
  walk(pub.stack);
  assert.deepEqual(gates, ACTIONS.map(() => 'publicAction'));
  assert.deepEqual(writes.dlSourceRouter, []);
  assert.deepEqual(writes.metricsExportRouter, []);
  assert.deepEqual(writes.bmEventsRouter, ['POST /in/:secret']);
  // 수집기(엣지가 중앙 토큰으로 받는 명령): 상태를 바꾸는 것은 핸들러가 직접 남긴다 — 남기지 않는 것은 근거를 적은 것만.
  const COLLECTOR = {
    'POST /bm-usage/snapshot': 'logs', 'POST /bm-usage/focus': 'logs', 'POST /bm-usage/focus/stop': 'logs', 'POST /bm-power': 'logs',
    'POST /set-password': 'logs', 'POST /central-token': 'logs', 'POST /idrac-scan': 'logs', 'POST /bmstor-collect': 'logs', 'POST /upgrade': 'logs',
    'POST /focus-mon/wake': '깨우기 신호 — 대상 · 설정을 바꾸지 않는다(다음 주기를 당긴다)',
    'POST /bm-usage/peer-avg': '조회 — 본문으로 키 목록을 받는 평균 계산(저장 0)',
    'POST /xfer-test': '전송 속도 측정 — 받은 바이트를 버린다(저장 0)',
    'POST /isidu-run': '지금 수집 요청 — 중앙 설정을 다시 받아 큐를 당긴다(대상은 중앙이 정한다)',
    'POST /isidu-test': '연결 시험 — ls -d 만(저장 0)',
    'POST /storage-run': '지금 수집 요청(v3.114) — 중앙 설정을 다시 받아 큐를 당긴다(대상은 중앙이 정한다 · 본문 무시)',
  };
  assert.deepEqual([...writes.collectorRouter].sort(), Object.keys(COLLECTOR).sort(), '수집기 쓰기 경로가 바뀌었다 — 기록 판단을 적을 것');
  const csrc = stripComments(read('routes/collector.js'));
  for (const [k, why] of Object.entries(COLLECTOR)) {
    if (why !== 'logs') continue;
    const p = k.split(' ')[1];
    const i = csrc.indexOf(`collectorRouter.post('${p}'`);
    assert.ok(i >= 0, k);
    const nextI = csrc.indexOf('collectorRouter.', i + 10);
    const body = csrc.slice(i, nextI < 0 ? undefined : nextI);
    assert.match(body, /logAudit\(|logRun\(|auditBm\(|logBmAudit\(/, `${k}: 상태를 바꾸는 명령인데 기록이 없다`);
  }
});

// ───────────────────────────── A2 전 · 후 값 없는 호출 목록(줄기만) ─────────────────────────────

const HAS_CHANGE = /auditChangeFields|\bbefore\s*:|\bafter\s*:|PASSWORD_CHANGED/;
// 2026-12-19(v3.111) 기준 — 라우트 파일별 '전 · 후 값 없는 logAudit 호출 수'. 줄이기만 한다: 늘면 실패(새 호출은 전 · 후 값을 싣을 것 —
//   auditChange.js auditChangeFields), 줄었으면 여기 숫자도 낮출 것(목록이 실제보다 크면 다음 회귀를 못 잡는다).
//   대부분은 실행 · 내보내기 · 시험(바뀌는 레코드가 없는 동작)이다. 등록부성 쓰기부터 줄여 간다(남긴 것 — docs/rules/security-api.md v3.111).
const NO_CHANGE_BASELINE = {
  'routes/admin/apiKeys.js': 4,
  'routes/admin/backupNetSec.js': 6,
  'routes/admin/bmAssets.js': 8,
  'routes/admin/bmOsSuggest.js': 1,
  'routes/admin/centralIpam.js': 8,
  'routes/admin/centralTokens.js': 8,
  'routes/admin/collectWorkers.js': 1,
  'routes/admin/collectorsDc.js': 11,
  'routes/admin/deployLlm.js': 11,
  'routes/admin/dirUsage.js': 2,
  'routes/admin/edgeMove.js': 1,
  'routes/admin/horizonAssign.js': 6,
  'routes/admin/hostAccess.js': 4,
  'routes/admin/hyperv.js': 3,   // v3.136 접속 시험 · 지금 수집 · 전체 수집(바뀌는 레코드가 없는 실행) — 등록 · 수정 · 삭제는 전 · 후 값을 싣는다
  'routes/admin/idracCore.js': 2,
  'routes/admin/idracScan.js': 8,
  'routes/admin/localCollector.js': 1,
  'routes/admin/logAnalysis.js': 1,
  'routes/admin/mail.js': 1,
  'routes/admin/nfsMounts.js': 4,
  'routes/admin/opsSettings.js': 5,
  'routes/admin/peerTrust.js': 1,
  'routes/admin/perfMonitor.js': 5,
  'routes/admin/pwrotate.js': 1,
  'routes/admin/secfeed.js': 1,
  'routes/admin/statusTools.js': 3,
  'routes/admin/toolCategories.js': 1,
  'routes/admin/users.js': 7,
  'routes/admin/vcenters.js': 7,
  'routes/admin/veeam.js': 10,
  'routes/admin/veeamEm.js': 6,
  'routes/api/assetMail.js': 1,
  'routes/api/attach.js': 1,
  'routes/api/backupManage.js': 4,
  'routes/api/backupRun.js': 3,
  'routes/api/bareosBackup.js': 1,
  'routes/api/bareosGroups.js': 1,
  'routes/api/bareosInstall.js': 1,
  'routes/api/bareosManage.js': 1,
  'routes/api/bareosPolicy.js': 1,
  'routes/api/bareosViews.js': 2,
  'routes/api/bmCapacity.js': 1,
  'routes/api/bmCompare.js': 2,
  'routes/api/bmFolders.js': 6,
  'routes/api/bmIdle.js': 1,
  'routes/api/bmOnboard.js': 10,
  'routes/api/bmPerfOps.js': 1,
  'routes/api/bmPlaybookSlo.js': 1,
  'routes/api/bmUsage.js': 9,
  'routes/api/bmstor.js': 7,
  'routes/api/bulletin.js': 1,
  'routes/api/checksLogs.js': 1,
  'routes/api/clusterCheck.js': 1,
  'routes/api/contention.js': 1,
  'routes/api/coreLicense.js': 1,
  'routes/api/costShowback.js': 2,
  'routes/api/credentials.js': 4,
  'routes/api/curUser.js': 2,
  'routes/api/cvp.js': 6,
  'routes/api/cvpBulk.js': 4,
  'routes/api/cvpCfg.js': 6,
  'routes/api/cvpFlow.js': 1,
  'routes/api/cvpNet.js': 2,
  'routes/api/diskBad.js': 5,
  'routes/api/edgeLog.js': 1,
  'routes/api/focusMon.js': 26,
  'routes/api/focusMonAudit.js': 8,
  'routes/api/focusMonBench.js': 5,
  'routes/api/horizonSessions.js': 3,
  'routes/api/hostExport.js': 1,
  'routes/api/hostHygiene.js': 1,
  'routes/api/ipamExport.js': 8,
  'routes/api/isilonDirUsage.js': 10,
  'routes/api/isilonOnefs.js': 1,
  'routes/api/issues.js': 1,
  'routes/api/linkCheck.js': 2,
  'routes/api/migrationReadiness.js': 1,
  'routes/api/osSecurity.js': 3,
  'routes/api/partFaults.js': 6,
  'routes/api/pdu.js': 8,
  'routes/api/periodicReport.js': 4,
  'routes/api/portalCheck.js': 3,
  'routes/api/psInspect.js': 3,
  'routes/api/rack.js': 1,
  'routes/api/relaycheck.js': 2,
  'routes/api/relaytopo.js': 8,
  'routes/api/rma.js': 10,
  'routes/api/sanStorage.js': 7,
  'routes/api/sanSwitch.js': 15,
  'routes/api/serialLookup.js': 1,
  'routes/api/serverCmd.js': 2,
  'routes/api/serverInfo.js': 2,
  'routes/api/sshAccess.js': 1,
  'routes/api/storageMon.js': 11,
  'routes/api/storagePaths.js': 1,
  'routes/api/storageUsage.js': 2,
  'routes/api/svcInventory.js': 2,
  'routes/api/svcStatus.js': 3,
  'routes/api/toolsCapacity.js': 6,
  'routes/api/toolsGuestDisk.js': 2,
  'routes/api/toolsGuestPart.js': 4,
  'routes/api/userMenu.js': 1,
  'routes/api/vcTools.js': 1,
  'routes/api/veeam.js': 8,
  'routes/api/vmAvailability.js': 1,
  'routes/api/vmChanges.js': 1,
  'routes/api/vmClone.js': 9,   // v3.140: '지금 실행' 두 줄은 vmclone/runNow.js 로 옮겼다(이 스캔 밖)
  'routes/api/vmDns.js': 3,
  'routes/api/vmExport.js': 2,
  'routes/api/vmHygiene.js': 3,
  'routes/api/vmLifecycle.js': 1,
  'routes/api/vmSeries.js': 3,
  'routes/api/vmTags.js': 2,
  'routes/api/vmtrack.js': 1,
  'routes/api/wiki.js': 1,
  'routes/api/xferSpeed.js': 3,
  'routes/auth.js': 9,
  'routes/central.js': 3,
  'routes/central/pduSanRoutes.js': 1,
  'routes/collector.js': 10,
  'routes/insights.js': 7,
  'routes/svcmon/edge.js': 3,
  'routes/svcmon/generate.js': 3,
  'routes/svcmon/logs.js': 3,
  'routes/svcmon/settingsSync.js': 5,
  'routes/svcmon/templates.js': 7,
  'routes/svcmon/transfer.js': 3,
  'routes/svcmon/tree.js': 11,
  'routes/svcmon/trial.js': 3,
  'routes/upgrade.js': 3,
};

test('A2 — 전 · 후 값 없는 감사 호출은 목록만큼만(새 호출은 전 · 후 값을 싣는다)', () => {
  const now = {};
  let total = 0; let withChange = 0;
  for (const f of walkJs(path.join(SRC, 'routes'))) {
    const calls = auditCalls(stripComments(fs.readFileSync(f, 'utf8')));
    total += calls.length;
    const n = calls.filter((c) => !HAS_CHANGE.test(c)).length;
    withChange += calls.length - n;
    if (n) now[path.relative(SRC, f).split(path.sep).join('/')] = n;
  }
  assert.ok(total > 400, `호출을 거의 못 찾았다(스캐너 고장?) ${total}`);
  assert.ok(withChange >= 20, `전 · 후 값을 싣는 호출 ${withChange}`);
  const grew = Object.entries(now).filter(([f, n]) => n > (NO_CHANGE_BASELINE[f] || 0)).map(([f, n]) => `${f}: ${NO_CHANGE_BASELINE[f] || 0} → ${n}`);
  assert.deepEqual(grew, [], '전 · 후 값 없는 감사 호출이 늘었다 — auditChangeFields(전, 후) 를 실을 것');
  const shrank = Object.entries(NO_CHANGE_BASELINE).filter(([f, n]) => (now[f] || 0) < n).map(([f, n]) => `${f}: ${n} → ${now[f] || 0}`);
  assert.deepEqual(shrank, [], '줄었다 — 이 시험의 NO_CHANGE_BASELINE 도 낮출 것(줄기만 하는 목록)');
});

test('A2 — 등록부성 쓰기(사용자 · 권한 · 데이터센터 연결 · 스토리지 · SAN · PDU)는 전 · 후 값을 싣는다', () => {
  const must = {
    'routes/admin/users.js': ["'사용자 생성'", "'사용자 수정'", "'사용자 삭제'", "'사용자 비밀번호 설정'", "'기능 권한 매트릭스 변경'", "'기능 권한 매트릭스 초기화'", "'OTP 해제(관리자)'", "'OTP 대리 등록 확정'"],
    'routes/admin/collectorsDc.js': ["'DataCenter 등록'", "'DataCenter 수정'", "'DataCenter 삭제'"],
    'routes/api/sanSwitch.js': ["'SAN 스위치 등록/수정'", "'SAN 스위치 삭제'"],
    'routes/api/storageMon.js': ["'스토리지 장비 저장'", "'스토리지 장비 삭제'"],
    'routes/api/pdu.js': ["'PDU 등록/수정'", "'PDU 삭제'"],
  };
  for (const [f, acts] of Object.entries(must)) {
    const calls = auditCalls(stripComments(read(f)));
    for (const a of acts) {
      const hit = calls.filter((c) => c.includes(a));
      assert.ok(hit.length, `${f} ${a} 호출 없음`);
      for (const c of hit) assert.match(c, HAS_CHANGE, `${f} ${a}: 전 · 후 값 없음`);
    }
  }
  // 결정 D6: vCenter → 데이터센터 · 법인 연결은 vCenter 마다 한 줄(logAuditMany) · 20건 잘림 없음
  const dc = stripComments(read('routes/admin/collectorsDc.js'));
  assert.doesNotMatch(dc, /applied \|\| \[\]\)\.slice\(0, 20\)/, '20건 잘림');
  assert.match(dc, /action: 'vCenter→데이터센터 연결', target: vc,[^\n]*auditChangeFields/);
  assert.match(dc, /action: 'vCenter→DataCenter 할당', target: vc,[^\n]*auditChangeFields/);
});

test('A1 · A2 — 실제 관리자 라우트: 사용자 생성 · 수정 · 비밀번호 · 삭제의 전 · 후 값(비밀은 값 없이 바뀜)', async () => {
  const { adminRouter } = await import('../src/routes/admin.js');
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = { username: 'root', role: 'admin', scope: {} }; next(); });
  app.use('/api/admin', audit.auditMiddleware, adminRouter);
  const s = await new Promise((r) => { const x = app.listen(0, '127.0.0.1', () => r(x)); });
  const go = async (method, p, body) => {
    const r = await fetch(`http://127.0.0.1:${s.address().port}/api/admin${p}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  try {
    const c = await go('POST', '/users', { username: 'aud-u', password: 'Passw0rd!Passw0rd', role: 'viewer', name: '처음', reason: '신규 입사' });
    assert.equal(c.status, 200, JSON.stringify(c.body));
    const u = await go('PATCH', '/users/aud-u', { name: '바뀐 이름', role: 'operator' });
    assert.equal(u.status, 200, JSON.stringify(u.body));
    const pw = await go('POST', '/users/aud-u/password', { password: 'An0ther!Passw0rd' });
    assert.equal(pw.status, 200, JSON.stringify(pw.body));
    const d = await go('DELETE', '/users/aud-u');
    assert.equal(d.status, 200, JSON.stringify(d.body));
    await settle();
  } finally { s.close(); }
  const ls = lines();
  const by = (a) => ls.find((e) => e.action === a && e.target === 'aud-u');
  const cr = by('사용자 생성');
  assert.ok(cr && !cr.before && JSON.parse(cr.after).role === 'viewer', JSON.stringify(cr));
  assert.equal(cr.reason, '신규 입사', 'A1 사유(본문의 선택 칸)');
  assert.ok(cr.batch, 'A18 묶음 번호');
  const up = by('사용자 수정');
  assert.deepEqual(JSON.parse(up.before), { name: '처음', role: 'viewer' });
  assert.deepEqual(JSON.parse(up.after), { name: '바뀐 이름', role: 'operator' });
  const p = by('사용자 비밀번호 설정');
  assert.equal(p.after, JSON.stringify({ password: '(바뀜)' }), '비밀은 값 없이 바뀜만');
  const del = by('사용자 삭제');
  assert.equal(JSON.parse(del.before).role, 'operator');
  assert.ok(!del.after);
  const all = fs.readFileSync(FILE, 'utf8');
  assert.doesNotMatch(all, /Passw0rd/, '비밀번호 원문이 어디에도 없다');
});

// ───────────────────────────── A4 · A5 · A7 인증 앞 단계 · 429 · 건너뛰는 경로 ─────────────────────────────

test('A4 — 감사 미들웨어 앞에서 끝난 거부(401 · 403 · 429 · 413)도 남는다 · 성공 줄은 쓰지 않는다 · 두 줄 없음', async () => {
  for (const st of [401, 403, 429, 413]) assert.equal(await call('POST', '/api/t/ok', { early: st }), st);
  assert.equal(await call('GET', '/api/x/export', { early: 401 }), 401, '민감 조회의 거부도');
  assert.equal(await call('GET', '/api/t/plain', { early: 401 }), 401, '일반 조회는 남기지 않는다');
  assert.equal(await call('POST', '/api/t/ok'), 200);
  assert.equal(await call('POST', '/api/t/fail/1'), 400);
  assert.equal(await call('POST', '/api/central/x', { early: 401 }), 401, '기계 경로는 빼고');
  await settle();
  const ls = lines();
  const early = ls.filter((e) => /인증 · 권한 · 요청 제한 단계/.test(e.action));
  assert.deepEqual(early.map((e) => e.status).sort(), ['401', '401', '403', '413', '429']);
  assert.equal(early.find((e) => e.status === '429').result, 'denied', 'A5: 429 는 거부');
  assert.equal(early.find((e) => e.status === '413').result, 'fail');
  assert.equal(ls.filter((e) => e.target === '/api/t/fail/1').length, 1, '감사 미들웨어가 남긴 실패는 한 줄');
  assert.equal(ls.filter((e) => e.target === '/api/t/ok' && !e.result).length, 1, '성공은 감사 미들웨어 한 줄');
  assert.ok(!ls.some((e) => e.target.startsWith('/api/central')), '기계 경로 없음');
  assert.ok(!ls.some((e) => e.target === '/api/t/plain'));
});

test('A4 — 인증 앞 단계 거부도 합치기 창을 지난다(홍수 방어)', async () => {
  for (let i = 0; i < 40; i += 1) await call('POST', `/api/nope/${i}`, { early: 401, u: 'x' });
  await settle();
  const n = lines().filter((e) => e.status === '401').length;
  assert.equal(n, 1, `열쇠가 라우트 모양이 아닌 '(인증 앞 단계)' 라 경로를 바꿔도 한 줄 — ${n}`);
  audit.flushAuditFailWindow(Date.now() + audit.AUDIT_FAIL_WINDOW_MS + 1000);
  const m = lines().find((e) => e.merged);
  assert.ok(m, '합친 줄');
  assert.equal(m.merged, 39);
});

test('A7 — AUDIT_SKIP 경로도 실패 · 거부는 남긴다', async () => {
  assert.equal(await call('POST', '/api/tool-usage'), 400);
  await settle();
  assert.equal(lines().filter((e) => e.target === '/api/tool-usage' && e.result === 'fail').length, 1);
});

// ───────────────────────────── A6 합친 줄 ─────────────────────────────

test('A6 — 합친 줄에 대상 목록(상한) · IP · 첫 · 마지막 시각', () => {
  const t0 = Date.now();
  for (let i = 0; i < 25; i += 1) {
    audit.auditFailGate('k', { user: 'm', action: 'X (실패)', target: `/api/p/${i}`, result: 'fail', status: '404', ip: `10.0.0.${i % 3}` }, t0 + i * 100);
  }
  audit.flushAuditFailWindow(t0 + audit.AUDIT_FAIL_WINDOW_MS + 5000);
  const m = lines().find((e) => e.merged);
  assert.ok(m, JSON.stringify(lines()));
  assert.equal(m.merged, 24, '첫 줄 뒤 24건');
  assert.equal(m.targets.length, audit.AUDIT_MERGE_TARGETS_MAX, '대상 상한');
  assert.equal(m.moreTargets, 24 - audit.AUDIT_MERGE_TARGETS_MAX, '넘친 대상 수');
  assert.equal(m.targets[0], '/api/p/1');
  assert.deepEqual([...m.ips].sort(), ['10.0.0.0', '10.0.0.1', '10.0.0.2']);
  assert.equal(m.firstAt, new Date(t0 + 100).toISOString());
  assert.equal(m.lastAt, new Date(t0 + 2400).toISOString());
  // 읽기 소독이 새 칸을 지운다면 화면에 안 보인다
  const shown = audit.listAudit({ limit: 10 }).items.find((e) => e.merged);
  assert.ok(shown && shown.targets.length === audit.AUDIT_MERGE_TARGETS_MAX && shown.firstAt === m.firstAt, JSON.stringify(shown));
});

// ───────────────────────────── A8 첨부 응답 ─────────────────────────────

test('A8 — 경로 모양과 상관없이 Content-Disposition: attachment 응답은 내려받기로 남는다(inline 은 아님)', async () => {
  assert.equal(await call('GET', '/api/t/report'), 200);
  assert.equal(await call('GET', '/api/t/report?inline=1'), 200);
  await settle();
  const ls = lines().filter((e) => e.target === '/api/t/report');
  assert.equal(ls.length, 1, JSON.stringify(ls));
  assert.ok(!ls[0].result);
  // 판정 함수 — 대소문자 · 앞 공백
  const r = (v) => audit.isAttachmentResponse({ getHeader: () => v });
  assert.equal(r('Attachment; filename=a'), true);
  assert.equal(r('  attachment'), true);
  assert.equal(r('inline; filename=a'), false);
  assert.equal(r(undefined), false);
  assert.equal(r(['attachment']), true);
});

test('A8 — 첨부 응답을 만드는 곳 전수: 모두 감사 마운트 아래 라우트(또는 근거 있는 예외)', () => {
  const ATTACH = /Content-Disposition['"]?\s*,\s*[`'"]attachment|res\.attachment\(|res\.download\(|['"]content-disposition['"]\s*,\s*[`'"]attachment/i;
  const AUDITED_DIRS = ['routes/admin/', 'routes/api/', 'routes/svcmon/'];
  const AUDITED_FILES = new Set(['routes/insights.js', 'routes/remote.js', 'routes/admin.js', 'routes/api.js', 'routes/svcmon.js', 'routes/upgrade.js', 'routes/ping.js', 'routes/auth.js']);
  const EXCEPT = {
    'util/zip.js': 'sendMaybeZip — 호출처가 감사 마운트 아래인지 아래에서 따로 본다',
    'routes/dlsource.js': '업그레이드 번들 공개 내려받기(사용자 데이터 아님 · 인증 없음 — 엣지 자동 업그레이드)',
  };
  const found = [];
  for (const f of walkJs(SRC)) {
    const rel = path.relative(SRC, f).split(path.sep).join('/');
    if (rel === 'audit.js' || rel === 'util/smtp.js') continue;   // 판정 자체 · 메일 본문의 첨부(응답 아님)
    if (ATTACH.test(stripComments(fs.readFileSync(f, 'utf8')))) found.push(rel);
  }
  assert.ok(found.length > 50, `첨부 응답 파일을 거의 못 찾았다(정규식 고장?) ${found.length}`);
  const bad = found.filter((rel) => !EXCEPT[rel] && !AUDITED_FILES.has(rel) && !AUDITED_DIRS.some((d) => rel.startsWith(d)));
  assert.deepEqual(bad, [], '감사 마운트 밖에서 첨부 응답을 만든다 — 내려받기가 기록되지 않는다');
  const zipUsers = walkJs(SRC).map((f) => path.relative(SRC, f).split(path.sep).join('/'))
    .filter((rel) => rel !== 'util/zip.js' && /\bsendMaybeZip\(/.test(stripComments(read(rel))));
  for (const rel of zipUsers) assert.ok(AUDITED_DIRS.some((d) => rel.startsWith(d)) || AUDITED_FILES.has(rel), `sendMaybeZip 호출처 ${rel}`);
});

// ───────────────────────────── A18 묶음 번호 · 사유 ─────────────────────────────

test('A18 — 한 요청이 남긴 줄은 같은 묶음 번호 · 사유 · 요청마다 다른 번호', async () => {
  assert.equal(await call('POST', '/api/t/two', { body: { reason: '  점검 창 작업  ' } }), 200);
  assert.equal(await call('POST', '/api/t/ok', { body: { reason: 7 } }), 200);
  await settle();
  const ls = lines();
  const two = ls.filter((e) => ['첫 줄', '둘째', '셋째'].includes(e.action));
  assert.equal(two.length, 3);
  assert.ok(two.every((e) => e.batch === two[0].batch && /^[0-9a-f]{12}$/.test(e.batch)), JSON.stringify(two));
  assert.ok(two.every((e) => e.reason === '점검 창 작업'), '사유는 공백을 다듬어 줄마다');
  const ok = ls.find((e) => e.target === '/api/t/ok');
  assert.ok(ok.batch && ok.batch !== two[0].batch, '요청마다 새 번호');
  assert.ok(!('reason' in ok), '문자열이 아닌 사유는 싣지 않는다');
  // 요청 밖의 묶음 호출도 한 번호
  audit.logAuditMany([{ user: 's', action: 'a1' }, { user: 's', action: 'a2' }]);
  const tail = lines().slice(-2);
  assert.ok(tail[0].batch && tail[0].batch === tail[1].batch);
  // 사유 상한
  const long = 'x'.repeat(audit.AUDIT_REASON_MAX + 50);
  assert.equal(audit.auditReasonOf({ body: { reason: long } }), 'x'.repeat(audit.AUDIT_REASON_MAX) + audit.AUDIT_TRUNC_MARK);
});

// ───────────────────────────── A10 이음 · 변조 탐지 ─────────────────────────────

test('A10 — 줄마다 앞 줄 해시를 잇고, 고치거나 지우면 드러난다', async () => {
  for (let i = 0; i < 6; i += 1) audit.logAudit({ user: 'c', action: `줄 ${i}` });
  const rs = raw();
  assert.equal(rs.length, 6);
  assert.equal(JSON.parse(rs[0]).prev, '', '첫 줄은 새로 시작');
  for (let i = 1; i < 6; i += 1) assert.equal(JSON.parse(rs[i]).prev, audit.auditLineHash(rs[i - 1]));
  const ok = audit.verifyAuditChain(rs);
  assert.deepEqual({ linked: ok.linked, breaks: ok.breaks.length, starts: ok.starts.length }, { linked: 5, breaks: 0, starts: 1 });
  // 고침
  const edited = [...rs]; edited[2] = edited[2].replace('줄 2', '줄 X');
  assert.deepEqual(audit.verifyAuditChain(edited).breaks.map((b) => b.i), [3], '고친 줄의 다음 줄에서 끊긴다');
  // 지움
  const removed = rs.filter((_, i) => i !== 3);
  assert.deepEqual(audit.verifyAuditChain(removed).breaks.map((b) => b.i), [3]);
  // 옛 줄(prev 없음) 뒤에 이어 붙여도 이어진다
  fs.writeFileSync(FILE, `${JSON.stringify({ at: new Date().toISOString(), user: 'old', action: '옛 줄' })}\n`);
  audit._resetAuditChainForTest();
  audit.logAudit({ user: 'c', action: '새 줄' });
  const r2 = audit.verifyAuditChain(raw());
  assert.deepEqual({ legacy: r2.legacy, linked: r2.linked, breaks: r2.breaks.length }, { legacy: 1, linked: 1, breaks: 0 });
  // 줄바꿈 없이 끝난 조각 — 새 줄과 붙지 않는다
  fs.appendFileSync(FILE, '{"at":"2026-01-01T00:00:00.000Z","user":"half"');
  audit.logAudit({ user: 'c', action: '조각 뒤' });
  const last = raw().at(-1);
  assert.equal(JSON.parse(last).action, '조각 뒤');
  // 다른 프로세스(콘솔 도구)가 붙인 줄 뒤에도 잇는다
  fs.appendFileSync(FILE, `${JSON.stringify({ at: new Date().toISOString(), user: 'tool', action: '도구 줄' })}\n`);
  audit.logAudit({ user: 'c', action: '도구 뒤' });
  const rs3 = raw();
  assert.equal(JSON.parse(rs3.at(-1)).prev, audit.auditLineHash(rs3.at(-2)));
  // 파일 전체 검사(보관 → 지금)
  const v = await audit.verifyAuditFiles();
  assert.equal(v.ok, true);
  assert.ok(v.lines >= 4);
});

// ───────────────────────────── A12 기간 조회 ─────────────────────────────

test('A12 — 기간 조회는 보관 파일까지 · 시각으로 거르고 · 형식이 틀리면 거절', async () => {
  // 기준 시각은 지금을 달 첫날 0시(UTC)로 떨어뜨려 고정(docs/rules/common.md — 고정 epoch 는 해가 지나면 보관 기간 밖으로 밀린다)
  const n = new Date(); const M0 = Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), 1);
  const monthAgo = (k, day) => { const d = new Date(M0); d.setUTCMonth(d.getUTCMonth() - k); d.setUTCDate(day); d.setUTCHours(1); return d; };
  const ymOf = (d) => d.toISOString().slice(0, 7);
  const dayOf = (d) => d.toISOString().slice(0, 10);
  const old1 = monthAgo(24, 5); const old2 = monthAgo(24, 20); const yr = monthAgo(12, 2);
  fs.mkdirSync(ARCHIVE, { recursive: true });
  const mk = (at, action, extra = {}) => JSON.stringify({ at: at.toISOString(), user: 'r', action, target: '', detail: '', ip: '', ...extra });
  fs.writeFileSync(path.join(ARCHIVE, `audit-${ymOf(old1)}.ndjson`), `${mk(old1, '오래된 작업', { reason: '감사 대응' })}\n${mk(old2, '범위 밖')}\n`);
  fs.writeFileSync(path.join(ARCHIVE, `audit-${ymOf(yr)}.ndjson`), `${mk(yr, '작년 작업')}\n`);
  audit.logAudit({ user: 'r', action: '지금 작업' });
  const from = dayOf(monthAgo(25, 1));
  const tomorrow = dayOf(new Date(Date.now() + 86_400_000));
  const a = await audit.searchAuditRange({ from: dayOf(monthAgo(24, 1)), to: dayOf(monthAgo(24, 10)) });
  assert.equal(a.ok, true, JSON.stringify(a));
  assert.deepEqual(a.items.map((e) => e.action), ['오래된 작업']);
  assert.equal(a.items[0].reason, '감사 대응');
  const b = await audit.searchAuditRange({ from, to: tomorrow });
  assert.deepEqual(b.items.map((e) => e.action), ['지금 작업', '작년 작업', '범위 밖', '오래된 작업'], '최신 먼저');
  const q = await audit.searchAuditRange({ from, to: tomorrow, q: '감사 대응' });
  assert.deepEqual(q.items.map((e) => e.action), ['오래된 작업'], '검색어가 사유 칸도 본다');
  assert.equal((await audit.searchAuditRange({ from: 'x', to: tomorrow })).code, 'bad-range');
  assert.equal((await audit.searchAuditRange({ from: tomorrow, to: from })).code, 'bad-range');
  assert.equal((await audit.searchAuditRange({ from: dayOf(monthAgo(40, 1)), to: tomorrow })).code, 'bad-range', '보관 기간 + 두 달 넘음');
  const capped = await audit.searchAuditRange({ from, to: tomorrow }, { maxMatch: 2 });
  assert.equal(capped.capped, true);
  assert.deepEqual(capped.items.map((e) => e.action), ['지금 작업', '작년 작업'], '상한이면 최신을 남긴다');
  const part = await audit.searchAuditRange({ from, to: tomorrow }, { maxBytes: 10 });
  assert.equal(part.partial, true, '바이트 상한이면 부분 결과라고 밝힌다');
  // 키 변경 기록(접두 조회)도 보관 파일로 이어 찾는다
  const pre = await audit.listAuditByActionPrefix(['오래된']);
  assert.deepEqual(pre.map((e) => e.action), ['오래된 작업']);
});

// ───────────────────────────── A15 보관 하한 ─────────────────────────────

test('A15 — 보관 기간은 1,095일 아래로 내려가지 않는다(작은 값은 무시)', () => {
  assert.equal(audit.AUDIT_RETENTION_MIN_DAYS, 1095);
  assert.deepEqual(audit.auditRetentionDaysOf('30'), { days: 1095, ignored: 30 });
  assert.deepEqual(audit.auditRetentionDaysOf('2000'), { days: 2000, ignored: null });
  assert.deepEqual(audit.auditRetentionDaysOf(undefined), { days: 1095, ignored: null });
  // 정리 함수에 작은 기간을 넘겨도 3년 안의 달은 지우지 않는다
  fs.mkdirSync(ARCHIVE, { recursive: true });
  const now = Date.now();
  const ym = (t) => new Date(t).toISOString().slice(0, 7);
  const recent = ym(now - 400 * 86_400_000);
  fs.writeFileSync(path.join(ARCHIVE, `audit-${recent}.ndjson`), '{}\n');
  fs.writeFileSync(path.join(ARCHIVE, `audit-${ym(now)}.ndjson`), '{}\n');
  assert.equal(audit.pruneAuditArchive(now, 30), 0, '30일을 넘겨도 하한 3년');
  assert.ok(fs.existsSync(path.join(ARCHIVE, `audit-${recent}.ndjson`)));
});

// ───────────────────────────── A9 원격 콘솔(WS) ─────────────────────────────

test('A9 — 원격 콘솔 연결 기록: 수립은 대상(매핑 → 호스트:포트) · 원격 계정과 함께 · 거부는 합치기 창 · 비밀은 없음', async () => {
  const R = await import('../src/proxy/remoteAudit.js');
  const m = { id: 'm-1', targetHost: '10.1.2.3', targetPort: 22 };
  R.auditRemote({ kind: 'ssh', phase: 'auth', user: { username: 'op' }, mapping: m, result: 'ok', account: 'root', ip: '1.1.1.1' });
  for (let i = 0; i < 5; i += 1) R.auditRemote({ kind: 'rdp', phase: 'connect', user: { username: 'op' }, mapping: null, mappingId: `x${i}`, result: 'fail', status: 404, reason: 'RDP 매핑 없음' });
  R.auditRemote({ kind: 'ssh', phase: 'upgrade', user: null, mappingId: 'm-9', result: 'denied', status: 401 });
  const ls = lines();
  const ok = ls.find((e) => e.action === '원격 SSH 연결 수립');
  assert.deepEqual({ target: ok.target, detail: ok.detail, user: ok.user, ip: ok.ip, result: ok.result }, { target: '매핑 m-1 → 10.1.2.3:22', detail: '원격 계정 root', user: 'op', ip: '1.1.1.1', result: undefined });
  const fails = ls.filter((e) => e.action === '원격 RDP 연결 (실패)');
  assert.equal(fails.length, 1, '대상을 바꿔 가며 줄을 늘리지 못한다(열쇠에 대상 없음)');
  assert.equal(fails[0].target, '매핑 x0(없음)');
  const up = ls.find((e) => e.action === '원격 SSH 연결 (거부)');
  assert.equal(up.target, '매핑 m-9', '업그레이드 단계(매핑을 찾기 전)는 없음이라 적지 않는다');
  assert.equal(up.user, 'anonymous');
  // 두 게이트웨이 모두 연결 수립(ready)에서 ok 를 남긴다
  for (const f of ['proxy/sshGateway.js', 'proxy/guacdTunnel.js']) {
    const s = stripComments(read(f));
    assert.match(s, /\bra\('ok'\)/, `${f}: 연결 수립 기록`);
    assert.match(s, /auditRemote\(\{ kind: '(?:ssh|rdp)', phase: 'upgrade'/, `${f}: 업그레이드 거부 기록`);
  }
  // 티켓 발급 줄에 대상(화면이 보내는 매핑 id)
  assert.match(stripComments(read('routes/remote.js')), /res\.locals\.auditDetail = ticketAuditDetail\(req\)/);
});
