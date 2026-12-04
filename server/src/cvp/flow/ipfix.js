/**
 * cvp/flow/ipfix.js — IPFIX(RFC 7011, 판 10) · NetFlow v9(RFC 3954) 해석(순수에 가깝다 — 상태는 넘겨받은 템플릿 캐시뿐, v3.62 ⑪ 트래픽 흐름).
 *
 * Arista 'flow tracking'(sampled · hardware)은 IPFIX 로 내보낸다. 자료 레코드는 **템플릿이 있어야** 읽을 수 있다 —
 *   템플릿은 내보내는 쪽(exporter IP) · 관찰 도메인(v9 는 source id)마다 따로이고, 주기적으로 다시 온다.
 *  - 템플릿 캐시(createTemplateCache): 상한(오래된 것부터 버림) · 시한(ttl 지난 템플릿은 안 쓴다 — 재기동한 장비가 번호를 다른 뜻으로 다시 쓸 수 있다).
 *  - 템플릿 없는 자료 set 은 dropped.noTemplate(set 수 — 레코드 길이를 모르니 레코드 수는 셀 수 없다). 템플릿이 오면 그다음 메시지부터 읽는다.
 *  - **샘플링 비율**: 레코드 안의 샘플링 IE(34 · 305/306 · 50) → 없으면 옵션 자료로 배운 (exporter, domain) 비율 → 그것도 없으면
 *    **곱하지 않고 scaled:false · rate:null**(1 을 지어내지 않는다 — 화면이 '표본 비율 모름' 으로 밝힌다).
 *    305(samplingPacketInterval)만 있으면 그 값을 '1/N' 으로 본다(추정 — 306 이 함께 오면 (interval+space)/interval).
 *    옵션 자료의 비율은 도메인 하나에 하나로 둔다(샘플러 id 로 가르지 않는다 — Arista 는 트래커마다 도메인을 따로 쓰는 것으로 보인다(추정)).
 *  - 정수 IE 는 축소 인코딩(길이 1~8) — 8바이트가 2^53 넘으면 null. 가변 길이(65535) IE 는 1바이트 길이, 255 면 다음 2바이트.
 *    enterprise 비트 IE 는 enterprise 번호(4바이트)를 읽고 값은 건너뛴다.
 *  - **예외를 밖으로 던지지 않는다**(수신 경로는 외부 입력). 모든 길이를 경계와 대조한다.
 *  - flows 원소는 sFlow(sflow.js)와 같은 모양.
 */
import { ipv4Str, ipv6Str } from './pkt.js';

const TWO32 = 4294967296;

/**
 * 템플릿 캐시. 키 = `${exporter}|${domain}|${templateId}`.
 * v3.62 점검(보안 F1-b · F2) 반영: **송신원마다** 템플릿 수 상한(perExporter)과 전체 필드 수 합 상한(fieldsMax)을 둔다 — 한 송신원이 남의 템플릿을
 *   밀어내거나 큰 템플릿 수천 개로 힙을 수 GB 잡지 못하게. 넘치면 **그 송신원의** 오래된 것부터 버린다. 도메인 철회는 (송신원, 도메인) 색인으로 그 몫만 지운다
 *   (예전에는 철회 레코드마다 캐시 전체를 복사해 훑었다 — 데이터그램 하나 8초).
 * @returns {{ get, set, remove, removeDomain, setSampling, samplingOf, size, fields }}
 */
