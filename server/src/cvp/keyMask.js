/**
 * cvp/keyMask.js — CVP 응답의 MAC 가림(비관리자 판본 · v3.65 사용자 2026-12-02 "그 세 곳도 MAC 가려줘").
 *
 * 장비 키 = serial || 시스템 MAC || 이름(cvp/parse.js) — 시리얼 없는 장비(vEOS 등)는 **키가 시스템 MAC** 이다. 키는 장비 목록 · 상세 · 장애 · 이벤트 · 포트 사용량 ·
 *   토폴로지 · 위치 찾기 … CVP 응답 거의 전부에 실리므로 화면마다 따로 가리지 않고 **CVP 라우트 공통 처리 한 곳**(routes/api/cvpKeyMask.js)과 CVP 밖에서 키가 나가는
 *   곳(호스트 업링크 · VM 위치 · 전력 합 · 베어메탈 포트 대조)이 이 판정 하나를 쓴다.
 *
 * ⚠ 구조(반증 3차 뒤 다시 설계): 처음에는 '본 적 있는 MAC 키 색인' 으로 그 키만 가렸는데, 회차마다 색인이 새 빈틈을 만들었다 — 색인 밖 키(지워진 장비 · 이벤트에만 나오는 ID ·
 *   토큰 되돌림 R1) → 기록 표(상한 없음 S2 · 저장 0.7초 S1) → 상한 · 밀어내기(T2 · T3) · 표 이관(T1). 그래서 **색인 없이 모양으로 가린다**:
 *   비관리자 CVP 응답의 MAC 모양 글자는 전부 가린다 — v3.47 LLDP · v3.64 위치 찾기 · ⑭ 경로 추적 · 포트 MAC 가림과 같은 등급(비관리자는 MAC 을 보지 않는다).
 *   - 키 칸(KEY_PROPS) 값에 MAC 이 들어 있으면 → 값 통째로 불투명 토큰(maskedIdToken — 같은 글자 → 같은 토큰). 토큰 → 원래 키는 되돌림 표(메모리 · 상한)에 남겨 요청이 되돌린다.
 *   - 서버 내부 합성 키('agent\0cvpId\0key' — '\0' 로만 · 요청의 '\0' 은 공통 처리가 지운다)에서 MAC 이 든 마디 → 토큰. '/' · '|' 가 든 글자는 MAC 만 가림(반증 5차 V1)
 *   - 그 밖의 MAC → '(MAC 가림)'(MAC_HIDDEN — LLDP 가림과 같은 글자). MAC 찾기는 가림 전용(MAC_MASK_TOKEN — 다른 글자와 붙은 MAC 도 · 반증 4차 U1)
 *   - 키가 가려진 객체의 이름 칸(hostname · name · deviceName · devName)이 비었거나 그 키와 같은 MAC → '(이름 없는 장비)'(이름이 키에서 왔다)
 *   - 장비가 스스로 정한 MAC 모양 이름(키와 다름)도 비관리자에게는 '(MAC 가림)'(v3.64 NL1 의 '그대로 둠' 을 바꿨다 — MAC 모양 글자를 남기면 그것이 어느 장비의 MAC 인지
 *     판정할 수 없다. 관리자 화면은 그대로).
 *   요청 쪽(requestKeyValue): 키 칸의 토큰 → 되돌림 표의 원래 키(모르면 그대로 — 없는 장비) · MAC 이 든 원문 → 모르는 토큰(원문으로 '이 MAC 이 장비 키인가' 를 맞춰 보지 못하게).
 */
import { MAC_MASK_TOKEN, looksMacMask, hasMac, isMacString, macHex, MAC_HIDDEN } from '../util/macShape.js';
import { maskedIdToken, MASK_TOKEN_PREFIX, isWholeAddress } from '../auth/addressMask.js';
import { createYielder } from '../util/timeSlice.js';

