/**
 * 성능점검 상태/진단/새로고침/flush — routes/svcmon.js(구 1,053줄) 분할(v2.291.0). 본문은 원본 그대로,
 * 등록 순서는 셸(routes/svcmon.js)의 register 호출 순서가 보존한다.
 *
 * 고부하 대응(원본 헤더에서 이관):
 * - `/state` 는 10만 항목까지 커질 수 있으므로 **트리 경로 기준 페이징**을 지원한다
 *   (`?path=&limit=`). 요약 카운트는 전체 기준으로 따로 계산해 내려준다.
 * - 응답은 res.json 래퍼가 ETag/304 를 처리하므로 무변동 폴링은 본문 0바이트다.
 *
 * ⚠️ /flush 위치 메모(순수 이동의 유일한 순서 변화 — 증명된 무해):
 * 원본에서 POST /flush 는 파일 맨 끝(1053행)에 등록됐지만, 도메인상 store 운영 기능이라 이
 * 모듈로 옮겼다(등록 순서가 뒤→앞으로 당겨짐). 이 라우터에는 최상위 1세그먼트 param 라우트가
 * 하나도 없어(전부 리터럴: /state /diag /refresh /folders /targets /templates /assign /edges
 * /log /flush …) 리터럴끼리는 겹칠 수 없으므로 등록 순서 변화가 매칭 결과를 바꾸지 않는다.
 * (순서가 실제로 의미 있는 쌍은 /targets/export.csv → /targets/export.:format 하나뿐이며
 * transfer.js 안에서 원본 순서를 유지한다 — svcmonRouteOrder.test.js 가 회귀를 잡는다.)
 */

import {
  listTargets, listFolders, getSort, totalTests, flushStore, TEST_TYPES, KINDS,
} from '../../svcmon/store.js';
import { testState, emptySummary } from '../../svcmon/status.js';
import { edgeSummary, edgeSummaryWithAssigned, edgeTotals } from '../../central/svcmonEdge.js';
import { silenceStatus } from '../../central/svcmonSilence.js';
import { svcmonPushStatus } from '../../agent/svcmonPush.js';
import { getResults, getLastSweep, runNow, pollerStats, executesHere, pollerRole } from '../../svcmon/poller.js';
import { ROTATE_UNITS, ROTATE_LABEL } from '../../svcmon/logsettings.js';
import { logStats } from '../../svcmon/csvlog.js';
import { canEdit, fullScopeOnly, adminOnly } from './shared.js';
import { driftSummary, DETECT_INTERVAL_MS, syncAvailableHere } from '../../svcmon/settingsSync.js';
import { trialOf } from '../../svcmon/trial.js';
import { redactEdgeSummary, redactPushStatus, ADMIN_ONLY_TEXT } from '../../auth/scopeStatus.js';
import { scopedVcenterIds } from '../../auth/scope.js';
import { store as _storeForScope } from '../../store.js';
import { isAdminDetailUser } from '../../auth/demoGuest.js';
// v2.595: 엣지 주소는 admin + 전체 범위만(auth/scopeStatus.redactEdgeSummary).
// v2.744(감사 AUTHZ-01): admin 판정은 isAdminDetailUser — mock 데모 계정(요청 문맥 admin + demoGuest)은 operator 와 같은 가림 판본이다.
const fullAddr = (req) => isAdminDetailUser(req.user) && !scopedVcenterIds(req.user, _storeForScope.get());

// 상태 판정·요약 키는 svcmon/status.js 하나에서만 정의한다(라우트·화면·테스트 공용).
const statusOf = (t, x, results, now) => testState(t, x, results, now);

/** v2.598: 로그 라이터 상태 — 실패 원문(lastError)은 admin 에게만(ADMIN_ONLY_TEXT, auth/scopeStatus.js). */
function logStatsFor(user) {
  const st = logStats();
  return isAdminDetailUser(user) || !st.lastError ? st : { ...st, lastError: ADMIN_ONLY_TEXT };   // v2.744(AUTHZ-01)
}

