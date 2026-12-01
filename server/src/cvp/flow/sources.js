/**
 * cvp/flow/sources.js — ⑪ 흐름 수신 허용 송신원 항목 정규화(순수 leaf, v3.62 — config 를 싣지 않는다: 예약 복원(backup/stagedRestore)이 config 보다 먼저 돈다).
 * settings.js · restoreRule.js 가 같은 판정을 쓴다(사본 금지).
 */
import { ipToNum, numToIp } from '../../util/ipv4.js';

export const SOURCES_MAX = 64;
/** 더한 송신원 대역의 최소 접두 길이 — /8 보다 넓으면 허용 목록이 뜻을 잃는다(0.0.0.0/0 거절). */
export const SOURCE_PREFIX_MIN = 8;

/** 송신원 항목 하나 — 정규형 IPv4 · IPv4/접두(≥ SOURCE_PREFIX_MIN) · IPv6 주소 하나(소문자). 아니면 null. */
export function cleanSource(v) {
  const s = String(v ?? '').trim().toLowerCase().slice(0, 64);
  if (!s) return null;
  if (s.includes(':')) {
    // IPv6 는 주소 하나만(대역 계산을 두지 않는다 — 장비 관리 주소 하나를 더하는 용도). 글자 모양만 본다.
    return /^[0-9a-f:.]{2,45}$/.test(s) && !s.includes('/') && (s.match(/::/g) || []).length <= 1 ? s : null;
  }
  const [base, bits, extra] = s.split('/');
  if (extra != null) return null;
  const n = ipToNum(base);
  if (n == null || numToIp(n) !== base) return null;
  if (bits == null) return base;
  if (!/^\d{1,2}$/.test(bits)) return null;
  const k = Number(bits);
  if (k < SOURCE_PREFIX_MIN || k > 32) return null;
  const mask = k === 0 ? 0 : (0xffffffff << (32 - k)) >>> 0;
  return `${numToIp((n & mask) >>> 0)}/${k}`;
}
export function cleanSources(list) {
  const out = [];
  for (const x of Array.isArray(list) ? list : []) {
    const c = cleanSource(x);
    if (c && !out.includes(c)) out.push(c);
    if (out.length >= SOURCES_MAX) break;
  }
  return out;
}

