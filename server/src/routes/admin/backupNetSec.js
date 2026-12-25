// 백업(소유자 전용)·vc로그·네트워크 캡처/모니터·보안 조회 — admin.js(구 2,410줄) 분할(v2.285.0). 본문은 원본 그대로, 등록 순서는 admin.js 호출 순서가 보존한다.
import { demoAgentNames } from '../../mock/demo/edge.js'; // v2.708 데모(mock)
import { store } from '../../store.js';
import { logAudit } from '../../audit.js';
import { getAllGpuGuestDiag } from '../../central/gpuGuestDiag.js';
import { listInventory } from '../../central/inventory.js';
import { listAgentConfigs } from '../../central/agentConfig.js';
import { createBackup, listBackups, backupPath, deleteBackup, readBackupDetailed, readBackupFailure, restoreCentral } from '../../backup/service.js';
import { stagedRestoreStatus, cancelStagedRestore } from '../../backup/stagedRestore.js'; // v2.768(점검 R3-C5-02): 복원 예약 상태·취소
import { restartProcess } from '../../upgrade/upgrade.js'; // v2.768: 복원 후 바로 재시작(선택 — upgrade/apply 의 restart 와 같은 종료 경로)
import { loadBackupSettings, saveBackupSettings, backupStatus, backupSettingsReadError } from '../../backup/settings.js';
import { saveLogSettings } from '../../logs/settings.js';
import { logStatus, rescheduleLogPoller, pollLogsOnce, logPollRunningSince } from '../../logs/poller.js';
import { resetLogsDb } from '../../logs/db.js';
import { runTrafficCapture, runDualCapture, runPcapCapture } from '../../net/tcpdump.js';
import { analyzeLogsForIssuesMemo } from '../../net/logIssues.js';   // v2.742(DB-02): 같은 조건은 짧게 기억
import { enqueueCapture, getCaptureResult } from '../../central/captureJobs.js';
import { getAllAgentConfigs } from '../../central/agentConfig.js';
import { recordCapture, listCaptures, getCapture, deleteCapture } from '../../net/captureHistory.js';
import { listMonitors, saveMonitor, removeMonitor, runMonitorNow, monitorsWriteRefusal } from '../../net/monitor.js';
import { addUsersToVms } from '../../guest/accountService.js';
import { onDemandErrorFields } from '../../vcenter/dsBrowse.js';   // v2.742(VC-03 후속): 주문형 로그인 문이 막은 409 의 사유 필드
import { inUserWriteScope, scopedVcenterIds, writeScopedVcenterIds } from '../../auth/scope.js';
import { denyScopedRun, denyFleetWrite } from '../../auth/scopeMerge.js';   // v2.607 AUTHZ2607-06
import { snapshotFilter, slimVm, guestProbe, probeMaxVms } from '../../search/deepSearch.js';
import { analyzeLoginFails, clampLoginFailParams } from '../../security/loginFails.js';
import { snapMemo, snapCacheClear } from '../../util/snapCache.js';
import { loadLoginMonitor, saveLoginMonitor, loginMonitorStatus, runLoginAnalysisNow, loginMonitorWriteRefusal } from '../../security/loginMonitor.js';
import { unreadMark } from '../settingsUnreadMark.js';   // 112회차: 조회 응답의 읽기 오류 표지
import { listGuestScans, saveGuestScan, removeGuestScan, runGuestScanNow } from '../../security/guestScanScheduler.js';
import { analyzeNetIssues } from '../../security/netIssueStore.js';
import path from 'node:path';
import { dirPathIssue } from '../../util/dirPathGuard.js';
import { adminOnly, requireSettingsOwner, fullScopeOnlyWith } from './shared.js';
import { codeOf503 } from '../../util/persistent503.js';
import { textFields, rejectNonText, nonTextField } from '../../util/coercionTrap.js';   // 163회차: 본문 값이 객체 · 배열이면 String()/Number()/.trim() 이 던져 500 이었다 — 400

// v2.675: 로그인 실패 분석 화면 조회 기억 시간(같은 조건 · 동시 요청 합류). '지금 분석' 이 비운다.
export const LOGIN_FAILS_MEMO_MS = 60_000;

// v2.612 AUTHZ2612-07: 엣지 목록·네트워크 모니터·캡처·로그인 실패 상태는 전 법인 공용 — 범위 제한 admin 은 403.
const fleetOnly = fullScopeOnlyWith('엣지 네트워크 진단·로그인 실패 상태는 전 법인에 걸친 데이터라 전체 범위(vCenter 제한 없는) 계정만 쓸 수 있습니다.');

/*
 * v2.607 AUTHZ2607-02·06 — 게스트 명령·게스트 조사·로그 분석은 vCenter 축이 있다. 예전에는 adminOnly 뿐이라 범위 제한
 * admin 이 범위 밖 vCenter 의 VM 에 게스트 명령을 돌리고(deep-search/probe — 형제 /tools/deep-search 는 범위 교집합),
 * 범위 밖 vCenter 에 게스트 조사 잡을 만들어 결과를 읽었다(같은 파일 /guest/add-user 는 쓰기 범위를 강제한다).
 */