export const NAMELESS = '(이름 없는 장비)';
export { MAC_HIDDEN };
export const KEY_PROPS = new Set(['key', 'deviceKey', 'device_key', 'devKey', 'dev_key']);
const NAME_PROPS = ['hostname', 'name', 'deviceName', 'devName'];
/**
 * 장비 이름 칸 중 '이름이 곧 주소' 를 가리는 칸(v3.88 점검 B4-4 — 비관리자에게 관리 주소(mgmtIp)는 가리면서 주소로 이름 붙인 스위치의 hostname 은 원문이었다.
 *   흐름 화면이 같은 장비를 '(주소 가림)' 으로 보여도 장비 목록이 원문을 줘 키로 바로 이어졌다). 'name' 은 넓은 칸이라(서버 · 포트 묶음 등) 넣지 않는다 — 장비 이름 칸만.
 *   판정은 auth/addressMask.js isWholeAddress 하나(글자 전체가 주소일 때만). 점검 B5-1: 토폴로지 링크 끝 이름(aName · bName) · 베어메탈 포트 대조의 장비 이름(device)도 같은 스위치 이름이다.
 *   VM · ESXi 이름(경로 추적 앞 구간 · 위치 찾기 서버)은 인벤토리 화면에서 모든 조회 계정이 보는 값이라 여기서 가리지 않는다(통신 경로 점검은 응답 전체의 주소 글자를 따로 가린다).
 */
const ADDR_NAME_PROPS = new Set(['hostname', 'deviceName', 'devName', 'device', 'aName', 'bName']);
export const ADDR_HIDDEN = '(주소 가림)';

/* 토큰 → 원래 키 되돌림 표(프로세스 메모리 · 상한 — 넘치면 오래된 것부터. 재시작 뒤 옛 토큰은 '없는 장비' — 토큰 자체가 프로세스마다 다르다). */
const TOKEN_CAP = 100_000;
const _tokens = new Map();
function tokenOf(k) {
  const t = maskedIdToken(k);
  if (!_tokens.has(t)) {
    _tokens.set(t, k);
    if (_tokens.size > TOKEN_CAP) _tokens.delete(_tokens.keys().next().value);
  }
  return t;
}
export function _resetKeyMaskForTest() { _tokens.clear(); }

/** 모르는 토큰 — 비관리자가 키 칸에 MAC 모양 **원문**을 넣으면 이것으로 바꿔 '없는 장비' 와 똑같이 답하게 한다. */
export const UNKNOWN_KEY_TOKEN = `${MASK_TOKEN_PREFIX}unknown`;
/** 토큰이면 원래 키(모르면 그대로 — 라우트가 '없는 장비' 로 답한다). */
export function resolveKeyToken(v) {
  if (typeof v !== 'string' || !v.startsWith(MASK_TOKEN_PREFIX)) return v;
  return _tokens.get(v) ?? v;
}
/** 비관리자 요청의 키 칸 값 하나 — 토큰은 원래 키로, MAC 이 든 원문은 UNKNOWN_KEY_TOKEN 으로, 그 밖은 그대로. */
export function requestKeyValue(v) {
  if (typeof v !== 'string') return v;
  if (v.startsWith(MASK_TOKEN_PREFIX)) return resolveKeyToken(v);
  return hasMac(v) ? UNKNOWN_KEY_TOKEN : v;
}