export function createTemplateCache({ max = 4096, perExporter = 256, fieldsMax = 200_000, ttlMs = 30 * 60_000 } = {}) {
  const t = new Map();
  const byExp = new Map();   // exporter → Set(key)
  const byDom = new Map();   // `${exporter}|${domain}` → Set(key)
  const samp = new Map();
  let fields = 0;
  const fresh = (v, now) => v && now - v.at <= ttlMs;
  const idx = (m, k, key, add) => {
    let set = m.get(k);
    if (add) { if (!set) { set = new Set(); m.set(k, set); } set.add(key); return; }
    if (set) { set.delete(key); if (!set.size) m.delete(k); }
  };
  const del = (k) => {
    const v = t.get(k);
    if (!v) return;
    t.delete(k); fields -= v.fields.length;
    idx(byExp, v.exporter, k, false); idx(byDom, `${v.exporter}|${v.domain}`, k, false);
  };
  const oldestOf = (set) => { let ok = null; let oa = Infinity; for (const k of set) { const v = t.get(k); if (v && v.at < oa) { oa = v.at; ok = k; } } return ok; };
  return {
    get(exporter, domain, id, now = Date.now()) {
      const k = `${exporter}|${domain}|${id}`;
      const v = t.get(k);
      if (!v) return null;
      if (!fresh(v, now)) { del(k); return null; }
      return v;
    },
    set(exporter, domain, id, tpl, now = Date.now()) {
      const k = `${exporter}|${domain}|${id}`;
      del(k);
      const mine = byExp.get(exporter);
      while (mine && mine.size >= perExporter) { const o = oldestOf(mine); if (!o) break; del(o); }
      while (t.size >= max || (fields + tpl.fields.length > fieldsMax && t.size)) {
        // 전체 상한 — 가장 많이 가진 송신원의 오래된 것부터(한 송신원이 남을 밀어내지 못하게)
        let big = null; let bn = -1;
        for (const [e, set] of byExp) if (set.size > bn) { bn = set.size; big = e; }
        const o = big ? oldestOf(byExp.get(big)) : null;
        if (!o) break;
        del(o);
      }
      t.set(k, { ...tpl, at: now, exporter, domain });
      fields += tpl.fields.length;
      idx(byExp, exporter, k, true); idx(byDom, `${exporter}|${domain}`, k, true);
    },
    remove(exporter, domain, id) { del(`${exporter}|${domain}|${id}`); },
    /** 도메인의 템플릿 전부(options = true 면 옵션 템플릿만, false 면 일반만) 철회 — (송신원, 도메인) 색인만 본다. */
    removeDomain(exporter, domain, { options = false } = {}) {
      const set = byDom.get(`${exporter}|${domain}`);
      if (!set) return;
      for (const k of [...set]) { const v = t.get(k); if (v && !!v.options === options) del(k); }
    },
    setSampling(exporter, domain, rate, now = Date.now()) {
      const k = `${exporter}|${domain}`;
      samp.delete(k);
      samp.set(k, { rate, at: now });
      while (samp.size > max) samp.delete(samp.keys().next().value);
    },
    samplingOf(exporter, domain, now = Date.now()) {
      const v = samp.get(`${exporter}|${domain}`);
      if (!v) return null;
      if (!fresh(v, now)) { samp.delete(`${exporter}|${domain}`); return null; }
      return v.rate;
    },
    size() { return t.size; },
    fields() { return fields; },
  };
}

/** 템플릿 하나의 필드 수 상한(보안 F1 — 필드 1만 6천 개 템플릿이 레코드마다 전 필드를 돌아 데이터그램 하나 7초를 썼다). */
export const TEMPLATE_FIELDS_MAX = 256;

/** 부호 없는 정수(길이 1~8 — 축소 인코딩). 2^53 넘거나 길이가 이상하면 null. 경계는 호출자가 확인했다. */
function uint(buf, p, len) {
  if (len >= 1 && len <= 6) return buf.readUIntBE(p, len);
  if (len === 7 || len === 8) {
    const hi = buf.readUIntBE(p, len - 4);
    if (hi > 0x1fffff) return null;
    return hi * TWO32 + buf.readUInt32BE(p + len - 4);
  }
  return null;
}

function newDropped() { return { noTemplate: 0, truncated: 0, recordsCapped: 0, unknownSet: 0, empty: 0, trailing: 0, badTemplate: 0, cumulativeOnly: 0 }; }

