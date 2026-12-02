/**
 * cvp/keyMask.js — CVP 장비 키 가림(비관리자 판본 · v3.65 사용자 2026-12-02 "그 세 곳도 MAC 가려줘").
 *
 * 장비 키 = serial || 시스템 MAC || 이름(cvp/parse.js) — 시리얼 없는 장비(vEOS 등)는 **키가 시스템 MAC** 이다. 키는 장비 목록 · 상세 · 장애 · 이벤트 · 포트 사용량 ·
 *   토폴로지 · 위치 찾기 … CVP 응답 거의 전부에 실리므로 화면마다 따로 가리지 않고 **CVP 라우트 공통 처리 한 곳**(routes/api.js 의 /tools/cvp 미들웨어)에서 가린다:
 *  - 응답: 글자 값이 MAC 모양 장비 키와 같으면 키 칸(key · deviceKey · device_key · devKey)은 불투명 토큰(maskedIdToken — 같은 키는 같은 토큰), 그 밖의 칸은 '(이름 없는 장비)'.
 *    'agent\0cvpId\0key' · 'cvpId/key' · 'cvpId|key' 꼴 합성 키는 키 마디만 토큰으로 · 글 안에 섞인 그 MAC 은 '(이름 없는 장비)' 로. 객체 키 이름도 같다.
 *  - 요청: key 값이 토큰이면 원래 키로 되돌린다(화면이 목록에서 받은 토큰으로 장비 상세 · 포트 구성도 · 계열을 연다).
 * MAC 모양 판정은 util/macShape.js 하나 · 이름이 MAC 모양이어도 키와 다르면(장비가 정한 이름) 가리지 않는다(v3.64 nameFromMacKey 와 같은 규칙).
 * 장비 키가 MAC 인 장비가 없으면(대부분의 운영 — 실장비는 시리얼이 있다) 응답을 훑지 않는다.
 */
import * as cdb from './db.js';
import { isMacString, macHex, MAC_TOKEN, looksMac } from '../util/macShape.js';
import { maskedIdToken, MASK_TOKEN_PREFIX } from '../auth/addressMask.js';
import { createYielder } from '../util/timeSlice.js';

export const NAMELESS = '(이름 없는 장비)';
export const KEY_PROPS = new Set(['key', 'deviceKey', 'device_key', 'devKey', 'dev_key']);
const TTL_MS = 30_000;
let _idx = null; let _at = 0; let _loading = null; let _loadingGen = -1;

/** MAC 모양 키 색인(순수) — rows = [{ key }] → { byHex: Map(12자리 → { key, token }), byToken: Map(token → key), size }. */
export function buildKeyIndex(rows = []) {
  const byHex = new Map(); const byToken = new Map();
  for (const r of rows) {
    const k = typeof r?.key === 'string' ? r.key : '';
    const h = macHex(k);
    if (!h) continue;
    const token = maskedIdToken(k);
    if (!byHex.has(h)) byHex.set(h, { key: k, token });
    byToken.set(token, k);
  }
  return { byHex, byToken, size: byHex.size };
}
/** 색인(30초 기억 · MAC 키 쓰기/장비 지움 세대가 바뀌면 바로 다시 · 진행 중 읽기 공유). DB 를 못 열면 빈 색인(그 DB 의 장비 응답도 없다 — 가릴 것이 없다). */
export async function macKeyIndex({ now = Date.now() } = {}) {
  const gen = cdb.macKeyGen();
  if (_idx && _idx.gen === gen && now - _at < TTL_MS) return _idx;
  // 진행 중 읽기는 **같은 세대에서 시작한 것만** 함께 쓴다(그 뒤에 생긴 MAC 키 장비를 빠뜨린 색인을 받지 않게)
  if (_loading && _loadingGen === gen) return _loading;
  const p = _names().then((r) => {
    const idx = { ...buildKeyIndex(r.rows || []), gen };
    if (!_idx || gen >= _idx.gen) { _idx = idx; _at = Date.now(); }
    return idx;
  }).finally(() => { if (_loading === p) _loading = null; });
  _loading = p; _loadingGen = gen;
  return p;
}
/** 색인이 지금 DB 세대와 맞는가(응답을 보내는 순간 다시 본다 — 미들웨어 뒤 라우트가 읽는 사이 새 MAC 키 장비가 쓰였으면 다시 만든다). */
export const keyIndexFresh = (idx) => !!idx && idx.gen === cdb.macKeyGen();
export function _resetKeyMaskForTest() { _idx = null; _at = 0; _loading = null; _loadingGen = -1; _names = () => cdb.deviceKeyNames(); }
let _names = () => cdb.deviceKeyNames();
/** 테스트 전용 — 색인 원천을 바꾼다(진행 중 읽기와 세대가 엇갈리는 경합을 결정적으로 만들려고). */
export function _setKeyNamesForTest(fn) { _names = typeof fn === 'function' ? fn : () => cdb.deviceKeyNames(); }

