/**
 * util/timeSlice.js — 시간 기준 양보(v2.672).
 *
 * 개수 기준 양보('N개마다 setImmediate')는 한 건이 느리면 아무것도 막지 못한다. 2026-10-01 운영 장애에서
 * /tools/capacity-forecast 는 데이터스토어 100개마다 양보했는데, 한 개가 원본 표본 17만 행을 집계하느라
 * 100개 사이가 64~70초였다(운영 stallwatch 스택). 그래서 '마지막 양보 뒤 sliceMs 가 지났는가' 로 판단한다.
 *
 * 대가와 한계: 동기 SQL 한 번이 sliceMs 보다 길면 그 한 번은 막는다 — 양보는 '사이' 에서만 가능하다.
 * 그래서 이 도구는 한 건의 비용을 줄이는 수정(롤업 전용 조회 등)과 함께 쓴다.
 */

/*
 * 공용 차례 줄(v3.80 — 2026-12-04 멈춤 프로파일 기동 178초 183ms 확정분): 양보한 작업들이 저마다 setImmediate 로 깨어나면 **같은 check 단계에서 잇달아**
 * 깨어나 저마다 sliceMs 씩 돌았다 — 동시 N개면 N × 15ms 가 타이머 · I/O 없이 한 덩어리였다(실험 scratchpad: 동시 8개 → 타이머 간격 121ms).
 * 그래서 양보한 작업은 한 줄에 서고 **루프 한 바퀴에 하나만** 깨운다(같은 실험: 8개여도 23ms · 총 소요 같음). 줄은 선 순서라 긴 배경 작업이
 * 짧은 요청 작업을 굶기지 않는다(실험: 짧은 작업 소요 106ms — 예전과 같다). 다음 펌프는 깨우기 **전에** 건다(check 단계 안에서 건 setImmediate 는 다음 바퀴).
 */
/*
 * 반증 R3(2026-12-04): 줄은 **모든 양보**가 함께 선다 — 직접 `new Promise((r) => setImmediate(r))` 양보(92곳)와 nextLoopTurn 도 yieldTurn 으로 옮겼다.
 *   줄 밖 양보가 매 바퀴 끼어들면 줄에 선 작업(요청 포함)은 K 바퀴에 한 조각인데 줄 밖 작업은 바퀴마다 한 조각이라, 줄 밖 작업 수만큼 몫이 줄었다
 *   (반증 손계산 K=7 · 줄 밖 2개 → 요청 소요 약 2배). 남긴 직접 setImmediate 는 '양보' 가 아니라 구독자 미루기 · 루프 응답성 측정뿐이다(소스 스윕 — yieldQueueAll3800).
 *   펌프는 세대를 단다 — 건 setImmediate 가 끝내 돌지 않으면(가짜 타이머 · 시험) 표지가 굳어 **모든 양보가 멈췄다**(R3-3). 펌프를 건 지 PUMP_STALE_MS 가
 *   지났는데 아직 돌지 않았으면 감시 타이머(줄에 선 것이 있을 때만 돈다)가 새 세대로 다시 건다(옛 펌프가 늦게 돌면 세대가 달라 아무것도 하지 않는다 — 한 바퀴에 둘을 깨우지 않는다).
 *   운영에서 펌프가 늦는 것은 루프가 그만큼 막혔을 때뿐이고, 그때 다시 걸어도 한 바퀴 늦어질 뿐이다.
 */
const _turnQ = [];
let _armedGen = 0;   // 걸어 둔 펌프의 세대(0 = 걸린 펌프 없음)
let _genSeq = 0;
let _armedAt = 0;
let _wakes = 0;
const PUMP_STALE_DEFAULT_MS = 500;
let _pumpStaleMs = PUMP_STALE_DEFAULT_MS;
// 줄에 선 작업이 있는 동안만 도는 감시 — 뒤이은 양보가 없어도(줄에 선 것이 마지막 하나) 굳은 펌프를 다시 건다. 줄이 비면 스스로 멈춘다(unref).
let _watch = null;
function _ensureWatch() {
  if (_watch) return;
  _watch = setInterval(() => {
    if (!_turnQ.length) { clearInterval(_watch); _watch = null; return; }
    if (!_armedGen || performance.now() - _armedAt > _pumpStaleMs) _armPump();
  }, _pumpStaleMs);
  _watch.unref?.();
}
function _armPump() {
  const g = ++_genSeq;
  _armedGen = g;
  _armedAt = performance.now();
  setImmediate(() => { _turnPump(g); });
}
function _turnPump(g) {
  if (g !== _armedGen) return;   // 다시 건 펌프가 대신한다
  _armedGen = 0;
  const wake = _turnQ.shift();
  if (_turnQ.length) _armPump();   // 다음 펌프는 깨우기 **전에** 건다(check 단계 안에서 건 setImmediate 는 다음 바퀴)
  if (wake) { _wakes++; wake(); }
}
function _awaitTurn() {
  return new Promise((r) => {
    _turnQ.push(r);
    if (!_armedGen) _armPump();
    _ensureWatch();   // 굳은 펌프는 감시가 다시 건다(위 주석)
  });
}
/**
 * 이벤트 루프에 양보한다 — 공용 차례 줄에 서서 **루프 한 바퀴에 하나씩** 선 순서대로 깨어난다.
 * 직접 `new Promise((r) => setImmediate(r))` 대신 이것을 쓴다(줄 밖 양보는 줄에 선 작업의 몫을 빼앗는다 — 위 주석).
 * @returns {Promise<void>}
 */
