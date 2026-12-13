/**
 * 성능점검 폴러 — 만기 항목만 골라 워커 풀에 넘긴다.
 *
 * 고부하 설계(1만 대 × 항목 10개 = 10만 항목 가정)
 * - 실행 단위 배열(`index`)은 대상/점검이 바뀔 때만 재구성한다(store 리비전 비교) — 매 틱
 *   대상 트리를 다시 평탄화하지 않는다.
 * - 만기 판정은 `nextDue` Map 조회로 틱마다 전 항목을 훑는다. **정렬 구조가 아니다**
 *   (이전 주석은 '만기 오름차순 인덱스'라고 적어 두었지만 사실이 아니었다). 15만 항목
 *   Map.get 순회는 요약 집계 루프와 같은 자수(10ms 대)이고 5초 틱에서 허용 범위다.
 *   실제 병목은 실행이므로 `MAX_PER_TICK` 으로 틱당 실행량만 묶는다.
 * - 선정은 **원형 커서**다 — 0번부터 훑으면 상한을 넘는 순간 뒤쪽이 영구히 굶는다(아래 cursor).
 * - 결과는 인메모리 Map 1개(항목당 1건 — 시계열 아님). 10만 항목 × ~200B ≈ 20MB 로 유계.
 * - 한 틱에 실행할 상한(MAX_PER_TICK)을 둬 만기가 몰려도 폭주하지 않게 한다(초과분은 다음 틱).
 * - 재진입 가드: 이전 틱이 안 끝나면 이번 틱을 건너뛴다(주기·수동 실행이 가드를 공유).
 * - CSV 적재는 배치 라이터에 push 만 한다(동기 I/O 없음).
 */

import { config } from '../config.js';
import { listTargets, storeRevision } from './store.js';
import { runBatch, poolStats } from './pool.js';
import { tickMsFromEnv, maxPerTickFromEnv } from './capacity.js';
import { envPositive } from '../util/envNumber.js';
import { appendResult, logStats } from './csvlog.js';
import { ensureSvcmonDemo, splitSvcmonDue, demoSvcmonResult } from '../mock/demo/svcmon.js'; // v2.716: 데모 대상은 접속하지 않는다

// 102회차: 빈 값(`KEY=`) · 0 · 음수는 기본값(예전엔 `Number('') === 0` 이라 SVCMON_MAX_PER_TICK= 한 줄이 틱 상한을 100 으로 · 예열 상한을 1분으로 줄였다).
const envNum = (k, d) => envPositive(process.env[k], d);
import { noteResult, forgetAlertedWhere } from './transitions.js'; // v2.915 Monitoring 개요 · 실패 알림
import { yieldTurn } from '../util/timeSlice.js';
// v2.628(감사 EDGE2628-05): 상한이 없어 2^31-1ms 를 넘는 값이 setInterval 1ms 루프가 됐다 — config.js 관문으로 [1초, MAX_TIMER_MS].
const TICK_MS = tickMsFromEnv();          // 102회차: capacity.js 의 천장 계산과 같은 함수(예전엔 두 곳이 따로 읽었다)
const MAX_PER_TICK = maxPerTickFromEnv();
const ENABLED = process.env.SVCMON_ENABLED !== 'false';   // 킬스위치(독립 운영 요구사항)
/**
 * 이 인스턴스가 점검을 **직접 실행**하는가. `SVCMON_ROLE=central` 이면 실행하지 않는다 —
 * 정의를 관리해 엣지에 배포하고 결과만 받는다. 중앙에서 원격 대상을 직접 찌르면 RTT 가
 * 응답시간 판정을 오염시키고(폴란드·미국동부 800ms+), 타임아웃이 코드 하드코딩이라
 * 사이트별로 예산을 늘릴 수단이 없다.
 */
const EXECUTES = config.svcmonRole !== 'central';
export function pollerRole() { return { role: config.svcmonRole, executes: EXECUTES && ENABLED, enabled: ENABLED }; }

const results = new Map();     // testId -> { status, reply, ms, ts, streak }
const nextDue = new Map();     // testId -> 다음 실행 시각(ms)
let index = [];                // [{ test, host, target }] — 평탄화된 실행 단위
let indexRev = -1;
/**
 * 선정 커서 — 매 틱 index 0번부터 훑으면 만기가 틱 상한을 넘는 순간 **뒤쪽이 영구히 굶는다.**
 * 시뮬레이션(720틱=1시간, 15만 항목·주기 60초·천장 800/s): 앞쪽 48,000개는 정확히 60초로 돌고
 * **나머지 102,000개(68%)는 한 번도 실행되지 않았다.** '주기가 늘어난다'가 아니라 '뒤쪽은 안
 * 돈다'였고, 실행되지 않은 항목은 결과가 없어 화면에서 '중지'로 집계됐다(= 감시 공백을
 * 의도적 중지로 표시). 원형으로 이어 훑어 지연을 전체에 고르게 분산한다.
 */
