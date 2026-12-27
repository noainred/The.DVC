/**
 * Cache of the latest hardware/firmware inventory collected per iDRAC server.
 * Inventory is mostly static, so it is refreshed on a slow cadence and
 * persisted to CONFIG_DIR/idrac-inventory.json so it survives restarts.
 */

import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { registerExitFlush } from '../util/exitFlush.js'; // v2.582 ARCH-4: 디바운스 저장은 종료 시 동기 flush 를 등록한다
// v3.80(2026-12-04 주 스레드 fsync 전수 측정): 파일(운영 사본 9.87MB · 1,200대)을 주 스레드에서 통째로 직렬화(75~201ms) · 동기 원자 쓰기(205ms 멈춤 실측)하던 것을
//   서버별 조각 직렬화(SER_SLICE_MS 마다 양보) + 대기열 원자 쓰기(스레드 풀 — 같은 tmp → fsync → rename 순서)로. 종료 flush 만 동기로 쓴다.
//   반증 F3(정정): 처음 판은 조각을 다시 하나의 문자열로 join 해 넘겼다 — join 약 9ms + fh.writeFile(문자열)의 UTF-8 변환 약 19ms 가 주 스레드에서
//   한 번에 돌아 13MB 본문이 24~36ms 멈췄다(주석의 '조각 최대 약 6ms' 는 틀렸다). 이제 CHUNK_CHARS 마다 Buffer 로 바꿔 Buffer 조각 배열로 넘긴다 —
//   2026-12-06 재측정(합성 1,200대 · 13.1MB · 8회): 직렬화 중 최대 멈춤 15.1~19.3ms(조각 예산 SER_SLICE_MS 15ms 그대로) · 대기열 쓰기 중 1.3~2.8ms.
import { writeFileQueued, writeFileNowSync, flushQueuedSync } from '../util/queuedWrite.js';
import { createYielder } from '../util/timeSlice.js';

const FILE = path.join(config.configDir, 'idrac-inventory.json');

let cache = new Map(); // serverId -> inventory
let persistTimer = null; let persistMs = 0;

// Load persisted inventory on first import.
try {
  if (fs.existsSync(FILE)) {
    const obj = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    for (const [k, v] of Object.entries(obj || {})) cache.set(k, v);
  }
} catch { /* ignore */ }

// 바뀐 순번 · 대기열에 넘긴 순번 — 종료 flush 는 둘이 다를 때만(타이머 대기 · 조각 직렬화 중) 지금 상태를 동기로 쓴다. 넘긴 본문은 queuedWrite 의 종료 flush 가 쓴다.
let _changeSeq = 0; let _queuedSeq = 0;
let _serGen = 0;   // 조각 직렬화 세대 — 종료 flush(동기)가 쓴 뒤 늦게 끝난 직렬화가 옛 상태를 대기열에 넣지 않게
const SER_SLICE_MS = 15;
const CHUNK_CHARS = 256 * 1024;   // 이만큼 모이면 Buffer 로 — 한 번의 UTF-8 변환이 1ms 안팎(한글이 섞여도)

/** 통째 직렬화(종료 flush · 동기). 키는 글자로 — 조각판과 같은 본문. */
function serializeSync() { return JSON.stringify(Object.fromEntries(cache)); }
/**
 * 조각 직렬화 — 서버 한 대씩 문자열로 만들고 sliceMs 마다 양보한다. 시작할 때 항목 목록을 떠 둔다(그사이 바뀐 것은 다음 저장이 쓴다).
 * 키 · 값 판정은 통째판과 같다: 키는 글자(숫자 키도 따옴표) · JSON 으로 못 쓰는 값(undefined · 함수)은 뺀다 · 같은 키가 둘이면 뒤의 것(JSON.parse 도 뒤의 것).
 */
