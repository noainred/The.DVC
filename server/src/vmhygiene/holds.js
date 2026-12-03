/**
 * vmhygiene/holds.js — 스냅샷 보류(기한 있는 예외 · v3.28.0 · 설계 docs/design/snapshots §8 ⑥ 기본값 ‘넣는다(관리자만)’).
 * CONFIG_DIR/vm-snapshot-holds.json — 사람이 정하는 설정(비밀 없음).
 *
 *   · 보류 = VM 하나(vCenter id + VM id)의 스냅샷 정책 판정을 **기한까지** 뺀다. 예외 목록(vm-hygiene.json exceptions — 이름 · 메모 글자, 기한 없음)과 달리
 *     반드시 기한이 있다(루트 CLAUDE.md ‘보류에는 반드시 시한’) — 1 ~ HOLD_DAYS_MAX 일. 지난 보류는 판정에서 빠지고(지금 시각으로 판정) 목록에서도 정리된다.
 *   · 판정은 vmhygiene/analyze.js hygieneFindings 하나가 한다 — loadVmHygieneSettings 가 이 목록을 **열거되지 않는 속성 holds**(Map)로 붙인다.
 *     그래서 설정 저장(saveVmHygieneSettings — 열거되는 키만 펼친다) · 설정 응답 · rev 에는 섞이지 않고, 카드 · VM 구성 점검 · 알림 · 스냅샷 화면이 같은 판정을 본다.
 *   · 못 읽은 파일(read-error)은 **보류 없음이 아니다** — 이전에 읽은 목록을 그대로 쓰고(없으면 빈 목록 + unreadable) 저장은 거절한다(읽지 못한 값 위에 덮지 않는다).
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { atomicWriteFileSync } from '../util/atomicWrite.js';
import { makeJsonFileReader } from '../util/jsonFileRead.js';
import { numOrNull } from '../util/numOrNull.js';

export const HOLDS_FILE_NAME = 'vm-snapshot-holds.json';
const FILE = () => path.join(config.configDir, HOLDS_FILE_NAME);
export const HOLD_DAYS_MAX = 90;
export const HOLDS_MAX = 2000;
const DAY = 86_400_000;
const REASON_MAX = 200;

const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const txt = (s, max) => (typeof s === 'string' ? s.trim().slice(0, max) : '');
export const holdKey = (vcenterId, vmId) => `${vcenterId}\n${vmId}`;

/** 한 항목 정리(순수) — 모르는 키 · 모양이 틀린 항목은 버린다(null). */
export function normHold(raw) {
  if (!isObj(raw)) return null;
  const vcenterId = txt(raw.vcenterId, 200); const vmId = txt(raw.vmId, 200);
  const until = numOrNull(raw.until); const at = numOrNull(raw.at);
  if (!vcenterId || !vmId || until == null || until <= 0) return null;
  return { vcenterId, vmId, vmName: txt(raw.vmName, 200), until: Math.trunc(until), reason: txt(raw.reason, REASON_MAX), by: txt(raw.by, 128) || null, at: at != null ? Math.trunc(at) : null };
}

