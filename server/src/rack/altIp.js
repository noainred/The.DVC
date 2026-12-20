/**
 * 가림 집계(`routes/api/rack.js` mask-census)의 '구분자를 바꿔 적은 IPv4' 판정 — 지금 가림은 이 꼴을 잡지 않는다(집계의 '폭을 넓히면' 칸에만 쓴다).
 *
 * 50회차 R50L-1(재현 — 49회차 R49L-3 고침의 회귀): 48 · 49회차는 정규식 하나로 찾고(`matchAll`) 값 검사(0~255)를 **뒤에** 했다.
 *   마디 안 숫자 사이 공백을 받게 넓힌 49회차 식은 IP 앞뒤에 공백을 두고 붙은 숫자를 첫 · 끝 마디로 삼켰고('U5 10.20 .30.71' → 마디 510 ·
 *   '10.20 .30.71 4' → 마디 714), 그 찾기가 값 검사에서 떨어지면 `matchAll` 은 같은 자리의 더 짧은 나눔을 다시 보지 않아 글 전체를 세지 않았다
 *   (48회차 판은 셌다 — U 번호 · 노드 번호가 붙는 흔한 꼴). 정규식을 또 덧대지 않고 판정을 다시 짠다:
 *   **시작 자리마다 가능한 마디 나눔을 모두 본다**(있으면 센다). 셈 기준은 시험의 전수 대조(`rackR50fix1220` — 모든 구간을 훑는 느린 판정)와 같다.
 *
 * 셈 기준 — 글 c 의 구간 [i, j) 가 다음을 모두 만족하면 센다:
 *  · 숫자(ASCII)로 시작하고 숫자로 끝난다 · 앞 글자(i-1)와 뒤 글자(j)는 숫자가 아니다
 *  · 구간의 글자는 숫자 · 점 · 점 닮은 글자(`DOT_LIKE`) · ASCII 공백뿐이고 공백 한 무더기는 8칸까지(반복에 상한)
 *  · 공백을 지우고 점 닮은 글자를 점으로 바꾸면 a.b.c.d(마디마다 숫자 1~3개 · 값 0~255)
 *  · 공백이나 점 닮은 글자가 하나라도 있다(숫자와 점만인 IPv4 는 지금 가림이 잡는다 — 그 갈래는 세지 않는다)
 * 또는 옛 갈래 `ALT_IP`(하이픈 · 밑줄 · 공백 · 쉼표로 구분 — 'ip-10-20-30-4' · '10,20,30,4').
 * 판정 앞에서 허용 목록 밖 글자 · 공백 갈래를 ASCII 공백으로 접는다(그 전에 저장된 꼴 — 새 입력은 `layout.js cleanText` 가 공백으로 저장한다 · 51회차 허용 목록).
 *
 * 50회차 R50S-3(S 관찰 → 메인 결정): 점 모양 글자('。' U+3002 · '․' U+2024 · '·' U+00B7 …)로 적은 IPv4 도 지금 가림을 비켜 가는데
 *   문서는 '구분자를 바꾼 IP 는 집계가 센다' 고 적었다 — 아래 목록의 점 닮은 글자를 점으로 본다. 목록은 손으로 고른 것이라 전부가 아니다(통째 판정은 다음 단계).
 *   띄운 자리 · 점 닮은 글자를 넓게 보므로 판 번호 · 날짜 꼴('1.2 3.4.5')도 셀 수 있다 — 집계는 관리자가 보는 표본이다(가림을 바꾸지 않는다).
 */
import { seenText } from './layout.js';   // 정리 · 눈 · 시리얼 키와 같은 눈(51회차 허용 목록 · 52회차 — 결합 문자는 지운다)

