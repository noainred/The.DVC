/**
 * 가림 집계(`routes/api/rack.js` mask-census)의 '구분자를 바꿔 적은 IPv4' 판정 — 지금 가림은 이 꼴을 잡지 않는다(집계의 '폭을 넓히면' 칸에만 쓴다).
 *
 * 50회차 R50L-1(재현 — 49회차 R49L-3 고침의 회귀): 48 · 49회차는 정규식 하나로 찾고(`matchAll`) 값 검사(0~255)를 **뒤에** 했다.
 *   마디 안 숫자 사이 공백을 받게 넓힌 49회차 식은 IP 앞뒤에 공백을 두고 붙은 숫자를 첫 · 끝 마디로 삼켰고('U5 10.20 .30.71' → 마디 510 ·
 *   '10.20 .30.71 4' → 마디 714), 그 찾기가 값 검사에서 떨어지면 `matchAll` 은 같은 자리의 더 짧은 나눔을 다시 보지 않아 글 전체를 세지 않았다
 *   (48회차 판은 셌다 — U 번호 · 노드 번호가 붙는 흔한 꼴). 정규식을 또 덧대지 않고 판정을 다시 짠다:
 *   **시작 자리마다 가능한 마디 나눔을 모두 본다**(있으면 센다). 셈 기준은 시험의 전수 대조(`rackR50fix1220` — 모든 구간을 훑는 느린 판정)와 같다.
 *
 * 셈 기준(54회차부터 — 아래 '54회차 구조 재설계' 주석): 글을 숫자 · 낱말 · 구분자 토큰으로 나눠, 숫자 마디 넷(1~3자리 · 0~255) 사이가 구분자 무더기 + 비 ASCII 낱말 한 글자까지인 창이
 *   '그냥 IPv4'(점 한 글자씩 · 공백 없음)가 아니면 센다 — 글 그대로와 공백을 지운 글 두 눈으로. 또는 옛 갈래 `ALT_IP`(하이픈 · 밑줄 · 공백 · 쉼표로 구분 — 'ip-10-20-30-4' · '10,20,30,4' · 값 검사 없음).
 *   (50~53회차 셈 기준 '마디 사이 구분자 한 글자 + 공백 8칸 · 마디 안 공백 8칸' 은 54회차에 바뀌었다 — 시험 `rackR50fix1220` 의 느린 판정도 새 기준.)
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
/*
 * 54회차 구조 재설계(R54S-1 — S 재현 · 집계를 넣을 때부터 · R54W-1 — W 재현 · 53회차 수정이 만듦): 집계(이 파일 — 글 속)와 미리 채우기(웹 `rackView.js defaultLabelOf` — 이름 통째)가
 *   같은 일을 다른 방식으로 판정해(집계는 '마디 사이 한 글자 + 공백 8칸' · 미리 채우기는 '영문 · 숫자 밖 무더기는 모두 점') 한쪽을 고치면 다른 쪽이 어긋났다 —
 *   집계는 두 칸 띄운 · 점과 공백이 섞인 · 구분자를 겹친 IP('10  20  30  72' · '10.20 30.73' · '10..20.30.76')를 세지 않았고(옛 행의 탭 두 개 꼴 포함),
 *   53회차 미리 채우기는 한글 · 가나 · 키릴 낱말까지 구분자로 접어 '랙 10.20.30.71' · '수원 2센터 3층 15열 4번' 을 비웠다(같은 꼴의 영문 이름은 채움 — 49회차 정책과 어긋남).
 *   판정을 **토큰 하나**로 다시 짠다(웹은 같은 함수의 사본 `quadWholeW` — 시험이 무작위 · 전 BMP 로 대조):
 *  · 글(눈 → 접은 글)을 최대 무더기 토큰으로 — 숫자(ASCII 숫자) · 낱말(\p{L} · \p{N} — 영문자 · 한글 · 한자 · 가나 · 키릴 …) · 구분자(그 밖 — 문장 부호 · 기호 · 공백).
 *  · 마디 사이 = 숫자가 없는 토큰 줄로, 구분자 무더기와 **비 ASCII 낱말 한 글자**(있어도 하나 — 점 닮은 한글 'ㆍ' · 한자 '丶' · '층')로만 된 것.
 *  · 창 = 숫자 마디 넷(마디마다 숫자 1~3개 · 값 0~255) 사이에 마디 사이 셋. 두 눈으로 본다 — 글 그대로(공백도 구분자) · 공백을 지운 글(마디 안 빈칸 '1 0.20.30.40' — 49회차 R49L-3).
 *  · 집계(`spacedQuadLike`): 글 속에 창이 있고 그 창이 '그냥 IPv4'(마디 사이가 모두 점 한 글자 · 원문 구간에 공백 없음 — 지금 가림이 잡는다)가 아니면 센다.
 *  · 미리 채우기(`quadWhole`): 이름 통째가 (구분자) 창 (':' + 포트 숫자 1~5자리) (구분자) 이면 — 앞뒤에 낱말이 있으면 이름이다('rack 10.20.30.71' · '랙 10.20.30.71').
 *   비용: 토큰은 글 길이에 선형 · 창은 숫자 토큰마다 토큰 일곱 개까지(되돌아가지 않는다 — 정규식 반복 없음).
 */
