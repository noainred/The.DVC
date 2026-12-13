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
/** 노드 표기 — '*' = 모든 노드 · '' = 중앙(직접 받는 법인) · 그 밖 = 엣지 이름(글자 모양 · 128자). 아니면 null. */
export const ALL_NODES = '*';
export function cleanNode(v) {
  if (v === undefined || v === null || v === ALL_NODES) return ALL_NODES;
  if (v === '') return '';
  const s = String(v).trim();
  return s && s.length <= 128 && /^[A-Za-z0-9_.:@-]+$/.test(s) ? s : null;
}
/**
 * 송신원 항목 { src, node }(v3.62 점검 반영 — 보안 F7: 목록 하나가 중앙과 모든 엣지에 퍼져, 법인끼리 사설 대역이 겹치면 다른 법인 엣지도 그 대역을 받았다).
 *   글자 하나(옛 모양 · 화면 패치)는 { src, node:'*' } 로 읽는다.
 */
export function cleanSourceEntry(v) {
  if (typeof v === 'string') { const src = cleanSource(v); return src ? { src, node: ALL_NODES } : null; }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const src = cleanSource(v.src); const node = cleanNode(v.node);
  return src && node != null ? { src, node } : null;
}
export const sourceKey = (e) => `${e.node}\u0000${e.src}`;
export function cleanSources(list) {
  const out = []; const seen = new Set();
  for (const x of Array.isArray(list) ? list : []) {
    const c = cleanSourceEntry(x);
    if (!c || seen.has(sourceKey(c))) continue;
    seen.add(sourceKey(c)); out.push(c);
    if (out.length >= SOURCES_MAX) break;
  }
  return out;
}
/** 그 노드가 받을 송신원 글자 목록 — '*' 항목 + 그 노드 항목(엣지 이름은 대소문자 무시). node = '' 중앙 · 엣지 이름. */
export function sourcesForNode(entries, node) {
  const me = String(node ?? '').toLowerCase();
  return [...new Set((Array.isArray(entries) ? entries : []).filter((e) => e && (e.node === ALL_NODES || String(e.node).toLowerCase() === me)).map((e) => e.src))];
}