// 서버 내부 식별자 모양 — devKey 'agent\0cvpId\0key'(+ '\0port'): 마디 3~4개 · 엣지 이름 · CVP id 글자 · MAC 은 셋째 마디(장비 키)에만.
//   반증 6차 X3: 장비가 보낸 글자(LLDP 이름 등)에 '\0' 이 섞이면 서버 식별자로 오인해 토큰이 될 수 있었다 — 모양이 아니면 데이터와 무관하게 MAC 만 가린다.
const ID_SEG = /^[A-Za-z0-9._-]{0,64}$/;
function serverIdTokens(s) {
  const p = s.split('\u0000');
  if (p.length < 3 || p.length > 4 || !ID_SEG.test(p[0]) || !p[1] || !ID_SEG.test(p[1]) || /\s/.test(s)) return null;
  if (hasMac(p[0]) || hasMac(p[1]) || (p.length === 4 && hasMac(p[3]))) return null;   // MAC 은 장비 키 마디에만
  if (hasMac(p[2])) p[2] = tokenOf(p[2]);
  return p.join('\u0000');
}
const replaceMacs = (s) => s.replace(MAC_MASK_TOKEN, (m) => (looksMacMask(m) ? MAC_HIDDEN : m));
/**
 * 글자 하나 가리기. prop = 그 글자가 담긴 칸 이름. MAC 찾기는 가림 전용(util/macShape.js MAC_MASK_TOKEN — 반증 4차 U1: 다른 글자와 붙은 MAC 도) ·
 *   길이 상한 없음(반증 4차 U2 — 예전 2만 자 뒤는 원문이었다 · 정규식은 선형).
 *   - 키 칸: MAC 이 들어 있으면 **값 통째로** 토큰(이름으로 대신한 키 'vEOS-001c…' 도 상세가 열린다)
 *   - 공백 없는 합성 식별자(\0 · | · / 로 나뉨): MAC 이 든 마디만 토큰(React key · 비교가 유지된다)
 *   - 그 밖: MAC 부분만 '(MAC 가림)'
 */
export function maskKeyString(s, prop) {
  if (typeof s === 'string' && ADDR_NAME_PROPS.has(prop) && isWholeAddress(s)) return ADDR_HIDDEN;   // 이름이 곧 주소인 장비 이름(점검 B4-4)
  if (typeof s !== 'string' || !hasMac(s)) return s;   // MAC 이 없는 글자(대부분)는 한 번 훑고 그대로
  if (KEY_PROPS.has(prop)) return tokenOf(s);
  // 합성 키 마디 토큰은 **'\0' 로 이은 서버 내부 식별자에만**(devKey 'agent\0cvpId\0key' — 토폴로지 노드 · 링크가 이것으로 잇는다). 반증 5차 V1(재현):
  //   '/' · '|' 까지 합성 식별자로 보면 사용자가 넣은 'x/<MAC>' 이 입력 되돌림(경로 추적 끝 이름)에서 장비 키와 같은 토큰이 되어 '이 MAC 이 장비 키인가' 를 맞춰 볼 수 있었다.
  //   요청의 '\0' 은 공통 처리가 지우므로(routes/api/cvpKeyMask.js) 응답의 '\0' 글자는 서버가 만든 것이다. '/' · '|' 가 든 글자는 데이터와 무관하게 MAC 만 가린다.
  if (s.includes('\u0000')) { const t = serverIdTokens(s); if (t != null) return t; }
  return replaceMacs(s);
}
// 깊이 상한 — 응답 덩어리는 이보다 얕다. 넘는 부분은 싣지 않는다(반증 4차 U3: 예전 60 에서 원문 · 5차 V3: 글자로 풀어 가리면 수 칸이 깨져 통째로 null).
const MAX_DEPTH = 1000;
const TOO_DEEP = '(깊이 초과 — 싣지 않음)';

const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
/** 객체 하나 — 키 이름(12글자 이상이면 장비 키일 수 있다)과 값. child(x, k) 는 값 가리기. 바뀐 것이 없으면 같은 객체(copy-on-write — 3만 행 실측 재구성만 49ms). */
function walkObject(v, child) {
  let out = null; let hiddenKey = null;
  for (const k in v) {
    if (!own(v, k)) continue;
    const nk = k.length >= 12 ? maskKeyString(k, 'key') : k;   // 객체 키 이름도(장비 키로 묶은 맵)
    const x = child(v[k], k);
    if (KEY_PROPS.has(k) && x !== v[k] && typeof v[k] === 'string') hiddenKey = v[k];
    if (nk !== k || x !== v[k]) {
      if (!out) { out = {}; for (const k2 in v) { if (!own(v, k2)) continue; if (k2 === k) break; out[k2] = v[k2]; } }
      out[nk] = x;
    } else if (out) out[k] = x;
  }
  // 키가 가려진 객체의 이름 칸 — 비었거나 그 키와 같은 MAC 이면 이름이 키에서 왔다(화면은 '이름 || 키' 로 보여 주므로 비워 두면 토큰 글자가 보인다)
  if (hiddenKey != null) {
    const hk = macHex(hiddenKey);   // 키 전체가 MAC 일 때만 값 — 이름으로 대신한 키('vEOS-001c…')는 이름 칸이 'vEOS-(MAC 가림)' 으로 남는다(이름 정보를 지우지 않는다)
    for (const n of NAME_PROPS) {
      if (!own(v, n)) continue;
      const orig = v[n];
      if (orig === '' || orig == null || (hk != null && typeof orig === 'string' && macHex(orig) === hk)) { if (!out) out = { ...v }; out[n] = NAMELESS; }
    }
  }
  return out || v;
}

