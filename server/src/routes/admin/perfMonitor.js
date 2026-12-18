/**
 * routes/admin/perfMonitor.js — 설정 › 서버 성능 측정 API(v2.498).
 *
 * 사용자 요청: "'불러오는 중…' 이 3분 이상 지속될 때가 있다. 설정에 서버 성능 측정 메뉴를 만들고,
 * 이런 hang 현상이 발생할 때 로그를 찍어 나중에 튜닝할 때 쓰게 하자."
 *
 * 권한: 전부 adminOnly — 요청 경로·사용자명·진행 중 요청 목록이 담기므로 운영 진단 정보다
 * (범위 제한 계정에 주지 않는다). 비밀·쿼리스트링·본문은 담지 않는다.
 * 응답은 res.json 그대로 → util/compress.js 의 ETag/304·gzip 을 그대로 탄다.
 */
import { logAudit } from '../../audit.js';
import { perfSnapshot, measureNow, pruneHangLog, lastLoopWindowOf } from '../../perf/monitor.js';
import { loadPerfSettings, savePerfSettings, perfSettingsWriteRefusal, LIMITS as PERF_LIMITS, DEFAULTS as PERF_DEFAULTS } from '../../perf/settings.js';
import { readHangs, clearHangs, hangLogStatus } from '../../perf/hangLog.js';
// 2026-12-16(설계 docs/design/cpu-stability R1): 프로세스 · 스레드 CPU 추이 + 메인 스레드 CPU 프로파일(직접 · 자동).
import { loadGovernorStatus } from '../../util/loadGovernor.js';   // R2 과부하 보호 상태
import { cpuProfileStatus, listCpuProfiles, getCpuProfile, clearCpuProfiles, startCpuProfile, pickCpu } from '../../perf/cpuProfile.js';
import { adminOnly, fullScopeOnlyWith } from './shared.js';
import { unreadMark } from '../settingsUnreadMark.js';   // 128회차: 조회 응답의 읽기 오류 표지(112회차 규약)
import { textFields } from '../../util/coercionTrap.js';   // 163회차: 본문 값이 객체 · 배열이면 String()/Number()/.trim() 이 던져 500 이었다 — 400

// v2.612 AUTHZ2612-05: hang 로그에는 다른 사용자의 계정·IP·UA·경로가 담긴다 — 범위 제한 admin 도 403(/admin/audit 와 같은 기준).
const fullScopeOnly = fullScopeOnlyWith('서버 성능 측정에는 포탈 전체 사용자의 요청 기록이 섞여 있어 전체 범위(vCenter 제한 없는) 계정만 쓸 수 있습니다.');