let cursor = 0;
/** 이번 틱에 만기였지만 틱 상한에 걸려 못 돈 개수 — '왜 미점검인가'에 답하는 값. */
let overdueSkipped = 0;
/** 가장 오래 밀린 항목의 지연(ms). 지정 주기를 실제로 지키고 있는지 보는 유일한 지표. */
let maxLagMs = 0;
let running = false;
let lastSweepTs = 0;
let lastSweepMs = 0;
let lastCount = 0;
let timer = null;
// v2.719(감사 R1-01): live 모드에서 건너뛴 데모 대상 점검 수 — 조용히 빼지 않고 상태·콘솔에 밝힌다.
// 0 인 틱에는 지우지 않는다(대상마다 만기가 달라 틱마다 개수가 흔들린다) — at 이 마지막으로 건너뛴 시각이다.
let demoSkipped = { lastCount: 0, total: 0, at: null, reason: '' };
let demoSkipWarned = false;
export function noteDemoSkipped(n, at = Date.now()) {
  if (!(n > 0)) return;
  if (!demoSkipWarned) { demoSkipWarned = true; console.warn(`[svcmon] 데이터 소스가 live 라 데모 대상(배치 mock-demo) 점검 ${n}개를 건너뜁니다 — 필요 없으면 Monitoring 에서 삭제하세요.`); }
  demoSkipped = { lastCount: n, total: demoSkipped.total + n, at, reason: 'live 모드 — 데모 대상(배치 mock-demo)은 점검하지 않습니다' };
}

export function getResults() { return results; }

/**
 * v2.606 EDGE2606-02: 재시작 직후 '예열' 판정. results 는 인메모리라 재시작하면 비고, 첫 sweep 은 배치 전체가 끝나야 반영된다 —
 * 그 사이 push 는 '행 0(또는 일부)' 완결 스냅샷이 되어 중앙이 재시작 전 행·메타를 GC 했다. 전 항목이 한 번 결과를 가질 때까지
 * (또는 WARM_MAX_MS 까지 — 굶는 항목이 있어도 영원히 예열이 아니게) 엣지는 `warmingUp` 을 싣고 중앙은 그 완결의 GC 를 건너뛴다.
 */
export const WARM_MAX_MS = Math.max(60_000, envNum('SVCMON_WARM_MAX_MS', 15 * 60_000));
let pollerStartedAt = Date.now();
let covered = false;
/** 순수 판정 — 테스트가 고정. */
export function warmingUpOf({ covered: cov, items, reported, startedAt, now, maxMs = WARM_MAX_MS }) {
  if (cov) return false;
  if (!(items > 0)) return false;
  if (reported >= items) return false;
  return now - startedAt < maxMs;
}
/** 테스트 전용 — 실행 인덱스·결과·기동 시각 주입. */
export function _setPollerStateForTest({ items = [], res = [], startedAt = Date.now(), isCovered = false } = {}) {
  index = items; results.clear(); for (const [k, v] of res) results.set(k, v); pollerStartedAt = startedAt; covered = isCovered;
}

/**
 * 엣지 push 용 스냅샷 — 실행 인덱스 전량을 **구간값**으로 직렬화한다.
 *
 * 절대 시각을 싣지 않는 이유: 엣지 시계가 틀리면 중앙 판정이 통째로 흔들린다. 중앙은
 * `수신시각 − ageMs` 로 환산하므로 시계 오차에 둔감하다.
 *
 * 델타(변경분)가 아니라 **전량**을 보내는 이유: 엣지 내부에서 항목이 굶으면 '여전히 ok' 와
 * '안 돌았다'를 구별해야 하는데, 델타로는 둘 다 '보고 없음'으로 같아진다.
 *
 * @returns {{rows:object[], items:number, reported:number, metaSig:string, meta:object[]}}
 */