const _reader = makeJsonFileReader(FILE, { parse: (t) => { const p = JSON.parse(t); if (!isObj(p) || !Array.isArray(p.holds)) throw new Error('holds 배열이 아닙니다'); return p; }, tag: 'snapshot-holds' });
let _last = [];           // 마지막으로 읽은 목록(읽기 오류 동안 이어 쓴다)
let _unreadable = false;
let _onChange = null;
let _gen = 0;
// 재반증 r3770p P1 · P1b · P3: 세대는 **적용한 목록이 바뀔 때마다** 오른다 — 쓰기 API(setHold · releaseHolds)만이 아니라 파일이 밖에서 바뀐 것
//   (못 읽음에서 다른 내용으로 풀림 · 읽히는 동안 손으로 고침 · 손상 · 지움)도. _sig = 마지막으로 적용한 내용(ok 면 원문, 없음 · 손상이면 ''),
//   _stat = 그때 파일의 stat 서명 — 읽히는 동안 세대를 물으면 stat 만 보고(디스크 내용을 읽지 않는다) 다르면 다시 읽는다.
// 재반증 r3770q R3(재현): mtime · 크기 · inode 만이면 같은 inode 에 같은 크기로 고치고 mtime 을 되돌린(또는 시각 눈금 안에서 다시 쓴) 파일을 놓쳤다 —
//   서명에 ctime 을 더하고(사람이 되돌릴 수 없다), **막 바뀐 파일은 서명을 믿지 않는다**(ctime · mtime 이 RACY_MS 안 — 파일 시각 눈금은 커널 · 파일시스템마다
//   1ms ~ 1s 라 그 안의 같은 크기 재쓰기는 서명이 같다 · git 의 ‘racy’ 와 같은 처리). 믿지 않는 동안은 세대를 물을 때마다 다시 읽는다(내용이 같으면 세대 그대로).
let _sig = null;
let _stat = null;
const RACY_MS_DEFAULT = 2_000;
let RACY_MS = RACY_MS_DEFAULT;
// 재반증 r3770r C1(조건 흉내로 확정 · 낮음): 서명은 ‘바뀌었을지 모른다’ 만 본다 — 파일 시각이 이 서버 시계보다 앞서면(NFS 서버 시계가 빠름 등) 막 바뀐 파일 창이 꺼지고,
//   그 상태의 시각 눈금 안 같은 크기 재쓰기는 서명이 같을 수 있다. 그래서 서명이 같아도 마지막으로 내용을 읽은 지 RECHECK_MS(단조 시계 — 벽시계를 되돌려도
//   멈추지 않는다)가 지나면 한 번 다시 읽는다 — 놓쳐도 그 안에 맞는다(내용이 같으면 세대 그대로). 비용은 그 간격에 한 번 읽기.
const RECHECK_MS = 30_000;
const monoNow = () => performance.now();
let _mono = monoNow;
let _readAt = -Infinity;   // 마지막으로 내용을 읽은(못 읽음 제외) 단조 시각 — 쓰기(setHold · releaseHolds)는 쓰기 직전에 loadHolds 로 읽는다
function statSig(now = Date.now()) {
  try {
    const st = fs.statSync(FILE());
    const age = now - Math.max(st.mtimeMs, st.ctimeMs);
    if (age >= 0 && age < RACY_MS) return null;   // 막 바뀜 — 서명으로 판정하지 않는다(다음 물음에 다시 읽는다). 미래 시각(시계 어긋남)은 서명을 믿는다
    return `${st.mtimeMs}:${st.ctimeMs}:${st.size}:${st.ino}`;
  } catch (e) { return e?.code === 'ENOENT' ? 'missing' : 'stat-error'; }
}
/**
 * 보류 세대 — 적용한 목록이 바뀌면 오른다(스냅샷 화면 응답 캐시 열쇠 · 판정 설정 캐시의 보류 Map — vmhygiene/settings.js).
 *   돌려주기 전에 파일이 바뀌었는지 본다: 읽기 오류 동안에는 loadHolds(공용 리더의 재읽기 간격 안이면 디스크를 보지 않는다), 읽히는 동안에는 stat 서명만
 *   (다르면 loadHolds) · 서명이 같아도 RECHECK_MS 마다 한 번 내용(r3770r C1). 재반증 r3770o O1b(재현): 응답 캐시는 열쇠를 **처리 전에** 만든다 — 세대가 파일 상태를 따라오지 않으면 파일을 바로잡은 뒤 첫 스냅샷
 *   목록 요청이 옛 열쇠로 못 읽음 때 판을 받았다. r3770p P1b: 읽히는 동안 밖에서 고친 파일도 같다.
 */
export function holdsGeneration() {
  if (_unreadable || _stat === null) loadHolds();   // 못 읽음 — 리더 간격 안이면 stat 도 하지 않는다(r3770q E1)
  else if (_mono() >= _readAt + RECHECK_MS) loadHolds();   // 서명이 같아도 간격마다 한 번 내용을 본다(r3770r C1) — 더하기로 견준다(재반증 r3770s F1: 빼기는 (p + 30000) - p 가 부동소수로 30000 아래가 되는 p 가 있다)
  else if (statSig() !== _stat) loadHolds();          // 서명이 다르거나 막 바뀐 파일(null — _stat 은 여기서 null 이 아니다)
  return _gen;
}
export function onHoldsChange(fn) { _onChange = typeof fn === 'function' ? fn : null; }
/**
 * 153회차: 마지막 loadHolds 가 읽기 오류였는가 — 설정 캐시(settings.js)가 그때 붙인 목록(기동 직후면 빈 목록)을 굳히지 않게 한다.
 *   풀려서 적용한 내용이 바뀌면 세대(_gen)가 오른다(holdsGeneration — 스냅샷 화면 응답 캐시 · 설정 캐시의 보류 Map 이 옛 판정을 붙잡지 않게).
 */
