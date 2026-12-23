/**
 * visibleText.js(웹) — 사람이 읽을 글(사유 · 메모)에 **보이는 글자**가 있는가 · 제어 문자가 섞였는가(v3.12x · VM 성격 지정 디버깅 1회차).
 *   '필수' 칸을 trim 만으로 보면 0폭 문자(U+200B) · 결합 문자만 · 한글 채움 문자(U+3164) · 점자 빈칸(U+2800) · NUL 로 된 사유가 통과해
 *   화면 · 감사 기록에 빈칸으로 남았다(재현 — 200 ok).
 * ⚠ 서버 `server/src/util/visibleText.js` 와 **글자 그대로 같은 규칙**이어야 한다(번들 경계) — 시험이 같은 입력으로 대조한다.
 */
// 보이지 않거나 혼자서는 글자가 아닌 것: 서식(Cf — 0폭 · 방향 제어 · BOM) · 제어(Cc) · 결합 표시(M) · 공백 · 채움 문자(한글 채움 · 점자 빈칸 · 반폭 채움)
const INVISIBLE = /[\p{Cf}\p{Cc}\p{M}\p{Z}\s\u115F\u1160\u3164\uFFA0\u2800]/gu;
const SEEN = /[\p{L}\p{N}\p{P}\p{S}]/u;
// 사람이 적는 한 줄 글에 들어올 까닭이 없는 제어 문자(Cc — NUL · ESC · 줄바꿈 포함). 탭도 막는다(감사 한 줄 · CSV 한 칸).
//   글자 방향 제어(U+061C · U+200E · U+200F · U+202A–202E · U+2066–2069)도 막는다 — 닫히지 않은 RLO 한 글자가 감사 화면 그 줄의 뒷부분(건수 · 사유)을
//   뒤집어 보였다(디버깅 2회차 · 저장소 선례 bmusage/snapshot/reason.js v2.923 · docs/rules/security-api.md '양방향 제어').
const BIDI = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu;
const CONTROL = /[\p{Cc}\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/u;

/** 보이는 글자(문자 · 숫자 · 문장 부호 · 기호)가 하나 이상 있는가. 글자가 아니면 false. */
export function hasVisibleText(s) {
  if (typeof s !== 'string' || !s) return false;
  return SEEN.test(s.replace(INVISIBLE, ''));
}
/** 제어 문자(Cc) · 글자 방향 제어 문자가 섞였는가. 글자가 아니면 false. */
export function hasControlChar(s) { return typeof s === 'string' && CONTROL.test(s); }
/** 글자 방향 제어 문자를 지운다(손으로 고친 파일 · 수집한 이름을 감사 한 줄 · 화면에 넣기 전에). 글자가 아니면 그대로. */
export function stripBidi(s) { return typeof s === 'string' ? s.replace(BIDI, '') : s; }
/** 제어 문자(줄바꿈 · 탭 · NUL · ESC) 묶음 — 한 줄 글에서는 빈칸 하나다. */
const CONTROL_RUN = /\p{Cc}+/gu;
/**
 * 글 칸 하나를 **한 줄 글**로 정리한다(손으로 고친 파일 · 수집한 이름 · 붙여 넣은 입력) — 글자 방향 제어 문자는 지우고, 그 밖의 제어 문자는 빈칸으로, 앞뒤 빈칸을 떼고,
 *   보이는 글자가 없으면 ''. 유한한 수는 글자로 읽는다(손으로 적은 사번 · 티켓 번호). 그 밖(배열 · 객체 · 참/거짓 · 없음)은 ''.
 *   두 번 정리해도 같다 — 정리한 글을 다시 읽어 '값이 바뀌었다' 고 하지 않는다(시험이 고정한다).
 */
export function cleanLine(v) {
  const s = typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : '';
  const out = s.replace(BIDI, '').replace(CONTROL_RUN, ' ').trim();
  return hasVisibleText(out) ? out : '';
}
/**
 * 입력칸에 **적는 동안의** 글 — 글자 방향 제어 문자는 지우고 그 밖의 제어 문자 묶음(엑셀 · 문서에서 붙여 넣은 탭)은 빈칸 하나로. 앞뒤 빈칸은 떼지 않는다(떼면 낱말 사이 빈칸을 적을 수 없다).
 *   디버깅 3회차: 붙여 넣은 사유에 탭 하나가 섞이면 보이는 글자가 있는데도 저장이 잠기고, 보이지 않는 글자라 무엇을 지워야 하는지 알 수 없었다. 서버는 저장할 때 cleanLine — cleanLine(typedLine(x)) = cleanLine(x).
 */
export function typedLine(v) { return typeof v === 'string' ? v.replace(BIDI, '').replace(CONTROL_RUN, ' ') : ''; }
