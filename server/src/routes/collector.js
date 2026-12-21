/**
 * Collector-agent export endpoint. Mounted OUTSIDE the user-auth middleware and
 * guarded by a shared token (COLLECTOR_TOKEN) so datacenter agents can be pulled
 * by the central portal without user accounts. Disabled when no token is set.
 */
import { Router } from 'express';
import express from 'express';
import { sealScanVerify, rejectSealedInput } from '../security/sealedInput.js'; // 보안 잔여 11-27 G2 후속 S-3: 이 라우터는 전역 파서 앞이라 비밀을 쓰는 곳에 직접
import os from 'node:os';
import { config, currentVersion } from '../config.js';
import { buildExport } from '../collector/agent.js';
import { registryLoadError as idracRegistryLoadError, loadRegistry as loadIdracRegistry } from '../idrac/registry.js'; // v2.743(감사 EDGE-01) · v3.50 하드웨어 이벤트 로그(등록부에서 서버 찾기)
import { reqTimeoutMs } from '../util/envTimeout.js';   // v3.52 원격 전원 엣지 상한(BM_POWER_EDGE_MAX — 범위 닫힌 수 해석)
import { summarizeRegistryError } from '../util/registryCore.js'; // v2.744(리드 후속 RY): 503 사유는 요약(원문 없음)
import { upgradeManager } from '../upgrade/manager.js';
import { holdPushIfBusy, clearPushHold } from '../upgrade/pushHold.js';   // 51회차 #3
import { tokenMatches } from '../util/secureCompare.js';
import { upgradeFromBundleBytes, restartProcess, bundleShaIssue } from '../upgrade/upgrade.js';
import { decodeManifestHeader, MANIFEST_HEADER } from '../upgrade/signature.js'; // v2.730(검토 S-10): push 의 서명 manifest
import { setLocalPassword } from '../auth/auth.js';
import { logAudit } from '../audit.js';
import { runLocalIdracScan } from '../idrac/localScan.js';
import { collectMany as bmstorCollectMany } from '../bmstor/collect.js';
import { tryAcquireScan, releaseScan } from '../idrac/scanPoller.js'; // v2.612 EDGE2612-01: 스캔 잠금 공유
import { checkpointConfigDbs } from '../upgrade/dbCheckpoint.js';
import { wrapAsyncRouter } from '../util/asyncRoute.js';
import { getCollectorDenyStats, _resetCollectorDenyStats, logCollectorDeny } from '../collector/denyLog.js'; // v2.579
import { edgeIsiduNudge, edgeIsiduTest } from '../isidu/edgeOps.js'; // v2.736 — 정적 import(엣지 로그 표가 부팅 모듈만 읽는다)
import { edgeStorageNudge } from '../storage/edgeOps.js'; // v3.114 — 스토리지 '바로 수집'(같은 이유로 정적 import)
import { wakeFocusMon } from '../agent/focusMonWorker.js'; // v2.976 집중 모니터링 — 중앙이 수집 시작 때 한 번 깨운다

export const collectorRouter = Router();
// v2.574 BUG-03: express 4 는 async 핸들러의 throw 를 잡지 않아 그 요청이 **응답 없이
// 매달린다**(소켓 fd 가 잡힌다). 라우트를 등록하기 **전에** 감싸 전역 에러 핸들러로 보낸다.
// ⚠ 라우트 등록보다 아래로 옮기지 말 것 — 그 뒤에 등록된 것만 보호된다.
wrapAsyncRouter(collectorRouter);