/** 분석 GET 의 vcenterId 를 범위로 강제한다. 범위 밖이면 404, 미지정이면 범위가 하나일 때만 그것으로. 응답했으면 undefined. */
function scopedVcQuery(req, res) {
  const q = String(req.query.vcenterId || '');
  const allowed = scopedVcenterIds(req.user, store.get());
  if (!allowed) return q;
  if (q) {
    if (!allowed.has(q)) { res.status(404).json({ ok: false, reason: 'vCenter 를 찾을 수 없습니다.' }); return undefined; }
    return q;
  }
  if (allowed.size === 1) return [...allowed][0];
  res.status(400).json({ ok: false, reason: '범위 제한 계정은 vCenter 를 하나 지정해야 합니다 — 전체 합계에는 범위 밖 법인이 섞입니다.', scoped: true });
  return undefined;
}
/**
 * v2.733(점검 3회차 C3-02a): 게스트 조사 잡 접근 판정 — 0(허용) · 404(조회 범위 밖 — 존재 은닉) · 403(조회는 되는데 쓰기 범위 밖).
 * 예전에는 라우트의 바깥 조건이 `scopedVcenterIds`(조회 범위)라 '조회 무제한 + writeVcenters 지정' 계정이 쓰기 범위 검사를 통째로
 * 건너뛰어, 수정 권한이 없는 vCenter 게스트에 로그인·명령을 실행하는 잡을 저장·실행했다(형제 /guest/add-user·/deep-search/probe 는
 * 쓰기 범위다 — 게스트 명령 실행 = 상태 변경 등급). 응답 규약은 server/CLAUDE.md v2.369(조회 밖 404 · 쓰기 밖 403).
 */
function guestScanAccess(user, vcenterId) {
  const snap = store.get();
  const id = String(vcenterId || '');
  const read = scopedVcenterIds(user, snap);
  if (read && (!id || !read.has(id))) return 404;
  const write = writeScopedVcenterIds(user, snap);
  if (write && (!id || !write.has(id))) return 403;
  return 0;
}
const GUEST_SCAN_READONLY = '조회 전용 범위 — 이 vCenter 는 수정 권한이 없습니다(게스트 조사 작업은 게스트 로그인·명령 실행이라 쓰기 범위가 필요합니다).';

/**
 * v2.629 AUTHZ2629-05: vCenter 로그 보관 상태를 범위 계정에 맞게 좁힌다(형제 /admin/status 는 v2.611 에 범위 필터).
 * 예전에는 logStatus() 를 그대로 내보내 범위 관리자가 전 vCenter 별 로그 건수·인증 정지 vCenter id·DB 절대 경로를 봤다.
 * 화면(설정 › vCenter 로그 보관)을 범위 계정도 열므로 403 이 아니라 **거르고 밝힌다**(omittedOutOfScope·pathHidden).
 * 전 법인 합계(count·firstTs·collected)는 범위 안에서 다시 세거나(가능하면) null 로 둔다 — 전 함대 값을 싣지 않는다.
 * allowed === null(전체 범위)이면 원본 그대로.
 */
export function scopeVcLogStatus(st, allowed) {
  if (!allowed || !st || typeof st !== 'object') return st;
  const out = { ...st, scoped: true };
  const vcs = Array.isArray(st.store?.vcenters) ? st.store.vcenters : [];
  const kept = vcs.filter((v) => v && allowed.has(v.vcenterId));
  if (st.store && typeof st.store === 'object') {
    let lastTs = null;
    for (const v of kept) if (Number.isFinite(v.lastTs) && (lastTs == null || v.lastTs > lastTs)) lastTs = v.lastTs;
    out.store = {
      ...st.store,
      vcenters: kept,
      count: kept.reduce((a, v) => a + (Number.isFinite(v.count) ? v.count : 0), 0),
      firstTs: null,            // vCenter 별 첫 시각은 없다 — 전 함대 값을 싣지 않는다
      lastTs,
      omittedOutOfScope: vcs.length - kept.length,
    };
  }
  if (st.lastRun && typeof st.lastRun === 'object') {
    const lr = { ...st.lastRun, collected: null };   // 수집 건수는 전 vCenter 합계다
    if (Array.isArray(st.lastRun.authStopped)) {
      lr.authStopped = st.lastRun.authStopped.filter((id) => allowed.has(id));
      lr.authStoppedOmitted = st.lastRun.authStopped.length - lr.authStopped.length;
    }
    // v2.732(점검 2회차 B4-01 후속): 수집하지 않은 vCenter·이번 주기 로그인 거부 목록도 범위 안 것만(전 법인 vCenter id·사유는 범위 밖 정보다)
    // v2.765: 지연 vCenter(lagging)·저장 0 vCenter(stalled)도 범위 안 것만.
    for (const k of ['notCollected', 'authRejected', 'lagging', 'stalled']) {
      if (!Array.isArray(st.lastRun[k])) continue;
      lr[k] = st.lastRun[k].filter((x) => x && allowed.has(String(x.vcenterId)));
      lr[`${k}Omitted`] = st.lastRun[k].length - lr[k].length;
    }
    out.lastRun = lr;
  }
  // v2.765(진단): vCenter 별 수집 진단은 범위 안 것만, 오류 원문(vCenter 주소가 들어간다)은 지운다 — 전체 범위 관리자만 본다.
  if (Array.isArray(st.collect)) {
    const kept = st.collect.filter((c) => c && allowed.has(String(c.vcenterId)));
    out.collect = kept.map((c) => (c.lastPoll && typeof c.lastPoll === 'object' && c.lastPoll.error != null
      ? { ...c, lastPoll: { ...c.lastPoll, error: null, errorHidden: true } } : c));
    out.collectOmitted = st.collect.length - kept.length;
  }
  if ('dbPath' in out) out.dbPath = null;
  if (out.settings && typeof out.settings === 'object' && out.settings.storagePath) out.settings = { ...out.settings, storagePath: '' };
  out.pathHidden = true;
  return out;
}

/**
 * v2.772(Z1-3): '지금 수집' 응답 경주 — 수집(run)이 waitMs 안에 끝나면 그 결과를, 아니면 `{running:true, runningSince}` 를 먼저 돌려준다.
 *   수동 실행도 vCenter 마다 주기의 80% 시간 예산을 쓰므로(따라잡기 vCenter 가 있으면 수 분) 브라우저 POST 시한(180초)에 끊겨 '오류' 로 보였다 —
 *   서버는 계속 수집해 성공하는데 운영자는 실패로 읽었다. 수동 예산을 줄이는 안은 고RTT vCenter(시한만으로 180초)를 보장하지 못해 쓰지 않는다.
 *   먼저 응답한 뒤의 결과·거부는 콘솔로만 남는다 — 그 회차의 실패 목록(failed)은 응답에 실리지 않으므로 화면은 '표의 상태 칸에서 확인' 이라 말한다.
 *   waitMs 는 브라우저 시한보다 충분히 작게(프록시 지연분).
 */