export async function serializeSliced(entries, { sliceMs = SER_SLICE_MS, asBuffers = false, chunkChars = CHUNK_CHARS } = {}) {
  const y = createYielder(sliceMs);
  const out = [];
  let cur = '{';
  let n = 0;
  for (const [k, v] of entries) {
    const body = JSON.stringify(v);
    if (body !== undefined) {
      cur += `${n++ ? ',' : ''}${JSON.stringify(String(k))}:${body}`;
      if (cur.length >= chunkChars) { out.push(asBuffers ? Buffer.from(cur) : cur); cur = ''; }
    }
    await y();
  }
  cur += '}';
  out.push(asBuffers ? Buffer.from(cur) : cur);
  return asBuffers ? out : out.join('');   // asBuffers — 대기열 원자 쓰기에 그대로 넘기는 Buffer 조각 배열(이어 붙이면 문자열판과 같은 바이트)
}
async function persistQueued() {
  const seq = _changeSeq; const gen = ++_serGen;
  let body;
  try { body = await serializeSliced([...cache], { asBuffers: true }); } catch (e) { console.warn(`[idrac/invCache] 인벤토리 직렬화 실패(${e?.name || 'Error'}) — 다음 변경 · 종료 때 다시 씁니다`); return; }
  if (gen !== _serGen) return;   // 종료 flush 가 이미 지금 상태를 썼다 · 더 새 직렬화가 돈다
  writeFileQueued(FILE, body, { tag: 'idrac/invCache' });
  _queuedSeq = seq;
}
/** @param {number} [ms] 버린 것은 빨리 쓴다 — 그 사이 포탈이 죽으면 앞 장비의 인벤토리가 되살아난다(77회차). 이미 더 이른 저장이 걸려 있으면 그대로 */
function persistSoon(ms = 10_000) {
  _changeSeq++;
  if (persistTimer && ms >= persistMs) return;
  clearTimeout(persistTimer); persistMs = ms;
  persistTimer = setTimeout(() => { persistTimer = null; void persistQueued(); }, ms);
  persistTimer.unref?.();
}
function flushInventorySync() {
  if (persistTimer) { clearTimeout(persistTimer); persistTimer = null; }
  // 넘긴 본문은 queuedWrite 종료 flush 가 쓴다(그쪽이 먼저 등록돼 먼저 돈다). 순서가 바뀌어도 아래 writeFileNowSync 가 대기 · 진행 중 본문을 함께 무른다 —
  //   반증 F2: v3.80 이전 판의 cancel 은 진행 중 본문(s.cur)을 남겨 이 문장이 틀렸다(F1 과 함께 고침 · queuedWrite3800 ⑨).
  if (_changeSeq === _queuedSeq) return false;
  _serGen++;
  writeFileNowSync(FILE, serializeSync());
  _queuedSeq = _changeSeq;
  return true;
}
registerExitFlush('idrac/invCache', flushInventorySync);
/** 시험 전용 — 대기 중인 저장을 지금 끝낸다(타이머 · 조각 직렬화 · 대기열 모두 — 재시작 흉내). */
export function _flushInventoryForTest() { flushQueuedSync(FILE); return flushInventorySync(); }
/** 시험 전용 — 타이머를 기다리지 않고 조각 직렬화 → 대기열(돌려주는 프라미스는 대기열에 넘긴 뒤 풀린다). */
export function _persistNowForTest() { if (persistTimer) { clearTimeout(persistTimer); persistTimer = null; } return persistQueued(); }
export const _inventoryFileForTest = () => FILE;