export function holdsUnreadable() { return _unreadable; }

/**
 * 지금 목록(지난 것은 뺀다) · gen = 이 읽기로 적용한 내용의 세대(재반증 r3770q R2 · R2b — 목록과 세대를 같은 읽기에서 얻는다. 따로 물으면 그 사이 바뀐 파일로
 *   목록은 옛 판 · 세대는 새 판이 되어 설정 캐시가 다음 내용 변경까지 옛 Map 을 들었다).
 */
export function loadHolds(now = Date.now()) {
  // 읽기 **전** 서명 — 읽는 사이 파일이 바뀌면 다음 세대 확인에서 다시 읽는다(놓치지 않는 쪽). 리더가 재읽기 간격 안이면(못 읽음) 디스크를 보지 않으므로 stat 도 하지 않는다(r3770q E1)
  const st = _reader.due() ? statSig() : null;
  const t0 = _mono();   // 읽기 **전** 시각(읽는 사이 바뀐 것은 다음 간격에 — 놓치지 않는 쪽)
  const r = _reader.read();
  if (r.kind === 'read-error') _unreadable = true;   // 직전 목록을 이어 쓴다 — 세대 그대로(판이 바뀐 것이 아니다)
  else {
    if (r.kind === 'ok') _last = r.value.holds.map(normHold).filter(Boolean).slice(0, HOLDS_MAX);
    else { if (r.kind !== 'missing') console.warn('[snapshot-holds] 파일을 읽지 못해 보존하고 빈 목록으로 시작합니다'); _last = []; }
    const sig = r.kind === 'ok' ? r.text : '';
    // 적용한 내용이 바뀌면 세대(손으로 고침 · 손상 · 지움 · 못 읽음에서 다른 내용으로 풀림 — r3770p P1 · P1b · P3). 못 읽는 동안 _last 는 _sig 의 목록 그대로라
    //   같은 내용으로 풀리면 판이 같다(올리지 않는다). 기동 때 못 읽었으면 _sig 가 null 이라 풀릴 때 오른다(r3770o O1b — 그때 _last 는 빈 목록).
    if (sig !== _sig) _gen += 1;
    _unreadable = false; _sig = sig; _stat = st; _readAt = t0;
  }
  return { holds: _last.filter((h) => h.until > now), unreadable: _unreadable, gen: _gen };
}

/** 판정용 Map — 키 holdKey(vcenterId, vmId). */
export function activeHoldMap(now = Date.now()) { return activeHolds(now).map; }
/** 판정용 Map + 그 Map 을 만든 읽기의 세대 · 못 읽음 표지(설정 캐시가 셋을 한 번에 기록한다 — r3770q R2 · R2b). */
export function activeHolds(now = Date.now()) {
  const r = loadHolds(now);
  return { map: new Map(r.holds.map((h) => [holdKey(h.vcenterId, h.vmId), h])), gen: r.gen, unreadable: r.unreadable };
}

/**
 * 보류를 걸거나(days 1~HOLD_DAYS_MAX) 푼다(days 0). 범위 판정은 라우트가 먼저 한다.
 * @returns {{ok:true, hold:object|null} | {ok:false, status:number, reason:string}}
 */
