/**
 * collector/powerSenders.js — 수집 서버별 '전력 호스트를 보내는가' 기록(v3.74.1 반증 4회차 F · 상태 파일 collector-power-state.json).
 *
 * 왜: 수집기 상태(state.js)는 메모리뿐이다 — 중앙이 재시작한 뒤 처음부터 실패하는 엣지는 hosts 가 없다(puller everOk · neverOk). 서비스 점검
 *   '전력 수집' 행은 그 엣지가 전력을 보내던 곳인지 몰라, 원격만 있는 중앙은 '꺼짐 · 출처 없음', 로컬 값이 있는 중앙은 '정상' 이라 말했다
 *   (재현 — 자동 업그레이드가 릴리스마다 재시작한다). SAN · 스토리지 전용 엣지도 재시작 앞뒤로 판정이 달라졌다. 마지막 정상 pull 의
 *   **보냄 · 안 보냄** 만 남긴다(대수가 아니다 — 대수는 pull 마다 흔들려 쓰기가 잦아진다. 값이 바뀔 때만 쓴다).
 *
 *  · 값: true(보냄) · false(안 보냄) · null(모름 — 기록 없음 · 파일을 못 읽음). '못 읽은 기록' 은 '안 보냄' 이 아니다.
 *  · 읽기 오류(EACCES · EIO — 파일은 있는데 못 읽음) 동안은 쓰지 않는다(원본 위에 덮지 않게 — 공용 읽기의 30초 간격 재읽기).
 *    손상(parse 실패)은 캐시라 보존하지 않고 새로 시작한다(다음 정상 pull 이 다시 채운다 — util/authGuard.js 와 같은 취급).
 *  · 쓰기는 상태 파일 헬퍼(createDebouncedWriter — 스스로 상태 파일로 등록 · 종료 때 flush)로 묶는다.
 */
import path from 'node:path';
import { config } from '../config.js';
import { createDebouncedWriter } from '../central/edgeRecord.js';
import { makeJsonFileReader } from '../util/jsonFileRead.js';
import { numOrNull } from '../util/numOrNull.js';

export const POWER_SENDERS_FILE = 'collector-power-state.json';
const MAX_ENTRIES = 2000;   // 등록부 상한보다 넉넉히 — 넘친 새 항목은 기록하지 않는다(모름으로 남는다)
const FILE = () => path.join(config.configDir, 'collector-power-state.json');   // 리터럴 — 상태 파일 스윕(audit2613f)이 호출부에서 이름을 뽑는다 · POWER_SENDERS_FILE 과 같다(시험)

let _mem = null;      // Map<id, { sends:boolean, at:number|null }>
let _reader = null;
let _writer = null;
let _corruptWarned = false;
const reader = () => (_reader ||= makeJsonFileReader(FILE, { preserve: false, tag: 'collector-power' }));
const writer = () => (_writer ||= createDebouncedWriter(FILE(), () => JSON.stringify({ v: 1, collectors: Object.fromEntries(_mem || []) }), { delayMs: 5_000, name: POWER_SENDERS_FILE }));

/** 기록 표 — 읽기 오류면 null(모름 · 캐시하지 않는다 — 다음 호출이 간격 뒤 다시 읽는다). */
function load() {
  if (_mem) return _mem;
  const r = reader().read();
  if (r.kind === 'read-error') return null;
  const m = new Map();
  if (r.kind === 'ok') {
    const c = r.value?.collectors;
    if (c && typeof c === 'object' && !Array.isArray(c)) {
      for (const [id, v] of Object.entries(c)) {
        if (m.size >= MAX_ENTRIES) break;
        if (!v || typeof v !== 'object' || typeof v.sends !== 'boolean') continue;
        m.set(String(id), { sends: v.sends, at: Number.isFinite(v.at) ? v.at : null });
      }
    }
  } else if (r.kind === 'corrupt' && !_corruptWarned) {
    _corruptWarned = true;
    console.warn(`[collector] ${POWER_SENDERS_FILE} 손상 — 캐시라 새로 시작합니다(다음 정상 pull 이 다시 채웁니다 · 그동안 재시작 전 기록은 모름)`);
  }
  _mem = m;
  return _mem;
}

/**
 * 마지막 정상 pull 기준 이 수집 서버가 전력 호스트를 보내는가.
 * @returns {boolean|null} null = 모름(기록 없음 · 파일을 못 읽음)
 */
export function powerSenderOf(id) {
  const m = load();
  const v = m ? m.get(String(id)) : null;
  return v ? v.sends : null;
}

/**
 * 정상 pull 결과를 기록한다(hosts = 그 pull 이 받은 전력 호스트 수). 값이 바뀔 때만 쓴다.
 * 파일을 못 읽는 동안은 쓰지 않는다 — 이 기동의 판정은 메모리 상태(state.js hosts)가 한다.
 */
export function notePowerSender(id, hosts) {
  const n = numOrNull(hosts);   // 못 읽은 값은 0 이 아니다('' · null 을 '안 보냄' 으로 적지 않는다)
  if (id == null || id === '' || n == null || n < 0) return;
  const m = load();
  if (!m) return;
  const k = String(id); const sends = n > 0;
  const cur = m.get(k);
  if (cur && cur.sends === sends) return;
  if (!cur && m.size >= MAX_ENTRIES) return;
  m.set(k, { sends, at: Date.now() });
  writer().save();
}

/** 등록부에 없는 수집 서버의 기록을 지운다(호출부가 등록부를 **읽었을 때만** 부른다 — 못 읽은 빈 목록으로 지우지 않게). */
export function prunePowerSenders(activeIds) {
  if (!(activeIds instanceof Set)) return 0;
  const m = load();
  if (!m) return 0;
  let n = 0;
  for (const k of [...m.keys()]) if (!activeIds.has(k)) { m.delete(k); n++; }
  if (n) writer().save();
  return n;
}

/** 테스트 전용 — 메모리 · 읽기 상태를 버린다(다음 호출이 파일을 다시 읽는다). 걸린 쓰기는 먼저 내린다. */
export function _resetPowerSendersForTest() {
  try { _writer?.flushSync(); } catch { /* 테스트 정리 */ }
  _mem = null; _reader = null; _writer = null; _corruptWarned = false;
}
/** 테스트 전용 — 걸린 쓰기를 곧바로 파일에 내린다. */
export function _flushPowerSendersForTest() { _writer?.flushSync(); }