export const VCLOG_COLLECT_WAIT_MS = 150_000;
export async function vcLogCollectRace(run, { waitMs = VCLOG_COLLECT_WAIT_MS, runningSinceOf = () => null } = {}) {
  let timer = null;
  const late = Symbol('late');
  const p = Promise.resolve(run);
  const tick = new Promise((r) => { timer = setTimeout(() => r(late), waitMs); });   // unref 하지 않는다 — 응답을 기다리는 동안의 유일한 타이머일 수 있다(끝나면 지운다)
  try {
    const r = await Promise.race([p, tick]);
    if (r !== late) return r;
  } finally { clearTimeout(timer); }
  p.then((r) => { if (r && !r.busy) console.log(`[vclogs] 먼저 응답한 '지금 수집' 이 끝났습니다(${Number.isFinite(r.collected) ? `${r.collected}건 적재` : '건수 —'}${Array.isArray(r.failed) && r.failed.length ? ` · 수집 실패 ${r.failed.length}곳` : ''})`); },
    (e) => console.warn(`[vclogs] 먼저 응답한 '지금 수집' 이 실패했습니다: ${e?.message || e}`));
  const since = runningSinceOf();
  return { running: true, ...(Number.isFinite(since) ? { runningSince: since } : {}) };
}

/** v2.770(점검 R5-E1-2): 백업·복원 경고 한 건 → 문구. `{file, reason}` 객체(복원)와 문자열(백업 생성) 둘 다. 모르는 모양은 ''. */
export function backupWarnText(w) {
  if (typeof w === 'string') return w;
  if (w && typeof w === 'object') {
    const file = typeof w.file === 'string' ? w.file : '';
    const reason = typeof w.reason === 'string' ? w.reason : '';
    return file && reason ? `${file}: ${reason}` : (reason || file);
  }
  return '';
}