export function setHold({ vcenterId, vmId, vmName = '', days, reason = '' }, user, now = Date.now()) {
  const cur = loadHolds(now);
  if (cur.unreadable) return { ok: false, status: 503, code: 'holdsUnreadable', reason: '보류 목록 파일을 읽지 못해 저장하지 않습니다 — 파일을 확인한 뒤 다시 시도하세요.' };
  const d = numOrNull(days);
  if (d == null || !Number.isInteger(d) || d < 0 || d > HOLD_DAYS_MAX) return { ok: false, status: 400, reason: `보류 일수는 0(풀기) ~ ${HOLD_DAYS_MAX}일 정수입니다.` };
  const key = holdKey(vcenterId, vmId);
  const rest = cur.holds.filter((h) => holdKey(h.vcenterId, h.vmId) !== key);
  let hold = null;
  if (d > 0) {
    if (!txt(reason, REASON_MAX)) return { ok: false, status: 400, reason: '보류 사유를 적어 주세요.' };
    hold = normHold({ vcenterId, vmId, vmName, until: now + d * DAY, reason, by: user, at: now });
    if (!hold) return { ok: false, status: 400, reason: 'VM 을 알 수 없습니다.' };
    if (rest.length >= HOLDS_MAX) return { ok: false, status: 400, reason: `보류는 ${HOLDS_MAX}건까지입니다.` };
    rest.push(hold);
  }
  const text = JSON.stringify({ holds: rest }, null, 2);
  atomicWriteFileSync(FILE(), text);
  _reader.reset(); _last = rest; _gen += 1; _sig = text; _stat = statSig();
  if (_onChange) { try { _onChange(); } catch { /* 캐시 무효화 실패는 다음 읽기에 맡긴다 */ } }
  return { ok: true, hold };
}

/** 지금 목록에 있는 보류(지난 것 제외) — 없으면 null. 라우트가 ‘VM 이 인벤토리에 없어도 풀 수 있는 보류인가’ 를 본다(v3.35.0). */
export function activeHold(vcenterId, vmId, now = Date.now()) {
  const key = holdKey(vcenterId, vmId);
  return loadHolds(now).holds.find((h) => holdKey(h.vcenterId, h.vmId) === key) || null;
}

/**
 * v3.35.0(시안 ⑫ 보류 목록 · 사용자 '시안 권장안대로 구현해줘'): 보류 여러 건을 한 번에 푼다 — 파일은 **한 번만** 쓴다(건마다 전량을 다시 쓰지 않게).
 *   대상 · 범위 판정은 라우트가 먼저 한다(조회 밖 404 → 쓰기 밖 403). 그 사이 기한이 지나 목록에서 빠진 키는 건너뛰고, 실제로 푼 것만 돌려준다.
 *   못 읽은 파일 위에는 쓰지 않는다(setHold 와 같은 503).
 * @param {{vcenterId:string, vmId:string}[]} keys
 * @returns {{ok:true, released:object[]} | {ok:false, status:number, reason:string}}
 */
export function releaseHolds(keys, now = Date.now()) {
  const cur = loadHolds(now);
  if (cur.unreadable) return { ok: false, status: 503, code: 'holdsUnreadable', reason: '보류 목록 파일을 읽지 못해 저장하지 않습니다 — 파일을 확인한 뒤 다시 시도하세요.' };
  const want = new Set((keys || []).map((k) => holdKey(k.vcenterId, k.vmId)));
  const released = cur.holds.filter((h) => want.has(holdKey(h.vcenterId, h.vmId)));
  if (!released.length) return { ok: true, released };
  const rest = cur.holds.filter((h) => !want.has(holdKey(h.vcenterId, h.vmId)));
  const text = JSON.stringify({ holds: rest }, null, 2);
  atomicWriteFileSync(FILE(), text);
  _reader.reset(); _last = rest; _gen += 1; _sig = text; _stat = statSig();
  if (_onChange) { try { _onChange(); } catch { /* 캐시 무효화 실패는 다음 읽기에 맡긴다 */ } }
  return { ok: true, released };
}

export function _resetHoldsForTest() { _reader.reset(); _last = []; _unreadable = false; _sig = null; _stat = null; }   // _readAt 은 두어도 된다 — _stat null 이면 다음 확인이 먼저 읽는다
/** 시험 — 막 바뀐 파일을 믿지 않는 창(ms). 인자 없으면 기본값. */
export function _setHoldsRacyMsForTest(ms = RACY_MS_DEFAULT) { RACY_MS = ms; }
/** 시험 — 다시 읽기 간격의 단조 시계(ms 를 돌려주는 함수). 인자 없으면 performance.now. */
export function _setHoldsClockForTest(fn) { _mono = typeof fn === 'function' ? fn : monoNow; }
export const HOLDS_RECHECK_MS = RECHECK_MS;