function makeWalker(skipTop) {
  const walk = (v, prop, depth) => {
    if (typeof v === 'string') return maskKeyString(v, prop);
    if (!v || typeof v !== 'object') return v;
    if (depth > MAX_DEPTH) return TOO_DEEP;
    if (depth === 1 && skipTop && skipTop.has(prop)) return v;   // 입력 되돌림(위치 찾기 query) — 사용자가 넣은 글자는 그대로(가리면 그것이 단서)
    if (Array.isArray(v)) {
      let out = null;
      for (let i = 0; i < v.length; i++) {
        const x = walk(v[i], prop, depth + 1);
        if (x !== v[i]) { if (!out) out = v.slice(); out[i] = x; }
      }
      return out || v;
    }
    return walkObject(v, (x, k) => walk(x, k, depth + 1));
  };
  return walk;
}

/** 응답 본문 가리기(새 객체 — 원본은 바꾸지 않는다 · 깊이 MAX_DEPTH 넘는 부분은 싣지 않음). skipTop: 맨 위 칸 중 사용자가 넣은 글자를 되돌려 싣는 칸. */
export function maskDeviceKeys(body, { skipTop = null } = {}) {
  return makeWalker(skipTop)(body, '', 0);
}

/**
 * 큰 응답용(CVP 라우트 공통 처리) — 같은 판정 · 같은 결과인데 큰 배열(BIG 개 초과)을 돌 때 **시간 기준으로 양보**한다(createYielder — 루트 CLAUDE.md
 *   '요청 경로의 큰 집계는 조각 + 시간 기준 양보'). 3만 행 · 9MB 실측: 동기 68ms → 최대 정지 약 20ms. 작은 덩어리는 동기 walk 그대로.
 */
const BIG = 256;
export async function maskDeviceKeysAsync(body, { skipTop = null, yielder = createYielder(10) } = {}) {
  const sync = makeWalker(skipTop);
  const walkA = async (v, prop, depth) => {
    if (!v || typeof v !== 'object' || depth > MAX_DEPTH) return sync(v, prop, depth);
    if (depth === 1 && skipTop && skipTop.has(prop)) return v;
    if (Array.isArray(v)) {
      if (v.length <= BIG) return sync(v, prop, depth);
      let out = null;
      for (let i = 0; i < v.length; i++) {
        if ((i & 63) === 0) await yielder();
        const e = v[i];
        const x = e && typeof e === 'object' ? await walkA(e, prop, depth + 1) : sync(e, prop, depth + 1);
        if (x !== e) { if (!out) out = v.slice(); out[i] = x; }
      }
      return out || v;
    }
    let nested = false;
    for (const k in v) { if (own(v, k) && v[k] && typeof v[k] === 'object') { nested = true; break; } }
    if (!nested) return sync(v, prop, depth);
    const done = new Map();
    for (const k in v) { if (own(v, k) && v[k] && typeof v[k] === 'object') done.set(k, await walkA(v[k], k, depth + 1)); }
    return walkObject(v, (x, k) => (done.has(k) ? done.get(k) : sync(x, k, depth + 1)));
  };
  return walkA(body, '', 0);
}

/** 토큰 모양인가(화면 · 라우트가 '이 키는 가렸다' 를 알 때). */
export const isKeyToken = (v) => typeof v === 'string' && v.startsWith(MASK_TOKEN_PREFIX);
export { isMacString };
