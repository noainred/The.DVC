/**
 * util/visibleText.js — 사람이 읽을 글(사유 · 메모)에 **보이는 글자**가 있는가 · 제어 문자가 섞였는가(v3.12x · VM 성격 지정 디버깅 1회차).
 *   '필수' 칸을 trim 만으로 보면 0폭 문자(U+200B) · 결합 문자만 · 한글 채움 문자(U+3164) · 점자 빈칸(U+2800) · NUL 로 된 사유가 통과해
 *   화면 · 감사 기록에 빈칸으로 남았다(재현 — 200 ok).
 * ⚠ 웹 `web/src/visibleText.js` 와 **글자 그대로 같은 규칙**이어야 한다(웹은 서버 소스를 import 할 수 없다) — 시험이 같은 입력으로 대조한다.
 */
// 보이지 않거나 혼자서는 글자가 아닌 것: 서식(Cf — 0폭 · 방향 제어 · BOM) · 제어(Cc) · 결합 표시(M) · 공백 · 채움 문자(한글 채움 · 점자 빈칸 · 반폭 채움)
const INVISIBLE = /[\p{Cf}\p{Cc}\p{M}\p{Z}\s\u115F\u1160\u3164\uFFA0\u2800]/gu;
const SEEN = /[\p{L}\p{N}\p{P}\p{S}]/u;
// 사람이 적는 한 줄 글에 들어올 까닭이 없는 제어 문자(Cc — NUL · ESC · 줄바꿈 포함). 탭도 막는다(감사 한 줄 · CSV 한 칸).
const CONTROL = /\p{Cc}/u;

/** 보이는 글자(문자 · 숫자 · 문장 부호 · 기호)가 하나 이상 있는가. 글자가 아니면 false. */
export function hasVisibleText(s) {
  if (typeof s !== 'string' || !s) return false;
  return SEEN.test(s.replace(INVISIBLE, ''));
}
/** 제어 문자(Cc)가 섞였는가. 글자가 아니면 false. */
export function hasControlChar(s) { return typeof s === 'string' && CONTROL.test(s); }
