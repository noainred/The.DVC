/**
 * util/invTime.js — 인벤토리 수집 시각 → epoch ms(못 읽으면 null). **판정 코어 하나** — 엣지 인벤토리 정제(`collector/remoteInventory.js`)와
 * GPU 수 집계(`idrac/gpuCount.js`)가 같은 함수를 쓴다(2026-12-01 랙 10회차 R10U-4: 엄격 · 느슨 두 벌로 갈라져 있었다).
 *  · 수 · 숫자 글자는 `numOrNull`(숫자 글자를 Date.parse 에 넘기면 연도로 읽힌다 — v2.562 규약).
 *  · 그 밖의 글자는 **ISO-8601(RFC 3339 — 대소문자 무시 · 소수 초 자릿수 무관 · 'T' 대신 공백 · 끝에 Z/UTC/GMT 또는 ±hh:mm) · RFC 1123(HTTP 날짜)** 꼴만
 *    `Date.parse` 에 넘긴다 — V8 은 앞뒤 낱말 · 괄호 주석을 건너뛰어 'Jan 2025 (admin pw …, bmc 10.77.66.55)' 도 시각으로 읽었다(9회차 F7 · S9-2 — 그 원문이 보관됐다).
 *  · 64자 넘는 글자는 읽지 않는다.
 */
import { numOrNull } from './numOrNull.js';

const ISO_TIME = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?: ?(?:Z|UTC|GMT)|[+-]\d{2}:?\d{2})?)?$/i;
const RFC1123 = /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{1,2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} (?:GMT|UTC|[+-]\d{4})$/i;
export function invTimeMs(v) {
  if (typeof v === 'boolean') return null;
  const n = numOrNull(v);
  if (n != null) return n;
  if (typeof v !== 'string' || v.length > 64) return null;
  const t = v.trim();
  if (!t || (!ISO_TIME.test(t) && !RFC1123.test(t))) return null;
  const p = Date.parse(t);
  return Number.isFinite(p) ? p : null;
}
