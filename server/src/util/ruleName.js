/**
 * 규칙(이름 · 자동 규칙)이 보는 베어메탈 이름 — **가린 뒤 이름**(판정 코어 하나).
 *   · 이름 속 서비스 태그(TAG_MASK_MIN 자 이상)는 NUL 로 걷어 낸다(규칙 값에는 제어 문자가 들어갈 수 없다 — 걷어 낸 자리를 건너 맞지 않는다)
 *   · 관리 주소처럼 보이는 이름(nameIsAddr)은 '' — 어떤 규칙에도 걸리지 않는다
 * 쓰는 곳: 물리서버 폴더 자동 규칙(`bmfolders/build.js ruleFor` — v2.987) · 서비스 인벤토리 이름 규칙(`servicemap/resolve.js` 베어메탈 — v2.989).
 * 이유: 원문 이름으로 맞추면 쓰기 계정이 규칙 값을 바꿔 가며 소속 변화로 가린 태그 · 주소를 맞혀 볼 수 있다(물리서버 폴더 1차 반증 5 · servicemap 4차 반증 4 — 재현 204회).
 * 판정은 판본(관리자 · 범위 계정)마다 바꾸지 않는다 — 모든 계정에 같은 '가린 뒤 이름'. 정규식 없이 선형(외부 입력).
 * ⚠ 화면 가림(`svcInventory.js stripTag` · `maskName`)과 **같은 소문자화(lowSameLen) · 같은 임계(TAG_MASK_MIN)** 를 쓴다(v2.989 반증 B 5 — 'Σ' 같은 글자에서
 *   화면은 가리는데 규칙은 원문으로 맞았고, 2~3자 태그는 화면이 가리지 않는데 규칙만 걷어 내 막는 것 없이 기능만 잃었다).
 */
import { codesText, withHead } from './sameLenText.js';