export function registerOverview(svcmonRouter) {

/** 트리 + 대상 + 점검 + 최근 결과 + 요약. path/limit 으로 범위를 좁힐 수 있다. */
svcmonRouter.get('/state', (req, res) => {
  const results = getResults();
  const kind = KINDS.includes(req.query.kind) ? req.query.kind : null;
  const scope = typeof req.query.path === 'string' ? req.query.path : '';
  const limit = Math.min(2000, Math.max(1, Number(req.query.limit) || 300));

  // v2.741(LEFT-06): 원본 배열을 **읽기만** 한다(listTargets — 폴러와 같은 읽기 전용 규약). 예전 listTargetsCopy() 는 전 대상·전 점검을
  //   깊이 복사한 뒤 요약·필터·slice 를 했는데, 응답에 싣는 행은 아래 slice 뒤에서 어차피 {...t, tests: map} 으로 다시 만든다(이중 복사).
  //   V4·관제 콘솔이 limit=1 로 30초마다 부르는 요약 조회에도 같은 비용이 들었다. ⚠ 아래에서 t·x 를 고치지 말 것 — 저장소 원본이다.
  const all = listTargets();
  const now = Date.now();
  // 요약은 항상 전체(또는 kind 전체) 기준 — 화면 상단 KPI 가 페이징에 흔들리지 않게.
  // pending/stale 을 disabled 와 **합치지 않는다**(감시 공백이 의도적 중지로 위장된다).
  const summary = emptySummary();
  for (const t of all) {
    if (kind && t.kind !== kind) continue;
    for (const x of t.tests) {
      summary.total += 1;
      const st = statusOf(t, x, results, now);
      if (summary[st] !== undefined) summary[st] += 1;
      else summary.pending += 1;
    }
  }

  const inScope = all.filter((t) => (!kind || t.kind === kind)
    && (!scope || t.path === scope || t.path.startsWith(`${scope}\\`)));
  const showDrift = fullAddr(req);
  const targets = inScope.slice(0, limit).map((t) => ({
    ...t,
    // v2.960(쉬운 등록 A): 최근 시험 점검 결과(24시간 · 엣지 대기 포함) — 트리 표지('시험 중' · '시험 실패' 사유). 메모리 값이라 재시작하면 대기만 남는다.
    ...(() => { const tr = trialOf(t.id, now); return tr ? { trial: tr } : {}; })(),
    tests: t.tests.map((x) => {
      const r = results.get(x.id) || null;
      // 화면이 나이를 직접 계산하지 않게 서버가 실어 보낸다(클라이언트 시계는 틀릴 수 있다).
      const ageMs = r?.ts ? now - r.ts : null;
      return { ...x, result: r ? { ...r, ageMs } : null, state: statusOf(t, x, results, now) };
    }),
  }));

  res.json({
    targets,
    folders: listFolders(),
    sort: getSort(),
    summary,
    truncated: inScope.length > targets.length,
    scopeCount: inScope.length,
    targetCount: all.length,
    // 엣지 위임 요약 — 이 포탈이 직접 실행한 것 외에, 원격 법인 엣지가 보고한 현황.
    edges: redactEdgeSummary(edgeSummaryWithAssigned(now), fullAddr(req)), ...(fullAddr(req) ? {} : { addressHidden: true }),
    edgeTotals: edgeTotals(now),
    testTypes: TEST_TYPES,
    rotateUnits: ROTATE_UNITS,
    rotateLabels: ROTATE_LABEL,
    lastSweep: getLastSweep(),
    // v2.769(점검 R4-D3-3): 이 인스턴스가 점검을 직접 실행하는가 — 화면이 '새로고침' 버튼을 이 값으로 끈다(중앙·킬스위치).
    executes: executesHere(),
    // v2.960(반증 L5): 사용/중지 · 시험 점검은 중앙(설정 연동을 쓰는 노드)에서만 — 엣지 노드 화면은 스위치를 그리지 않는다(누르면 409).
    centralNode: syncAvailableHere(),
    // v2.915: 설정 연동 감지 요약(수만 — 이름·주소 없음). 화면 상단 '설정이 바뀌었습니다' 배너. 감지 전이면 null.
    // v2.932(점검 D1-08): 감지 주기를 함께 싣는다 — 배너가 '5분 주기' 를 박지 않게(driftSummary 자체의 키는 그대로).
    // 1회차 P2(재현): 전 법인 설정의 수(미등록 · 변경 · 사라짐)라 '감시 범위' 와 같은 기준(admin + 전체 범위)에게만 — 화면 배너도 그 계정에게만 뜬다(§11.3).
    settingsDrift: showDrift ? (() => { const d = driftSummary(); return d ? { ...d, intervalMs: DETECT_INTERVAL_MS } : null; })() : null,
  });
});

/** 운영 진단 — 워커/폴러/로그 라이터 상태(부하 점검용). */
svcmonRouter.get('/diag', canEdit, (req, res) => {
  res.json({
    // v2.598(감사 AUTHZ-2598-04 후속): 로그 라이터 실패 원문(fs 오류 — 경로를 담는다)은 admin 만(logs.js logStatusFor 와 같은 기준).
    //   ⚠ pollerStats() 안에도 같은 log 가 들어 있다 — 두 곳 다 가린다(한쪽만 가리면 형제 필드가 우회로다).
    poller: { ...pollerStats(), log: logStatsFor(req.user) }, log: logStatsFor(req.user),
    targets: listTargets().length, tests: totalTests(), // v2.741(LEFT-06): 개수만 — 복사하지 않는다
    // 엣지 위임 진단 — 이 서버가 받는 쪽(edges)인지 보내는 쪽(push)인지 함께 보인다.
    edges: redactEdgeSummary(edgeSummaryWithAssigned(), fullAddr(req)), push: redactPushStatus(svcmonPushStatus(), req.user), silence: silenceStatus(),
  });
});

svcmonRouter.post('/refresh', canEdit, fullScopeOnly, async (req, res) => {
  // v2.769(점검 R4-D3-3): 실행하지 않는 역할(SVCMON_ROLE=central)·킬스위치(SVCMON_ENABLED=false)면 409 — 예전에는 runNow 가
  //   가드 없이 전 법인 대상을 중앙에서 직접 점검했다. '진행 중(202)' 과 구분한다.
  if (!executesHere()) {
    const r = pollerRole();
    return res.status(409).json({
      ok: false, ran: false, reason: r.enabled === false ? 'disabled' : 'not-executing',
      error: r.enabled === false
        ? '이 인스턴스는 성능점검이 꺼져 있습니다(SVCMON_ENABLED=false) — 수동 새로고침도 실행하지 않습니다.'
        : '이 인스턴스(중앙)는 점검을 직접 실행하지 않습니다 — 결과는 배정된 엣지가 보고합니다.',
    });
  }
  const ran = await runNow();
  res.status(ran ? 200 : 202).json({ ok: true, ran });
});

/** 종료 전 저장 flush(운영자 수동 호출·업그레이드 스크립트용). 위치 이동 근거는 파일 헤더 주석. */
svcmonRouter.post('/flush', adminOnly, fullScopeOnly, (req, res) => { flushStore(); res.json({ ok: true }); });   // v2.629 AUTHZ2629-02

}