/** 요청의 key 값 — 토큰이면 원래 키(모르면 그대로 — 라우트가 '없는 장비' 로 답한다). */
export function resolveKeyToken(v, idx) {
  if (typeof v !== 'string' || !v.startsWith(MASK_TOKEN_PREFIX) || !idx?.byToken) return v;
  return idx.byToken.get(v) ?? v;
}
/** 모르는 토큰 — 비관리자가 MAC 키 **원문**을 넣으면 이것으로 바꿔 '없는 장비' 와 똑같이 답하게 한다(원문 MAC 이 장비 키인지 맞춰 보는 통로를 닫는다). */
export const UNKNOWN_KEY_TOKEN = `${MASK_TOKEN_PREFIX}unknown`;
/** 비관리자 요청의 키 칸 값 하나 — 토큰은 원래 키로, 알려진 MAC 키 원문은 UNKNOWN_KEY_TOKEN 으로, 그 밖은 그대로. */
export function requestKeyValue(v, idx) {
  if (typeof v !== 'string' || !idx?.size) return v;
  if (v.startsWith(MASK_TOKEN_PREFIX)) return resolveKeyToken(v, idx);
  return idx.byHex.has(macHex(v) || '') ? UNKNOWN_KEY_TOKEN : v;
}

/** 글자 하나 가리기(순수). prop = 그 글자가 담긴 칸 이름(키 칸이면 토큰 · 그 밖은 이름 없음). */
export function maskKeyString(s, prop, idx) {
  if (typeof s !== 'string' || s.length < 12 || !idx?.size) return s;   // MAC 은 12글자 이상 — 짧은 글자(대부분의 칸)는 정규식을 돌리지 않는다
  // 한 번 훑기(성능 — 3만 행 응답 실측: 칸마다 정확 일치 · 마디 나누기 · 본문 찾기를 따로 돌리면 124ms): MAC 모양 조각을 찾아
  //   ① 글자 전체 = 그 키 → 키 칸은 토큰 · 그 밖은 '(이름 없는 장비)'
  //   ② 합성 키 마디(앞뒤가 \0 · | · / · 글자 끝) → 토큰(같은 키 → 같은 토큰이라 React key · 비교가 유지된다)
  //   ③ 글 안 → '(이름 없는 장비)'
  const head = s.length > 20_000 ? s.slice(0, 20_000) : s;
  const out = head.replace(MAC_TOKEN, (m, off) => {
    if (!looksMac(m)) return m;
    const e = idx.byHex.get(macHex(m) || '');
    if (!e) return m;
    if (off === 0 && m.length === head.length) return KEY_PROPS.has(prop) ? e.token : NAMELESS;
    const before = off === 0 ? '' : head[off - 1]; const after = head[off + m.length] ?? '';
    const sepOk = (c) => c === '' || c === '\u0000' || c === '|' || c === '/';
    return sepOk(before) && sepOk(after) ? e.token : NAMELESS;
  });
  return head === s ? out : out + s.slice(20_000);
}

/**
 * 응답 본문 가리기(순수 · 새 객체 — 원본은 바꾸지 않는다). 깊이 상한 60 · 순환 참조 없음(JSON 응답).
 * skipTop: 맨 위 칸 중 **사용자가 넣은 글자를 되돌려 싣는 칸**(위치 찾기 query) — 가리면 '넣은 MAC 이 이름 없는 장비의 키다' 가 드러난다(가림이 단서가 된다).
 * 키 칸이 토큰이 된 객체에서 이름 칸이 그 키와 같거나 비었으면 '(이름 없는 장비)'(이름이 키에서 왔다 — 장비가 정한 이름은 그대로).
 */
