/**
 * mock/demo/purge.js — 실서비스(live)로 바꾸면 **데모 시드를 걷어 내는 정리 단계 하나**(v3.76.0 — 반증 F1 · F2 · F4 · F5 의 공통 뿌리).
 *
 * 왜: 설치 예제(`packaging/offline/portal.env.example`)가 `DATA_SOURCE=mock` 이라 새 운영 포탈은 첫 기동 때 데모 시드(v3.75.0 — IP 스캔 · 엣지 토큰 ·
 *   백업 실행 · 게스트 조사 · 정기 보고 · SAN 플로우 · 집중 모니터링 · 위키/게시판/이슈)를 설정 폴더에 남긴다. 화면에서 live 로 바꿔도 남은 시드는
 *   '데모 판정 = isMockMode() && …' 을 지나 실제 데이터처럼 다뤄졌다 — 가짜 IP 변화 알림 · IP 충돌 critical · 외부 원장(ipam.db) 가짜 행(F1) ·
 *   샘플 이슈 기한 알림(F2) · central 게이트 403(F4) · 직전 기간 정기 보고 막힘(F5). 소비처마다 isMockMode 가드를 붙이는 대신 **시드 자체를 걷어 낸다**.
 *
 * 규약(랙 · 서비스 인벤토리 데모 정리와 같다 — mock/demo/rack.js purgeRackDemoIfLive):
 *  · mock 이면 아무것도 하지 않는다 · **저장된 데이터 소스를 못 읽으면 지우지 않는다**(getDataSource 는 그때 env 기본값 mock 을 live 로 판정한다 — 그 판정으로 지우면
 *    파일 하나 못 읽은 동안 데모 설치본의 데모가 사라진다).
 *  · 각 저장소의 정리 함수는 **데모 표지가 있는 것만**(mock- 엣지 · vbr_mock- · tok_mock- · demo:true · mock-gscan- · demo-seed · 'demo' 수집) 지운다 —
 *    사람이 만든 것은 그대로. 사람이 쓰는 저장소(위키 · 게시판 · 이슈)는 **전부 넣은 샘플이고 손이 닿지 않았을 때만** 비운다(섞였으면 남기고 알린다).
 *  · 저장소마다 따로 try — 하나가 실패해도 나머지는 돈다. 지운 것이 있으면 콘솔 경고 한 줄 + 감사 한 건(`demo.purge`).
 *  · 진행 중인 정리를 공유한다(동시에 두 번 돌지 않는다). 각 정리는 지울 것이 없으면 쓰지 않는다(파일을 새로 만들지 않는다).
 *  · 부르는 곳: 기동 감시(`startDemoPurgeWatch` — live 면 바로 · 60초마다 · mock 이면 아무것도 안 함) · 데이터 소스 변경 라우트(PUT /data-source).
 *    live 로 바뀐 뒤 처음 몇 번(`LIVE_PASSES`)만 돈다 — 전환 직전에 시작된 비동기 넣기(정기 보고 백필 · SAN 플로우 시드)가 늦게 쓰는 것까지 걷는다.
 *    다시 mock 이 되면 횟수를 새로 센다.
 *  · **표지가 있는 것만 지워 몇 번 돌아도 안전하다**(재반증 5차 — 구조 재설계): 3 · 4차는 '정리를 언제 돌릴지' 를 상태 파일(demo-purge-state.json — mock 을 봤다 ·
 *    끝냈다 · 세대)로 막았다. 그 까닭은 표지 없이 추정으로 지우는 단계(스냅샷 이력 — '목 사이트 id 중 지금 등록부에 없는 것' · IP 스캔 — '토큰 사용 시각')가 있어
 *    여러 번 돌면 사람 자료를 지웠기 때문이다. 그 상태 파일이 다시 결함을 낳았다 — 복원으로 등록부가 옛 판이 되자 예제 id 를 쓴 실제 vCenter 의 이력을 지웠고(R4),
 *    문서 파일을 못 읽은 회차가 '끝냄' 을 적어 샘플이 영영 남았으며(R2), '끝냄' 뒤에는 나중 정리가 돌지 않았다(R3). 이제 모든 단계가 **표지**로만 지운다:
 *      스냅샷 이력 = 데모 기록이 단 표지(snaphist/db.js snap_demo · snap_item.demo — 실제 기록이 그 날을 쓰면 표지가 지워진다) ·
 *      IP 스캔 = 시드 이름이면서 **실제 엣지가 개별 토큰으로 인증한 적이 없는 이름**(central/agentClaims.js — 회전 · 회수에도 남는다) · 나머지는 원래 표지.
 *    그래서 상태 파일 · 세대 · 복원 합침을 걷어 내고, **live 로 뜰 때마다(그리고 데이터 소스를 live 로 바꿀 때마다) 처음 LIVE_PASSES 번** 돈다 —
 *    복원 · 읽기 오류 · '나중에 다 지워짐' 은 다음 기동이 다시 본다. 지울 것이 없으면 쓰지 않는다(파일 · 표를 만들지 않는다).
 *  · 단계가 '나중에'(null — 지금 못 함)를 돌려주면 그 live 구간은 한 번 더 돈다 — 계속 null 이면 60초마다 계속 본다(정기 보고가 회차를 만드는 중일 때 하나뿐 · 한 번은 가볍다).
 *    새 단계를 더할 때 null 은 '곧 풀리는 일시 상태' 에만 쓸 것 — DB 를 못 엶 같은 상태는 `{ error }` 로(재반증 7차 Y2: 스냅샷 이력 · 정기 보고가 못 엶을 null 로 돌려
 *    상한이 풀린 채 조용히 돌았다 — 6차에 적은 '정기 보고가 바쁠 때 하나뿐' 은 틀렸다).
 *  · '지우지 않은 것' 감사는 **같은 내용이면 다시 적지 않는다** — 감사 로그의 마지막 `demo.purge.kept` 줄과 견준다(기동마다 같은 줄이 쌓이지 않게 · 3차 N8b).
 */
