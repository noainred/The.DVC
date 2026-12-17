/**
 * util/decNumOrNull.js — **엣지 수신 경계 전용** 수치 판정(2026-12-17 · 베어메탈 사용률 11-20 의심 정리).
 *
 * 왜: `Number('0x10') === 16` · `Number('0b11') === 3` · `Number('0o7') === 7` 이라 공용 `numOrNull` 은 16진 · 2진 · 8진 글자를 수로 바꾼다.
 *   엣지 export 는 수를 JSON 수로 싣는다 — 정상 엣지는 이런 글자를 보내지 않으므로, 받은 글자가 십진 표기가 아니면 '못 읽음'(null)이다.
 *   공용 판정(util/numOrNull.js)은 소비처가 많아 그대로 두고, 엣지 봉투를 정제하는 곳에서만 이 함수로 좁힌다.
 * 규칙: 수 → numOrNull 그대로 · 글자 → 앞뒤 공백을 떼고 64자 이하 · 십진 표기(부호 · 소수점 · 지수)만 → numOrNull · 그 밖 null.
 *   정규식은 앵커가 있고 길이를 먼저 자른다(루트 CLAUDE.md '정규식' 규칙).
 */
import { numOrNull } from './numOrNull.js';

const DEC_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const MAX_LEN = 64;

export function decNumOrNull(v) {
  if (typeof v === 'string') {
    const s = v.trim();
    if (s.length > MAX_LEN || !DEC_RE.test(s)) return null;
    return numOrNull(s);
  }
  return numOrNull(v);
}
