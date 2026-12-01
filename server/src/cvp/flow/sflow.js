/**
 * cvp/flow/sflow.js — sFlow v5 데이터그램 해석(순수, v3.62 ⑪ 트래픽 흐름 — sflow.org 'sFlow Version 5' 규격).
 *
 * 엣지 UDP 수신기가 받은 바이트를 그대로 넘긴다(외부 입력 — 위조 · 잘림 · 악의적 길이 필드를 전제로 한다).
 *  - **예외를 밖으로 던지지 않는다**. 모든 길이 필드를 버퍼 경계와 대조하고, 넘으면 그 샘플 · 레코드만 버리며 dropped.truncated 로 센다.
 *    머리부터 깨진 데이터그램만 { ok:false, reason }.
 *  - 상한은 조용히 자르지 않는다 — samplesCapped · recordsCapped 로 센다(수신 점검 화면이 밝힌다).
 *  - 샘플: 1 flow_sample · 3 expanded flow_sample · 2 counters_sample · 4 expanded counters_sample(enterprise 0 만). 모르는 것은 길이만큼 건너뛰고 unknown.
 *  - flow 레코드: 1 raw packet header(header_protocol 1 = Ethernet 만 pkt.parseFrame) · 1001 extended switch(src_vlan · dst_vlan).
 *  - flows 원소는 IPFIX(ipfix.js)와 같은 모양 — 집계가 출처를 가리지 않게.
 *      bytes = frameLen × rate · pkts = rate(표본 하나가 대표하는 패킷 수 — 추정치다). rate 가 0 · 없음이면 그 표본을 버리고 noRate 로 센다
 *      (1 로 지어내면 실제의 수천분의 1 로 보인다).
 *      **패킷을 해석하지 못한 표본도 버리지 않는다**(src/dst null) — 대역폭 합계에는 들어가야 하고(버리면 '상위 N 이 차지하는 몫' 이 부풀어 보인다),
 *      소비처가 '해석 못 함' 한 줄로 묶는다. raw header 레코드가 아예 없으면 frameLen 을 모르므로 bytes 는 null(pkts 는 rate).
 *  - VLAN: extended switch 의 src_vlan 을 먼저 본다(스위치가 판단한 VLAN — 표본 머리에서는 태그가 벗겨져 있을 수 있다). 없으면 머리의 태그.
 *  - input/output 은 ifIndex(형식 0 만). 형식 1(폐기) · 2(여러 포트) · 0x3FFFFFFF(알 수 없음/내부)는 null.
 */
import { parseFrame, ipv4Str, ipv6Str } from './pkt.js';

const IF_UNKNOWN = 0x3fffffff;
const TWO32 = 4294967296;
/** 표본 비율 상한(1/16,777,216) · 프레임 길이 상한(65,535 — 점보 프레임 9216 보다 넉넉히). 넘으면 표본을 버리고 badSample 로 센다. */
export const RATE_MAX = 16_777_216;
export const FRAME_MAX = 65_535;

/** 64비트 부호 없는 정수(2^53 넘으면 null — BigInt 를 쓰지 않는다). 경계는 호출자가 확인했다. */
function u64(buf, p) {
  const hi = buf.readUInt32BE(p);
  if (hi > 0x1fffff) return null;
  return hi * TWO32 + buf.readUInt32BE(p + 4);
}

/** 압축 인터페이스 표기 → ifIndex | null. */
function ifOf(word) {
  const fmt = word >>> 30;
  const v = word & 0x3fffffff;
  if (fmt !== 0 || v === IF_UNKNOWN) return null;
  return v;
}

function newDropped() { return { truncated: 0, samplesCapped: 0, recordsCapped: 0, unknown: 0, noRate: 0, badSample: 0 }; }

/** flow 레코드 목록 해석(rec ~ end). */
function flowRecords(buf, p, end, nrec, maxRecords, dropped) {
  const info = { frame: null, frameLen: null, extVlan: null };
  for (let i = 0; i < nrec; i++) {
    if (p + 8 > end) { dropped.truncated += 1; break; }
    const word = buf.readUInt32BE(p);
    const rlen = buf.readUInt32BE(p + 4);
    const rs = p + 8;
    const re = rs + rlen;
    if (re > end) { dropped.truncated += 1; break; }
    p = re;
    if (i >= maxRecords) { dropped.recordsCapped += 1; continue; }
    const ent = word >>> 12; const fmt = word & 0xfff;
    if (ent !== 0) continue;
    if (fmt === 1) {
      if (rlen < 16) { dropped.truncated += 1; continue; }
      const hproto = buf.readUInt32BE(rs);
      const frameLen = buf.readUInt32BE(rs + 4);
      const hlen = buf.readUInt32BE(rs + 12);
      const hs = rs + 16;
      if (hs + hlen > re) { dropped.truncated += 1; continue; }
      info.frameLen = frameLen;
      if (hproto === 1) info.frame = parseFrame(buf, hs, hlen);
    } else if (fmt === 1001) {
      if (rlen < 16) { dropped.truncated += 1; continue; }
      const v = buf.readUInt32BE(rs);
      info.extVlan = v <= 4095 ? v : null;
    }
  }
  return info;
}

/** generic interface counters(형식 1) 레코드들 → counters 원소. */
function counterRecords(buf, p, end, nrec, maxRecords, dropped, out) {
  for (let i = 0; i < nrec; i++) {
    if (p + 8 > end) { dropped.truncated += 1; break; }
    const word = buf.readUInt32BE(p);
    const rlen = buf.readUInt32BE(p + 4);
    const rs = p + 8;
    const re = rs + rlen;
    if (re > end) { dropped.truncated += 1; break; }
    p = re;
    if (i >= maxRecords) { dropped.recordsCapped += 1; continue; }
    if ((word >>> 12) !== 0 || (word & 0xfff) !== 1) continue;
    if (rlen < 64) { dropped.truncated += 1; continue; }
    out.push({
      ifIndex: buf.readUInt32BE(rs),
      ifSpeed: u64(buf, rs + 8),
      ifOperUp: (buf.readUInt32BE(rs + 20) & 0x2) !== 0,
      inOctets: u64(buf, rs + 24),
      outOctets: u64(buf, rs + 56),
    });
  }
}