export function yieldTurn() { return _awaitTurn(); }
/** 시험용 — 줄에 선 작업 수. */
export function _turnQueueLength() { return _turnQ.length; }
/** 시험용 — 줄 상태(깨운 수는 누적 — 양보 횟수를 세는 창구). */
export function _turnStats() { return { queued: _turnQ.length, wakes: _wakes }; }
/** 시험용 — 펌프 다시 걸기 기준(null 이면 기본값). */
export function _setPumpStaleMsForTest(ms) {
  _pumpStaleMs = Number.isFinite(ms) && ms > 0 ? ms : PUMP_STALE_DEFAULT_MS;
  if (_watch) { clearInterval(_watch); _watch = null; }   // 다음 줄 서기 때 새 주기로
}

/**
 * 값 하나의 비용이 **길이에 비례하는** 고리(눈 · 주소 변형 · 바늘 꼴 · 태그 꼴)의 양보 묶음 — `(++i & VALUE_SLICE) === 0` 이면 16개마다 `pause()`(시간 기준이라 15ms 안이면 곧바로 돌아온다).
 * 56회차 R56L-1(L 재현): 1,024 · 512개 묶음이면 2,000자 한글 주소 4천 개가 고리 하나에 0.2~0.5초 한 덩어리였다(55회차가 `withCurrentEye` 만 16개로 줄였다).
 * 값이 상수 비용인 고리(집합 합치기 · 길이 표 · 개수 세기)는 4,095 묶음 그대로 둔다.
 */
export const VALUE_SLICE = 15;
/**
 * @param {number} [sliceMs=15] 이만큼 연속으로 돌았으면 양보한다
 * @returns {() => Promise<boolean>} 양보했으면 true
 */
export function createYielder(sliceMs = 15) {
  const ms = Number.isFinite(sliceMs) && sliceMs > 0 ? sliceMs : 15;
  let last = performance.now();
  let yields = 0;
  const maybeYield = async () => {
    if (performance.now() - last < ms) return false;
    await _awaitTurn();   // 공용 차례 줄 — 한 바퀴에 하나만 깨어난다(위 주석)
    last = performance.now();
    yields++;
    return true;
  };
  maybeYield.count = () => yields;
  return maybeYield;
}

/**
 * 이벤트 루프 한 바퀴를 넘기는 양보 — 타이머 · 새 I/O 차례가 반드시 한 번 돈다.
 * `setImmediate` 한 번은 I/O(폴 단계) 처리기 안에서 부르면 **같은 바퀴의** check 단계에서 곧바로 이어져 그 사이에 타이머 · I/O 가 끼지 못한다
 * (2026-12-01 랙 10회차 P10-4 실측: 등록부 읽기 60ms 뒤 setImmediate 로 양보해도 타이머는 다음 양보 뒤에야 돌았다). 긴 동기 블록 바로 뒤에 쓴다.
 * 반증 R3: 두 번째 단계는 공용 차례 줄이다 — 첫 setImmediate 로 check 단계에 들어간 뒤 줄에 서므로 펌프는 다음 바퀴 이후에 돈다(타이머 차례가 반드시 낀다).
 */
export function nextLoopTurn() {
  return new Promise((r) => { setImmediate(() => { _awaitTurn().then(r); }); });
}

