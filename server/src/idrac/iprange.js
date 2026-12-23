/**
 * Expand a free-form IP list into individual IPv4 addresses. Supports, one item
 * per line (commas also allowed within a line) with '#' comments:
 *   - single:  10.0.0.5
 *   - range :  10.0.0.1 - 10.0.0.20   (also short form 10.0.0.1-20)
 *   - CIDR  :  10.0.0.0/24            (network & broadcast excluded for <=/30)
 * A safety cap limits the total to avoid accidental huge expansions.
 */

const MAX = 4096;

import { ipToNum, strictIpv4Num } from '../util/ipv4.js';

const ipToInt = ipToNum; // v2.586 — util/ipv4.js 하나

function intToIp(n) {
  return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
}

/**
 * 대역 한 조각(단일 · 범위 · CIDR) → 실제로 스캔할 주소 구간 { a, b, single } 또는 { error }(순수). 펼치기(expandIpList)와
 * 구간 비교(rangeIntervals)가 이 판정 하나를 쓴다 — 스캔하지 않는 조각(문법 오류 · 상한 초과)은 비교에도 들어가지 않는다.
 */
export function tokenInterval(token) {
  if (token.includes('/')) {
    const [base, bitsStr] = token.split('/');
    const baseInt = ipToInt(base);
    const bits = Number(bitsStr);
    if (baseInt == null || !/^\d+$/.test(bitsStr) || bits < 0 || bits > 32) return { error: `잘못된 CIDR: ${token}` };
    const size = 2 ** (32 - bits);
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    const network = (baseInt & mask) >>> 0;
    const hostCount = bits >= 31 ? size : size - 2;
    if (hostCount > MAX) return { error: `CIDR 호스트 수가 너무 많음(>${MAX}): ${token}` };
    return bits >= 31 ? { a: network, b: network + size - 1 } : { a: network + 1, b: network + size - 2 };
  }
  if (token.includes('-')) {
    const [aRaw, bRaw] = token.split('-').map((s) => s.trim());
    const aInt = ipToInt(aRaw);
    let bInt = null;
    if (bRaw && bRaw.includes('.')) bInt = ipToInt(bRaw);
    else if (bRaw && /^\d+$/.test(bRaw) && aInt != null && Number(bRaw) <= 255) {
      bInt = ((aInt & 0xffffff00) | Number(bRaw)) >>> 0; // short form: last octet
    }
    if (aInt == null || bInt == null) return { error: `잘못된 범위: ${token}` };
    if (bInt < aInt) return { error: `범위 끝이 시작보다 작습니다: ${token}` };
    if (bInt - aInt + 1 > MAX) return { error: `범위가 너무 큽니다(>${MAX}): ${token}` };
    return { a: aInt, b: bInt };
  }
  const n = ipToInt(token);
  if (n == null) return { error: `잘못된 IP: ${token}` };
  // v2.611(감사 SEC2611-02): 단건은 원문을 그대로 접속처로 쓰므로 **정규형만** 받는다. '010.0.0.5' 는 이 파서가 10진
  //   (10.0.0.5)으로 읽지만 URL·inet_aton 은 8진(8.0.0.5)으로 접속한다 — 같은 표기가 범위·CIDR(10진 정규화)과 다른 호스트가
  //   되어 Dell/iLO 계정이 엉뚱한 주소로 간다. 8진인지 10진인지 추측하지 않고 거부한다(v2.589 '접속 대상은 비정규 거부' ·
  //   svcmon/genspec.js 와 같은 판단). 범위·CIDR 은 정규형을 만들어 내보내므로 저장된 대역 호환을 위해 그대로 둔다.
  if (strictIpv4Num(token) === false) return { error: `비정규 IP 표기(선행 0 등 — 정규형으로 적으세요): ${token}` };
  return { a: n, b: n, single: true };
}

/** 대역 글 → 조각 목록(줄 · 쉼표로 나누고 '#' 뒤 주석을 뗀다). */
export function ipTokens(text) {
  const out = [];
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    for (const t of rawLine.split('#')[0].split(',')) { const s = t.trim(); if (s) out.push(s); }
  }
  return out;
}

export function expandIpList(text) {
  const out = [];
  const seen = new Set();
  const errors = [];
  const push = (ip) => { if (!seen.has(ip)) { seen.add(ip); out.push(ip); } };
  for (const token of ipTokens(text)) {
    if (out.length >= MAX) break;
    const t = tokenInterval(token);
    if (t.error) { errors.push(t.error); continue; }
    if (t.single) { push(token); continue; }
    for (let n = t.a; n <= t.b; n++) { if (out.length >= MAX) break; push(intToIp(n >>> 0)); }
  }
  return { ips: out, errors, truncated: out.length >= MAX };
}

/** 구간들을 정렬해 겹치거나 이어지는 것을 합친다. */
function mergeIntervals(iv) {
  iv.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const out = [];
  for (const [a, b] of iv) { const last = out[out.length - 1]; if (last && a <= last[1] + 1) { if (b > last[1]) last[1] = b; } else out.push([a, b]); }
  return out;
}
/**
 * 대역 목록 → 한 번 스캔할 때 **실제로 찌르는** 주소의 구간(비교용 — 하나씩 펼치지 않는다). 같은 IP 집합이면 적은 모양이 달라도 iv 가 같다.
 *   합계가 MAX 를 넘으면 스캔(expandIpList)이 앞에서부터 MAX 개만 하므로 그때만 펼쳐 같은 집합을 쓴다(overCap).
 * @returns {{ iv:number[][], n:number, overCap:boolean, bad:number }} bad = 쓰지 못하는 조각 수
 */
export function scanCoverage(ranges) {
  const text = Array.isArray(ranges) ? ranges.join('\n') : ranges;
  const raw = []; let bad = 0;
  for (const token of ipTokens(text)) { const t = tokenInterval(token); if (t.error) bad += 1; else raw.push([t.a, t.b]); }
  let iv = mergeIntervals(raw); let n = intervalCount(iv);
  if (n <= MAX) return { iv, n, overCap: false, bad };
  iv = mergeIntervals(expandIpList(text).ips.map((ip) => { const v = ipToInt(ip); return [v, v]; }));
  n = intervalCount(iv);
  return { iv, n, overCap: true, bad };
}
/** 두 대역 목록이 실제로 스캔하는 IP 집합이 같은가(빈 집합끼리는 같다고 하지 않는다). */
export function sameCoverage(a, b) {
  const x = scanCoverage(a); const y = scanCoverage(b);
  return x.n > 0 && x.n === y.n && intervalOverlap(x.iv, y.iv) === x.n;
}
/** 구간 목록의 주소 수. */
export function intervalCount(iv) { let n = 0; for (const [a, b] of iv) n += b - a + 1; return n; }
/** 두 구간 목록(rangeIntervals 결과)에 함께 있는 주소 수. */
export function intervalOverlap(x, y) {
  let i = 0; let j = 0; let n = 0;
  while (i < x.length && j < y.length) {
    const a = Math.max(x[i][0], y[j][0]); const b = Math.min(x[i][1], y[j][1]);
    if (a <= b) n += b - a + 1;
    if (x[i][1] < y[j][1]) i += 1; else j += 1;
  }
  return n;
}