export function snapshotResults({ withMeta = false, replyMax = 120 } = {}) {
  const at = Date.now();
  const rows = [];
  const meta = withMeta ? [] : null;
  for (const { test, target } of index) {
    const r = results.get(test.id);
    if (r) {
      rows.push({
        i: test.id,
        s: r.status,
        r: typeof r.reply === 'string' ? r.reply.slice(0, replyMax) : '',
        m: r.ms,
        k: r.streak,
        a: Math.max(0, at - (r.ts || at)),      // 구간값(ms)
      });
    }
    if (meta) {
      // 내부 구성 정보(url·keyword·send·body·payload·soapAction)는 **절대 싣지 않는다.**
      // v2.988: k = 대상 구분(infra|service) — 중앙이 같은 경로 · 이름의 다른 구분 대상을 가른다(시험 판정 · 알림 억제 · 개요 조인).
      meta.push({ i: test.id, p: target.path, n: target.name, h: target.host, t: test.name, y: test.type, iv: test.intervalSec, k: target.kind || 'infra' });
    }
  }
  if (!covered && index.length && rows.length >= index.length) covered = true; // 한 번 전 항목을 덮으면 이후로는 예열이 아니다
  const warmingUp = warmingUpOf({ covered, items: index.length, reported: rows.length, startedAt: pollerStartedAt, now: at });
  // metaSig 접두사 m2 = 메타 모양 판(v2.988 k 추가) — 업그레이드한 엣지가 예전 서명과 겹쳐 중앙이 새 메타(구분)를 요청하지 않는 일이 없게.
  return { rows, items: index.length, reported: rows.length, metaSig: `m2:r${indexRev}-${index.length}`, meta, warmingUp };
}
export function getLastSweep() { return lastSweepTs; }
export function pollerStats() {
  return {
    enabled: ENABLED,
    role: config.svcmonRole,
    executes: EXECUTES && ENABLED,
    items: index.length,
    lastSweepMs,
    lastCount,
    tickMs: TICK_MS,
    maxPerTick: MAX_PER_TICK,
    // 이 둘이 0 이 아니면 '등록한 주기로 돌지 않는다'는 뜻이다(화면·엣지 보고에 노출).
    overdueSkipped,
    maxLagMs,
    demoSkipped: { ...demoSkipped },   // v2.719(감사 R1-01)
    scanCursor: cursor,
    pool: poolStats(),
    log: logStats(),
  };
}

/** 저장소가 바뀌었을 때만 실행 인덱스를 다시 만든다(10만 항목 전수 순회를 매 틱 피한다). */
function rebuildIndex() {
  const rev = storeRevision();
  if (rev === indexRev) return;
  indexRev = rev;
  const next = [];
  const liveIds = new Set();
  for (const target of listTargets()) {
    if (target.enabled === false) continue;
    for (const test of target.tests) {
      if (test.enabled === false) continue;
      next.push({ test, host: target.host, target });
      liveIds.add(test.id);
      if (!nextDue.has(test.id)) nextDue.set(test.id, 0);   // 신규는 즉시 만기
    }
  }
  index = next;
  // 사라진 항목의 상태·만기 정리(메모리 누수 방지)
  for (const id of [...nextDue.keys()]) if (!liveIds.has(id)) nextDue.delete(id);
  for (const id of [...results.keys()]) if (!liveIds.has(id)) results.delete(id);
  // v2.932(점검 D1-05 ③): 지우거나 끈 점검은 결과가 더 오지 않는다 — 이 포탈(scope '')의 '알린 상태' 도 닫는다(복구 알림 없음).
  forgetAlertedWhere('', (_k, e) => liveIds.has(e.testId));
}

/*
 * v2.769(점검 R4-D3-3): 실행 가드를 **sweep 자체**에 둔다. 예전에는 startSvcmonPoller 만 `!ENABLED`/`!EXECUTES` 를 봐서,
 *   SVCMON_ROLE=central(또는 킬스위치 SVCMON_ENABLED=false)인데도 POST /api/svcmon/refresh → runNow() 가 전 법인 대상을
 *   중앙에서 직접 찔렀다(위 EXECUTES 머리말이 금지한 바로 그 동작 — 고RTT 오염·닿지 않는 대역 대량 타임아웃·CSV 오염).
 *   역할·킬스위치 조건으로만 막는다(기본 역할에서는 예전과 같이 실행 — svcmon.test.js·audit2719a1 이 고정).
 */
export function executesHere() { return EXECUTES && ENABLED; }

