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
 *  · 구간의 글자는 숫자 · 구분자 한 글자(`altSep` — ASCII 숫자 · 영문자 · 공백이 아닌 글자 전부 · 점 포함) · ASCII 공백뿐이고 공백 한 무더기는 8칸까지(반복에 상한)
 *  · 공백을 지우고 구분자를 점으로 바꾸면 a.b.c.d(마디마다 숫자 1~3개 · 값 0~255 · 마디 사이 구분자는 하나)
 *  · 공백이나 점 아닌 구분자가 하나라도 있다(숫자와 점만인 IPv4 는 지금 가림이 잡는다 — 그 갈래는 세지 않는다)
 * 또는 옛 갈래 `ALT_IP`(하이픈 · 밑줄 · 공백 · 쉼표로 구분 — 'ip-10-20-30-4' · '10,20,30,4').
 * 판정 앞에서 허용 목록 밖 글자 · 공백 갈래를 ASCII 공백으로 접는다(그 전에 저장된 꼴 — 새 입력은 `layout.js cleanText` 가 공백으로 저장한다 · 51회차 허용 목록).
 *
 * 50회차 R50S-3(S 관찰 → 메인 결정): 점 모양 글자('。' U+3002 · '․' U+2024 · '·' U+00B7 …)로 적은 IPv4 도 지금 가림을 비켜 가는데
 *   문서는 '구분자를 바꾼 IP 는 집계가 센다' 고 적었다 — 점 닮은 글자를 점으로 보게 손으로 고른 목록(`DOT_LIKE`)을 두었다.
 * 53회차 R53S-2(S 재현 · 메인 재현 — 52회차 블록 통째 허용이 만든 것 + 그 전부터): 그 목록이 52회차에 허용 목록으로 들어온 점 모양 글자(⼂ U+2F02 · ㇔ U+31D4 · ゜ U+309C)와
 *   한글 'ㆍ'(U+318D — 가운뎃점 대용)를 놓쳐 51회차가 세던 띄운 IP 를 세지 않았다 — 손 목록을 세 번째로 넓히지 않고 **규칙**으로: 마디 사이 한 글자가 ASCII 숫자 · 영문자 · 공백이
 *   아니면 구분자다(글자 갈래 · 글꼴과 무관 — 한글 글자 · 한자 '丶' 도 구분자로 본다). 웹 미리 채우기(`rackView.js defaultLabelOf`)도 같은 규칙이다(시험이 전 BMP 로 대조).
 *   띄운 자리 · 구분자를 넓게 보므로 판 번호 · 날짜 꼴('1.2 3.4.5' · '10층20번30호40')도 셀 수 있다 — 집계는 관리자가 보는 표본이다(가림을 바꾸지 않는다).
 */
import { seenText, matchFold } from './layout.js';   // 정리 · 눈 · 시리얼 키와 같은 눈(51회차 허용 목록 · 52회차 — 결합 문자는 지운다) · 판정은 접은 글(53회차)

export const ALT_IP = /(?<![0-9])(?:\d{1,3}[-_ ,]){3}\d{1,3}(?![0-9])/;
/**
 * 마디 사이 구분자 한 글자인가(53회차 R53S-2 — 손 목록 `DOT_LIKE` 를 대신하는 규칙): ASCII 숫자 · 영문자 · 공백이 아닌 글자 하나 — 점 · 점 닮은 글자 · 기호 · 문장 부호 ·
 * 한글 · 한자 · 가나 글자 모두. 받는 글은 눈(`seenText`)을 거친 글이라 BMP 이고 공백은 ASCII 공백뿐이다(서로게이트 · 결합 문자 없음).
 */
export const altSep = (ch) => {
  if (ch === undefined || ch === '') return false;
  const c = ch.charCodeAt(0);
  return !(c === 32 || (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122));
};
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
      if (s1 <= SPACE_MAX && r < c.length && altSep(c[r])) {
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

/** 띄우거나 점이 아닌 구분자로 적은 IPv4 가 글에 있는가(시작 자리마다 모든 나눔 — 길이 n 의 글에 O(n · 81)). */
export function spacedQuadLike(c) {
  for (let i = 0; i < c.length; i += 1) {
    if (isD(c[i]) && (i === 0 || !isD(c[i - 1])) && quadFrom(c, i, 0, false)) return true;
  }
  return false;
}

/**
 * 집계 한 글 — 눈(`layout.js seenText` — 허용 목록 밖 글자 · 공백 갈래는 공백 · 51회차)으로 접고 옛 갈래 또는 위 판정. 허용 목록 안 구분자는 남아 `altSep` 이 본다.
 * 52회차: 허용 목록 표(`UNSHOWN`)만 쓰면 결합 문자를 공백으로 접어 눈(결합 문자는 지운다)과 갈렸다 — 눈 하나로(두 번 보아도 같다 — 라우트가 눈으로 본 글을 넘겨도 같은 결과).
 * 53회차: 눈 글을 **접은 글**(`layout.js matchFold` — 'é' → 'e')로 본다 — 가림 판정과 같은 글 · 악센트 붙은 라틴 글자는 영문자(구분자 아님)라 미리 채우기(`rackView.js` 도 접는다)와
 *   전 BMP 에서 같은 판정이다(어긋나는 것은 전각 마침표 U+FF0E 하나 — 접으면 보통 IPv4 라 지금 가림이 잡고 집계는 세지 않는다 · 시험 rackViewR53fix1220).
 */
export function altIpLike(c0) {
  const c = matchFold(seenText(String(c0 ?? '')));
  if (ALT_IP.test(c)) return true;
  return /\d/.test(c) && spacedQuadLike(c);
}