const WORD_RE = /[\p{L}\p{N}]/u;
const T_DIGIT = 0; const T_WORD = 1; const T_SEP = 2;
const kindOf = (t, i) => {
  const c = t.charCodeAt(i);
  if (c >= 48 && c <= 57) return T_DIGIT;
  if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) return T_WORD;
  if (c < 128) return T_SEP;
  return WORD_RE.test(t[i]) ? T_WORD : T_SEP;   // 받는 글은 BMP(눈이 서로게이트 짝을 허용 목록 밖 공백으로 바꾼다)
};
/** 최대 무더기 토큰 — [갈래, 시작, 끝] 을 세 칸씩 펼친 배열. */
function quadTokens(t) {
  const out = [];
  let i = 0;
  while (i < t.length) {
    const k = kindOf(t, i); let j = i + 1;
    while (j < t.length && kindOf(t, j) === k) j += 1;
    out.push(k, i, j); i = j;
  }
  return out;
}
const isAsciiLetter = (c) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
/** 토큰 x 부터 숫자 토큰 앞까지가 마디 사이인가 — { next: 다음 숫자 토큰, plain: 점 한 글자뿐 } 또는 null. */
function gapAt(t, tk, x) {
  const n = tk.length / 3;
  let y = x; let words = 0;
  while (y < n && tk[y * 3] !== T_DIGIT) {
    if (tk[y * 3] === T_WORD) {
      const a = tk[y * 3 + 1];
      if (tk[y * 3 + 2] - a !== 1 || isAsciiLetter(t.charCodeAt(a)) || (words += 1) > 1) return null;
    }
    y += 1;
  }
  if (y === x || y >= n) return null;
  return { next: y, plain: y === x + 1 && tk[x * 3] === T_SEP && tk[x * 3 + 2] - tk[x * 3 + 1] === 1 && t[tk[x * 3 + 1]] === '.' };
}
/** 숫자 토큰 s 에서 시작하는 창 — { last: 넷째 숫자 토큰, plain } 또는 null. */
function quadAt(t, tk, s) {
  let x = s; let plain = true;
  for (let m = 0; m < 4; m += 1) {
    if (x * 3 >= tk.length || tk[x * 3] !== T_DIGIT) return null;
    const a = tk[x * 3 + 1]; const b = tk[x * 3 + 2];
    if (b - a > 3 || Number(t.slice(a, b)) > 255) return null;
    if (m === 3) return { last: x, plain };
    const g = gapAt(t, tk, x + 1);
    if (!g) return null;
    if (!g.plain) plain = false;
    x = g.next;
  }
  return null;
}
/**
 * 집계: 글 속에 띄우거나 점이 아닌 구분자로 적은 IPv4 창이 있는가(받는 글 = 접은 눈 글 · 길이 n 에 선형).
 * 셈 기준은 두 눈(머리말)이지만 집계는 **글 그대로 하나로 같다** — 공백을 지운 눈의 창이 공백을 품으면 글 그대로에서는 그 공백이 마디를 쪼개거나(마디 사이 공백 — 창이 하나 더 생긴다)
 *   마디 사이에 섞여 그 창이 '그냥 IPv4' 가 아니다(54회차 변이 S8 이 살아남아 확인 · 100만 무작위 대조 차이 0 — 시험 `rackR50fix1220` 의 느린 판정은 두 눈 그대로 대조한다).
 */
export function spacedQuadLike(c) {
  const tk = quadTokens(c);
  for (let s = 0; s * 3 < tk.length; s += 1) {
    if (tk[s * 3] !== T_DIGIT) continue;
    const w = quadAt(c, tk, s);
    if (w && !w.plain) return true;
  }
  return false;
}

/** 미리 채우기(웹 `rackView.js quadWholeW` 가 이 함수의 사본 — 시험이 대조): 이름 통째가 (구분자) IPv4 창 (':' 포트) (구분자) 인가. 받는 글 = 접은 눈 글. */
export function quadWhole(c) {
  for (const t of c.indexOf(' ') >= 0 ? [c, c.split(' ').join('')] : [c]) {   // 두 눈 — 글 그대로 · 공백을 지운 글(마디 안 빈칸 '1 0-20-30-40')
    const tk = quadTokens(t); const n = tk.length / 3;
    const s = n && tk[0] === T_SEP ? 1 : 0;
    if (s >= n || tk[s * 3] !== T_DIGIT) continue;
    const w = quadAt(t, tk, s);
    if (!w) continue;
    let e = w.last + 1;
    if (e + 1 < n && tk[e * 3] === T_SEP && tk[e * 3 + 2] - tk[e * 3 + 1] === 1 && t[tk[e * 3 + 1]] === ':'
      && tk[(e + 1) * 3] === T_DIGIT && tk[(e + 1) * 3 + 2] - tk[(e + 1) * 3 + 1] <= 5) e += 2;
    if (e === n || (e === n - 1 && tk[e * 3] === T_SEP)) return true;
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
