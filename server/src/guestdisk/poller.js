/**
 * guestdisk/poller.js — 게스트 디스크 회수 리포트 주기 수집(v2.459).
 *
 * CLAUDE.md 규칙: 재진입 가드(진행 중이면 틱 건너뜀) + 수동 실행 API 와 가드 공유 +
 * vCenter 동시 수집 제한(한꺼번에 28대 로그인 방지). 기본 꺼짐(opt-in) — 설정에서 켜야 돈다.
 *
 * 게스트 파티션은 천천히 변하므로 주기는 시간 단위(기본 12h). 60초 틱으로 '주기 경과'만 확인한다.
 */
import { envPositive } from '../util/envNumber.js';   // 99회차: env 수치는 공용 해석기로(Infinity · 음수 · 숫자 아님 → 기본값)
import { store } from '../store.js';
import { isStopped } from '../security/emergencyStop.js';
import { load as loadSettings, settingsLoadError, RETENTION_MAX_DAYS } from './settings.js';
import { collectAndStore, pruneOrphanGuestDisk } from './service.js';
import { prune, getDb, lastCollectTs } from './db.js';
import { poolSettled } from '../util/pool.js'; // v2.579: 동시성 풀 단일 소스
import { loadVcenterConfig } from '../config.js';
import { vcAuthGuard, isVcAuthError } from '../vcenter/restClient.js';
import { directCollectSkipReason } from '../vcenter/collectTarget.js'; // v2.732(B4-01): 직접 수집 대상 판정(store.js 주 폴러와 같은 조건)
import { authStopView } from '../util/authGuard.js';
import { noteVcRejected, vcTurn } from '../vcenter/authStopGate.js';
import { demoOn, isMockMode } from '../mock/demo/flags.js'; // v2.708

const TICK_MS = 60_000;
const CONCURRENCY = Math.max(1, envPositive(process.env.GUESTDISK_CONCURRENCY, 4));

let running = false;       // 재진입 가드(폴러 + 수동 실행 공유)
let lastResult = null;     // { at, trigger, vcenters, vms, vmSeriesRows, partSeriesRows, ms, errors }
let lastRunTs = 0;
let restoreTried = false;  // v2.601(TIM2601-04): 재시작 후 lastRunTs 를 DB 에서 한 번 복원했는가
let lastPruneTs = Date.now();   // v2.595(감사 T2595-04): 기동 첫 틱에 prune 하지 않는다(v2.453 규약)       // 보존 prune 스로틀(수집 enabled 와 무관하게 돈다 — 데이터가 push 로도 들어옴)
const PRUNE_EVERY_MS = 6 * 3_600_000; // 6h

/** v2.749: 수집 1회가 끝나면 결과(lastResult — vCenter 별 errors 포함)를 넘긴다. 게스트 파티션 사용률의 '수집 실패 알림' 이 쓴다. 듣는 쪽 오류는 삼킨다. */
const runListeners = new Set();
export function onGuestDiskRunDone(fn) { if (typeof fn === 'function') runListeners.add(fn); return () => runListeners.delete(fn); }
function emitRunDone(result) {
  for (const fn of runListeners) setImmediate(() => { Promise.resolve().then(() => fn(result)).catch((e) => console.warn(`[guestdisk] 수집 완료 알림 처리 실패: ${String(e?.message || e).slice(0, 200)}`)); });
}

let stoppedAt = 0;   // 164회차: 마지막 실행 시도가 긴급중단으로 멈춘 시각(다음 실제 수집이 지운다)
// 165회차(164 반증 — 재현): '다음 실제 수집' 만 표지를 지우면 이 폴러에서는 해제 뒤에도 남는다 — 주기가 길고(기본 12시간 · 최대 168시간) 꺼져 있으면 주기 수집이 아예 없다.
//   긴급중단 중의 수동 실행 한 번이 남긴 표지가 해제 뒤에도(꺼진 폴러는 다음 수동 실행까지 끝없이) 서비스 점검에 '긴급중단으로 멈춤' 으로 보였다.
//   긴급중단이 풀렸으면 표지도 끝이다(같은 판정 isStopped — 풀린 뒤에는 '주기 대기' 이지 '멈춤' 이 아니다).
const stoppedMark = () => { if (stoppedAt && !isStopped()) stoppedAt = 0; return stoppedAt; };
export function guestDiskPollerStatus() { const at = stoppedMark(); return { running, lastResult, lastRunTs, ...(at ? { emergencyStop: true, emergencyStopAt: at } : {}), ...(isMockMode() ? { demo: true, enabledEffective: true } : {}) }; }

