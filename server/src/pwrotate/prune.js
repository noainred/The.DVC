/**
 * pwrotate/prune.js — 시도 기록(`attempts`) · 원장 이력(`ledger_hist`)의 보존 정리(v3.94 — 그 전에는 정리가 없어 두 표가 끝없이 자랐다).
 *
 * 되돌리면 안 되는 규칙
 *  · **원장(`ledger`)은 건드리지 않는다** — 현재 값 · 이전 값 · 변경 예정 값은 이 파일이 지우지 않는다. 지우는 것은 이력 · 시도 기록의 오래된 행뿐이다.
 *  · **열린 회차가 읽는 이력은 지우지 않는다**: `runner.settleRunning`(계정별 마지막 이력) · `runChunk` 의 `input.done` · `ops.buildTargetInput`(이 회차의 verified 이력)이
 *    회차 번호로 이력을 읽는다. 진행 중(idle · running · paused)인 회차와, 닫혔어도 사람이 정리할 서버(변경 보냄 · 확인 필요 · 검증 대기 · 되돌림 · 진행 중)가 남은 회차의
 *    이력은 나이와 무관하게 남긴다. 시도 기록은 진행 중인 회차의 것을 남긴다(한 번 거부된 조합을 다시 넣지 않는 판정의 재료).
 *  · **값(암호문)이 실린 이력 행은 더 오래 남기고, 그 서버 · 계정의 가장 최근 값 행은 지우지 않는다**: 이력의 값 = 검증된 새 값(verified — 원장의 이전 값보다 앞선 세대는 여기에만 있다)과
 *    버린 예정 값(`ledger.DROPPED_EVENTS` — 사람이 '미변경' 으로 정리했지만 실제로는 서버에 들어가 있을 수 있다). 뒤에 더 새 값 행이 생긴 것만, 값 보존 기간이 지난 뒤에 지운다.
 *  · 스로틀은 `(++tick % N) === 0` — **기동 첫 틱에 돌지 않는다**(perf-db). 자주 다시 시작하는 포탈을 위해 마지막 정리 시각(meta.pruneAt)으로 밀린 정리를 셋째 틱에 한 번 잇는다. 삭제는 `util/chunkedPrune.js`(청크 · 양보 · 상한) · 조건 열 `ts` 는 단독 인덱스(`idx_att_ts` · `idx_hist_ts`).
 *  · 회차가 돌고 있으면 미룬다(변경 묶음의 쓰기와 다투지 않는다 — 차례는 잃지 않는다).
 *  · 로그에는 지운 행 수만 싣는다(값 · 지문 · 서버 이름 없음).
 */
import { pwDb } from './db.js';
import { chunkedDelete } from '../util/chunkedPrune.js';
import { LIMITS } from './settings.js';

const DAY = 86_400_000;
/** 시도 기록 보존(일) — 시도 예산 창(설정 상한 `LIMITS.tryWindowMin`)보다 충분히 길게. */
export const ATTEMPT_KEEP_DAYS = 90;
/** 원장 이력 보존(일) — 감사 성격이라 길게. */
export const HIST_KEEP_DAYS = 730;
/** 값이 실린 이력 행 보존(일) — 더 길게(그리고 그 서버 · 계정의 가장 최근 값 행은 기간과 무관하게 남긴다). */
export const HIST_VALUE_KEEP_DAYS = 1825;
/** 러너 틱(10분) 몇 번에 한 번 정리하는가 — 36 = 6시간. */
export const PRUNE_EVERY_TICKS = 36;
const CHUNK = 5_000;
const MAX_ROWS = 200_000;   // 한 번의 정리가 표 하나에서 지우는 상한 — 남은 것은 다음 차례가 잇는다

const ACTIVE = "('idle','running','paused')";
const ATTENTION_LEFT = "('running','sent','check','verify-pending','reverted')";

const SQL_ATT = `DELETE FROM attempts WHERE id IN (
  SELECT id FROM attempts WHERE ts < ? AND (op_id IS NULL OR op_id NOT IN (SELECT value FROM json_each(?))) LIMIT ?)`;
const SQL_HIST = `DELETE FROM ledger_hist WHERE id IN (
  SELECT id FROM ledger_hist WHERE ts < ? AND value IS NULL AND (op_id IS NULL OR op_id NOT IN (SELECT value FROM json_each(?))) LIMIT ?)`;
const SQL_HIST_VALUE = `DELETE FROM ledger_hist WHERE id IN (
  SELECT h.id FROM ledger_hist h WHERE h.ts < ? AND h.value IS NOT NULL AND (h.op_id IS NULL OR h.op_id NOT IN (SELECT value FROM json_each(?)))
    AND EXISTS (SELECT 1 FROM ledger_hist n WHERE n.key = h.key AND n.account = h.account AND n.value IS NOT NULL AND n.ts > h.ts) LIMIT ?)`;

/** 보존 일수 정리(순수) — 시도 기록은 시도 예산 창의 상한보다 짧아질 수 없고, 값 행은 값 없는 행보다 짧아질 수 없다. */
export function keepDays({ attemptDays = ATTEMPT_KEEP_DAYS, histDays = HIST_KEEP_DAYS, histValueDays = HIST_VALUE_KEEP_DAYS } = {}) {
  const n = (v, d) => { const x = Math.floor(Number(v)); return Number.isFinite(x) && x > 0 ? x : d; };
  const windowDays = Math.ceil(LIMITS.tryWindowMin[1] / 1440);
  const a = Math.max(n(attemptDays, ATTEMPT_KEEP_DAYS), windowDays + 1);
  const h = n(histDays, HIST_KEEP_DAYS);
  return { attemptDays: a, histDays: h, histValueDays: Math.max(n(histValueDays, HIST_VALUE_KEEP_DAYS), h) };
}