// 강제 재읽기 표지(서버 → 순번). 읽기를 **시작하기 전**의 순번만 지운다 — 읽는 도중에 다시 선 표지(이벤트 · LED)는 남아 다음 읽기가 그 뒤 상태를 읽는다(디버깅 5회차 엣지 #1)
const _forceStale = new Map();   // v3.52 ⑬ — 이벤트를 받은 서버는 다음 폴링에서 인벤토리를 다시 읽는다(메모리만 · 상한)
const _eventStale = new Map();   // 그 가운데 장비 이벤트로 표시된 것(LED 조작은 아니다 — urgent 는 이것만 본다: 디버깅 3회차 엣지 #2)
let _markSeq = 0;
// 버린 때의 순번(77회차 R77S-1 · 6 — 주소나 태그를 고쳐 등록이 앞 장비의 인벤토리를 버린 뒤, 그 전에 시작한 읽기가 늦게 끝나 앞 장비의 것을 도로 넣었다). 그보다 먼저 시작한 읽기는 받지 않는다 · 메모리만 · 상한(오래된 것부터)
const _dropped = new Map(); const DROPPED_MAX = 20_000;
/** 읽기 시작 때의 표지 순번(setInventory 에 넘긴다). */
export const staleMarkOf = (serverId) => _markSeq;
/**
 * @param {{mark?:number, since?:number}} [o] mark = 이 서버를 읽기 시작할 때의 순번 · since = **무엇을 읽을지 정한**(등록부를 뜬) 때의 순번 — 그 사이 주소를 고친 서버는 옛 주소를 읽은 것이다
 * @returns {boolean} 받았는가 — 그 뒤 그 서버의 인벤토리를 버렸으면(앞 장비의 것) 받지 않는다
 */
export function setInventory(serverId, inv, { mark = Infinity, since = mark } = {}) {
  const k = String(serverId);
  if ((_dropped.get(k) ?? -1) > since) return false;   // 새 장비를 읽은 것을 받은 뒤에도 지우지 않는다 — 더 먼저 시작한 읽기가 그 뒤에 끝날 수 있다
  // 이번 읽기가 서비스 태그를 못 읽었으면 마지막으로 읽은 것을 그때의 시각과 함께 남긴다(74회차 — deviceTag.js. 부분 응답 한 번에 '어느 장비인가' 를 잊지 않게)
  if (inv && typeof inv === 'object' && !inv.system?.serviceTag) { const was = cache.get(serverId); const read = was?.system?.serviceTag; const tag = read || was?.lastTag; if (tag) { inv.lastTag = tag; inv.lastTagAt = (read ? was.collectedAt : was.lastTagAt) || null; } }
  cache.set(serverId, inv);
  if ((_forceStale.get(k) ?? -1) <= mark) _forceStale.delete(k);
  if ((_eventStale.get(k) ?? -1) <= mark) _eventStale.delete(k);
  persistSoon();
  return true;
}
/** 다음 폴링에서 이 서버의 인벤토리를 다시 읽게 한다(장비 이벤트 — idrac/eventSub.js). 상한 2,000. */
export function markInventoryStale(serverId, { event = false } = {}) {
  const k = String(serverId); _markSeq += 1;
  if (_forceStale.size < 2000 || _forceStale.has(k)) _forceStale.set(k, _markSeq);
  if (event && (_eventStale.size < 2000 || _eventStale.has(k))) _eventStale.set(k, _markSeq);
}
/** 장비 이벤트로 다시 읽기 표시가 된 서버인가(정규 주기가 그 서버를 다시 읽으면 부품 장애 보고를 urgent 로 — 디버깅 2회차 엣지 #4). */
export const isForcedStale = (serverId) => _eventStale.has(String(serverId));

export function getInventory(serverId) {
  return cache.get(serverId) || null;
}

/** True if inventory for this server is missing or older than maxAgeMs. */
export function inventoryStale(serverId, maxAgeMs) {
  if (_forceStale.has(String(serverId))) return true;
  const inv = cache.get(serverId);
  const age = Date.now() - (inv?.collectedAt || 0);
  return !inv || age > maxAgeMs || age < -60_000;   // 시계가 앞서 있던 때의 것 — 그대로 두면 그 시각이 올 때까지 다시 읽지 않는다
}

export function removeInventory(serverId) {
  _forceStale.delete(String(serverId)); _eventStale.delete(String(serverId));   // 지운 서버의 강제 표지가 상한을 먹지 않게(v3.52 디버깅 1회차 성능 P7)
  _markSeq += 1; _dropped.delete(String(serverId)); _dropped.set(String(serverId), _markSeq);
  if (_dropped.size > DROPPED_MAX) _dropped.delete(_dropped.keys().next().value);
  if (cache.delete(serverId)) persistSoon(500);
}