// v2.743(VC-02): 등록부에서 지운 vCenter 의 최신 행 정리 결과(지웠거나 판정할 수 없어 건너뛴 사실). ⚠ 폴러 상태(guestDiskPollerStatus)에 싣지
//   않는다 — 그 객체는 범위 계정에도 scopePollerStatus 를 거쳐 나가는데 이 값은 전 함대의 삭제된 vCenter id 다(v2.550.3 '상태 객체에 집계를
//   담아 내보내지 말 것'). 라우트가 전체 범위 계정에게만 따로 싣는다.
let lastOrphanPrune = null;
export function guestDiskOrphanPruneStatus() { return lastOrphanPrune; }

/**
 * v2.743(감사 VC-02): 보존 정리와 같은 틱에서 등록부에서 지운 vCenter 의 최신 행을 지운다(판정은 service.js knownVcenterIds 한 벌 —
 *   등록부를 못 읽었거나 아무 vCenter 도 모르면 지우지 않고 그 사실을 남긴다). 지운 것은 콘솔에도 한 줄 남긴다(조용한 삭제 금지).
 */
export async function runOrphanPrune() {
  let r;
  try { r = await pruneOrphanGuestDisk(); } catch (e) { r = { ok: false, skipped: 'error', error: String(e?.message || e).slice(0, 300) }; }
  lastOrphanPrune = { at: Date.now(), ...r };
  if (r?.ok && r.removedRows > 0) console.warn(`[guestdisk] 등록부에 없는 vCenter ${r.vcenterCount}곳의 최신 행 ${r.removedRows}개를 지웠습니다: ${(r.vcenters || []).slice(0, 8).join(', ')}`);
  else if (r && !r.ok && r.skipped !== 'db-unavailable' && r.skipped !== 'no-known-vcenters') console.warn(`[guestdisk] 삭제된 vCenter 정리를 건너뜀(${r.skipped}${r.error ? `: ${r.error}` : ''})`);
  return r;
}

// v2.579(ARCH-01): 풀 스캐폴드는 util/pool.js 하나다 — 항목별 결과 모양(예전 그대로)만 여기서 입힌다.
async function pool(items, n, fn) {
  return (await poolSettled(items, n, fn)).map((r) => (r.status === 'fulfilled' ? r.value : { error: String(r.reason?.message || r.reason) }));
}