import { isMockMode } from './flags.js';
import { DEMO_EDGES } from './edge.js';
import { dataSourceUnread } from '../../runtime-settings.js';
import { logAudit, listAuditByActionPrefix } from '../../audit.js';

export const LIVE_PASSES = 5;
export const PURGE_INTERVAL_MS = 60_000;
export const KEPT_AUDIT_ACTION = 'demo.purge.kept';

/**
 * 정리 단계 목록 — [키, 이름, 정리 함수(→ 지운 수 · 또는 { removed, kept })]. 시험은 deps 로 바꾼다.
 * @param {()=>boolean} shouldStop 긴 단계(스냅샷 이력)가 도중에 멈출지 — 다시 mock 이 됐다(재반증 3차 E1)
 */
async function defaultSteps(shouldStop) {
  const [scan, scanLog, changes, tokens, tokenJobs, runs, portalVms, gscan, periodic, flows, focus, docs, snapDb, bkLedger] = await Promise.all([
    import('../../ipam/scanStore.js'), import('../../ipam/scanLog.js'), import('../../ipam/changeLog.js'),
    import('../../central/agentTokens.js'), import('../../central/tokenApplyJob.js'),
    import('../../veeam/run/runs.js'), import('../../veeam/run/portalVms.js'),
    import('../../security/guestScanScheduler.js'), import('../../periodic/service.js'),
    import('../../sanswitch/flowJobs.js'), import('../../focusmon/service.js'), import('./docs.js'),
    import('../../snaphist/db.js'), import('../../periodic/backupService.js'),
  ]);
  // 재반증 3차 C3 · 5차: 시드 이름이어도 실제 엣지가 개별 토큰으로 인증한 적이 있으면(central/agentClaims.js — 회전 · 회수에도 남는다) 사람 엣지다 —
  //   그 엣지의 스캔 자료는 지우지 않는다. 토큰 파일을 못 읽으면 스캔 단계는 건너뛴다(모르는 채 지우지 않는다 — 다음 회차 · 다음 기동이 다시 본다).
  let edgePred;
  const isDemoEdge = () => (edgePred === undefined ? (edgePred = tokens.unclaimedSeededEdgePredicate()) : edgePred);
  const scanStep = (fn) => () => { const p = isDemoEdge(); return p ? fn(p) : { skipped: '엣지 토큰 목록을 읽지 못함' }; };
  return [
    ['ipScan', 'IP 스캔(결과 · 이력 · 대역 · 보고 · 실행)', scanStep((p) => {
      const r = scan.purgeDemoScan({ isDemo: p });
      const claimed = DEMO_EDGES.map((e) => e.id).filter((id) => !p(id));   // 실제 엣지가 인증한 데모 이름 — 그 엣지 자료는 남겼다(감사에 적는다)
      return claimed.length ? { ...r, kept: claimed.map((id) => `${id}(사람 토큰)`) } : r;
    })],
    ['ipScanLog', 'IP 스캔 로그', scanStep((p) => scanLog.purgeDemoScanLog({ isDemo: p }))],
    ['ipChanges', 'IP 변화 기록', scanStep((p) => changes.purgeDemoChanges({ isDemo: p }))],
    ['agentTokens', '엣지 개별 토큰(데모)', () => tokens.purgeDemoAgentTokens()],
    ['tokenJobs', '엣지 토큰 자동 적용 기록', () => tokenJobs.purgeDemoTokenJobs()],
    ['backupRuns', '백업 실행 기록', () => runs.purgeDemoRuns()],
    ['portalVms', '포탈 백업 VM', () => portalVms.purgeDemoPortalVms()],
    ['guestScans', '게스트 조사 작업', () => gscan.purgeDemoGuestScans()],
    ['periodic', '정기 점검 보고 데모 회차', () => periodic.purgeDemoRuns()],
    // 반증 5회차: 정기 보고 백업 적재(3절 원장) — **데모 원장(periodic-demo.db)을 비운다**(데모 출처 관측만 쌓인 파일 · 실제 원장 periodic.db 는 그대로).
    //   옛 기록 가르기(목 사이트 id + 등록부에 없음)를 먼저 해 옛 데모 기록도 함께 지운다.
    ['periodicBackup', '정기 보고 백업 적재(데모 기록)', () => bkLedger.purgeDemoLedger()],
    ['sanFlows', 'SAN 플로우 기록', () => flows.purgeDemoFlows()],
    ['focusMon', '집중 모니터링 데모 수집', () => focus.purgeDemoRecord()],
    ['docs', '위키 · 게시판 · 이슈 샘플', () => docs.purgeDocsDemo()],
    // 재반증 N8 · 5차 R4: 스냅샷 이력 — **데모 기록이 단 표지만**(snaphist/db.js snap_demo · snap_item.demo). 실제 기록이 쓴 날 · 본 항목은 표지가 없다.
    ['snapHist', '스냅샷 이력(데모 기록)', () => snapDb.purgeDemoSnapHist({ shouldStop })],
  ];
}