/**
 * 이력을 남겨야 하는 회차 — 진행 중이거나, 닫혔어도 사람이 정리할 서버가 남은 회차. 경계(before)보다 늦게 만든 회차는 지울 만큼 오래된 이력이 없으므로 보지 않는다
 * (오래된 회차만 훑는다 — 회차 수만큼 · 대상 수만큼이 아니다).
 */
export function protectedOps(db, before) {
  const out = [];
  for (const o of db.all('SELECT id, status FROM ops WHERE created_at < ?', before)) {
    if (['idle', 'running', 'paused'].includes(o.status) || db.get(`SELECT 1 AS x FROM op_targets WHERE op_id = ? AND state IN ${ATTENTION_LEFT} LIMIT 1`, o.id)) out.push(o.id);
  }
  return out;
}

let _busy = null;

/**
 * 정리 한 번(청크 · 양보). 겹쳐 부르면 진행 중인 것을 공유한다.
 * @param {{at?:number, attemptDays?:number, histDays?:number, histValueDays?:number, chunk?:number, maxRows?:number}} [o]
 * @returns {Promise<{attempts:number, hist:number, histValues:number, done:boolean}>} 지운 행 수(값 없음)
 */
export function pruneOnce(o = {}) {
  if (_busy) return _busy;
  _busy = (async () => {
    const db = await pwDb();
    const at = Number(o.at) || Date.now();
    const k = keepDays(o);
    const opt = { chunk: o.chunk || CHUNK, maxRows: o.maxRows == null ? MAX_ROWS : o.maxRows };
    const stmt = (sql) => ({ run: (...a) => db.run(sql, ...a) });
    const active = JSON.stringify(db.all(`SELECT id FROM ops WHERE status IN ${ACTIVE}`).map((r) => r.id));
    const a = await chunkedDelete(stmt(SQL_ATT), [at - k.attemptDays * DAY, active], opt);
    const hCut = at - k.histDays * DAY;
    const keep = JSON.stringify(protectedOps(db, hCut));
    const h = await chunkedDelete(stmt(SQL_HIST), [hCut, keep], opt);
    const v = await chunkedDelete(stmt(SQL_HIST_VALUE), [at - k.histValueDays * DAY, keep], opt);
    return { attempts: a.deleted, hist: h.deleted, histValues: v.deleted, done: a.done && h.done && v.done };
  })().finally(() => { _busy = null; });
  return _busy;
}

let _tick = 0;
let _due = false;
/** 기동 뒤 몇 번째 틱에 '밀린 정리' 를 확인하는가(첫 틱은 아니다) · 마지막 정리에서 이만큼 지났으면 밀린 것으로 본다. */
export const CATCHUP_TICK = 3;
export const CATCHUP_AFTER_MS = DAY;

/**
 * 러너 틱마다 부른다 — N 번에 한 번만 정리한다(기동 첫 틱에는 돌지 않는다). 회차가 돌고 있으면 차례를 미룬다(잃지 않는다).
 * @param {{busy?:boolean}} [o] busy = 지금 도는 회차가 있다
 * @returns {Promise<null|{attempts:number, hist:number, histValues:number, done:boolean}>} 이번에 돌지 않았으면 null
 */
export async function pruneTick({ busy = false, at = Date.now() } = {}) {
  if ((++_tick % PRUNE_EVERY_TICKS) === 0) _due = true;
  // 포탈이 N 틱(6시간)을 채우기 전에 자주 다시 시작하면(업그레이드) 틱 수만으로는 영영 돌지 않는다 — 마지막 정리 시각을 DB 에 두고,
  //   기동 뒤 CATCHUP_TICK 번째 틱(첫 틱이 아니다)에 하루 넘게 밀렸으면 한 번 돈다. 한 번도 정리한 적이 없으면(기록 없음) 이번에는 돌지 않고 그 시각부터 센다.
  else if (_tick === CATCHUP_TICK) {
    const db = await pwDb();
    const last = Number(db.get('SELECT v FROM meta WHERE k = ?', 'pruneAt')?.v);
    if (Number.isFinite(last) && last > 0 && at - last >= CATCHUP_AFTER_MS) _due = true;
    else if (!(Number.isFinite(last) && last > 0)) db.run('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)', 'pruneAt', String(at));   // 기록이 없으면 지금부터 센다(이번에는 돌지 않는다)
  }
  if (!_due || busy) return null;
  _due = false;
  const r = await pruneOnce({ at });
  (await pwDb()).run('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)', 'pruneAt', String(at));
  if (!r.done) _due = true;   // 상한에서 멈췄다 — 다음 틱이 잇는다
  if (r.attempts || r.hist || r.histValues) console.info(`[pwrotate] 보존 정리: 시도 기록 ${r.attempts}행 · 이력 ${r.hist}행 · 값 이력 ${r.histValues}행`);
  return r;
}

export function _resetPruneForTest() { _tick = 0; _due = false; _busy = null; }