export function registerPerfMonitor(adminRouter) {
  /** 현재 스냅샷(라우트별 지연·느린 요청·hang·루프 창·진행 중 요청·메모리). */
  adminRouter.get('/perf', adminOnly, fullScopeOnly, (req, res) => {
    const lim = (k, d, max) => Math.max(1, Math.min(max, Number(req.query[k]) || d));
    res.json({
      ...perfSnapshot({ routeLimit: lim('routes', 60, 400), slowLimit: lim('slow', 100, 500), hangLimit: lim('hangs', 100, 500) }),
      cpuProfile: { ...cpuProfileStatus(), items: listCpuProfiles() },
      loadGovernor: loadGovernorStatus(),
      limits: PERF_LIMITS, defaults: PERF_DEFAULTS,
      ...unreadMark(perfSettingsWriteRefusal()),   // 128회차: 못 읽은 동안의 settings 는 기본값(보존일은 최장)이다 — 화면이 저장을 잠그고 폼을 다시 채운다
    });
  });

  /** 임계·보관 설정 변경. 저장 후 보존일 정리를 한 번 돌린다. */
  adminRouter.put('/perf/settings', adminOnly, fullScopeOnly, (req, res) => {
    { const no = perfSettingsWriteRefusal(); if (no) return res.status(409).json(no); }   // 96회차 ⓑ: 설정 파일 읽기 오류 — 기본값 위에 쓰지 않는다
    const before = loadPerfSettings();
    const next = savePerfSettings(req.body || {});
    logAudit({
      user: req.user?.username, action: '서버 성능 측정 설정 변경',
      detail: `enabled=${before.enabled}→${next.enabled} slow=${before.slowRequestMs}→${next.slowRequestMs}ms hang=${before.hangLagMs}→${next.hangLagMs}ms client=${before.clientStuckMs}→${next.clientStuckMs}ms keep=${next.keepSlow}/${next.keepHangs} 보존=${next.retentionDays}일`
        + ` CPU자동=${before.cpuAutoProfile}→${next.cpuAutoProfile} ${next.cpuAutoPct}%×${next.cpuAutoWindows}창 간격${next.cpuAutoCooldownMin}분 하루${next.cpuAutoPerDay}회 ${next.cpuProfileSeconds}초`,
      ip: req.ip || '',
    });
    const pruned = pruneHangLog();
    res.json({ ok: true, settings: next, limits: PERF_LIMITS, pruned });
  });

  /**
   * '지금 측정' — 30초 창을 기다리지 않고 현재 루프 응답성을 잰다(setImmediate 왕복 + 1초 히스토그램).
   * 재진입 가드는 monitor.measureNow 안에 있고 진행 중이면 409 로 알린다(같은 작업 중복 실행 금지 규약).
   */
  adminRouter.post('/perf/measure', adminOnly, fullScopeOnly, textFields('samples'), async (req, res) => {
    const r = await measureNow({ samples: Number(req.body?.samples) || 60 });
    if (r.busy) return res.status(409).json(r);
    res.json(r);
  });

  /**
   * CPU 프로파일 직접 채취(5~60초). 비동기로 시작만 하고 바로 답한다(202) — 끝나면 GET /perf 의 cpuProfile.items 에 들어간다.
   * 동시 1건(진행 중이면 409). 채취 · 요약은 워커가 하고 포트를 열지 않는다(perf/cpuProfileWorker.js).
   */
  adminRouter.post('/perf/cpu/profile', adminOnly, fullScopeOnly, (req, res) => {
    const r = startCpuProfile({ seconds: Number(req.body?.seconds) || 20, reason: 'manual', by: req.user?.username || '', cpu: pickCpu(lastLoopWindowOf()) });
    if (r.busy) return res.status(409).json({ ok: false, error: '다른 CPU 프로파일 채취가 진행 중입니다', running: r.running });
    if (!r.ok) return res.status(500).json(r);
    logAudit({ user: req.user?.username, action: 'CPU 프로파일 채취', detail: `${r.seconds}초`, ip: req.ip || '' });
    res.status(202).json(r);
  });

  /** CPU 프로파일 요약 1건(함수 · 모듈 · 시작한 기능별 상위). */
  adminRouter.get('/perf/cpu/profiles/:id', adminOnly, fullScopeOnly, (req, res) => {
    const x = getCpuProfile(String(req.params.id || '').slice(0, 40));
    if (!x) return res.status(404).json({ ok: false, error: '없는 기록입니다' });
    res.json({ ok: true, item: x });
  });

  /** CPU 프로파일 기록 비우기(감사). */
  adminRouter.delete('/perf/cpu/profiles', adminOnly, fullScopeOnly, (req, res) => {
    const n = clearCpuProfiles();
    logAudit({ user: req.user?.username, action: 'CPU 프로파일 기록 삭제', detail: `${n}건`, ip: req.ip || '' });
    res.json({ ok: true, removed: n });
  });

  /** hang 로그 파일(재시작 후에도 남는 기록) — 최근 limit 건, kind=loop|client 필터. */
  adminRouter.get('/perf/hangs', adminOnly, fullScopeOnly, (req, res) => {
    const kind = ['loop', 'client'].includes(String(req.query.kind || '')) ? String(req.query.kind) : '';
    res.json({ ok: true, ...readHangs({ limit: Number(req.query.limit) || 200, kind }), status: hangLogStatus() });
  });

  /** hang 로그 비우기(관리자). 기록 자체가 진단 근거라 감사에 남긴다. */
  adminRouter.delete('/perf/hangs', adminOnly, fullScopeOnly, (req, res) => {
    const st = hangLogStatus();
    const r = clearHangs();
    // v2.733(점검 3회차 C4-05): 삭제가 실패하면(clearHangs {ok:false}) 500 + 감사 '삭제 실패'(사유) — 예전에는 결과와 무관하게
    //   200 과 감사 '삭제' 를 남겨, 사용자명·IP·UA 가 담긴 파일이 그대로인데 감사 기록은 지워졌다고 말했다.
    if (r?.ok === false) {
      logAudit({ user: req.user?.username, action: '서버 성능 hang 로그 삭제 실패', detail: `bytes=${st.bytes ?? 0} · ${String(r.reason || '').slice(0, 200)}`, ip: req.ip || '' });
      return res.status(500).json(r);
    }
    logAudit({ user: req.user?.username, action: '서버 성능 hang 로그 삭제', detail: `bytes=${st.bytes ?? 0}`, ip: req.ip || '' });
    res.json(r);
  });
}