/** 정리 결과 하나를 '지운 수' 와 '남긴 사유' 로 — 함수마다 돌려주는 모양이 달라서(수 · 객체 · null). */
function countOf(v) {
  if (Number.isFinite(v)) return { n: v };
  if (v == null) return { n: 0, note: '나중에(지금은 못 함)' };
  if (typeof v === 'object') {
    // 재반증 N4: 오류를 함께 돌려줘도 그때까지 지운 수는 센다(예: IP 스캔은 배정 파일을 못 써도 결과 · 이력은 지운다 — 예전엔 0 으로 쳐 '걷어 냄' 감사가 빠졌다)
    let n = 0;
    for (const [k, x] of Object.entries(v)) if (k !== 'kept' && Number.isFinite(x)) n += x;
    const kept = Array.isArray(v.kept) && v.kept.length ? `사람 손이 닿아 남김: ${v.kept.join(' · ')}` : (typeof v.skipped === 'string' ? `건너뜀: ${v.skipped}` : '');
    const note = [v.error ? `오류: ${String(v.error).slice(0, 80)}` : '', kept].filter(Boolean).join(' · ');
    return { n, ...(note ? { note } : {}) };
  }
  return { n: 0 };
}

let _inflight = null;
let _livePasses = 0;          // live 로 본 뒤 돈 횟수(mock 을 보면 0 으로)
let _keptNoted = '';          // 이 프로세스가 이미 견준 '남김' 내용(같은 내용이면 감사 로그를 다시 읽지 않는다)

/**
 * '지우지 않은 것' 감사 — 감사 로그의 마지막 같은 동작 줄과 내용이 같으면 적지 않는다(재반증 5차 — 기동마다 처음 몇 번 돌아도 같은 줄이 쌓이지 않게).
 * 감사 로그를 못 읽으면 적는다(알리지 않는 쪽보다 한 줄 더 적는 쪽이 낫다). 적었으면 true.
 */
async function auditKeptOnce(detail) {
  try {
    const [last] = await listAuditByActionPrefix([KEPT_AUDIT_ACTION], { limit: 1 });
    if (last && last.action === KEPT_AUDIT_ACTION && last.detail === detail) return false;
  } catch { /* 못 읽음 — 적는다 */ }
  try { logAudit({ user: 'system', action: KEPT_AUDIT_ACTION, target: '', detail }); return true; } catch { return false; }   // 감사 실패는 정리 결과를 바꾸지 않는다
}

/**
 * 실서비스(mock 아님)면 데모 시드를 걷어 낸다. mock · 데이터 소스를 못 읽음 · 이번 live 구간의 횟수를 다 썼음이면 null.
 * 몇 번 돌아도 안전하다(모든 단계가 데모 표지가 있는 것만 지운다 — 머리말). 기동마다 · live 로 바꿀 때마다 처음 LIVE_PASSES 번 돈다.
 * @param {{mock?:boolean|null, sourceUnread?:Function, steps?:Array, force?:boolean}} o 시험용 — mock 고정 · 단계 주입 · 횟수 무시
 * @returns {Promise<null|{removed:number, by:object, notes:object, stopped?:'mock'}>}
 */