export const TAG_MASK_MIN = 4;
/** 글자마다 소문자로 — 길이가 바뀌는 글자('İ' → 'i̇')는 그대로 둔다(색인 보존 · 문맥 소문자화 'Σ' → 'ς' 없음). */
// ASCII 만이면 글자마다 소문자와 같다(ASCII 글자의 소문자는 길이가 바뀌지 않는다) — 글자마다 이어 붙이는 문자열 사슬을 만들지 않는다
//   (2026-12-01 랙 10회차 P10-1: 바늘 하나가 1~1.4KB 사슬로 남아 색인 · 집합의 메모리를 키웠다).
const ASCII_ONLY = /^[\x00-\x7f]*$/;
// 글자 하나의 소문자(같은 길이일 때만) — BMP 는 처음 본 단위만 계산해 표에 둔다(56회차 R56L-3: 글자마다 `for…of` 문자열 + `toLowerCase` 가 255자 한글 한 번에 약 13µs —
//   표로 약 0.6µs). 보조 평면은 대소문자가 있는 글자가 모두 평면 1(U+10000~1FFFF)이라 그 평면만 표(처음 쓸 때 만든다) · 그 위는 그때 계산.
//   'İ'(U+0130 → 'i̇' 두 단위)처럼 길이가 바뀌는 글자는 그대로 둔다 · 글자 하나만 보므로 문맥 소문자화('Σ' → 'ς')가 없다 — 고치기 전과 같은 결과(시험이 전 BMP · 평면 1 · 무작위로 대조).
const LOW = new Int32Array(0x10000).fill(-1);
function lowUnit(c) {
  let v = LOW[c];
  if (v < 0) { const l = String.fromCharCode(c).toLowerCase(); v = l.length === 1 ? l.charCodeAt(0) : c; LOW[c] = v; }
  return v;
}
let LOW1 = null;
function lowAstralCalc(cp) { const ch = String.fromCodePoint(cp); const l = ch.toLowerCase(); return l !== ch && l.length === 2 ? l.codePointAt(0) : cp; }
function lowAstral(cp) {
  if (cp >= 0x20000) return lowAstralCalc(cp);
  if (!LOW1) LOW1 = new Int32Array(0x10000).fill(-1);
  let v = LOW1[cp - 0x10000];
  if (v < 0) { v = lowAstralCalc(cp); LOW1[cp - 0x10000] = v; }
  return v;
}
// 위치 i 의 같은 길이 소문자 — 바뀌지 않으면 -1 · 바뀌지 않은 서로게이트 짝이면 -2(두 단위 건너뜀) · 짝이 바뀌면 코드 포인트(0x10000 이상).
//   외톨이 서로게이트는 그대로(고치기 전 `for…of` 와 같다).
function lowAt(str, i, n) {
  const c = str.charCodeAt(i);
  if (c < 0x41) return -1;
  if (c >= 0xd800 && c <= 0xdfff) {
    if (c > 0xdbff || i + 1 >= n) return -1;
    const d = str.charCodeAt(i + 1);
    if (d < 0xdc00 || d > 0xdfff) return -1;
    const cp = ((c - 0xd800) << 10) + (d - 0xdc00) + 0x10000; const lc = lowAstral(cp);
    return lc === cp ? -2 : lc;
  }
  const v = lowUnit(c);
  return v === c ? -1 : v;
}
// 글자 하나의 소문자가 다를 수 있는 자리 — ASCII 대문자 · 0xC0 이상에서 한자 · 한글 음절 · 낮은 서로게이트 · 사용자 영역을 뺀 것(높은 서로게이트는 보조 평면 대문자의 앞 —
//   시험 rackR56fix1221 이 전 BMP · 평면 1 로 대조). 첫 후보까지는 정규식으로 건너뛴다(`rack/layout.js FOLD_FROM` 과 같은 까닭 — 56회차).
const LOW_FROM = /[A-Z\u00c0-\u33ff\u4dc0-\u4dff\ua000-\uabff\ud800-\udbff\uf900-\uffff]/;
export function lowSameLen(s) {
  const str = String(s ?? '');
  if (ASCII_ONLY.test(str)) return str.toLowerCase();
  // 비 ASCII 도 이어 붙이지 않는다(55회차 R55L-1 — `o += …` 의 사슬이 가림 세대 색인에 남아 255자 한글 6만 대 힙 3.2GB) · 55회차의 조각 잇기는 바뀌는 글자가
  //   번갈아 나오면 사슬 판보다 느렸다(56회차 R56L-3) — `util/sameLenText.js` 꼴(처음 바뀐 자리까지 만들지 않음 · 꼬리는 미리 만든 배열에 칸 번호로 · 머리는 잘라 붙임).
  let i = str.search(LOW_FROM);
  if (i < 0) return str;
  const n = str.length;
  for (; i < n; i += 1) { const v = lowAt(str, i, n); if (v >= 0) break; if (v === -2) i += 1; }
  return i >= n ? str : lowBuild(str, i);
}
function lowBuild(str, i) {
  const n = str.length; const codes = new Array(n - i);
  for (let j = i; j < n; j += 1) {
    const v = lowAt(str, j, n); const k = j - i;
    if (v === -1) codes[k] = str.charCodeAt(j);
    else if (v === -2) { codes[k] = str.charCodeAt(j); codes[k + 1] = str.charCodeAt(j + 1); j += 1; }
    else if (v < 0x10000) codes[k] = v;
    else { const x = v - 0x10000; codes[k] = 0xd800 + (x >> 10); codes[k + 1] = 0xdc00 + (x & 0x3ff); j += 1; }
  }
  return withHead(str, i, codesText(codes));
}
export function ruleNameOf(m) {
  if (!m || m.nameIsAddr) return '';
  const n = lowSameLen(String(m.name ?? '').trim().slice(0, 256));
  const tg = lowSameLen(String(m.serviceTag ?? '').trim());
  if (tg.length < TAG_MASK_MIN) return n;
  let out = ''; let i = 0;
  for (let j = n.indexOf(tg); j >= 0; j = n.indexOf(tg, i)) { out += `${n.slice(i, j)}\u0000`; i = j + tg.length; }
  return out + n.slice(i);
}