export const ALT_IP = /(?<![0-9])(?:\d{1,3}[-_ ,]){3}\d{1,3}(?![0-9])/;
/**
 * 점 닮은 글자(점으로 본다): 가운뎃점 · 한 점 지시선 · 하이픈 점 · 점 연산자 둘 · 한자 마침표 · 가타카나 가운뎃점 · 작은 마침표 · 반각 마침표 · 반각 가운뎃점 · 단어 구분 점 · 올린 점 · 리수 점 · 페르시아 숫자 0(점 모양).
 * 52회차 R52S-1: 시리아 점 둘(U+0701 · U+0702 — 양방향 AL)과 아랍 숫자 0(U+0660 — AN)은 허용 목록에서 뺐다(뒤 숫자를 화면에서 옮긴다) — 이제 공백으로 저장 · 판정한다(띄운 IP 로 센다).
 */
export const DOT_LIKE = Object.freeze(['\u00B7', '\u2024', '\u2027', '\u2219', '\u22C5', '\u3002', '\u30FB', '\uFE52', '\uFF61', '\uFF65', '\u2E31', '\u2E33', '\uA4F8', '\u06F0']);
const DOTS = new Set(['.', ...DOT_LIKE]);
const SPACE_MAX = 8;
const isD = (ch) => ch >= '0' && ch <= '9';
const spaceRun = (c, p) => { let r = p; while (r < c.length && c[r] === ' ' && r - p <= SPACE_MAX) r += 1; return r - p; };   // 상한 + 1 까지만 센다(긴 공백 줄에도 상수)

/** 자리 p 에서 시작하는 마디 k(0~3)로 끝까지 맞출 수 있는가 — alt = 지금까지 공백 · 점 닮은 글자를 지났는가. 갈래는 마디마다 숫자 1~3개(최대 3⁴). */
function quadFrom(c, p, k, alt) {
  let q = p; let v = 0; let seen = alt;
  for (let d = 1; d <= 3; d += 1) {
    if (q >= c.length || !isD(c[q])) return false;
    v = v * 10 + (c.charCodeAt(q) - 48); q += 1;
    if (v > 255) return false;
    if (k === 3) {
      if ((q === c.length || !isD(c[q])) && seen) return true;
    } else {
      const s1 = spaceRun(c, q); const r = q + s1;
      if (s1 <= SPACE_MAX && r < c.length && DOTS.has(c[r])) {
        const s2 = spaceRun(c, r + 1); const t = r + 1 + s2;
        if (s2 <= SPACE_MAX && t < c.length && isD(c[t]) && quadFrom(c, t, k + 1, seen || s1 > 0 || s2 > 0 || c[r] !== '.')) return true;
      }
    }
    if (d === 3) break;
    const s = spaceRun(c, q);   // 마디 안 숫자 사이 공백(49회차 R49L-3 — '10.2 0.30.72')
    if (s > SPACE_MAX || q + s >= c.length || !isD(c[q + s])) return false;
    if (s > 0) seen = true;
    q += s;
  }
  return false;
}

/** 띄우거나 점 닮은 글자로 적은 IPv4 가 글에 있는가(시작 자리마다 모든 나눔 — 길이 n 의 글에 O(n · 81)). */
export function spacedQuadLike(c) {
  for (let i = 0; i < c.length; i += 1) {
    if (isD(c[i]) && (i === 0 || !isD(c[i - 1])) && quadFrom(c, i, 0, false)) return true;
  }
  return false;
}

/**
 * 집계 한 글 — 눈(`layout.js seenText` — 허용 목록 밖 글자 · 공백 갈래는 공백 · 51회차)으로 접고 옛 갈래 또는 위 판정. 점 닮은 글자는 허용 목록 안이라 남는다.
 * 52회차: 허용 목록 표(`UNSHOWN`)만 쓰면 결합 문자를 공백으로 접어 눈(결합 문자는 지운다)과 갈렸다 — 눈 하나로(두 번 보아도 같다 — 라우트가 눈으로 본 글을 넘겨도 같은 결과).
 */
export function altIpLike(c0) {
  const c = seenText(String(c0 ?? ''));
  if (ALT_IP.test(c)) return true;
  return /\d/.test(c) && spacedQuadLike(c);
}