export function registerBackupNetSec(adminRouter) {

// ───────────────────────── 포탈 백업 ─────────────────────────
// 중앙 + 엣지(에이전트 push) 설정 통합 백업. 정기/변경자동/수동 + 다운로드 + 복원.
adminRouter.get('/backup/status', adminOnly, requireSettingsOwner, (_req, res) => {
  res.json({ ...backupStatus(), backups: listBackups(), edges: listAgentConfigs(), restore: stagedRestoreStatus() });
});
adminRouter.put('/backup/settings', adminOnly, requireSettingsOwner, (req, res) => {
  // 103회차 F18: 설정 파일을 읽지 못한 동안(읽기 오류 — 원본 그대로)은 저장하지 않는다 — 사유를 화면까지(전역 오류 처리기는 사유를 싣지 않는다).
  if (backupSettingsReadError()) return res.status(409).json({ ok: false, code: 'settings-unreadable', readError: true, reason: '백업 설정 파일을 읽지 못한 상태라 저장하지 않았습니다 — 읽기 오류이고 원본은 그대로 있습니다. 파일 권한 · 소유자 · 디스크를 확인하세요(30초마다 다시 읽습니다).' });
  res.json(saveBackupSettings(req.body || {}));
});
adminRouter.post('/backup/now', adminOnly, requireSettingsOwner, async (_req, res) => {
  // v2.620(PERF2620-01): createBackup 은 비동기다(gzip 을 메인 루프 밖에서) — await 해야 실패가 catch 로 온다.
  try { res.json({ ok: true, ...(await createBackup('manual', { retention: loadBackupSettings().retention })) }); }
  catch (e) { res.status(500).json({ ok: false, reason: e.message }); }
});
adminRouter.get('/backup/download/:name', adminOnly, requireSettingsOwner, (req, res) => {
  const p = backupPath(req.params.name);
  if (!p) return res.status(404).json({ ok: false, reason: '백업을 찾을 수 없습니다.' });
  // 아카이브에는 portal.env(AUTH_SECRET·CENTRAL_TOKEN)·users.json(TOTP 시크릿)·vCenter 자격증명이
  // 모두 들어 있다 → 인출은 반드시 감사 로그에 남긴다.
  logAudit({ user: req.user?.username, action: '포탈 백업 다운로드(자격증명 포함)', target: req.params.name, ip: req.ip || '' });
  res.download(p, path.basename(p));
});
// v2.768(점검 R3-C5-01): '없음'(404)과 '열 수 없음'(상한 초과·손상 — 422)을 구분한다. 예전에는 셋 다 '백업을 찾을 수 없습니다' 였다.
function sendReadFailure(res, code) {
  const f = readBackupFailure(code);
  return res.status(f.status).json({ ok: false, error: f.error, reason: f.reason, ...codeOf503(f) });
}
adminRouter.get('/backup/view/:name', adminOnly, requireSettingsOwner, (req, res) => {
  const rb = readBackupDetailed(req.params.name);
  if (!rb.ok) return sendReadFailure(res, rb.code);
  const a = rb.archive;
  res.json({ // 자격증명 내용은 빼고 요약만.
    createdAt: a.createdAt, reason: a.reason, centralVersion: a.central?.version,
    centralFiles: Object.keys(a.central?.files || {}),
    edges: Object.entries(a.edges || {}).map(([agent, e]) => ({ agent, at: e.at, files: Object.keys(e.files || {}) })),
    edgesOmitted: a.edgesOmitted && Array.isArray(a.edgesOmitted.agents) ? { agents: a.edgesOmitted.agents.slice(0, 500).map(String), bytes: Number(a.edgesOmitted.bytes) || null, capBytes: Number(a.edgesOmitted.capBytes) || null } : null,
  });
});
// v2.768(점검 R3-C5-02): 재시작 전이면 예약한 복원을 취소할 수 있다(.env 는 복원 때 이미 썼다 — 되돌리려면 pre-restore 백업으로 다시 복원).
adminRouter.post('/backup/restore-staged/cancel', adminOnly, requireSettingsOwner, (req, res) => {
  try {
    const r = cancelStagedRestore();
    if (r.had) logAudit({ user: req.user?.username, action: '포탈 설정 복원 예약 취소', target: 'restore-staged', ip: req.ip || '' });
    res.json({ ok: true, had: r.had, restore: stagedRestoreStatus() });
  } catch (e) { res.status(500).json({ ok: false, reason: e.message }); }
});
adminRouter.delete('/backup/:name', adminOnly, requireSettingsOwner, (req, res) => res.json({ ok: deleteBackup(req.params.name) }));
adminRouter.post('/backup/restore/:name', adminOnly, requireSettingsOwner, async (req, res) => {
  try {
    const rb = readBackupDetailed(req.params.name);
    if (!rb.ok) return sendReadFailure(res, rb.code);
    const r = await restoreCentral(rb.archive, { retention: loadBackupSettings().retention, source: path.basename(String(req.params.name)) });
    // v2.689(G2 B6): 파일별 복원 실패(`failed[]`)를 감사·응답 문구에 밝힌다 — 예전에는 성공 개수만 적어 일부 설정이 복원되지
    //   않았는데 '복원 완료' 로 보였다.
    const nFail = Array.isArray(r.failed) ? r.failed.length : 0;
    // v2.768(점검 R3-C5-02): JSON 설정은 예약만 했다 — '복원 완료' 가 아니라 '재시작하면 적용' 이다(바로 덮으면 실행 중인 모듈이 되돌렸다).
    const restart = req.body?.restart === true && r.pendingRestart;
    logAudit({ user: req.user?.username, action: '포탈 설정 복원(재시작 시 적용)', target: req.params.name, detail: `${r.restored}개 파일(예약 ${r.staged.length} · .env ${r.envWritten})${nFail ? ` · 실패 ${nFail}개(${r.failed.map((f) => f.file).join(', ')})` : ''}${restart ? ' · 바로 재시작' : ''}`, ip: req.ip || '' });
    const parts = [];
    parts.push(r.pendingRestart
      ? `설정 파일 ${r.staged.length}개를 복원 예약했습니다 — ${restart ? '포탈을 지금 재시작해 적용합니다.' : '포탈을 재시작하면 적용됩니다(그 전까지는 현재 설정으로 동작).'}`
      : '예약된 설정 파일이 없습니다.');
    if (r.envWritten) parts.push(`.env ${r.envWritten}개는 바로 썼습니다(재시작 때 읽힘).`);
    if (nFail) parts.push(`${nFail}개 실패(${r.failed.map((f) => `${f.file}: ${f.reason}`).join(' · ')}) — 실패한 파일은 복원되지 않습니다.`);
    if (r.excluded?.length) parts.push(`복원 제외 ${r.excluded.length}개(${r.excluded.map((f) => `${f.file}: ${f.reason}`).join(' · ')}).`);
    // v2.769(점검 R4-D1-2): 적용 때 되살아날 엣지 토큰·전원 재로그인 같은 경고를 문구에도 싣는다(응답 JSON 에만 두면 화면이 말하지 않는다).
    // v2.770(점검 R5-E1-2): 복원 경고는 `{file, reason}` 객체다(service.js restoreCentral·stagedRestore — audit2769b 가 모양을 고정) —
    //   예전 join 은 '주의: [object Object]' 를 냈다. 백업 생성(service.js createBackup)은 문자열 경고라 두 모양을 모두 받는다.
    const warnTexts = Array.isArray(r.warnings) ? r.warnings.map(backupWarnText).filter(Boolean) : [];
    if (warnTexts.length) parts.push(`주의: ${warnTexts.join(' · ')}`);
    parts.push('복원 전 현재 설정은 자동 백업(pre-restore)됨.');
    res.json({ ok: true, ...r, restarting: restart, note: parts.join(' ') });
    if (restart) setTimeout(() => restartProcess(), 250);
  } catch (e) { res.status(500).json({ ok: false, reason: e.message }); }
});

// ───────────────────────── vCenter 로그 보관 ─────────────────────────
adminRouter.get('/vclogs/status', adminOnly, async (req, res) => {
  try { res.json(scopeVcLogStatus(await logStatus(), scopedVcenterIds(req.user, store.get()))); } catch (e) { res.status(500).json({ ok: false, reason: e.message }); }
});
adminRouter.put('/vclogs/settings', adminOnly, async (req, res) => {
  if (denyFleetWrite(req, res, 'vCenter 로그 보관 설정은 전 법인 공용이라 전체 범위(vCenter 제한 없는) 계정만 바꿀 수 있습니다.')) return; // v2.607 · 전체 점검 2회차 V-1(조회 ∧ 쓰기 전체)
  // v2.480(3차 감사 S4): storagePath 무검증 → 임의 절대경로에 SQLite(+wal/shm) 생성. 절대경로·상위경로·제어문자·시스템 디렉터리 거부.
  const sp = typeof req.body?.storagePath === 'string' ? req.body.storagePath.trim() : '';
  if (sp) {
    const bad = dirPathIssue(sp);   // v2.629: 검사 본체는 util/dirPathGuard.js 하나(svcmon 로그 경로와 공유)
    if (bad) return res.status(400).json({ ok: false, reason: `로그 저장 경로: ${bad}` });
  }
  const s = saveLogSettings(req.body || {});
  if (s._pathChanged) resetLogsDb(); // 저장 경로 변경 → 다음 접근 시 새 경로로 재오픈
  rescheduleLogPoller();
  // v2.765(4-f): Veeam 계정 이벤트 전용 수집기도 같은 주기(pollIntervalMin)를 쓴다 — 저장 즉시 재무장(예전에는 다음 틱부터, 주기가 1일이면 최대 1일 뒤).
  //   동적 import + 함수 존재 확인 — 수집기 모듈이 아직 그 함수를 내보내지 않는 판에서도 설정 저장은 막히지 않는다.
  try {
    const m = await import('../../veeam/snapCollector.js');
    if (typeof m.rescheduleVeeamSnapCollector === 'function') m.rescheduleVeeamSnapCollector();
  } catch (e) { console.warn(`[vclogs] Veeam 전용 수집기 주기 재무장 실패(다음 틱부터 반영): ${e?.message || e}`); }
  delete s._pathChanged;
  res.json(s);
});
adminRouter.post('/vclogs/collect', adminOnly, async (req, res) => {
  if (denyScopedRun(req, res, 'vCenter 로그 수동 수집')) return;   // v2.607 AUTHZ2607-06
  // v2.772(Z1-3): 150초 안에 끝나지 않으면 {ok, running:true, runningSince} 로 먼저 응답한다(수집은 계속 — vcLogCollectRace).
  try { res.json({ ok: true, ...(await vcLogCollectRace(pollLogsOnce({ manual: true }), { runningSinceOf: logPollRunningSince })) }); } catch (e) { res.status(500).json({ ok: false, reason: e.message }); }
});

// ───────────────────────── 네트워크 트래픽 분석 ─────────────────────────
// 위임 캡처용 에이전트 목록(엣지가 사설망 서버를 대신 캡처).
adminRouter.get('/net/agents', adminOnly, fleetOnly, (_req, res) => {
  const agents = new Set([...Object.keys(getAllAgentConfigs() || {}), ...listInventory().map((x) => x.agent).filter(Boolean), ...getAllGpuGuestDiag().map((x) => x.agent).filter(Boolean), ...demoAgentNames()]); // v2.708: mock 이면 데모 엣지(위임 캡처는 합성 결과)
  res.json({ agents: [...agents] });
});

// 두 서버 간 tcpdump 캡처/분석(관리자 전용, SSH+root). 단일/동시(dual) + 중앙직접/에이전트위임.
// Body: { via:'central'|'agent', agent?, dual?, hostA:{...}, hostB?:{...}, peer?, iface, seconds, maxPackets, useSudo }
adminRouter.post('/net/capture', adminOnly, fleetOnly, async (req, res) => {
  const b = req.body || {};
  const dual = !!b.dual;
  if (!b.hostA?.host || !b.hostA?.username) return res.status(400).json({ ok: false, reason: 'A 서버 SSH 접속정보(host/username)가 필요합니다.' });
  if (dual ? (!b.hostB?.host || !b.hostB?.username) : !b.peer) return res.status(400).json({ ok: false, reason: dual ? 'B 서버 SSH 접속정보가 필요합니다.' : '대상 서버(B) IP가 필요합니다.' });
  const opts = { iface: b.iface || 'any', seconds: b.seconds, maxPackets: b.maxPackets, useSudo: b.useSudo !== false };

  // 에이전트 위임: 큐잉만 하고 reqId 반환(클라이언트가 폴링).
  if (b.via === 'agent') {
    if (!b.agent) return res.status(400).json({ ok: false, reason: '위임할 엣지 에이전트를 선택하세요.' });
    const spec = dual ? { dual: true, hostA: b.hostA, hostB: b.hostB, ...opts } : { host: b.hostA.host, port: b.hostA.port, username: b.hostA.username, password: b.hostA.password, privateKey: b.hostA.privateKey, peer: String(b.peer).trim(), ...opts };
    return res.json({ ok: true, delegated: true, reqId: enqueueCapture(String(b.agent), spec) });
  }

  // 중앙 직접 실행.
  try {
    const r = dual
      ? await runDualCapture({ hostA: b.hostA, hostB: b.hostB, ...opts })
      : await runTrafficCapture({ hostA: b.hostA, peer: String(b.peer).trim(), ...opts });
    try { recordCapture(r, { source: 'manual', via: 'central', hostA: b.hostA.host, peer: b.peer }); } catch { /* 이력 실패 무시 */ }
    res.json(r);
  } catch (e) { res.status(500).json({ ok: false, reason: e.message }); }
});

// 위임 캡처 결과 폴링.
adminRouter.get('/net/capture', adminOnly, fleetOnly, (req, res) => {
  if (!req.query.reqId) return res.status(400).json({ ok: false, reason: 'reqId가 필요합니다.' });
  res.json(getCaptureResult(String(req.query.reqId)));
});

// pcap 파일 캡처 + 다운로드(중앙 직접). tshark 심층 분석용.
adminRouter.post('/net/pcap', adminOnly, fleetOnly, async (req, res) => {
  const b = req.body || {};
  if (!b.hostA?.host || !b.hostA?.username || !b.peer) return res.status(400).json({ ok: false, reason: 'A 접속정보·대상 B IP가 필요합니다.' });
  try {
    const r = await runPcapCapture({ hostA: b.hostA, peer: String(b.peer).trim(), iface: b.iface || 'any', seconds: b.seconds, maxPackets: b.maxPackets, useSudo: b.useSudo !== false });
    if (!r.pcapBase64) return res.json({ ok: false, reason: r.warn || 'pcap을 회수하지 못했습니다(권한/tcpdump 확인).' });
    res.json({ ok: true, fileName: r.fileName, captured: r.captured, size: r.size, summary: r.summary, pcapBase64: r.pcapBase64 });
  } catch (e) { res.status(500).json({ ok: false, reason: e.message }); }
});

// 캡처 이력
adminRouter.get('/net/history', adminOnly, fleetOnly, (req, res) => res.json({ captures: listCaptures({ limit: Math.max(1, Math.min(1000, Number(req.query.limit) || 100)) }) })); // v2.480: limit 상한
adminRouter.get('/net/history/:id', adminOnly, fleetOnly, (req, res) => { const c = getCapture(req.params.id); return c ? res.json(c) : res.status(404).json({ ok: false }); });
adminRouter.delete('/net/history/:id', adminOnly, fleetOnly, (req, res) => res.json({ ok: deleteCapture(req.params.id) }));

// 연속 모니터링
// 96회차 ⓑ(92회차 남긴 것 ①): 정의 파일 읽기 오류 중의 빈 목록은 '없음' 이 아니다 — 표지(monitorsWriteRefusal 의 고정 문구)를 싣는다.
adminRouter.get('/net/monitors', adminOnly, fleetOnly, (_req, res) => {
  const no = monitorsWriteRefusal();
  res.json({ monitors: listMonitors(), ...(no ? { loadError: { readError: true, reason: no.reason } } : {}) });
});
// 163회차: 글자가 아닌 id 가 **저장된 뒤** 응답(redact)에서 던져 500 이었고, 그 뒤로 GET /net/monitors 가 늘 500 이었다(목록을 못 열어 지우지도 못한다).
//   저장 전에 거절한다 — 위쪽 칸 · hostA/hostB 안의 접속 칸. hostA/hostB 자체는 객체여야 한다.
adminRouter.put('/net/monitors', adminOnly, fleetOnly, (req, res) => {
  const b = req.body || {};
  if (rejectNonText(res, b, ['id', 'name', 'iface', 'peer', 'mode'])) return undefined;
  for (const side of ['hostA', 'hostB']) {
    const h = b[side];
    if (h == null) continue;
    if (typeof h !== 'object' || Array.isArray(h)) return res.status(400).json({ ok: false, reason: `‘${side}’ 값은 접속 정보(객체)여야 합니다.`, field: side, code: 'not-text' });
    const k = nonTextField(h, ['host', 'port', 'username', 'password', 'privateKey']);
    if (k) return res.status(400).json({ ok: false, reason: `‘${side}.${k}’ 값은 글자여야 합니다.`, field: `${side}.${k}`, code: 'not-text' });
  }
  return res.json(saveMonitor(b));
});
adminRouter.delete('/net/monitors/:id', adminOnly, fleetOnly, (req, res) => res.json({ ok: removeMonitor(req.params.id) }));
adminRouter.post('/net/monitors/:id/run', adminOnly, fleetOnly, async (req, res) => { try { res.json(await runMonitorNow(req.params.id)); } catch (e) { res.status(500).json({ ok: false, reason: e.message }); } });
// 로그 자체 분석(장애/이슈 탐지).
adminRouter.get('/net/log-issues', adminOnly, async (req, res) => {
  const vcenterId = scopedVcQuery(req, res); if (vcenterId === undefined) return;   // v2.607 AUTHZ2607-06
  try {
    // v2.742(감사 DB-02): 같은 조건은 짧게 기억하고 진행 중이면 합류한다(analyzeLogsForIssuesMemo — 기간 전체를 매번 훑지 않게).
    //   기간은 함수가 [1, 366]일로 자른다(API 로 임의 기간을 줄 수 있다).
    const r = await analyzeLogsForIssuesMemo({ vcenterId, days: req.query.days });
    // v2.733(점검 3회차 C1-01): 수집하지 않는 vCenter 목록은 범위 안 것만(범위 계정은 vCenter 하나를 고르므로 보통 그 하나뿐이다 — 심층 방어).
    //   ⚠ 기억한 결과는 다른 요청과 공유한다 — 고치지 않고 사본에 건다.
    const allowed = scopedVcenterIds(req.user, store.get());
    res.json(allowed && Array.isArray(r?.notCollected) ? { ...r, notCollected: r.notCollected.filter((x) => allowed.has(String(x?.vcenterId))) } : r);
  }
  catch (e) { res.status(500).json({ ok: false, reason: e.message }); }
});

// ───────────────────────── 게스트 계정 추가 ─────────────────────────
// VMware Tools(게스트 작업)로 게스트 OS에 sudo 계정 추가. 관리자 전용 + 감사 로그.
// Body: { vcenterId, vmIds[], username, password, sudo, nopasswd, guestUser, guestPass }
adminRouter.post('/guest/add-user', adminOnly, textFields('vcenterId'), async (req, res) => {
  const b = req.body || {};
  // 게스트 OS 계정 추가는 VM 상태변경 — 쓰기 범위(writeVcenters, v2.369) 강제. 미설정=조회 범위.
  if (!inUserWriteScope(req.user, store.get(), String(b.vcenterId || ''))) {
    return res.status(403).json({ ok: false, reason: '조회 전용 범위 — 이 vCenter 는 수정 권한이 없습니다.' });
  }
  // v2.689(B7): 누가·어느 vCenter 의 몇 대에·어떤 계정을(sudo 여부) 만들었는지 남긴다 — 일반 미들웨어 한 줄
  //   ('POST /admin/guest/add-user')만으로는 사고 분석이 안 된다. 비밀번호·게스트 인증 계정 비밀번호는 싣지 않는다.
  const nVm = Array.isArray(b.vmIds) ? b.vmIds.length : 0;
  const acct = String(typeof b.username === 'string' ? b.username : '').slice(0, 64);
  const what = `VM ${nVm}대 · 계정 ${acct || '(없음)'} · sudo=${b.sudo === undefined ? true : !!b.sudo}${b.nopasswd ? ' · NOPASSWD' : ''}`;
  try {
    const r = await addUsersToVms(b);
    // 16회차(반증 R15-L6 ②): 건너뜀(로그온하지 않음 — 계정 판정 · vCLS · 정지 기록)은 실패에 넣지 않으므로 따로 적는다 — '성공 0 · 실패 0' 만 남아 무엇이 막았는지 사라지지 않게
    logAudit({ user: req.user?.username, action: '게스트 계정 추가', target: String(b.vcenterId || ''), detail: `${what} · 성공 ${r.ok} · 실패 ${r.fail}${r.skipped ? ` · 건너뜀 ${r.skipped}` : ''}` });
    res.json(r);
  } catch (e) {
    logAudit({ user: req.user?.username, action: '게스트 계정 추가 실패', target: String(b.vcenterId || ''), detail: `${what} · ${String(e?.message || e).slice(0, 200)}` });
    // v2.742(VC-03 후속): 비활성·점검중·엣지 위임 vCenter(로그인 0회)와 인증 정지 기록에 올린 로그인 거부는 409 + 사유 필드
    //   (skipReason·authStopped) — 400 으로 뭉개면 화면이 '입력이 틀렸다' 로 읽고 무엇이 막았는지 사라진다. 입력 오류는 400 그대로.
    if (e?.status === 409) return res.status(409).json({ ok: false, reason: e.message, ...onDemandErrorFields(e) });
    res.status(400).json({ ok: false, reason: e.message });
  }
});

// 심층 검색(게스트 탐침) — GPU 드라이버/프로세스 등 게스트 OS 조건. 관리자 전용(게스트 명령 실행).
// Body: { vcenterIds[], filters{}, probe:{type,pattern}, guestUser, guestPass, maxVms }
adminRouter.post('/deep-search/probe', adminOnly, async (req, res) => {
  const b = req.body || {};
  if (!b.probe?.type) return res.status(400).json({ ok: false, reason: 'probe.type이 필요합니다.' });
  // v2.607 AUTHZ2607-02: 범위 계정은 쓰기 범위와 교집합(게스트 명령 실행 = 상태 변경 등급). 빈 요청 = 범위 전체,
  //   범위 밖 지정은 거부(존재 은닉 404). 형제 /tools/deep-search 와 같은 판단.
  const wAllowed = writeScopedVcenterIds(req.user, store.get());
  let vcenterIds = Array.isArray(b.vcenterIds) ? b.vcenterIds.map(String) : [];
  if (wAllowed) {
    if (vcenterIds.some((id) => !wAllowed.has(id))) return res.status(404).json({ ok: false, reason: 'vCenter 를 찾을 수 없습니다.' });
    if (!vcenterIds.length) vcenterIds = [...wAllowed];
    if (!vcenterIds.length) return res.json({ candidates: 0, matched: [], checked: 0, errors: [], scoped: true });
  }
  try {
    const candidates = snapshotFilter(store.get(), { vcenterIds, f: b.filters || {} }).map(slimVm);
    const maxVms = probeMaxVms(b.maxVms);   // 116회차 F8: 1~500 정수(음수가 slice(0, -n) 으로 상한을 넘기지 않게 — 판정은 search/deepSearch.js 하나)
    // v2.689(B7): 게스트 OS 에 명령을 실행하는 경로다 — 유형·대상 수를 남긴다(패턴·게스트 비밀번호는 싣지 않는다).
    logAudit({ user: req.user?.username, action: '심층 검색 게스트 탐침', target: vcenterIds.length ? vcenterIds.slice(0, 20).join(',') : '(전체)', detail: `유형 ${String(b.probe.type).slice(0, 40)} · 후보 ${candidates.length}대 · 상한 ${maxVms}대` });
    const r = await guestProbe(candidates, b.probe, { guestUser: b.guestUser || '', guestPass: b.guestPass || '', maxVms });
    res.json({ candidates: candidates.length, ...r });
  } catch (e) { res.status(500).json({ ok: false, reason: e.message }); }
});

// ───────────────────────── 로그인 실패 분석 ─────────────────────────
adminRouter.get('/security/login-fails', adminOnly, async (req, res) => {
  // v2.607 AUTHZ2607-06: 이 분석에는 **포탈 로그인 실패**(전 사용자 계정명·출발 IP)가 vCenter 지정과 무관하게 섞인다 —
  //   법인 축으로 나눌 수 없으므로 범위 계정 403(v2.525 규약).
  if (scopedVcenterIds(req.user, store.get())) return res.status(403).json({ ok: false, error: 'forbidden', requiredOwner: true, reason: '로그인 실패 분석에는 포탈 전체 로그인 실패가 섞여 있어 전체 범위(vCenter 제한 없는) 계정만 볼 수 있습니다.' });
  try {
    const mon = loadLoginMonitor();
    // v2.680 C-01: 쿼리값을 설정과 같은 범위로 자른다(?days=Infinity 가 끝나지 않는 조각 루프였다 — 키도 잘린 값이라 합류된다).
    const p = { vcenterId: String(req.query.vcenterId || ''), ...clampLoginFailParams(req.query, mon) };
    // v2.675: 화면이 이 경로를 주기적으로 부른다 — 요청마다 7일치 전 범위 분석(v2.673 이후 조각으로 나눠 멈춤은 없지만 매번 같은
    //   일 — 이벤트 100만 행에 약 1.5초 CPU)을 하지 않게 같은 조건은 60초 기억하고 동시 요청은 한 계산에 합류시킨다.
    //   '지금 분석' 은 이 기억을 비운다(아래 /run). 응답의 generatedAt 이 분석 시각이다(화면이 밝힌다).
    const key = `loginfails|${p.vcenterId}|${p.days}|${p.threshold}|${p.windowMin}`;
    res.json(await snapMemo('loginFails', key, LOGIN_FAILS_MEMO_MS, () => analyzeLoginFails(p)));
  }
  catch (e) { res.status(500).json({ ok: false, reason: e.message }); }
});
adminRouter.get('/security/login-fails/status', adminOnly, fleetOnly, (_req, res) => res.json({ ...loginMonitorStatus(), ...unreadMark(loginMonitorWriteRefusal()) }));   // 112회차: 못 읽은 동안 settings 는 기본값 — 화면이 저장을 잠근다
adminRouter.put('/security/login-fails/settings', adminOnly, (req, res) => { if (denyFleetWrite(req, res, '로그인 실패 감시 설정은 전 법인 공용이라 전체 범위 계정만 바꿀 수 있습니다.')) return; { const no = loginMonitorWriteRefusal(); if (no) return res.status(503).json(no); } res.json(saveLoginMonitor(req.body || {})); });   // 전체 점검 2회차 V-1
adminRouter.post('/security/login-fails/run', adminOnly, async (req, res) => { if (denyScopedRun(req, res, '로그인 실패 수동 분석')) return; try { await runLoginAnalysisNow(); snapCacheClear('loginFails'); res.json({ ok: true, ...loginMonitorStatus() }); } catch (e) { res.status(500).json({ ok: false, reason: e.message }); } });

// 게스트 네트워크 이슈(패킷드랍/에러) 분석.
adminRouter.get('/security/net-issues', adminOnly, (req, res) => { const vcenterId = scopedVcQuery(req, res); if (vcenterId === undefined) return; try { res.json(analyzeNetIssues({ vcenterId, days: Number(req.query.days) || 7 })); } catch (e) { res.status(500).json({ ok: false, reason: e.message }); } });

// 게스트 조사 스케줄(로그인 실패 / 네트워크 이슈) — vCenter별·OS별·주기.
// v2.607 AUTHZ2607-06: 범위 계정은 자기 쓰기 범위 vCenter 의 잡만 만들고·지우고·실행한다.
// v2.733(C3-02a): 바깥 판정이 조회 범위라 '조회 무제한 + writeVcenters' 계정이 검사를 건너뛰던 것을 고쳤다 — 판정은 guestScanAccess 하나
//   (조회 밖 404 · 쓰기 밖 403). GET 은 조회 범위로 보여 주고 쓰기 밖 잡에는 writable:false 를 단다(형제 GET /vm/:id/hardware 와 같다 —
//   결과 분석 GET /security/net-issues 도 조회 범위다). 전체 범위 계정의 응답 모양은 예전 그대로.
adminRouter.get('/security/guest-scans', adminOnly, (req, res) => {
  const all = listGuestScans();
  const snap = store.get();
  const read = scopedVcenterIds(req.user, snap);
  const write = writeScopedVcenterIds(req.user, snap);
  if (!read && !write) return res.json({ jobs: all });
  const jobs = all
    .filter((j) => !read || (!!j.vcenterId && read.has(String(j.vcenterId))))
    .map((j) => ({ ...j, writable: !write || (!!j.vcenterId && write.has(String(j.vcenterId))) }));
  res.json({ jobs, scoped: !!read, writeScoped: !!write, omittedOutOfScope: all.length - jobs.length, readOnlyJobs: jobs.filter((j) => !j.writable).length });
});
adminRouter.put('/security/guest-scans', adminOnly, textFields('id', 'vcenterId'), (req, res) => {
  const b = req.body || {};
  const prev = b.id ? listGuestScans().find((j) => j.id === String(b.id)) : null;
  if (prev) {
    const code = guestScanAccess(req.user, prev.vcenterId);
    if (code) return res.status(code).json({ ok: false, reason: code === 403 ? GUEST_SCAN_READONLY : '작업을 찾을 수 없습니다.' });
  }
  const code = guestScanAccess(req.user, b.vcenterId);
  if (code) return res.status(code).json({ ok: false, reason: code === 403 ? GUEST_SCAN_READONLY : 'vCenter 를 찾을 수 없습니다(범위 제한 계정은 자기 범위 vCenter 를 지정해야 합니다).' });
  // 165회차(163 반증 — 재현): 옆 칸 name 이 객체면 saveGuestScan 의 String() 이 던져 500(사유 'Cannot convert object…')이었다 — 범위 판정(404 · 403) 뒤 · 저장 앞에서 400
  if (rejectNonText(res, b, ['name'])) return undefined;
  // 22회차 반증 D-12: 저장이 던지면(21회차 L-3 — 잠금 · 키 없음 · 디스크) 사유를 그대로(500 'internal error' 로 사유가 사라지던 것)
  try { res.json(saveGuestScan(b)); } catch (e) { res.status(e?.status === 409 ? 409 : e?.code === 'SECRETS_KEY_MISSING' || e?.code === 'SECRETS_POLICY_UNAVAILABLE' ? 503 : 500).json({ ok: false, code: e?.code || null, reason: String(e?.message || e).slice(0, 300) }); }
});
function denyGuestScanOutOfScope(req, res) {
  const snap = store.get();
  if (!scopedVcenterIds(req.user, snap) && !writeScopedVcenterIds(req.user, snap)) return false;
  const j = listGuestScans().find((x) => x.id === String(req.params.id));
  const code = j ? guestScanAccess(req.user, j.vcenterId) : 404;
  if (!code) return false;
  res.status(code).json({ ok: false, reason: code === 403 ? GUEST_SCAN_READONLY : '작업을 찾을 수 없습니다.' });
  return true;
}
adminRouter.delete('/security/guest-scans/:id', adminOnly, (req, res) => { if (denyGuestScanOutOfScope(req, res)) return; try { res.json({ ok: removeGuestScan(req.params.id) }); } catch (e) { res.status(e?.status === 409 ? 409 : e?.status === 503 ? 503 : 500).json({ ok: false, code: e?.code || null, reason: String(e?.message || e).slice(0, 300) }); } });   // 22회차 D-12 · 503 은 그대로(랙 18회차 F18-5 — 지금 생산자는 503 을 던지지 않는다)
adminRouter.post('/security/guest-scans/:id/run', adminOnly, async (req, res) => { if (denyGuestScanOutOfScope(req, res)) return; try { res.json(await runGuestScanNow(req.params.id)); } catch (e) { res.status(500).json({ ok: false, reason: e.message }); } });
}