// Verify the shared collector token on a request (상수시간 비교).
function checkToken(req) {
  if (!config.collector.token) return false;
  const token = req.get('X-Collector-Token') || (req.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  return tokenMatches(token, config.collector.token);
}

/*
 * v2.741(EDGE-02): JSON 본문을 받는 POST 는 **토큰을 먼저 보고 그 뒤에** 본문을 읽는다(`/upgrade` 와 같은 순서).
 *  예전에는 index.js 의 전역 `express.json({limit:'1mb'})` 가 이 라우터 마운트보다 앞에 있어, 토큰 없는 요청도 1MB 까지
 *  읽고 JSON.parse 했고 각 라우트에 적힌 `express.json({limit:'4kb'…})` 는 **한 번도 적용되지 않았다**(body-parser 는
 *  req._body 가 이미 참이면 건너뛴다). 이제 index.js 가 이 라우터를 전역 파서보다 **먼저** 마운트하고, 라우트마다
 *  tokenFirst → 라우트 파서 순서다. 이 라우터에서 전역 파서에 기대던 경로는 없다(POST 전부가 자기 파서를 갖는다 —
 *  /xfer-test 는 스트림, /upgrade 는 raw). ⚠ 새 JSON POST 를 더하면 tokenFirst 와 라우트 파서를 **함께** 붙일 것 —
 *  없으면 req.body 가 비어 있다.
 */
function tokenFirst(name) {
  return (req, res, next) => {
    if (!config.collector.token) { logCollectorDeny(req, name); return res.status(404).json({ ok: false, reason: 'collector 비활성화(COLLECTOR_TOKEN 미설정)' }); }
    if (!checkToken(req)) { logCollectorDeny(req, name); return res.status(403).json({ ok: false, reason: '토큰 불일치' }); }
    next();
  };
}

// 인증 거부 기록은 v2.579 에 `collector/denyLog.js` 로 옮겼다(ARCH-03 — collector/agent 가 이 라우트
// 파일을 import 하던 순환 제거). 테스트 하니스가 이 파일에서 두 이름을 가져가므로 재수출한다.
export { getCollectorDenyStats, _resetCollectorDenyStats };

collectorRouter.get('/export', async (req, res) => {
  if (!config.collector.token) {
    logCollectorDeny(req, 'export');
    return res.status(404).json({ error: 'collector export 비활성화 (COLLECTOR_TOKEN 미설정)' });
  }
  if (!checkToken(req)) {
    logCollectorDeny(req, 'export');
    return res.status(403).json({ error: '토큰 불일치' });
  }
  try {
    // v2.743(감사 EDGE-01): iDRAC 등록부를 읽지 못했으면 **빈 목록을 2xx 로 보내지 않는다**. 예전에는 200 + servers:[]·전력 0 을
    //   표지 없이 보내 중앙이 그 법인의 위임 서버·원격 전력을 통째로 지웠다. 503 이면 중앙 puller 는 실패로 보고 직전 스냅샷을 유지한다
    //   (setCollectorServers 를 부르지 않는다 — 구버전 중앙도 비-2xx 는 실패다). 응답 전후 두 번 본다(사이에 손상이 드러난 경우).
    const sdSince = typeof req.query.sdSince === 'string' ? req.query.sdSince : null;
    const before = idracRegistryLoadError();
    if (before) return idracRegistryUnreadable(res, before);
    // v2.742(감사 EDGE-01): 중앙이 마지막으로 저장한 커서 — 그 뒤로 바뀌지 않은 서버의 센서 상세는 뺀다(collector/agent.js). 없으면 전량.
    const out = await buildExport({ sdSince });
    const after = idracRegistryLoadError();
    if (after) return idracRegistryUnreadable(res, after);
    res.json(out);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * v2.743(감사 EDGE-01): 엣지 iDRAC 등록부를 읽지 못함 → **지속형 503**. 머리는 중앙의 지속형 503(routes/central.js
 *   PERSISTENT_503_RETRY_AFTER_SEC — 60초 · no-store)과 같은 값이다(이 상태는 400·800ms 뒤에도 그대로다). 본문 `reason` 은 기계 판정용
 *   코드이고 중앙 puller 가 읽어 상태·통신 지도 사유(pull-edge-registry)로 싣는다.
 *   ⚠ v2.744(리드 후속 RY): `detail`·`error` 는 사유 **요약**(summarizeRegistryError — 분류 + 줄·칸·위치 숫자 + 시스템 오류 코드)이다. 예전에는
 *     '비밀 없음' 이라 적고 등록부 로드 오류 원문(V8 JSON.parse 메시지 = 오류 위치 앞뒤 원문 약 10자 — 손상된 idrac.json 의 평문 비밀번호 조각)을
 *     실어, 중앙 puller 가 그것을 수집 서버 상태 error 로 저장해 수집 서버 화면·통신 지도에 보였다(재현). 원문은 이 엣지의 보존본 파일에 있다.
 *     `registryError` 는 같은 요약의 기계 판정용 필드(code·line·column·position·sysCode — 숫자·코드만)다. 구버전 중앙은 모르는 필드라 무시한다.
 */
export const EDGE_EXPORT_503_RETRY_AFTER_SEC = 60;
const EDGE_EXPORT_503_HEADERS = Object.freeze({ 'Retry-After': String(EDGE_EXPORT_503_RETRY_AFTER_SEC), 'Cache-Control': 'no-store' });
function idracRegistryUnreadable(res, err) {
  const sum = summarizeRegistryError(err);
  return res.status(503).set(EDGE_EXPORT_503_HEADERS).json({
    ok: false, reason: 'registryUnreadable', registry: 'idrac',
    // v2.744(감사 EDGE-04): 엣지 정체 — 정상 export·/ping 과 같은 값(비밀 없음). 중앙의 수집 서버 상태는 인메모리라, 중앙 재시작 뒤
    //   처음부터 이 503 이면 버전을 알 길이 없어 '버전 미상'(iLO 전용 스캔 보류·파트 장애/CVP 판정)이 등록부 복구 때까지 이어졌다.
    //   구버전 중앙은 모르는 필드라 무시한다.
    version: currentVersion(), agent: config.agent.name || '', hostname: os.hostname(),
    detail: sum?.text || '', at: Number.isFinite(err?.at) ? err.at : null,
    registryError: sum ? { code: sum.code, line: sum.line, column: sum.column, position: sum.position, sysCode: sum.sysCode } : null,
    error: `엣지 iDRAC 등록부(idrac.json)를 읽지 못했습니다${sum?.text ? ` — ${sum.text}` : ''}`,
  });
}

// Lightweight liveness probe for the admin "테스트" button (no power payload).
collectorRouter.get('/ping', (req, res) => {
  if (!config.collector.token) { logCollectorDeny(req, 'ping'); return res.status(404).json({ ok: false }); }
  if (!checkToken(req)) { logCollectorDeny(req, 'ping'); return res.status(403).json({ ok: false }); }
  // agent/hostname(v2.424): 중앙이 '이 URL 이 실제로 어느 엣지에 닿았는지' 확인한다 — 엣지A 포트포워딩으로 엣지B 를
  // 등록한 토폴로지에서 포워딩이 A 자신으로 되돌아오거나 자기등록 URL 이 A 를 가리키는 사고를 드러낸다.
  res.json({ ok: true, datacenter: config.collector.datacenter || '', version: currentVersion(), agent: config.agent.name || '', hostname: os.hostname() });
});

/**
 * 엣지 로그 + 진행상태(v2.549 — 사용자 요청 "진행상태를 edge 의 로그를 읽어와서 확인").
 *
 * 중앙이 **필요할 때만** 당긴다 — 상시 트래픽 0. `collector/puller.js:23` 이 이미 같은 경로로
 * `/export` 를 당기고 있으므로 **새 네트워크 허용이 필요 없다**.
 *
 * ⚠ 이 응답에는 그 법인 포탈의 콘솔 로그가 들어 있다(호스트명·IP 가 흔하다). 그래서
 *   ① COLLECTOR_TOKEN 게이트(다른 엔드포인트와 같다) ② `edgelog/redact.js` 가 출구에서 비밀을 가림
 *   ③ 중앙 화면은 admin 전용(`routes/api/edgeLog.js`) — **셋을 같이 지킬 것.**
 * ⚠ 본문 크기는 `limit`(기본 400줄·최대 1,000줄)이 막는다. 잘린 것은 `logs.truncated` 로 밝힌다.
 */
collectorRouter.get('/edge-log', async (req, res) => {
  if (!config.collector.token) { logCollectorDeny(req, 'edge-log'); return res.status(404).json({ ok: false, reason: 'collector 비활성화(COLLECTOR_TOKEN 미설정)' }); }
  if (!checkToken(req)) { logCollectorDeny(req, 'edge-log'); return res.status(403).json({ ok: false, reason: '토큰 불일치' }); }
  try {
    const { collectEdgeLog } = await import('../edgelog/collect.js');
    const snap = await collectEdgeLog({
      since: req.query.since, level: req.query.level,
      limit: req.query.limit, withStatus: String(req.query.status ?? '1') !== '0',
    });
    res.json({ ok: true, ...snap });
  } catch (err) {
    // 무음 실패 금지 — 중앙이 '왜 못 읽었는지' 를 화면에 적을 수 있어야 한다.
    res.status(500).json({ ok: false, reason: String(err?.message || err).slice(0, 300) });
  }
});

/**
 * 엣지가 종합한 **베어메탈 사용률**(v2.554 — 사용자 지시 "엣지에서 종합하고 중앙으로 전달은
 * 중앙에서 조회할때만 한다").
 *
 * 중앙이 **필요할 때만** 당긴다 — 상시 push 0. `/edge-log` 와 **같은 url·같은 토큰**이므로
 * 새 네트워크 허용이 필요 없다.
 *
 * ⚠ 이 응답에는 그 법인 서버 이름·서비스태그·iDRAC 주소가 들어 있다(자격증명은 없다 —
 *   `publicTarget()` 이 뺀다). 그래서 ① COLLECTOR_TOKEN 게이트 ② 중앙 화면은 tools 권한 +
 *   vCenter scope(`routes/api/bmUsage.js`) — 둘을 같이 지킬 것.
 * ⚠ 수집이 꺼져 있어도 **200 + `enabled:false`** 로 답한다 — 중앙이 '안 켰다' 와 '못 읽었다' 를
 *   구분할 수 있어야 한다(v2.517 `sendStatusOnly` 규약).
 */
collectorRouter.get('/bm-usage', async (req, res) => {
  if (!config.collector.token) { logCollectorDeny(req, 'bm-usage'); return res.status(404).json({ ok: false, reason: 'collector 비활성화(COLLECTOR_TOKEN 미설정)' }); }
  if (!checkToken(req)) { logCollectorDeny(req, 'bm-usage'); return res.status(403).json({ ok: false, reason: '토큰 불일치' }); }
  try {
    const { buildBmUsageEnvelope } = await import('../bmusage/edgePull.js');
    const snap = await buildBmUsageEnvelope({ limit: req.query.limit });
    res.json({ ok: true, ...snap });
  } catch (err) {
    // 무음 실패 금지 — 중앙이 '왜 못 읽었는지' 를 화면에 적을 수 있어야 한다.
    res.status(500).json({ ok: false, reason: String(err?.message || err).slice(0, 300) });
  }
});

/**
 * v2.922(3a) — 중앙의 엣지 대행 추이·장치 목록(`central/bmUsageEdgePull.js pullBmTrend`). 같은 url·같은 토큰(새 네트워크 허용 없음).
 *   이 엣지가 수집한 서버만 답한다(대상 목록 밖 키는 404 — 중앙이 범위를 먼저 잘랐어도 엣지가 다시 본다). 계산은 trendQuery 하나.
 */
async function bmTrendCollector(req, res, mode) {
  if (!config.collector.token) { logCollectorDeny(req, `bm-usage-${mode}`); return res.status(404).json({ ok: false, reason: 'collector 비활성화(COLLECTOR_TOKEN 미설정)' }); }
  if (!checkToken(req)) { logCollectorDeny(req, `bm-usage-${mode}`); return res.status(403).json({ ok: false, reason: '토큰 불일치' }); }
  try {
    const key = String(req.query.key || '').trim().slice(0, 256);
    const { currentTargets } = await import('../bmusage/poller.js');
    const tg = await currentTargets();
    if (!key || !(tg.targets || []).some((x) => x.key === key)) return res.status(404).json({ ok: false, reason: '이 엣지의 대상 서버가 아닙니다.' });
    const q = await import('../bmusage/trendQuery.js');
    const { loadBmUsageSettings } = await import('../bmusage/settings.js');
    const agent = config.agent?.name || '';
    const s = loadBmUsageSettings();
    const r = mode === 'devices' ? await q.devicesFor({ agent, key, settings: s }) : mode === 'nics' ? await q.nicLatestFor({ agent, key, intervalMs: s.intervalMs })
      : await q.trendFor({ agent, key, q: req.query || {}, settings: s });
    if (r && r.__status) { const { __status, ...rest } = r; return res.status(__status).json(rest); }
    res.json(r);
  } catch (err) {
    res.status(500).json({ ok: false, reason: String(err?.message || err).slice(0, 300) });
  }
}
collectorRouter.get('/bm-usage/trend', (req, res) => bmTrendCollector(req, res, 'trend'));
collectorRouter.get('/bm-usage/devices', (req, res) => bmTrendCollector(req, res, 'devices'));
collectorRouter.get('/bm-usage/nics', (req, res) => bmTrendCollector(req, res, 'nics'));   // v2.922: CVP 대조 ⑤ 의 서버 쪽(NIC 최신 5분)

/**
 * v2.923(4단계) — 진단 스냅샷 엣지 대행(central/bmUsageEdgePull.js runEdgeSnapshot · pullEdgeSnapshots). 같은 url · 같은 토큰(새 포트 · 새 인증 없음).
 *  · 이 엣지가 수집하는 서버만(대상 목록 밖 키는 not-found — 중앙이 범위를 먼저 잘랐어도 엣지가 다시 본다).
 *  · 실행은 bmusage/snapshot/run.js 하나(상수 명령 · 읽기 전용 · 서버당 동시 1건 · 법인당 24시간 상한(이 엣지 설정) · 7일 보관 · 인증 가드).
 *  · 업무 결과(busy · daily-cap · not-found …)는 200 + code 로 답한다 — 중앙이 code 를 HTTP 상태로 옮긴다. 본문 상한 4kb(사유 300자).
 *  · 감사: 이 엣지의 감사 로그에 ‘중앙 대행 진단 스냅샷’ + 중앙이 보낸 실행자 · 사유(중앙도 자기 감사 로그에 남긴다).
 */
async function bmSnapTarget(key) {
  const { currentTargets } = await import('../bmusage/poller.js');
  const tg = await currentTargets();
  const k = String(key || '').trim().slice(0, 256);
  return k ? ((tg.targets || []).find((x) => x.key === k) || null) : null;
}
collectorRouter.post('/bm-usage/snapshot', tokenFirst('bm-usage-snapshot'), express.json({ limit: '4kb' }), async (req, res) => {
  try {
    const b = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const S = await import('../bmusage/snapshot/run.js');
    const reason = S.cleanReason(b.reason);
    if (!reason) return res.json({ ok: false, code: 'bad-reason', reason: '사유가 필요합니다.' });
    const target = await bmSnapTarget(b.key);
    if (!target) return res.json({ ok: false, code: 'not-found', reason: '이 엣지의 대상 서버가 아닙니다.' });
    const by = `central-portal:${String(b.by || '').replace(/[^\w.@-]/g, '').slice(0, 48)}`;
    const { loadBmUsageSettings } = await import('../bmusage/settings.js');
    const r = await S.runSnapshotLocal({ target, reason, by, settings: loadBmUsageSettings() });
    if (!['bad-reason', 'not-found'].includes(r.code)) {
      logAudit({ user: 'central-portal', action: '중앙 대행 진단 스냅샷', target: target.key, detail: JSON.stringify({ by, code: r.code, id: r.id || null, reason: reason.slice(0, 120) }).slice(0, 300), ip: req.ip || '' });
    }
    res.json(r);
  } catch (err) {
    res.status(500).json({ ok: false, code: 'ssh-error', reason: String(err?.message || err).slice(0, 300) });
  }
});
collectorRouter.get('/bm-usage/snapshots', tokenFirst('bm-usage-snapshots'), async (req, res) => {
  try {
    const target = await bmSnapTarget(req.query.key);
    if (!target) return res.json({ ok: false, code: 'not-found', reason: '이 엣지의 대상 서버가 아닙니다.' });
    const S = await import('../bmusage/snapshot/run.js');
    const r = await S.listSnapshotsLocal({ key: target.key });
    res.json({ ...r, code: r.code || 'ok' });
  } catch (err) { res.status(500).json({ ok: false, code: 'ssh-error', reason: String(err?.message || err).slice(0, 300) }); }
});
collectorRouter.get('/bm-usage/snapshot', tokenFirst('bm-usage-snapshot-get'), async (req, res) => {
  try {
    const target = await bmSnapTarget(req.query.key);
    if (!target) return res.json({ ok: false, code: 'not-found', reason: '이 엣지의 대상 서버가 아닙니다.' });
    const S = await import('../bmusage/snapshot/run.js');
    const r = await S.getSnapshotLocal({ key: target.key, id: String(req.query.id || '') });
    res.json({ ...r, code: r.code || 'ok' });
  } catch (err) { res.status(500).json({ ok: false, code: 'ssh-error', reason: String(err?.message || err).slice(0, 300) }); }
});

/**
 * v2.929(리눅스 성능 5단계) — 집중 모니터링 · 변경 이벤트 · 베이스라인 띠 · 구간 비교 엣지 대행(central/bmPerfOpsPull.js). 같은 url · 같은 토큰(새 포트 · 새 인증 없음).
 *  · 이 엣지가 수집하는 서버만(대상 목록 밖 키는 not-found — 중앙이 범위를 먼저 잘랐어도 엣지가 다시 본다).
 *  · 시작 · 중지는 bmusage/focus/run.js 하나(사유 · 법인당 동시 상한(이 엣지 설정) · 대기열 · 인증 가드 · 30일 보관) — 업무 결과는 200 + code. 본문 상한 4kb.
 *  · 감사: 이 엣지 감사 로그에 ‘중앙 대행 집중 모니터링’ + 중앙이 보낸 실행자 · 사유(중앙도 자기 감사 로그에 남긴다).
 *  · 조회는 보관하지 않는 계산 응답이다(중앙은 복제 적재하지 않는다).
 */
/**
 * v2.976 집중 모니터링 깨우기 — 중앙이 수집을 시작 · 시험 · 다시 연결할 때 한 번 부른다. 본문은 읽지 않는다(빈 객체 · 4kb).
 * 엣지는 곧바로 중앙에 동기화해 지금 수집할 목록을 받는다(목록은 중앙 동기화 응답이 진실 — 이 요청은 신호일 뿐).
 */
collectorRouter.post('/focus-mon/wake', tokenFirst('focus-mon-wake'), express.json({ limit: '4kb' }), (req, res) => {
  res.json({ ok: wakeFocusMon() === true });
});

collectorRouter.post('/bm-usage/focus', tokenFirst('bm-usage-focus'), express.json({ limit: '4kb' }), async (req, res) => {
  try {
    const b = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const S = await import('../bmusage/snapshot/run.js');
    const reason = S.cleanReason(b.reason);
    if (!reason) return res.json({ ok: false, code: 'bad-reason', reason: '사유가 필요합니다.' });
    const target = await bmSnapTarget(b.key);
    if (!target) return res.json({ ok: false, code: 'not-found', reason: '이 엣지의 대상 서버가 아닙니다.' });
    const by = `central-portal:${String(b.by || '').replace(/[^\w.@-]/g, '').slice(0, 48)}`;
    const F = await import('../bmusage/focus/run.js');
    const r = await F.startFocusLocal({ target, reason, by, trigger: 'manual' });
    if (!['bad-reason', 'not-found'].includes(r.code)) {
      logAudit({ user: 'central-portal', action: '중앙 대행 집중 모니터링', target: target.key, detail: JSON.stringify({ by, code: r.code, id: r.id || null, reason: reason.slice(0, 120) }).slice(0, 300), ip: req.ip || '' });
    }
    res.json(r);
  } catch (err) { res.status(500).json({ ok: false, code: 'store-unavailable', reason: String(err?.message || err).slice(0, 300) }); }
});
collectorRouter.post('/bm-usage/focus/stop', tokenFirst('bm-usage-focus-stop'), express.json({ limit: '4kb' }), async (req, res) => {
  try {
    const b = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const target = await bmSnapTarget(b.key);
    if (!target) return res.json({ ok: false, code: 'not-found', reason: '이 엣지의 대상 서버가 아닙니다.' });
    const F = await import('../bmusage/focus/run.js');
    const r = await F.stopFocusLocal({ key: target.key, id: String(b.id || '').slice(0, 40) });
    if (r.ok) logAudit({ user: 'central-portal', action: '중앙 대행 집중 모니터링 중지', target: target.key, detail: JSON.stringify({ by: String(b.by || '').replace(/[^\w.@-]/g, '').slice(0, 48), id: r.id }).slice(0, 300), ip: req.ip || '' });
    res.json(r);
  } catch (err) { res.status(500).json({ ok: false, code: 'store-unavailable', reason: String(err?.message || err).slice(0, 300) }); }
});
collectorRouter.get('/bm-usage/focus', tokenFirst('bm-usage-focus-get'), async (req, res) => {
  try {
    const target = await bmSnapTarget(req.query.key);
    if (!target) return res.json({ ok: false, code: 'not-found', reason: '이 엣지의 대상 서버가 아닙니다.' });
    const F = await import('../bmusage/focus/run.js');
    const { loadPerfRules } = await import('../bmusage/perfRules.js');
    const id = String(req.query.id || '').slice(0, 40);
    res.json(id ? await F.getFocusLocal({ key: target.key, id }) : await F.listFocusLocal({ key: target.key, keepDays: loadPerfRules().focus?.keepDays ?? 30 }));
  } catch (err) { res.status(500).json({ ok: false, code: 'store-unavailable', reason: String(err?.message || err).slice(0, 300) }); }
});
async function bmPerfOpsCollector(req, res, mode) {
  try {
    const target = await bmSnapTarget(req.query.key);
    if (!target) return res.status(404).json({ ok: false, reason: '이 엣지의 대상 서버가 아닙니다.' });
    const V = await import('../bmusage/perfOpsView.js');
    const r = await V.localPerfOps(mode, { key: target.key, q: req.query || {} });
    if (r && r.__status) { const { __status, ...rest } = r; return res.status(__status).json(rest); }
    res.json(r);
  } catch (err) { res.status(500).json({ ok: false, reason: String(err?.message || err).slice(0, 300) }); }
}
collectorRouter.get('/bm-usage/changes', tokenFirst('bm-usage-changes'), (req, res) => bmPerfOpsCollector(req, res, 'changes'));
collectorRouter.get('/bm-usage/baseline', tokenFirst('bm-usage-baseline'), (req, res) => bmPerfOpsCollector(req, res, 'baseline'));
collectorRouter.get('/bm-usage/compare', tokenFirst('bm-usage-compare'), (req, res) => bmPerfOpsCollector(req, res, 'compare'));
// 6단계 서버 비교 — 엣지 위임 서버 1대의 지표 여러 개 계열 통계(요청 1개 · 보관 없음 · central/bmComparePull.js). 대상 목록 밖 키는 404.
collectorRouter.get('/bm-usage/compare-series', tokenFirst('bm-usage-compare-series'), (req, res) => bmPerfOpsCollector(req, res, 'compare-series'));
// v3.50 물리서버 ‘하드웨어 이벤트 로그’(SEL) — 이 엣지에 등록된 iDRAC 서버 한 대의 SEL 을 읽어 돌려준다(central/bmHwLogPull.js).
//   읽기만(GET) · 장비 상태를 바꾸지 않는다 · 서버는 등록부 id(id) 또는 중앙이 아는 열쇠(k — 엣지가 함대 push 에 실은 fleetId = 태그 · 등록 id 소문자)로 찾는다.
//   같은 서버는 60초에 한 번만 장비에 묻는다(진행 중이면 함께 기다린다 — 드로어를 빠르게 여닫아도 iDRAC 를 두드리지 않게). 계정 · 주소는 싣지 않는다.
/**
 * 엣지 등록부에서 중앙이 말한 서버를 찾는다(bm-hwlog · bm-power 공용 — 디버깅 1회차 엣지 #1 · #2).
 *  · 꺼진 등록 · 주소 없는 등록은 후보에서 뺀다 · 등록부를 못 읽었으면 503(‘없다’ 고 단정하지 않는다).
 *  · 열쇠 k 의 순위: 등록 id → **인벤토리 태그**(엣지 fleetId 가 이것을 먼저 쓴다) → 등록부 태그. 한 순위에 켜진 후보가 둘 이상이면 409(어느 장비인지 몰라 보내지 않는다).
 */
function findEdgeIdrac(id, k, getInventory) {
  if (idracRegistryLoadError()) return { status: 503, body: { ok: false, error: 'registryUnreadable', code: 'registry-unreadable', reason: '이 엣지의 iDRAC 등록부를 읽지 못했습니다 — 등록부에 없다고 단정하지 않습니다.' } };
  const lc = (v) => String(v ?? '').trim().toLowerCase();
  const reg = loadIdracRegistry().filter((e) => e && e.enabled !== false && e.host);
  const notFound = { status: 404, body: { ok: false, code: 'not-found', reason: '이 엣지에 등록된(켜진) iDRAC 서버가 아닙니다.' } };
  if (id) { const e = reg.find((x) => String(x.id) === id); return e ? { entry: e } : notFound; }
  const invTag = (e) => { try { return lc(getInventory(String(e.id))?.system?.serviceTag); } catch { return ''; } };
  // 장비가 지금 말하는 태그(인벤토리)가 먼저 · 그다음 등록 id · 등록부 태그(디버깅 2회차 엣지 #3).
  //   등록부 태그가 k 인데 장비는 다른 태그를 말하면 그 등록은 낡은 것(주소가 다른 장비로 재배정)이다 — id · 등록부 태그 단계에서 뺀다.
  //   id 만 k 와 같은 등록은 빼지 않는다(id 가 태그가 아닐 수 있다 — 인벤토리 태그가 달라도 정상).
  const stale = (e) => { const it = invTag(e); return !!it && it !== k && lc(e.serviceTag) === k; };
  const live = reg.filter((e) => !stale(e));
  for (const [pick, pool] of [[(e) => invTag(e) === k, reg], [(e) => lc(e.id) === k, live], [(e) => lc(e.serviceTag) === k, live]]) {
    const hits = pool.filter(pick);
    if (hits.length === 1) return { entry: hits[0] };
    if (hits.length > 1) return { status: 409, body: { ok: false, code: 'ambiguous', reason: '이 열쇠에 맞는 켜진 등록이 둘 이상입니다(같은 서비스 태그) — 어느 장비인지 몰라 처리하지 않았습니다.' } };
  }
  return notFound;
}
const _hwlogMemo = new Map();
collectorRouter.get('/bm-hwlog', tokenFirst('bm-hwlog'), async (req, res) => {
  try {
    const id = typeof req.query.id === 'string' ? req.query.id.trim().slice(0, 128) : '';
    const k = typeof req.query.k === 'string' ? req.query.k.trim().slice(0, 128).toLowerCase() : '';
    if (!id && !k) return res.status(400).json({ ok: false, reason: 'id 또는 k 가 필요합니다.' });
    const L = await import('../idrac/hwLog.js');
    const { isMockMode } = await import('../mock/demo/flags.js');
    if (isMockMode()) return res.json(L.demoHwLog(id || k));
    const { getInventory } = await import('../idrac/invCache.js');
    const fx = findEdgeIdrac(id, k, getInventory);
    if (!fx.entry) return res.status(fx.status).json(fx.body);
    const entry = fx.entry;
    const key = String(entry.id);
    const hit = _hwlogMemo.get(key);
    if (hit && (hit.pending || Date.now() - hit.at < 60_000)) return res.json(await hit.p);
    if (L.hwLogBusy()) return res.status(429).json({ ok: false, code: 'busy', reason: '이 엣지에서 다른 이벤트 로그 읽기가 상한만큼 진행 중입니다 — 잠시 뒤 다시.' });   // 엣지 노드 동시 상한(성능 Q10)
    const ent = { at: Date.now(), pending: true, p: null };
    // 기한(60초)이 지나면 결과를 놓는다 — 개수(256)로만 밀어내면 묵은 결과를 붙잡고 있었다(v3.52 디버깅 1회차 성능 P9)
    // 진행 중에 밀려난 항목 · 동시 상한 busy 는 해제 타이머 · 기억을 남기지 않는다(디버깅 3회차 성능 R3 · R4)
    ent.p = L.readHwLogLimited(entry).then((r) => { ent.busy = r?.kind === 'busy'; return r; }).finally(() => {
      ent.pending = false; ent.at = Date.now();
      if (_hwlogMemo.get(key) !== ent) return;
      if (ent.busy) { _hwlogMemo.delete(key); return; }
      ent.timer = setTimeout(() => { if (_hwlogMemo.get(key) === ent) _hwlogMemo.delete(key); }, 60_000); ent.timer.unref?.();
    });
    // 밀려난 항목의 해제 타이머도 지운다(타이머가 결과를 60초 쥐고 있었다 — 디버깅 2회차 성능 Q6)
    const drop = (k2) => { const old = _hwlogMemo.get(k2); if (old?.timer) clearTimeout(old.timer); _hwlogMemo.delete(k2); };
    drop(key); _hwlogMemo.set(key, ent);
    while (_hwlogMemo.size > 256) drop(_hwlogMemo.keys().next().value);
    res.json(await ent.p);
  } catch (err) { res.status(500).json({ ok: false, reason: String(err?.message || err).slice(0, 300) }); }
});
// v3.52 물리서버 원격 전원 조작 · 위치 LED(⑦ ⑥) — 중앙이 판단(권한 · OTP · 켜기 스위치 · 감사)해 보낸 한 건을 이 엣지가 자기 등록부의 iDRAC 에 보낸다(central/bmPowerPull.js).
//   **상태를 바꾸는 요청** — 토큰이 먼저 · 다시 보내지 않는다 · 같은 서버 60초 간격(idrac/power.js).
//   **엣지가 스스로 켜야 보낸다**(반증 A1): 토큰만으로는 장비를 끌 수 없게 — env BM_POWER_EDGE_ENABLE=true 가 없으면 403(code disabled) ·
//   강제 재시작 · 강제 끄기는 BM_POWER_EDGE_FORCE=true 도 있어야(403 code force-off) · 이 엣지 전체로 10분에 BM_POWER_EDGE_MAX(기본 30)건까지(429 code rate).
//   법인 엣지 운영자가 그 법인 장비에 대한 최종 결정을 갖는다(백업 · 수집과 같은 ‘법인 로컬’ 원칙). 옛 env BM_POWER_EDGE_DISABLE=true 도 막는다.
//   엣지에도 감사 로그를 남긴다(받기 전 · 결과 — 중앙이 알려 준 사용자 이름 · 사유). 서버 찾기는 /bm-hwlog 와 같은 규칙(id 또는 열쇠 k · 꺼진 등록은 404).
const EDGE_POWER_WINDOW_MS = 10 * 60_000;
const _edgePowerHits = [];
collectorRouter.post('/bm-power', tokenFirst('bm-power'), express.json({ limit: '4kb' }), async (req, res) => {
  try {
    if (process.env.BM_POWER_EDGE_ENABLE !== 'true' || process.env.BM_POWER_EDGE_DISABLE === 'true') return res.status(403).json({ ok: false, code: 'disabled', reason: '이 엣지는 원격 전원 · LED 요청을 켜지 않았습니다(엣지 env BM_POWER_EDGE_ENABLE=true 가 필요합니다).' });
    const b = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const str = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
    const id = str(b.id, 128); const k = str(b.k, 128).toLowerCase();
    const kind = b.kind === 'led' ? 'led' : b.kind === 'power' ? 'power' : '';
    const action = str(b.action, 32);
    if ((!id && !k) || !kind || !action) return res.status(400).json({ ok: false, reason: 'id 또는 k · kind · action 이 필요합니다.' });
    const P = await import('../idrac/power.js');
    if (kind === 'power' && P.POWER_ACTIONS[action]?.force === true && process.env.BM_POWER_EDGE_FORCE !== 'true') return res.status(403).json({ ok: false, code: 'force-off', status: 'force-off', reason: '이 엣지는 강제 재시작 · 강제 끄기를 허용하지 않았습니다(엣지 env BM_POWER_EDGE_FORCE=true).' });
    // 이 엣지 전체 상한(10분 창) — 토큰이 새도 한꺼번에 많은 장비를 끄지 못하게
    const nowMs = Date.now(); while (_edgePowerHits.length && nowMs - _edgePowerHits[0] > EDGE_POWER_WINDOW_MS) _edgePowerHits.shift();
    // 0 · 음수는 ‘막음’(기본값 30 으로 느슨해지지 않게 — 디버깅 1회차 엣지 #3)
    const rawMax = String(process.env.BM_POWER_EDGE_MAX ?? '').trim();
    const max = /^-|^0+(\.0*)?$/.test(rawMax) ? 0 : reqTimeoutMs(rawMax, 30, { min: 1, max: 500 });
    if (_edgePowerHits.length >= max) return res.status(429).json({ ok: false, code: 'rate', status: 'rate', reason: `이 엣지는 10분에 ${max}건까지만 보냅니다 — 잠시 뒤 다시.` });
    // 자리를 **검사할 때 먼저** 잡고, 장비에 닿지 않고 끝나면 돌려준다 — 장비 응답 뒤에 세면 동시 요청이 모두 검사를 통과했다(디버깅 2회차 보안 #2 · 엣지 #2 — 1회차 수정의 회귀).
    //   장비를 조회한 뒤 보내지 않은 것(태그 다름 · 허용 안 함)은 돌려주지 않는다 — 조회 · 감사를 상한 없이 되풀이하지 못하게.
    const slot = nowMs; _edgePowerHits.push(slot);
    const release = () => { const i = _edgePowerHits.lastIndexOf(slot); if (i >= 0) _edgePowerHits.splice(i, 1); };
    const { isMockMode } = await import('../mock/demo/flags.js');
    if (isMockMode()) { release(); return res.json({ ok: true, status: 'accepted', http: 204, message: '데모 — 장비에 보내지 않았습니다.' }); }
    const { getInventory } = await import('../idrac/invCache.js');
    const fx = findEdgeIdrac(id, k, getInventory);
    if (!fx.entry) { release(); return res.status(fx.status).json(fx.body); }
    const entry = fx.entry;
    // 모르는 동작 · 같은 서버 간격(진행 중)은 감사 줄을 남기기 전에 거르고 자리를 돌려준다 — 돌려준 자리로 감사 로그를 상한 없이 채우지 못하게(디버깅 3회차 보안 #2)
    //   응답 꼴은 장비 동작 결과(runDeviceAction)와 같다 — 중앙이 지금처럼 status 로 가른다(계약 유지)
    if (kind === 'power' ? !Object.hasOwn(P.POWER_ACTIONS, action) : !P.LED_WANTS.includes(action)) { release(); return res.json({ ok: false, status: 'bad-args', message: '모르는 동작입니다.', sent: false }); }
    const gap = P.powerGapIssue(`${kind}|${String(entry.id ?? entry.host ?? '')}`);
    if (gap) { release(); return res.json({ ok: false, status: 'busy', message: gap, sent: false }); }
    const who = `중앙:${str(b.by, 80) || '?'}`; const tgt = String(entry.name || entry.id).slice(0, 120);
    logAudit({ user: who, action: kind === 'power' ? '물리서버 원격 전원 조작 요청(중앙)' : '물리서버 위치 LED 요청(중앙)', target: tgt, detail: `${action}${str(b.reason, 200) ? ` · 사유 ${str(b.reason, 200)}` : ''}`.slice(0, 300), ip: req.ip });   // 보내기 전에도 남긴다(반증 A12)
    const invTag = (() => { try { return String(getInventory(String(entry.id))?.system?.serviceTag || ''); } catch { return ''; } })();
    const r = await P.runDeviceAction(entry, { kind, action, expectTag: entry.serviceTag || invTag });
    if (kind === 'led' && r?.ok) { try { (await import('../idrac/invCache.js')).markInventoryStale(String(entry.id)); } catch { /* */ } }   // LED 상태 다시 읽기(판정 #9)
    // 감사 줄을 남긴 뒤에는 돌려주지 않는다(인증 정지 · 사이에 끼어든 진행 중도 센다 — 3회차 보안 #2). 앞의 거르기가 흔한 경우를 감사 없이 돌려준다
    logAudit({ user: who, action: kind === 'power' ? '물리서버 원격 전원 조작(중앙 요청)' : '물리서버 위치 LED(중앙 요청)', target: tgt,
      detail: `${action} · ${r.status}${r.reset ? ` · ${r.reset}` : ''}${str(b.reason, 200) ? ` · 사유 ${str(b.reason, 200)}` : ''}`.slice(0, 300), ip: req.ip });
    res.json(r);
  } catch (err) { res.status(500).json({ ok: false, status: 'error', reason: String(err?.message || err).slice(0, 300) }); }
});
// v3.48 물리서버 ‘같은 묶음 대비’ — 이 엣지가 수집하는 서버 **여러 대**의 구간 평균(CPU · 메모리) · 지금 값(전력 · 흡기 온도)을 요청 1개로(central/bmPeerPull.js).
//   읽기 요청이다(엣지 상태를 바꾸지 않는다) — 키 목록이 길어 POST 본문으로 받는다(키 80개 × 256자 — 한글 키도 들어가게 80KB 상한 · 반증 A13). 대상 목록 밖 키는 건너뛰고 수를 밝힌다(존재를 가르지 않는다). 보관 없음.
collectorRouter.post('/bm-usage/peer-avg', tokenFirst('bm-usage-peer-avg'), express.json({ limit: '80kb' }), async (req, res) => {
  try {
    const b = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    if (!Array.isArray(b.keys)) return res.status(400).json({ ok: false, reason: 'keys 는 목록이어야 합니다.' });
    const P = await import('../bmusage/peerAvg.js');
    const r = await P.peerAvgFor({ keys: b.keys, from: b.from, to: b.to });
    if (r && r.__status) { const { __status, ...rest } = r; return res.status(__status).json(rest); }
    res.json(r);
  } catch (err) { res.status(500).json({ ok: false, reason: String(err?.message || err).slice(0, 300) }); }
});
/**
 * 7a단계 — 로그 분석 엣지 대행(central/bmLogsPull.js pullEdgeLogs). 같은 url · 같은 토큰(새 포트 · 새 인증 없음) · 이 엣지가 수집하는 서버만(대상 밖 키는 404).
 *   집계 · 가린 표본 · 보안 상위만 돌려준다(원문 전체는 보관하지 않으므로 내줄 것이 없다). 보안 상위의 IP · 계정 가림은 중앙 라우트가 사람(관리자 판본 판정)에 맞춰 한다.
 */
collectorRouter.get('/bm-usage/logs', tokenFirst('bm-usage-logs'), async (req, res) => {
  try {
    const target = await bmSnapTarget(req.query.key);
    if (!target) return res.status(404).json({ ok: false, reason: '이 엣지의 대상 서버가 아닙니다.' });
    const V = await import('../bmusage/logs/view.js');
    const r = await V.logViewFor({ key: target.key, range: String(req.query.range || '24h').slice(0, 8) });
    if (!r?.ok) return res.status(503).json(r || { ok: false, reason: '응답이 없습니다.' });
    res.json(r);
  } catch (err) { res.status(500).json({ ok: false, reason: String(err?.message || err).slice(0, 300) }); }
});

/**
 * 8a단계 — 용량 소진 예측 서버 상세 엣지 대행(central/bmCapacityPull.js pullEdgeCapacity). 같은 url · 같은 토큰 · 이 엣지가 수집하는 서버만(대상 밖 키는 404).
 *   그 서버 하나를 볼 때 계산한다(일 계열 · 맞춤선 · 이 엣지의 정비 창 제외 날짜) — 하루 계산 결과(함대 표)는 봉투로 간다.
 */
collectorRouter.get('/bm-usage/capacity', tokenFirst('bm-usage-capacity'), async (req, res) => {
  try {
    const target = await bmSnapTarget(req.query.key);
    if (!target) return res.status(404).json({ ok: false, reason: '이 엣지의 대상 서버가 아닙니다.' });
    const C = await import('../bmusage/capacity.js');
    const rules = (await import('../bmusage/perfRules.js')).loadPerfRules();
    const R = await import('../bmusage/maint/runtime.js');
    const judge = await R.maintJudge({ now: Date.now() }).catch(() => null);
    const r = await C.computeServer({ agent: config.agent?.name || '', target, cfg: { targetPct: rules.capacity?.targetPct, minDays: rules.capacity?.minDays }, judge, series: true });
    res.json({ ...r, key: target.key });
  } catch (err) { res.status(500).json({ ok: false, reason: String(err?.message || err).slice(0, 300) }); }
});

/**
 * 8b단계 — 프로세스 Top-N 엣지 대행(central/bmTopPull.js pullEdgeTop · pullEdgeTopBand). 같은 url · 같은 토큰 · 이 엣지가 수집하는 서버만(대상 밖 키는 404).
 *   ‘이 시점 프로세스’(가까운 표본 · 기준 표본 행 · 지속 · PID 재사용) · 시간 × 프로세스 띠(창 ≤ 26시간 5분 표본 · 넘으면 시간 집계). 보관 없음(볼 때 당긴다).
 */
collectorRouter.get('/bm-usage/top', tokenFirst('bm-usage-top'), async (req, res) => {
  try {
    const target = await bmSnapTarget(req.query.key);
    if (!target) return res.status(404).json({ ok: false, reason: '이 엣지의 대상 서버가 아닙니다.' });
    const ts = Number(req.query.ts);
    if (!Number.isFinite(ts) || ts <= 0) return res.status(400).json({ ok: false, reason: 'ts 가 필요합니다.' });
    const T = await import('../bmusage/topStore.js');
    const { loadBmUsageSettings } = await import('../bmusage/settings.js');
    const r = await T.topAt({ agent: config.agent?.name || '', key: target.key, ts, toleranceMs: (Number(loadBmUsageSettings().intervalMs) || 300_000) * 1.5 });
    res.json({ ...r, key: target.key });
  } catch (err) { res.status(500).json({ ok: false, reason: String(err?.message || err).slice(0, 300) }); }
});
collectorRouter.get('/bm-usage/top/band', tokenFirst('bm-usage-top-band'), async (req, res) => {
  try {
    const target = await bmSnapTarget(req.query.key);
    if (!target) return res.status(404).json({ ok: false, reason: '이 엣지의 대상 서버가 아닙니다.' });
    const T = await import('../bmusage/topStore.js');
    const r = await T.topBand({ agent: config.agent?.name || '', key: target.key, from: Number(req.query.from), to: Number(req.query.to) });
    if (!r.ok) return res.status(400).json(r);
    res.json({ ...r, key: target.key });
  } catch (err) { res.status(500).json({ ok: false, reason: String(err?.message || err).slice(0, 300) }); }
});

/**
 * 이 엣지의 **토큰 자기보고**(v2.560 — 사용자 요청 "등록된 모든 엣지/수집 서버의 모든 토큰 …
 * 중앙에 저장된 토큰과 엣지에 저장된 토큰이 동일한지 점검").
 *
 * 중앙이 **필요할 때만** 당긴다 — 상시 push 0. `/edge-log`·`/bm-usage` 와 **같은 url·같은 토큰**
 * 이므로 새 네트워크 허용이 필요 없다.
 * ⚠⚠ 이 경로를 **개별 토큰 전용 라우트로 만들지 말 것** — v2.554 가 기록한 한계가 그것이다
 *   (`/api/central/link-check` 는 개별 토큰 전용이라 공유 `CENTRAL_TOKEN` 만 쓰는 법인은 403 이고
 *   "403 을 받고 있다는 사실조차 보고할 수 없다"). 수집 토큰 게이트는 공유/개별과 무관하다.
 *
 * ⚠⚠ 응답에 **평문 토큰도 전체 해시도 싣지 않는다** — 8자 지문 + 길이 + 앞뒤공백 플래그뿐이다
 *   (`portalcheck/edgeReport.js` 머리말이 근거를 적는다). 전체 해시는 곧 중앙 저장값이고, 사람이
 *   정한 공유 토큰이면 오프라인 사전 공격이 성립한다.
 * ⚠ `?selfprobe=0` 이면 중앙에 두드려 보는 자기확인을 건너뛴다(그 사실을 응답이 밝힌다).
 */
collectorRouter.get('/token-check', async (req, res) => {
  if (!config.collector.token) { logCollectorDeny(req, 'token-check'); return res.status(404).json({ ok: false, reason: 'collector 비활성화(COLLECTOR_TOKEN 미설정)' }); }
  if (!checkToken(req)) { logCollectorDeny(req, 'token-check'); return res.status(403).json({ ok: false, reason: '토큰 불일치' }); }
  try {
    const { buildTokenCheckEnvelope } = await import('../portalcheck/edgeReport.js');
    const snap = await buildTokenCheckEnvelope({ selfProbe: String(req.query.selfprobe ?? '1') !== '0' });
    res.json({ ok: true, ...snap });
  } catch (err) {
    // 무음 실패 금지 — 중앙이 '왜 못 읽었는지' 를 화면에 적을 수 있어야 한다.
    res.status(500).json({ ok: false, reason: String(err?.message || err).slice(0, 300) });
  }
});

/**
 * 법인 간 전송 속도 측정 상대(v2.735 — 사용자 요청 "main 서버와 edge 포탈간에 30분에 1번씩 10MB 파일을 전송해서
 * 법인간 전송 속도를 테스트"). GET = 엣지 → 메인(무작위 N 바이트를 흘린다), POST = 메인 → 엣지(받은 바이트를 세고 버린다).
 *
 * `/edge-log`·`/bm-usage` 와 **같은 url·같은 토큰**이라 새 네트워크 허용이 필요 없다. 측정은 중앙이 주도한다
 * (`xferspeed/poller.js`). ⚠ 토큰 검사는 **본문을 읽기 전에** 한다 — 미인증 요청이 수십 MB 를 흘리게 두지 않는다
 * (`/upgrade` 와 같은 순서). 본문 파서(express.json)는 octet-stream 을 건드리지 않는다.
 * 현장에서 끄려면 `XFER_TEST_ENABLED=false`(404 + 사유 — 중앙이 '엣지에서 꺼짐' 으로 말한다).
 */
collectorRouter.get('/xfer-test', async (req, res) => {
  if (!config.collector.token) { logCollectorDeny(req, 'xfer-test'); return res.status(404).json({ ok: false, reason: 'collector 비활성화(COLLECTOR_TOKEN 미설정)' }); }
  if (!checkToken(req)) { logCollectorDeny(req, 'xfer-test'); return res.status(403).json({ ok: false, reason: '토큰 불일치' }); }
  const { serveXferDownload } = await import('../xferspeed/serve.js');
  return serveXferDownload(req, res);
});
collectorRouter.post('/xfer-test', async (req, res) => {
  if (!config.collector.token) { logCollectorDeny(req, 'xfer-test'); res.set('Connection', 'close'); return res.status(404).json({ ok: false, reason: 'collector 비활성화(COLLECTOR_TOKEN 미설정)' }); }
  if (!checkToken(req)) { logCollectorDeny(req, 'xfer-test'); res.set('Connection', 'close'); return res.status(403).json({ ok: false, reason: '토큰 불일치' }); }
  const { receiveXferUpload } = await import('../xferspeed/serve.js');
  return receiveXferUpload(req, res);
});

// 중앙 포탈이 이 엣지의 로컬 계정 비밀번호를 원격 변경(기본 비번 일괄 교체용).
// COLLECTOR_TOKEN 가드 — 토큰을 가진 중앙만 호출 가능. 비밀번호는 로그/감사에 남기지 않는다.
collectorRouter.post('/set-password', tokenFirst('set-password'), express.json({ limit: '4kb' }), (req, res) => {
  const username = String(req.body?.username || 'admin').trim();
  // ⚠ trusted 를 넘기지 않는다(6차 재감사). `trusted` 는 credentialGuardDenied 를 **첫 줄에서
  // 무조건 통과**시키는 로컬 콘솔 전용 플래그다. 여기에 붙이면 원격(중앙)에서 임의 계정명을
  // 지정해 **수퍼관리자·설정소유자의 비밀번호를 심을 수 있다** — 실제로 중앙의 비소유자 admin 이
  // `POST /admin/collectors/set-password {username:'noainred'}` 로 전 엣지의 수퍼관리자 비번을
  // 교체하고, 그 비번으로 로그인해 자력 OTP 등록 → 백업 다운로드까지 가는 체인이 재현됐다.
  // actor·trusted 를 모두 생략하면 **일반 계정은 종전대로 허용, 보호 계정만 거부**된다
  // (문서화된 용도 = 기본 admin 계정 비번 일괄 교체 → 기능 손실 없음).
  // 보호 계정 비번 교체가 정말 필요하면 그 엣지의 콘솔 도구(로컬 실행 = 진짜 신뢰 경계)를 쓴다.
  const r = setLocalPassword(username, req.body?.password);
  if (r.ok) logAudit({ user: 'central-portal', action: '엣지 비밀번호 원격 변경', target: username, ip: req.ip || '' });
  res.status(r.ok ? 200 : 400).json({ ...r, version: currentVersion() });
});

// v2.776(엣지 개별 토큰 자동 적용): 중앙이 이 엣지의 **개별 central 토큰**을 내려준다. 수집 토큰을 먼저 보고(tokenFirst), 엣지는
//   portal.env 의 AGENT_CENTRAL_TOKEN 에 쓰고 새 토큰으로 중앙 health-probe 를 확인한 뒤에만 남긴다(실패면 되돌린다 — agent/centralTokenApply.js).
//   토큰 값은 감사·응답에 싣지 않는다(지문만).
collectorRouter.post('/central-token', tokenFirst('central-token'), express.json({ limit: '4kb' }), async (req, res) => {
  const { applyAgentCentralToken } = await import('../agent/centralTokenApply.js');
  const r = await applyAgentCentralToken({ token: req.body?.token });
  logAudit({ user: 'central-portal', action: r.applied ? '엣지 개별 central 토큰 적용' : '엣지 개별 central 토큰 적용 안 함', target: config.agent.name || '', detail: `${r.fp ? `지문 ${r.fp}` : ''}${r.applied ? '' : ` · ${r.reason || ''} · 바뀐 것 없음`}`, ip: req.ip || '' });
  res.status(r.ok ? 200 : (r.reason === 'bad-token' ? 400 : r.reason === 'busy' ? 409 : 200)).json(r);
  // v2.778: 적용됐으면 Veeam 배정을 곧바로 새 토큰으로 다시 가져온다(개별 토큰 전용 라우트 — 주기 5분을 기다리지 않게. 실서버 GM1 은 적용 뒤
  //   진행 상태가 몇 분간 '배정 받기 403' 으로 남았다). 응답을 보낸 뒤에 돌리고 실패는 그 모듈의 상태·콘솔에 남는다(무음 아님).
  if (r.applied) setImmediate(() => { import('../agent/veeamConfigPull.js').then((m) => m.pullVeeamConfigNow()).catch(() => {}); });
});

// 중앙→엣지 직접(PUSH) iDRAC 스캔 — 엣지가 중앙으로 폴링하지 않아도, 중앙이 이 엣지의
// COLLECTOR_TOKEN으로 직접 스캔을 시키고 결과를 동기로 받는다(엣지 CENTRAL_URL 미설정에도 동작).
// 엣지가 현지에서 Redfish 스캔 → (noRegister 아니면) 현지 등록 → 요약 반환.
// v2.741(EDGE-02): 한도는 **1mb** 다 — 예전 선언(256kb)은 적용된 적이 없고 실제로는 전역 1mb 였다. ips 는 사람이 붙여넣은 IP
//   목록(관리 화면 /idrac/scan)일 수 있어 256kb 로 줄이면 지금 동작하는 요청이 413 이 된다(줄이지 않았다). G2 후속 S-3: 받은 iDRAC · iLO 계정을 현지 등록부(idrac.json)에 쓴다 — 봉인 모양 비밀번호는 400(전역 미들웨어는 이 라우터 뒤라 여기서 직접).
collectorRouter.post('/idrac-scan', tokenFirst('idrac-scan'), express.json({ limit: '1mb', verify: sealScanVerify }), async (req, res) => {
  if (rejectSealedInput(req, res)) return; const b = req.body || {};
  const ips = b.ips; const username = String(b.username || '').trim(); const password = b.password;
  // v2.610: HPE iLO 계정(선택) — 아는 두 필드만 받는다. iLO 계정만 있는 대역(Dell 계정 없음)도 허용한다.
  const ilo = (b.ilo && typeof b.ilo === 'object' && String(b.ilo.username || '').trim() && typeof b.ilo.password === 'string' && b.ilo.password)
    ? { username: String(b.ilo.username).trim().slice(0, 128), password: String(b.ilo.password).slice(0, 512) } : null;
  const dellOk = Boolean(username) && !(password == null || password === '');
  if (!ips || (!dellOk && !ilo)) {
    return res.status(400).json({ ok: false, reason: 'ips 와 계정(iDRAC username/password 또는 iLO 계정)이 필요합니다.' });
  }
  // v2.612 EDGE2612-01: 한 번에 하나 — 중앙의 재전송·연타, 폴링 워커, 이 엣지의 주기 스캔과 **같은 잠금**을 쓴다.
  //   겹치면 같은 대역에 같은 계정으로 로그인이 두 벌 나가고 등록도 두 번 돈다. 진행 중이면 409 busy(중앙이 '이미 수행 중' 으로 말한다).
  const lock = tryAcquireScan('push');
  if (!lock.ok) return res.status(409).json({ ok: false, busy: true, reason: lock.reason });
  try {
    const r = await runLocalIdracScan({
      ips, username: dellOk ? username : '', password: dellOk ? password : '', ilo,
      noRegister: !!b.noRegister, vcenterId: String(b.vcenterId || '').trim(),
      datacenterId: String(b.datacenterId || '').trim(), mode: b.mode || 'merge',
      // v2.591(감사 F3): 주기 스캔만 인증 정지 IP 를 건너뛴다 — 값이 없으면(구버전 중앙) 수동으로 본다(전부 시도, 안전한 쪽).
      trigger: b.trigger === 'periodic' ? 'periodic' : 'manual', rangeId: String(b.rangeId || '').slice(0, 128),
    });
    logAudit({ user: 'central-portal', action: '중앙 PUSH iDRAC 스캔', target: String(b.datacenterId || '') || '(대역)', detail: `발견 ${r.foundCount || 0} · 등록 ${r.registered || 0}`, ip: req.ip || '' });
    res.json({ ok: true, ...r });
  } catch (e) {
    res.status(500).json({ ok: false, reason: e.message });
  } finally { releaseScan(); }
});

// v2.736 아이실론 디렉터리 사용량 — 메인이 이 엣지에 du 를 '바로' 시키는 길(iDRAC PUSH 스캔과 같은 url·토큰).
//   isidu-run : 중앙 설정을 지금 다시 받아 '지금 수집' 요청을 시작한다(본문의 대상 id 를 믿지 않는다 — 중앙 큐가 정한다).
//   isidu-test: 메인이 보낸 대상(비밀 없음)을 다시 검증하고 이 엣지의 키·등록부로 `ls -d` 만 한다(du 는 돌리지 않는다).
collectorRouter.post('/isidu-run', tokenFirst('isidu-run'), express.json({ limit: '4kb' }), async (req, res) => {
  res.json(await edgeIsiduNudge());
});
collectorRouter.post('/isidu-test', tokenFirst('isidu-test'), express.json({ limit: '16kb' }), async (req, res) => {
  const r = await edgeIsiduTest(req.body || {});
  res.status(r.status).json(r.body);
});

// v3.114 스토리지 '바로 수집'(사용자 신고 2026-12-21 — 엣지 장비의 비밀번호 수정 · 수집 버튼이 다음 설정 pull(기본 5분)까지 반응하지 않았다).
//   storage-run: 중앙 설정(장비 목록 — 새 비밀번호 포함 · '지금 수집' 요청)을 **지금** 다시 받는다. 요청된 장비는 그 pull 이 곧바로 수집 · push 한다.
//   본문은 읽지 않는다(대상 id 를 믿지 않는다 — 무엇을 수집할지는 중앙 큐가 정한다). 응답은 pull 의 결과(실패면 사유)다.
collectorRouter.post('/storage-run', tokenFirst('storage-run'), express.json({ limit: '4kb' }), async (_req, res) => {
  res.json(await edgeStorageNudge());
});

let bmstorPushRunning = false; // v2.612 EDGE2612-01: /bmstor-collect 단일 비행
// 베어메탈 스토리지 위임 수집(v2.340) — 중앙이 엣지에 서버 목록(SSH 자격증명+마운트)을 보내면
// 엣지가 현지에서 df 수집 후 동기 반환한다(idrac-scan PUSH 와 같은 토큰 게이트/흐름).
// 자격증명은 저장하지 않고 이 요청 처리에만 사용, 응답·로그에 비밀번호를 남기지 않는다.
// v2.741(EDGE-02): 한도는 **1mb** 다 — 예전 선언(512kb)은 적용된 적이 없고 실제로는 전역 1mb 였다(서버 200대 × 마운트 64개면
//   512kb 를 넘을 수 있어 줄이지 않았다).
collectorRouter.post('/bmstor-collect', tokenFirst('bmstor-collect'), express.json({ limit: '1mb' }), async (req, res) => {
  const raw = Array.isArray(req.body?.servers) ? req.body.servers : [];
  // v2.741(EDGE-03): 원소는 **객체만** 받는다 — null·문자열 원소 하나가 collectMany 의 list[i].id 에서 던져 요청 전체가 500 이 되고
  //   같은 요청의 다른 서버 결과까지 잃었다. 뺀 개수는 응답 `dropped` 로 밝힌다(조용한 생략 금지 — 다른 수신 경로와 같은 규칙).
  const servers = raw.filter((x) => x && typeof x === 'object' && !Array.isArray(x));
  const dropped = raw.length - servers.length;
  if (!servers.length) {
    return res.status(400).json({ ok: false, reason: dropped ? `servers 원소가 객체가 아닙니다(${dropped}개를 받지 않았습니다).` : 'servers 배열이 필요합니다.', ...(dropped ? { dropped } : {}) });
  }
  if (servers.length > 200) return res.status(400).json({ ok: false, reason: '한 번에 최대 200대까지입니다.' });
  // v2.612 EDGE2612-01: 한 번에 하나 — 중앙이 시한 뒤 다시 보낸 요청이 앞 수집과 겹쳐 같은 서버에 SSH 세션을 두 벌 열지 않게.
  if (bmstorPushRunning) return res.status(409).json({ ok: false, busy: true, reason: '이전 위임 수집이 아직 진행 중입니다 — 끝난 뒤 다시 시도하세요.' });
  bmstorPushRunning = true;
  try {
    const results = await bmstorCollectMany(servers);
    logAudit({ user: 'central-portal', action: '중앙 PUSH 베어메탈 스토리지 수집', detail: `서버 ${servers.length} · 성공 ${results.filter((r) => r.ok).length}${dropped ? ` · 형식 오류로 뺀 원소 ${dropped}` : ''}`, ip: req.ip || '' });
    res.json({ ok: true, results, ...(dropped ? { dropped } : {}) });
  } catch (e) {
    res.status(500).json({ ok: false, reason: e.message });
  } finally { bmstorPushRunning = false; }
});

// Receive an upgrade bundle pushed by the central portal and self-install.
// Token-gated by COLLECTOR_TOKEN (no user account needed on the agent).
collectorRouter.post('/upgrade',
  // ★ 인증을 256MB raw 바디 버퍼링 '앞'에서 수행 — 미인증 요청이 대용량 바디를 메모리에
  //   적재하는 DoS 증폭을 막는다(토큰 검사 후에만 번들을 받는다).
  (req, res, next) => {
    if (!config.collector.token) { logCollectorDeny(req, 'upgrade'); return res.status(404).json({ ok: false, reason: 'collector 비활성화' }); }
    if (!checkToken(req)) { logCollectorDeny(req, 'upgrade'); return res.status(403).json({ ok: false, reason: '토큰 불일치' }); }
    next();
  },
  express.raw({ type: ['application/gzip', 'application/octet-stream'], limit: '210mb' }),
  async (req, res) => {
    if (!req.body || !req.body.length) return res.status(400).json({ ok: false, reason: 'empty bundle' });
    const shaIssue = bundleShaIssue(req.get('x-bundle-sha256'), req.body); // v2.480(3차 감사): 수집기 수신 번들도 검증
    if (shaIssue) return res.status(400).json({ ok: false, reason: shaIssue });

    // 파일 복사(config 보존) 전에 라이브 WAL SQLite 체크포인트 → 엣지 복사본 정합성 확보(best-effort).
    try { await checkpointConfigDbs(config.configDir); } catch { /* never block upgrade */ }

    // Default the install dir to the running app root so agents can be upgraded
    // without configuring UPGRADE_INSTALL_DIR explicitly.
    const installDir = upgradeManager.settings.installDir || config.appRoot;
    const force = String(req.query.force) === 'true';
    // 51회차 #3(사용자 결정): 재시작 요청 push 는 자동 적용과 같은 진행 중 작업을 같은 상한까지 기다린다 — 설치 자체를 미룬다(upgrade/pushHold.js).
    if (String(req.query.restart) === 'true') {
      const held = holdPushIfBusy({ bytes: req.body, installDir, pkgName: upgradeManager.settings.packageName, allowSame: force,
        manifestText: decodeManifestHeader(req.get(MANIFEST_HEADER)), where: 'push-collector', source: 'collector-push' });
      if (held) { upgradeManager.lastResult = { at: Date.now(), source: 'collector-push', ...held }; return res.json(held); }
    } else clearPushHold();
    // v2.730(검토 S-10): 배포자 서명 — 이 수집기가 가진 신뢰 공개키로 설치 전에 검증한다(force 재설치도 같다).
    const result = upgradeFromBundleBytes(req.body, installDir, currentVersion(), upgradeManager.settings.packageName,
      { allowSame: force, manifestText: decodeManifestHeader(req.get(MANIFEST_HEADER)), where: 'push-collector' });
    // v2.736.2: 업그레이드 화면 '최근 적용 결과' 에 남긴다(파일에도 — 재시작 뒤 이 엣지가 업그레이드됐는지 보이게).
    upgradeManager.lastResult = { at: Date.now(), source: 'collector-push', ...result };
    // v3.111 A3: 중앙이 밀어 넣은 설치도 이 엣지의 작업 기록에 남긴다(설계 '법인 포탈 작업 기록(전수)' — 사용자 계정 없는 기계 경로라 미들웨어가 없다).
    logAudit({ user: 'central-portal', action: result.ok ? '중앙 PUSH 업그레이드 설치' : '중앙 PUSH 업그레이드 설치 실패', target: String(result.version || result.to || ''), detail: `${force ? '강제 · ' : ''}${String(req.query.restart) === 'true' ? '재시작 요청' : '재시작 없음'}${result.ok ? '' : ` · ${String(result.reason || result.error || '').slice(0, 200)}`}`, ip: req.ip || '', ...(result.ok ? {} : { result: 'fail' }) });
    res.json(result);
    if (result.ok && String(req.query.restart) === 'true') setTimeout(() => restartProcess(), 250);
  });