async function sweep(force = false) {
  if (!executesHere()) return false;
  if (running) return false;
  running = true;
  const t0 = Date.now();
  try {
    await ensureSvcmonDemo().catch((e) => console.warn(`[svcmon] 데모 대상 등록 실패: ${e?.message || e}`));
    rebuildIndex();
    const now = Date.now();
    // 커서에서 시작해 **원형으로** 훑는다 — 0번부터 훑으면 상한을 넘는 순간 뒤쪽이 굶는다.
    const due = [];
    const n = index.length;
    if (n) {
      if (cursor >= n) cursor = 0;
      let i = cursor;
      let over = 0;
      let lag = 0;
      for (let scanned = 0; scanned < n; scanned += 1) {
        const item = index[i];
        const nd = nextDue.get(item.test.id) ?? 0;
        if (force || nd <= now) {
          if (due.length < MAX_PER_TICK) {
            due.push(item);
            if (!force) lag = Math.max(lag, now - nd);
          } else {
            over += 1;              // 만기인데 이번 틱에 못 돈 것 — 조용히 넘기지 않고 센다
          }
        }
        i = i + 1 === n ? 0 : i + 1;
        // 상한을 채웠고 남은 만기 수를 다 세었으면 멈춘다(전수 순회 1회는 유지).
      }
      overdueSkipped = over;
      maxLagMs = lag;
      // 다음 틱은 이번에 실행한 개수만큼 앞으로 — 상한에 걸렸을 때 뒤쪽이 다음 차례가 된다.
      cursor = due.length >= MAX_PER_TICK ? (cursor + due.length) % n : i;
    }
    if (!due.length) { lastSweepTs = now; return true; }

    // 만기를 먼저 밀어 둔다 — 실행이 오래 걸려도 다음 틱에서 중복 선정되지 않게.
    for (const { test } of due) nextDue.set(test.id, now + test.intervalSec * 1000);

    // v2.716: 데모(mock) 대상은 네트워크에 나가지 않고 합성 결과를 쓴다 — 사람이 등록한 대상은 예전처럼 실제로 점검한다.
    // v2.719(감사 R1-01·R2-02): live 모드의 데모 대상(배치 mock-demo — 합성 주소)은 점검하지 않고 건너뛴 개수를 상태에 남긴다.
    const { live, demo, skipped } = splitSvcmonDue(due);
    noteDemoSkipped(skipped.length, now);
    const out = live.length ? await runBatch(live.map(({ test, host }) => ({ test, host }))) : [];
    for (const { test, host } of demo) out.push({ testId: test.id, ...demoSvcmonResult(test, host) });
    const byId = new Map(out.map((r) => [r.testId, r]));
    const ts = Date.now();
    // 결과 반영은 수천 건이 한꺼번에 몰린다 — 통째로 돌리면 이 동기 루프가 이벤트 루프를
    // 수십 ms 막는다(실측 57ms). 청크마다 setImmediate 로 양보한다(대량 export 패턴과 동일).
    const APPLY_CHUNK = 500;
    for (let i = 0; i < due.length; i += APPLY_CHUNK) {
      for (const { test, target } of due.slice(i, i + APPLY_CHUNK)) {
        const r = byId.get(test.id);
        if (!r) continue;
        const prev = results.get(test.id);
        const changed = !prev || prev.status !== r.status;
        const rec = { status: r.status, reply: r.reply, ms: r.ms, ts, streak: changed ? 1 : prev.streak + 1 };
        results.set(test.id, rec);
        appendResult({ ts, target, test, result: rec, changed });
        // v2.915: 전이 이력 · 시간별 집계 · 실패 알림(svcmon/transitions.js — 판정은 그 파일 하나, O(1)).
        noteResult({ at: ts, scope: '', testId: test.id, prev: prev?.status || null, status: rec.status, reply: rec.reply, ms: rec.ms, streak: rec.streak,
          target: { name: target.name, path: target.path, host: target.host, kind: target.kind || 'infra' }, test: { name: test.name, type: test.type } });
      }
      if (i + APPLY_CHUNK < due.length) await yieldTurn();
    }
    lastSweepTs = ts;
    lastCount = due.length;
    lastSweepMs = Date.now() - t0;
    return true;
  } finally {
    running = false;
  }
}

/**
 * 수동 새로고침 — 진행 중이면 false(주기 폴러와 가드 공유). 이 인스턴스가 실행하지 않는 역할이면(중앙·킬스위치) 아무것도
 * 하지 않고 false — 라우트는 `executesHere()` 로 먼저 갈라 409 를 준다(진행 중 202 와 구분).
 */
export function runNow() { return sweep(true); }

export function startSvcmonPoller() {
  if (timer) return;
  if (!ENABLED) { console.log('[svcmon] SVCMON_ENABLED=false — 성능점검 폴러 비활성'); return; }
  if (!EXECUTES) {
    console.log('[svcmon] SVCMON_ROLE=central — 이 인스턴스는 점검을 직접 실행하지 않습니다'
      + '(정의를 엣지에 배포하고 결과만 수신합니다).');
    return;
  }
  pollerStartedAt = Date.now(); covered = false; // v2.606 EDGE2606-02: 예열 기준 시각
  sweep().catch(() => {});
  timer = setInterval(() => { sweep().catch(() => {}); }, TICK_MS);
  timer.unref?.();
  const p = poolStats();
  console.log(`[svcmon] 성능점검 폴러 시작 (tick ${TICK_MS}ms · 워커 ${p.workers} · 소켓 상한 ${p.sockLimit ?? '-'} · 틱당 최대 ${MAX_PER_TICK})`);
}