/** 전체 vCenter 수집 1회(수동/자동 공용). 진행 중이면 skipped. */
export async function runGuestDiskNow(trigger = 'manual') {
  if (running) return { ok: false, skipped: true, reason: '이미 수집이 진행 중입니다.' };
  // 164회차(결정 6): 긴급중단(2인 승인) 동안은 vCenter 로 나가지 않는다 — store.refresh 와 같은 판정(isStopped) · 수동도 같다(주 폴러의 '지금 수집' 도 멈춘다)
  if (isStopped()) { stoppedAt = Date.now(); return { ok: false, emergencyStop: true, reason: '긴급중단 중이라 수집하지 않았습니다 — 2인 승인으로 해제하면 다음 주기에 다시 수집합니다.' }; }
  stoppedAt = 0;
  running = true;
  const started = Date.now();
  try {
    const db = await getDb();
    if (!db) return { ok: false, reason: '게스트 디스크 DB 사용 불가(node:sqlite 없음)' };
    const s = loadSettings();
    const snap = store.get();
    const allVcs = snap.vcenters || [];
    if (!allVcs.length) return { ok: false, reason: '수집된 vCenter 스냅샷이 없습니다(폴링 전).' };
    // site 모드(엣지 위임) vCenter 는 중앙이 직접 SOAP 를 못 건다 — 라이브 조회하면 매번
    // 실패/타임아웃해 오류만 쌓인다. 그런 vCenter 의 게스트 디스크는 엣지가 /central/guest-disk 로
    // push 한다(agent/guestDiskPush.js). 여기서는 중앙이 직접 수집하는 vCenter 만 조회한다.
    // v2.591(감사 F1): 인벤토리 수집(store)과 같은 vCenter 계정이다 — 그 계정이 인증 실패로 멈춰 있으면 주기 수집은
    //   로그인하지 않는다(읽기 전용 조회 — 해제는 주 폴러·연결 테스트만). 수동 실행은 막지 않는다. 건너뛴 vCenter 는
    //   `authStopped` 로 결과에 싣는다(조용히 빼지 않는다).
    let regById = new Map();
    try { regById = new Map((loadVcenterConfig().vcenters || []).map((v) => [v.id, v])); } catch { /* 등록부 없음 — 판정 불가, 그대로 진행 */ }
    // v2.732(점검 2회차 B4-01): 점검중(maintenance)·비활성 vCenter 도 직접 수집 대상이 아니다(store.js 주 폴러와 같은 판정 —
    //   vcenter/collectTarget.js). 예전에는 스냅샷의 collectSource 로 site 만 걸러, 점검중 vCenter 는 스냅샷에 남은 직전 VM(lastGood)
    //   때문에 매 주기(수동 포함) 로그인했다. 등록부에 없는 vCenter(목 데이터 등)는 예전 판정(스냅샷 site 만 제외) 그대로다.
    //   건너뛴 것은 notCollected 로 결과에 싣는다(조용한 제외 금지). site 는 예전처럼 siteDelegated 개수로 센다.
    const notCollected = [];
    let siteDelegated = 0;
    const direct = [];
    for (const v of allVcs) {
      const reg = regById.get(v.id);
      const why = v.collectSource === 'site' ? 'site' : (reg ? directCollectSkipReason(reg) : null);
      if (why === 'site') { siteDelegated += 1; continue; }
      if (why) { notCollected.push({ vcenterId: v.id, why }); continue; }
      direct.push(v.id);
    }
    const authStopped = [];
    const vcs = direct.filter((id) => {
      if (trigger === 'manual') return true;
      const cfg = regById.get(id);
      const st = cfg ? vcAuthGuard.peekAuthStop(cfg) : null;
      if (st) { authStopped.push({ vcenterId: id, ...authStopView(st) }); return false; }
      return true;
    });
    if (!vcs.length) {
      lastRunTs = Date.now();
      lastResult = { at: lastRunTs, trigger, vcenters: 0, siteDelegated, vms: 0, vmSeriesRows: 0, partSeriesRows: 0, ms: Date.now() - started, errors: [], ...(authStopped.length ? { authStopped } : {}), ...(notCollected.length ? { notCollected } : {}) };
      const skipNote = notCollected.length ? ` · 비활성·점검중 ${notCollected.length}곳은 수집하지 않습니다` : '';
      const note = authStopped.length
        ? `인증 실패로 주기 수집이 멈춘 vCenter ${authStopped.length}곳을 건너뛰었습니다.${skipNote}`
        : `중앙 직접 수집 vCenter 없음 — site 위임 ${siteDelegated}개는 엣지 push 로 수신합니다.${skipNote}`;
      return { ok: true, ...lastResult, note };
    }
    let vms = 0; let vmSeriesRows = 0; let partSeriesRows = 0; let partsUnknown = 0; const errors = [];
    // v2.631(감사 R2631-01·A6-2631-04): 부분 합이라 추이에 적재하지 않은 VM 수를 상태에 싣는다(예전엔 commit 결과에만 있었다 — 조용한 보류).
    let partialVms = 0; let partialHeld = 0; let partialShown = 0; let partialStale = 0;
    const rejected = new Map();   // vCenter id → 로그인 거부를 적은 결과(noteVcRejected)
    const res = await pool(vcs, CONCURRENCY, async (id) => {
      const listed = regById.get(id);
      const turn = listed ? vcTurn(listed, { manual: trigger === 'manual' }) : { vc: null };   // 차례가 온 순간의 등록부로(앞 vCenter 의 조회가 길 수 있다) · 등록부에 없던 것(목 데이터 등)은 그대로
      if (turn.why) return { turnSkip: turn };
      try { return await collectAndStore(id, { changeThresholdGB: s.changeThresholdGB, vc: turn.vc }); }
      // v2.591: 로그인 거부면 주 폴러와 같은 정지 기록에 시도를 올린다(화면의 시도 횟수가 정직해지게). 접속에 쓴 사본으로, 그 자리에서(풀이 다 끝난 뒤면 그 사이 고친 주소의 거부로 적힌다).
      catch (e) { if (turn.vc && isVcAuthError(e)) rejected.set(id, noteVcRejected(turn.vc, String(e?.message || e))); throw e; }
    });
    let turnSkips = 0;   // 차례가 왔을 때 붙지 않은 vCenter(그 사이 끔 · 위임 · 빠짐 · 정지)
    for (let k = 0; k < res.length; k++) {
      const r = res[k];
      if (r?.turnSkip) {
        const { why, stop } = r.turnSkip; turnSkips += 1;
        if (why === 'site') siteDelegated += 1;
        else if (stop) authStopped.push({ vcenterId: vcs[k], ...authStopView(stop) });
        else notCollected.push({ vcenterId: vcs[k], why });
        continue;
      }
      if (!r || r.error) {
        const rej = rejected.get(vcs[k]);
        errors.push({ vcenterId: vcs[k], error: rej?.error || r?.error || '알 수 없음', ...(rej?.authStopped ? { authStopped: rej.authStopped } : {}) });
        continue;
      }
      vms += r.withGuest;
      partsUnknown += r.partsUnknown || 0;   // v2.600(LO2600-07): 합계에서 뺀 '여유 미보고' 파티션 수
      vmSeriesRows += r.commit?.vmSeriesRows || 0;
      partSeriesRows += r.commit?.partSeriesRows || 0;
      partialVms += Number(r.commit?.partialVms) || 0;
      partialHeld += Number(r.commit?.partialHeld) || 0;
      partialShown += Number(r.commit?.partialShown) || 0;
      partialStale += Number(r.commit?.partialStale) || 0;
    }
    // 97회차 F14: 못 읽은 설정(기본 보관 일수)으로 지우지 않는다 — 그동안은 저장 판정의 상한으로 정리(멈춤에도 상한 — 83 R1 · 메인 검토)
    await prune(settingsLoadError() ? RETENTION_MAX_DAYS : s.retentionDays);
    await runOrphanPrune();
    lastRunTs = Date.now();
    lastResult = { at: lastRunTs, trigger, vcenters: vcs.length - turnSkips, siteDelegated, vms, vmSeriesRows, partSeriesRows, ...(partsUnknown ? { partsUnknown } : {}),
      ...(partialVms ? { partialVms, partialHeld, partialShown, partialStale } : {}), ms: Date.now() - started, errors, ...(authStopped.length ? { authStopped } : {}), ...(notCollected.length ? { notCollected } : {}) };
    emitRunDone(lastResult);
    return { ok: true, ...lastResult };
  } finally {
    running = false;
  }
}