/**
 * sFlow v5 데이터그램 해석.
 * @returns {{ok:true, agent:string, subAgent:number, seq:number, uptimeMs:number, flows:object[], counters:object[], dropped:object} | {ok:false, reason:string}}
 */
export function decodeSflow(buf, { maxSamples = 256, maxRecords = 32 } = {}) {
  try {
    if (!Buffer.isBuffer(buf)) return { ok: false, reason: '버퍼가 아님' };
    const end = buf.length;
    if (end < 8) return { ok: false, reason: '머리가 짧음' };
    const version = buf.readUInt32BE(0);
    if (version !== 5) return { ok: false, reason: `sFlow 판 ${version} — 5 만 해석합니다` };
    const at = buf.readUInt32BE(4);
    let p = 8;
    let agent;
    if (at === 1) { if (p + 4 > end) return { ok: false, reason: '머리가 짧음' }; agent = ipv4Str(buf, p); p += 4; }
    else if (at === 2) { if (p + 16 > end) return { ok: false, reason: '머리가 짧음' }; agent = ipv6Str(buf, p); p += 16; }
    else return { ok: false, reason: `agent 주소 형식 ${at} — 1(IPv4) · 2(IPv6) 만` };
    if (p + 16 > end) return { ok: false, reason: '머리가 짧음' };
    const subAgent = buf.readUInt32BE(p);
    const seq = buf.readUInt32BE(p + 4);
    const uptimeMs = buf.readUInt32BE(p + 8);
    const nSamples = buf.readUInt32BE(p + 12);
    p += 16;
    const dropped = newDropped();
    const flows = []; const counters = [];
    for (let i = 0; i < nSamples; i++) {
      if (p + 8 > end) { dropped.truncated += 1; break; }   // 머리가 말한 샘플 수보다 데이터그램이 짧다
      const word = buf.readUInt32BE(p);
      const slen = buf.readUInt32BE(p + 4);
      const ss = p + 8;
      const se = ss + slen;
      if (se > end) { dropped.truncated += 1; break; }       // 이 샘플의 끝을 모른다 — 뒤는 읽을 수 없다
      p = se;
      if (i >= maxSamples) { dropped.samplesCapped += 1; continue; }
      const ent = word >>> 12; const fmt = word & 0xfff;
      if (ent !== 0 || ![1, 2, 3, 4].includes(fmt)) { dropped.unknown += 1; continue; }
      if (fmt === 1 || fmt === 3) {
        const hdr = fmt === 1 ? 32 : 44;
        if (slen < hdr) { dropped.truncated += 1; continue; }
        let rate; let input; let output; let nrec;
        if (fmt === 1) {
          rate = buf.readUInt32BE(ss + 8);
          input = ifOf(buf.readUInt32BE(ss + 20));
          output = ifOf(buf.readUInt32BE(ss + 24));
          nrec = buf.readUInt32BE(ss + 28);
        } else {
          rate = buf.readUInt32BE(ss + 12);
          const inF = buf.readUInt32BE(ss + 24); const inV = buf.readUInt32BE(ss + 28);
          const outF = buf.readUInt32BE(ss + 32); const outV = buf.readUInt32BE(ss + 36);
          input = inF === 0 && inV !== IF_UNKNOWN ? inV : null;
          output = outF === 0 && outV !== IF_UNKNOWN ? outV : null;
          nrec = buf.readUInt32BE(ss + 40);
        }
        if (!rate) { dropped.noRate += 1; continue; }
        // 반증 F3: 표본 비율 · 프레임 길이에 현실 상한 — 넘으면 그 표본을 버리고 센다(1.8e19 바이트 표본 하나가 순위 1위 몫 100% 가 됐다)
        if (rate > RATE_MAX) { dropped.badSample += 1; continue; }
        const info = flowRecords(buf, ss + hdr, se, nrec, maxRecords, dropped);
        if (info.frameLen != null && info.frameLen > FRAME_MAX) { dropped.badSample += 1; continue; }
        const f = info.frame;
        const flow = {
          src: f?.src ?? null, dst: f?.dst ?? null, proto: f?.proto ?? null, sport: f?.sport ?? null, dport: f?.dport ?? null,
          vlan: info.extVlan ?? f?.vlan ?? null, ipVer: f?.ipVer ?? null,
          frameLen: info.frameLen, rate, input, output,
          bytes: info.frameLen != null ? info.frameLen * rate : null, pkts: rate, scaled: true,
        };
        if (f?.vni != null) flow.vni = f.vni;
        flows.push(flow);
      } else {
        const hdr = fmt === 2 ? 12 : 16;
        if (slen < hdr) { dropped.truncated += 1; continue; }
        const nrec = buf.readUInt32BE(ss + hdr - 4);
        counterRecords(buf, ss + hdr, se, nrec, maxRecords, dropped, counters);
      }
    }
    return { ok: true, agent, subAgent, seq, uptimeMs, flows, counters, dropped };
  } catch (e) {
    // 경계 검사를 빠뜨린 곳이 있어도 수신 경로를 죽이지 않는다(시험의 퍼지가 이 줄에 닿지 않아야 정상)
    return { ok: false, reason: `해석 실패: ${e?.message || e}` };
  }
}