export function purgeDemoSeedsIfLive({ mock = null, sourceUnread = dataSourceUnread, steps = null, force = false } = {}) {
  const isMock = () => (mock == null ? isMockMode() : !!mock);
  if (isMock()) { _livePasses = 0; return Promise.resolve(null); }
  try { if (sourceUnread()) return Promise.resolve(null); } catch { return Promise.resolve(null); }
  if (_inflight) return _inflight;
  if (!force && _livePasses >= LIVE_PASSES) return Promise.resolve(null);
  _inflight = (async () => {
    const list = steps || await defaultSteps(isMock);
    if (isMock()) return null;   // 단계를 불러오는 동안 다시 mock 이 됐다
    _livePasses += 1;
    const by = {}; const notes = {}; let removed = 0;
    let stopped = false;
    for (const [key, , fn] of list) {
      if (isMock()) { stopped = true; break; }   // 재반증 N3: 정리 도중 다시 mock 이 되면 남은 단계는 하지 않는다(예전엔 끝까지 지웠다)
      let r;
      try { r = await fn(); } catch (e) { r = { error: e?.message || String(e) }; }
      const c = countOf(r);
      if (c.n) { by[key] = c.n; removed += c.n; }
      if (c.note && c.note !== '나중에(지금은 못 함)') notes[key] = c.note;
      if (c.note === '나중에(지금은 못 함)' && _livePasses >= LIVE_PASSES) _livePasses = LIVE_PASSES - 1;   // 못 한 단계가 있으면 한 번 더 본다
    }
    if (isMock()) stopped = true;
    const names = new Map(list.map(([k, label]) => [k, label]));
    if (removed) {
      const text = Object.entries(by).map(([k, n]) => `${names.get(k) || k} ${n}`).join(' · ');
      console.warn(`[mock] 데이터 소스가 mock 이 아니라 데모 시드를 걷어 냈습니다 — ${text}`);
      try { logAudit({ user: 'system', action: 'demo.purge', target: '', detail: `데이터 소스가 mock 이 아니라 데모(시드) 데이터를 걷어 냄 — ${text}` }); } catch { /* 감사 실패는 정리 결과를 바꾸지 않는다 */ }
    }
    const keptText = Object.entries(notes).map(([k, t]) => `${names.get(k) || k}: ${t}`).join(' / ').slice(0, 900);   // 감사 칸 상한(1000) 안 — 잘림 표시가 붙으면 견주기가 어긋난다
    if (keptText && keptText !== _keptNoted) {
      _keptNoted = keptText;
      console.warn(`[mock] 데모 시드 정리 — 지우지 않은 것: ${keptText}`);
      await auditKeptOnce(`데모(시드) 정리 — 지우지 않은 것: ${keptText}`);
    }
    if (stopped) _livePasses = 0;   // 다시 live 가 되면 처음부터 센다
    return { removed, by, notes, ...(stopped ? { stopped: 'mock' } : {}) };
  })().finally(() => { _inflight = null; });
  return _inflight;
}

/**
 * 기동 감시 — 5초 뒤 한 번, 그 뒤 60초마다(unref). mock 이면 횟수만 새로 세고 아무것도 하지 않는다 · live 면 처음 몇 번 정리한다.
 * 데이터 소스는 화면 변경(라우트가 바로 부른다) 말고도 설정 파일 다시 읽기(30초)로 바뀔 수 있어 주기로도 본다 — 한 번은 함수 몇 개의 메모리 검사라 가볍다.
 * @returns {() => void} 멈추기
 */
export function startDemoPurgeWatch({ intervalMs = PURGE_INTERVAL_MS, firstMs = 5_000 } = {}) {
  let timer = null; let stopped = false;
  const tick = async () => {
    timer = null;
    try { await purgeDemoSeedsIfLive(); } catch (e) { console.warn(`[mock] 데모 시드 정리 오류: ${String(e?.message || e).slice(0, 160)}`); }
    if (!stopped) { timer = setTimeout(tick, intervalMs); timer.unref?.(); }
  };
  timer = setTimeout(tick, firstMs); timer.unref?.();
  return () => { stopped = true; if (timer) clearTimeout(timer); };
}

/** 시험 전용 — 실제 단계 목록(멈춤 판정 주입). */
export const _defaultStepsForTest = (shouldStop) => defaultSteps(shouldStop);
/** 시험 전용. */
export function _resetDemoPurgeForTest() { _inflight = null; _livePasses = 0; _keptNoted = ''; }