/** 템플릿 레코드 필드 목록 읽기(v10 은 enterprise 비트). 끝을 넘으면 null. */
function readFields(buf, p, end, n, v10) {
  if (n > TEMPLATE_FIELDS_MAX) return { bad: true };
  const fields = [];
  for (let i = 0; i < n; i++) {
    if (p + 4 > end) return null;
    let id = (buf[p] << 8) | buf[p + 1];
    const len = (buf[p + 2] << 8) | buf[p + 3];
    p += 4;
    let ent = 0;
    if (v10 && (id & 0x8000)) {
      if (p + 4 > end) return null;
      ent = buf.readUInt32BE(p); p += 4;
      id &= 0x7fff;
    }
    if (len === 0) return { bad: true };   // 길이 0 필드는 규격에 없다(가변 길이는 65535) — 레코드 하나를 0 바이트로 만들어 무한에 가까운 레코드를 만든다
    fields.push({ id, len, ent });
  }
  return { fields, p };
}

function tplMeta(fields, scope) {
  let minLen = 0; let hasVar = false;
  for (const f of fields) { if (f.len === 65535) { hasVar = true; minLen += 1; } else minLen += f.len; }
  return { fields, scope, minLen, hasVar };
}

/**
 * 자료 레코드 하나 읽기. 반환 { vals: Map(id → 값), p } | null(끝을 넘음).
 * 값: 정수 IE 는 수, 주소 IE 는 글자. enterprise IE 는 건너뛴다.
 */
function readRecord(buf, p, end, tpl) {
  const vals = new Map();
  for (const f of tpl.fields) {
    let len = f.len;
    if (len === 65535) {
      if (p + 1 > end) return null;
      len = buf[p]; p += 1;
      if (len === 255) { if (p + 2 > end) return null; len = (buf[p] << 8) | buf[p + 1]; p += 2; }
    }
    if (p + len > end) return null;
    if (f.ent === 0 && !vals.has(f.id)) {
      const id = f.id;
      if (id === 8 || id === 12) { if (len === 4) vals.set(id, ipv4Str(buf, p)); }
      else if (id === 27 || id === 28) { if (len === 16) vals.set(id, ipv6Str(buf, p)); }
      else if (len >= 1 && len <= 8) vals.set(id, uint(buf, p, len));
    }
    p += len;
  }
  return { vals, p };
}

/**
 * 레코드 안 샘플링 IE → 비율(≥1) | null.
 * v3.62 점검(정확성 L6) 반영: RFC 5477 에서 305(samplingPacketInterval)는 '연속으로 뽑는 패킷 수' 다 — 306(samplingPacketSpace)과 함께여야
 *   비율((305+306)/305)이 된다. 305 만 오면 비율을 모른다(예전에는 305 값을 비율로 써 305=1 이면 보정 안 한 값을 보정한 값처럼 섞었다).
 */
function rateOf(vals) {
  const pos = (x) => (typeof x === 'number' && x >= 1 ? x : null);
  const i305 = pos(vals.get(305));
  const s306 = vals.get(306);
  if (i305 != null && typeof s306 === 'number' && s306 >= 0) return (i305 + s306) / i305;
  return pos(vals.get(34)) ?? pos(vals.get(50));
}

/**
 * IPFIX(10) · NetFlow v9 메시지 해석.
 * @param {Buffer} buf
 * @param {string} exporter 보낸 쪽 IP(템플릿 캐시 키 — UDP 출발지)
 * @returns {{ok:true, version:9|10, domain:number, seq:number, exportTime:number, flows:object[], dropped:object} | {ok:false, reason:string}}
 */