/**
 * 조각 트랜잭션(v3.80 — 2026-12-04 이벤트 루프 멈춤 프로파일 확정분): items 를 차례로 step(item, i) 하되 한 트랜잭션이 sliceMs 를 넘기면
 * COMMIT → onCommit(from, to) → 루프 한 바퀴 양보 → 새 BEGIN. 수천 행을 한 트랜잭션으로 묶어 수백 ms~수 초 멈추던 쓰기(Top-N 날 · 월 파일 —
 * 3.63.0 실측 2,290ms · 3.78.0 554ms)를 같은 결과로 잘게 나눈다. node:sqlite 는 동기 API 라 '사이' 에서만 양보할 수 있다.
 *
 * 규약 — 하나라도 빼면 회귀다(test/slicedTxn3800.test.js):
 *   · 조각 경계는 **항목 사이뿐**(한 항목이 쓰는 행은 한 트랜잭션 — 서버 하나의 머리와 상위 행이 갈라지지 않게).
 *   · 양보는 **COMMIT 뒤에만**(v2.611 — 연 채로 양보하면 같은 연결의 다른 BEGIN 이 실패한다). step 은 동기여야 한다(await 금지).
 *   · 메모리 반영은 onCommit 에서만(반증 F3 류 — 되돌린 행을 기준으로 삼지 않게).
 *   · 조각이 실패하면 **그 조각만 되돌리고 멈춘다** — 뒤 항목은 쓰지 않는다(뒤 항목이 앞 조각의 결과에 기댈 수 있다). 앞 조각은 이미 들어가 있다.
 *   · 첫 항목은 시간과 무관하게 처리한다(sliceMs ≤ 0 이면 항목마다 한 조각 — 시험이 경계를 강제할 때).
 *   · `maxItems` 는 시간과 함께 거는 조각 크기 상한(예전 '장비 N 대씩' 조각을 유지할 때).
 *   · `turn` 은 조각마다 BEGIN 전에 기다리는 쓰기 차례(util/walCheckpointer.js walWriteTurn — 워커가 WAL 을 옮기고 다시 시작하는 동안 비동기로 기다린다).
 *     받은 해제 함수는 COMMIT · ROLLBACK 직후 같은 동기 구간에서 부른다(차례를 await 너머로 쥐고 있지 않는다).
 * @param {{exec:(sql:string)=>void}} db
 * @param {Array} items
 * @param {(item:any, i:number) => void} step
 * @param {{sliceMs?:number, maxItems?:number, onCommit?:(from:number,to:number)=>void, yieldFn?:() => Promise<void>, now?:() => number, turn?:(() => Promise<() => void>)|null}} [opt]
 * @returns {Promise<{ok:boolean, done:number, chunks:number, error?:any}>} done = COMMIT 된 항목 수
 */
export async function runSlicedTxn(db, items, step, { sliceMs = 15, maxItems = Infinity, onCommit = null, yieldFn = nextLoopTurn, now = () => performance.now(), turn = null } = {}) {
  const list = Array.isArray(items) ? items : [];
  const ms = Number.isFinite(sliceMs) ? sliceMs : 15;
  const cap = Number.isFinite(maxItems) && maxItems >= 1 ? Math.floor(maxItems) : Infinity;
  let from = 0; let chunks = 0;
  while (from < list.length) {
    const done = turn ? await turn() : null;
    const t0 = now();
    let i = from;
    try {
      db.exec('BEGIN IMMEDIATE');
      try {
        do { step(list[i], i); i++; } while (i < list.length && i - from < cap && now() - t0 < ms);
        db.exec('COMMIT');
      } catch (error) {
        try { db.exec('ROLLBACK'); } catch { /* 이미 닫혔다 */ }
        return { ok: false, done: from, chunks, error };
      }
    } finally { if (done) done(); }
    chunks++;
    if (onCommit) onCommit(from, i);
    from = i;
    if (from < list.length) await yieldFn();
  }
  return { ok: true, done: from, chunks };
}

/**
 * 생성기 코어 구동(v3.80 — 2026-12-04 멈춤 프로파일: 파트 장애 부품 추출 · 전이 판정이 부품 약 5만 개를 한 동기 덩어리로 돌았다).
 * 판정 코어를 `function*` 하나로 두고 항목 사이에 `yield;` 를 둔다 — 동기 판(시험 · 작은 입력)은 drainGenerator, 운영 경로는 drainGeneratorSliced.
 * 같은 코어라 두 판의 결과가 갈리지 않는다(판정 복제 금지 규칙). yield 사이의 상태는 생성기 안에 있으므로 **코어는 바깥 상태를 읽지 않게**(양보 중 바뀔 수 있다)
 * 입력을 처음에 받아 둔다.
 * @param {Generator} g
 */
export function drainGenerator(g) {
  let r = g.next();
  while (!r.done) r = g.next();
  return r.value;
}
/**
 * @param {Generator} g
 * @param {number} [sliceMs=15] 이만큼 연속으로 돌았으면 양보한다(yield 지점에서만)
 * @param {{yieldFn?: () => Promise<boolean>}} [opt] 시험이 양보를 세거나 강제할 때
 */
export async function drainGeneratorSliced(g, sliceMs = 15, { yieldFn = null } = {}) {
  const y = yieldFn || createYielder(sliceMs);
  let r = g.next();
  while (!r.done) { await y(); r = g.next(); }
  return r.value;
}