/** 재시작 직후 1회: DB 의 마지막 적재 시각으로 lastRunTs 를 복원한다(아래 틱 주석 참고). 반환 = 현재 lastRunTs. */
export async function restoreLastRunTs() {
  if (lastRunTs || restoreTried) return lastRunTs;
  const vcsNow = store.get()?.vcenters || [];
  if (!vcsNow.length) return lastRunTs;
  restoreTried = true;
  const t = await lastCollectTs(vcsNow.filter((v) => v.collectSource !== 'site').map((v) => v.id));
  if (t) lastRunTs = t;
  return lastRunTs;
}

export function startGuestDiskPoller() {
  setInterval(async () => {
    if (running) return; // 재진입 가드
    try {
      const s = loadSettings();
      const db = await getDb();
      if (!db) return;                        // DB 불가 — 상태 API 가 사유 노출
      // 보존 prune 은 수집 enabled·site 위임 여부와 무관하게 돈다 — site 전용(순수 집계) 중앙은
      // 직접 수집이 없어 runGuestDiskNow 가 조기 반환하지만, guest-disk push 는 계속 series 를
      // 적재하므로 여기서 스로틀(6h) prune 을 걸지 않으면 보존기간이 영구 미적용돼 무한 증식한다.
      if (Date.now() - lastPruneTs >= PRUNE_EVERY_MS) {
        lastPruneTs = Date.now();
        // 97회차 F14: 설정을 못 읽었으면(읽기 오류 · 손상) 보관 일수가 기본값이다 — 그 값으로 지우면 늘려 둔 기간의 이력을 잃는다.
        //   메인 검토: 건너뛰기만 하면 이력이 무한히 쌓인다 → 저장 판정의 상한(RETENTION_MAX_DAYS)으로 정리한다(83 R1).
        try { await prune(settingsLoadError() ? RETENTION_MAX_DAYS : s.retentionDays); } catch (e) { console.warn(`[guestdisk] prune 실패: ${e.message}`); }
        await runOrphanPrune();
      }
      if (!demoOn(s.enabled)) return;                 // opt-in(데모는 켜진 것처럼 — v2.708) — 주기 수집은 꺼져 있으면 안 한다(prune 은 위에서 이미 수행)
      // ⚠ v2.601(감사 TIM2601-04): 재시작 직후 lastRunTs 가 0 이라 주기(기본 12시간)를 무시하고 전량 수집했다(28대 로그인 ·
      //   SOAP 벌크 조회). 형제 powerOffPoller 처럼 DB 의 마지막 적재 시각으로 복원한다 — 대상은 **중앙 직접 수집** vCenter 만
      //   (엣지 push 가 채운 site 행의 시각으로 복원하면 직접 수집이 그만큼 밀린다). 스냅샷이 아직 비었으면(첫 수집 전) 다음 틱에 본다.
      await restoreLastRunTs();
      const dueMs = Math.max(1, s.intervalHours) * 3_600_000;
      if (lastRunTs && Date.now() - lastRunTs < dueMs) return; // 주기 미경과
      await runGuestDiskNow('auto');
    } catch (e) {
      console.warn(`[guestdisk] 폴러 틱 오류: ${e.message}`);
    }
  }, TICK_MS).unref?.();
}