export function decodeIpfix(buf, exporter, cache, { now = Date.now(), maxRecords = 2048 } = {}) {
  try {
    if (!Buffer.isBuffer(buf)) return { ok: false, reason: '버퍼가 아님' };
    if (!cache) return { ok: false, reason: '템플릿 캐시가 없음' };
    if (buf.length < 4) return { ok: false, reason: '머리가 짧음' };
    const version = (buf[0] << 8) | buf[1];
    let p; let end; let domain; let seq; let exportTime; let sysUptime = null;
    const dropped = newDropped();
    if (version === 10) {
      if (buf.length < 16) return { ok: false, reason: '머리가 짧음' };
      const len = (buf[2] << 8) | buf[3];
      if (len < 16 || len > buf.length) return { ok: false, reason: `길이 칸(${len})이 받은 바이트(${buf.length})와 맞지 않습니다` };
      if (len < buf.length) dropped.trailing = buf.length - len;
      end = len;
      exportTime = buf.readUInt32BE(4) * 1000;
      seq = buf.readUInt32BE(8);
      domain = buf.readUInt32BE(12);
      p = 16;
    } else if (version === 9) {
      if (buf.length < 20) return { ok: false, reason: '머리가 짧음' };
      end = buf.length;
      sysUptime = buf.readUInt32BE(4);
      exportTime = buf.readUInt32BE(8) * 1000;
      seq = buf.readUInt32BE(12);
      domain = buf.readUInt32BE(16);
      p = 20;
    } else {
      return { ok: false, reason: `판 ${version} — IPFIX(10) · NetFlow v9 만 해석합니다` };
    }
    const v10 = version === 10;
    const TPL = v10 ? 2 : 0; const OPT = v10 ? 3 : 1;
    const flows = []; let seenRecords = 0;
    while (p + 4 <= end) {
      const setId = (buf[p] << 8) | buf[p + 1];
      const setLen = (buf[p + 2] << 8) | buf[p + 3];
      if (setLen < 4) { dropped.truncated += 1; break; }
      const ss = p + 4; const se = p + setLen;
      if (se > end) { dropped.truncated += 1; break; }
      p = se;
      if (setId === TPL) {
        let q = ss;
        while (q + 4 <= se) {
          const id = (buf[q] << 8) | buf[q + 1];
          const n = (buf[q + 2] << 8) | buf[q + 3];
          q += 4;
          if (n === 0) {
            if (!v10) break;                               // v9 는 철회가 없다 — 0 바이트는 채움(padding). 철회로 읽으면 도메인 템플릿을 통째로 지운다
            // 철회(v10) — 같은 번호(2)면 도메인 전부
            if (id === TPL) cache.removeDomain(exporter, domain, { options: false });
            else cache.remove(exporter, domain, id);
            continue;
          }
          const r = readFields(buf, q, se, n, v10);
          if (!r) { dropped.truncated += 1; break; }
          if (r.bad) { dropped.badTemplate += 1; break; }   // 이 set 의 나머지 템플릿은 길이를 믿을 수 없다
          q = r.p;
          if (id >= 256) cache.set(exporter, domain, id, { ...tplMeta(r.fields, 0), options: false }, now);
        }
      } else if (setId === OPT) {
        let q = ss;
        while (q + (v10 ? 4 : 6) <= se) {
          const id = (buf[q] << 8) | buf[q + 1];
          if (v10) {
            const n = (buf[q + 2] << 8) | buf[q + 3];
            q += 4;
            if (n === 0) {
              if (id === OPT) cache.removeDomain(exporter, domain, { options: true });
              else cache.remove(exporter, domain, id);
              continue;
            }
            if (q + 2 > se) { dropped.truncated += 1; break; }
            const scope = (buf[q] << 8) | buf[q + 1];
            q += 2;
            const r = readFields(buf, q, se, n, true);
            if (!r) { dropped.truncated += 1; break; }
            if (r.bad) { dropped.badTemplate += 1; break; }
            q = r.p;
            if (id >= 256) cache.set(exporter, domain, id, { ...tplMeta(r.fields, scope), options: true }, now);
          } else {
            const scopeLen = (buf[q + 2] << 8) | buf[q + 3];
            if (q + 6 > se) { dropped.truncated += 1; break; }
            const optLen = (buf[q + 4] << 8) | buf[q + 5];
            q += 6;
            if (scopeLen % 4 || optLen % 4) { dropped.truncated += 1; break; }
            const r = readFields(buf, q, se, (scopeLen + optLen) / 4, false);
            if (!r) { dropped.truncated += 1; break; }
            if (r.bad) { dropped.badTemplate += 1; break; }
            q = r.p;
            if (id >= 256 && r.fields.length) cache.set(exporter, domain, id, { ...tplMeta(r.fields, scopeLen / 4), options: true }, now);
            if (se - q < 4) break;                         // 남은 것은 채움(padding)
          }
        }
      } else if (setId >= 256) {
        const tpl = cache.get(exporter, domain, setId, now);
        if (!tpl) { dropped.noTemplate += 1; continue; }
        if (tpl.minLen <= 0) { dropped.truncated += 1; continue; }
        let q = ss;
        while (se - q >= tpl.minLen) {
          // 상한은 **읽은 레코드**(빈 · 옵션 레코드 포함)로 센다 — 흐름 수로만 세면 빈 1바이트 레코드 수만 개를 끝까지 돌았다(점검 반영 — 변이 검증에서 찾음)
          if (seenRecords >= maxRecords) { dropped.recordsCapped += 1; break; }
          const r = readRecord(buf, q, se, tpl);
          if (!r) { dropped.truncated += 1; break; }
          seenRecords += 1;
          q = r.p;
          const v = r.vals;
          if (tpl.options) {
            const rate = rateOf(v);
            if (rate != null) cache.setSampling(exporter, domain, rate, now);
            continue;
          }
          const src = v.get(8) ?? v.get(27) ?? null;
          const dst = v.get(12) ?? v.get(28) ?? null;
          // 85 · 86(octet/packetTotalCount)은 흐름 시작부터의 **누적**이라 레코드마다 더하면 내보낸 횟수만큼 부풀린다(점검 정확성 L7 · 반증 F2) —
          //   흐름별 직전 값을 두지 않으므로 이번 몫을 모른다: 양은 null(못 읽음)로 두고 센다.
          let bytes = v.has(1) ? v.get(1) : null;
          let pkts = v.has(2) ? v.get(2) : null;
          if (bytes == null && pkts == null && (v.has(85) || v.has(86))) dropped.cumulativeOnly += 1;
          if (src == null && dst == null && bytes == null && pkts == null) { dropped.empty += 1; continue; }
          const rate = rateOf(v) ?? cache.samplingOf(exporter, domain, now);
          const scaled = rate != null;
          if (scaled) { if (bytes != null) bytes *= rate; if (pkts != null) pkts *= rate; }
          const ipVer = v.has(8) || v.has(12) ? 4 : v.has(27) || v.has(28) ? 6 : null;
          const vlanRaw = v.get(58) ?? v.get(243) ?? null;
          const flow = {
            src, dst, proto: v.get(4) ?? null, sport: v.get(7) ?? null, dport: v.get(11) ?? null,
            vlan: vlanRaw == null ? null : vlanRaw & 0x0fff, ipVer, bytes, pkts,
            input: v.get(10) ?? null, output: v.get(14) ?? null, rate: scaled ? rate : null, scaled,
          };
          let start = null; let fin = null;
          if (v10) {
            start = v.get(152) ?? (v.get(150) != null ? v.get(150) * 1000 : null);
            fin = v.get(153) ?? (v.get(151) != null ? v.get(151) * 1000 : null);
          } else if (sysUptime != null) {
            // v9 FIRST/LAST_SWITCHED = 장비 가동 ms — 보낸 시각에서 거꾸로 센다
            if (typeof v.get(22) === 'number') start = exportTime - (sysUptime - v.get(22));
            if (typeof v.get(21) === 'number') fin = exportTime - (sysUptime - v.get(21));
          }
          if (start != null) flow.start = start;
          if (fin != null) flow.end = fin;
          flows.push(flow);
        }
      } else {
        dropped.unknownSet += 1;
      }
    }
    return { ok: true, version, domain, seq, exportTime, flows, dropped };
  } catch (e) {
    return { ok: false, reason: `해석 실패: ${e?.message || e}` };
  }
}