function makeWalker(idx, skipTop) {
  // 바뀐 곳만 복사한다(copy-on-write — 3만 행 실측: 전부 다시 만들면 재구성만 49ms). 바뀐 것이 없으면 같은 참조를 돌려준다.
  const walk = (v, prop, depth) => {
    if (typeof v === 'string') return maskKeyString(v, prop, idx);
    if (!v || typeof v !== 'object' || depth > 60) return v;
    if (depth === 1 && skipTop && skipTop.has(prop)) return v;   // 입력 되돌림(위치 찾기 query) — 위 머리말
    if (Array.isArray(v)) {
      let out = null;
      for (let i = 0; i < v.length; i++) {
        const x = walk(v[i], prop, depth + 1);
        if (x !== v[i]) { if (!out) out = v.slice(); out[i] = x; }
      }
      return out || v;
    }
    return walkObject(v, idx, (x, k) => walk(x, k, depth + 1));
  };
  return walk;
}
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
/** 객체 하나 — 키 이름(12글자 이상이면 장비 키일 수 있다)과 값. child(x, k) 는 값 가리기(동기). 바뀐 것이 없으면 같은 객체. */
function walkObject(v, idx, child) {
  let out = null; let keyHidden = false;
  for (const k in v) {
    if (!own(v, k)) continue;
    const nk = k.length >= 12 ? maskKeyString(k, 'key', idx) : k;   // 객체 키 이름도(장비 키로 묶은 맵)
    const x = child(v[k], k);
    if (KEY_PROPS.has(k) && x !== v[k] && typeof x === 'string' && x.startsWith(MASK_TOKEN_PREFIX)) keyHidden = true;
    if (nk !== k || x !== v[k]) {
      if (!out) { out = {}; for (const k2 in v) { if (!own(v, k2)) continue; if (k2 === k) break; out[k2] = v[k2]; } }
      out[nk] = x;
    } else if (out) out[k] = x;
  }
  // 키가 가려진 객체의 **빈** 이름 칸 — 화면은 '이름 || 키' 로 보여 주므로 비워 두면 토큰 글자가 보인다(이름 없는 장비의 이름은 키에서 왔다)
  if (keyHidden && out) for (const n of NAME_PROPS) if (own(out, n) && (out[n] === '' || out[n] == null)) out[n] = NAMELESS;
  return out || v;
}
const NAME_PROPS = ['hostname', 'name', 'deviceName', 'devName'];

export function maskDeviceKeys(body, idx, { skipTop = null } = {}) {
  if (!idx?.size) return body;
  return makeWalker(idx, skipTop)(body, '', 0);
}

/**
 * 큰 응답용(CVP 라우트 공통 처리) — 같은 판정 · 같은 결과인데 큰 배열(BIG 개 초과)을 돌 때 **시간 기준으로 양보**한다(createYielder — 루트 CLAUDE.md
 *   '요청 경로의 큰 집계는 조각 + 시간 기준 양보'). 3만 행 · 9MB 실측 68ms 를 한 번에 붙잡지 않게. 작은 덩어리는 동기 walk 그대로.
 */
const BIG = 256;
export async function maskDeviceKeysAsync(body, idx, { skipTop = null, yielder = createYielder(10) } = {}) {
  if (!idx?.size) return body;
  const sync = makeWalker(idx, skipTop);
  const walkA = async (v, prop, depth) => {
    if (!v || typeof v !== 'object' || depth > 60) return sync(v, prop, depth);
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
    // 객체: 자식 배열 · 객체가 있으면 그 자식만 비동기로(그 안의 큰 배열에서 양보) — 없으면(글자 · 수만) 통째로 동기
    let nested = false;
    for (const k in v) { if (own(v, k) && v[k] && typeof v[k] === 'object') { nested = true; break; } }
    if (!nested) return sync(v, prop, depth);
    const done = new Map();
    for (const k in v) { if (own(v, k) && v[k] && typeof v[k] === 'object') done.set(k, await walkA(v[k], k, depth + 1)); }
    return walkObject(v, idx, (x, k) => (done.has(k) ? done.get(k) : sync(x, k, depth + 1)));
  };
  return walkA(body, '', 0);
}

/** 위치 찾기 등이 화면에 '이 키는 가렸다'(장비 상세를 열 수 없음)를 알려 줄 때 — 토큰 모양인가. */
export const isKeyToken = (v) => typeof v === 'string' && v.startsWith(MASK_TOKEN_PREFIX);
export { isMacString };
