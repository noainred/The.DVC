/**
 * cvp/flow/receiverCore.js — ⑪ 흐름 수신 상태 기계(v3.62 · 점검 반영 재설계). 소켓 · 파일 · 설정 파일을 모른다 — 작업 스레드(receiverThread.js)가 쓰고 시험이 직접 쓴다.
 *
 * 흐름: handle(데이터그램) → 허용 송신원 대조 → (송신원 · 노드) 데이터그램 상한 + **처리 시간 예산** → 해석(sflow.js · ipfix.js) → 장비 통계 → 구간 집계(5분 · 1시간).
 * 구간(창) 규약(점검 반영 — 예전에는 끄고 켤 때 같은 구간을 새 창으로 열어 앞부분을 덮었다 · 포트를 못 연 동안에도 '받는 중인데 0' 을 썼다):
 *  - 창은 **받는 중(active — 켜짐 ∧ 이 노드에 CVP 있음 ∧ 소켓 하나 이상 listening)이었던 시간만** coveredMs 로 센다. 멈추면(setActive(false)) 덮은 시간을 쌓고 창은 닫지 않는다.
 *  - 구간이 끝나면 닫는다(tick). 덮은 시간이 0 이고 받은 것도 버린 것도 없으면 **쓰지 않는다**(안 받음 ≠ 0). 일부만 덮었으면 partial + coverMs.
 *  - 같은 구간이 두 번 닫혀도(작업 스레드 재기동 · 시계) 저장소가 합친다(store.writeBucket merge) — 덮어쓰지 않는다.
 *  - 시계가 크게 뒤로 가면(창 시작보다 1분 넘게 앞) 지금 창을 닫고 새로 연다.
 * 상주 구조는 모두 상한 + 축출: 장비 통계 1024(오래 소식 없는 것부터) · 순번 4096(오래된 것부터) · 버린 송신원 64 · 송신원 상한표는 초마다 비움.
 */
import { decodeSflow } from './sflow.js';
import { decodeIpfix, createTemplateCache } from './ipfix.js';
import { createFlowAgg, bucketStart } from './agg.js';
import { ipToNum, numToIp, cidrMatch } from '../../util/ipv4.js';

export const FINE_SEC = 300;
export const HOUR_SEC = 3600;
export const REJECTED_MAX = 64;
export const EXPORTERS_MAX = 1024;
export const SEQ_MAX = 4096;
export const SEQ_GAP_MAX = 1_000_000;   // 이보다 큰 순번 차는 잃은 것이 아니라 장비 재기동 · 다른 흐름으로 본다
export const CLOSE_GRACE_MS = 5_000;
export const CLOCK_BACK_MS = 60_000;
/** 처리 시간 예산(초마다) — 송신원 하나 · 노드 전체(보안 F4: 데이터그램 수 상한만으로는 표본 256개짜리 데이터그램의 해석 비용을 막지 못했다). */
export const SOURCE_MS_PER_SEC = 100;
export const NODE_MS_PER_SEC = 500;

/** 받은 주소 정규형 — IPv4-mapped IPv6(::ffff:a.b.c.d)는 IPv4 로. */
export function normAddr(a) {
  const s = String(a ?? '').toLowerCase();
  const m = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(s);
  if (m) return m[1];
  const n = ipToNum(s);
  return n != null ? numToIp(n) : s.slice(0, 64);
}

/** 허용 판정기(순수). ips = 정규형 주소들 · sources = 설정 더한 송신원(정규형 IPv4 · IPv4/접두 · IPv6 하나). */
export function makeAllow(ips, sources = []) {
  const exact = new Set(ips);
  const cidrs = [];
  for (const s of sources) { if (s.includes('/')) cidrs.push(s); else exact.add(s); }
  return (addr) => {
    if (exact.has(addr)) return true;
    if (!cidrs.length) return false;
    const n = ipToNum(addr);
    if (n == null) return false;
    for (const c of cidrs) if (cidrMatch(n, c) === true) return true;
    return false;
  };
}

/** 초 단위 창 상한(개수). */
export function makeLimiter(perSec) {
  let win = 0; let used = 0;
  return { take(now) { const w = Math.floor(now / 1000); if (w !== win) { win = w; used = 0; } if (used >= perSec) return false; used += 1; return true; }, set(n) { perSec = n; } };
}
/** 초 단위 창 예산(ms). spend 는 쓴 뒤 더한다 — 넘었으면 그 초의 나머지는 거절. */
export function makeBudget(msPerSec) {
  let win = 0; let used = 0;
  return { ok(now) { const w = Math.floor(now / 1000); if (w !== win) { win = w; used = 0; } return used < msPerSec; }, spend(ms) { used += ms; } };
}

/** sFlow 순번 결손(순수) — 직전 → 이번 순번에서 잃은 수 − 이 노드가 상한으로 버린 수. 첫 판 · 되감김 · 큰 차는 0. */
export function seqLost(prev, seq, throttledSince = 0) {
  if (!Number.isInteger(prev) || !Number.isInteger(seq)) return 0;
  const d = seq - prev;
  return d > 1 && d < SEQ_GAP_MAX ? Math.max(0, d - 1 - throttledSince) : 0;
}

/**
 * 상태 기계 하나. onClose(bucket) = 구간 결과(쓰기는 호출부). clock 은 시험용.
 */
export function createReceiverCore({ onClose = () => {}, clock = () => Date.now(), perf = () => performance.now() } = {}) {
  let maxPps = 2000; let defaultRate = null;
  let allow = () => false; let allowCount = 0; let allowAt = null; let devByIp = new Map();
  let active = false;
  const limiter = makeLimiter(maxPps);
  const nodeBudget = makeBudget(NODE_MS_PER_SEC);
  const perSource = new Map(); let perSourceWin = 0;
  const exp = new Map(); const seq = new Map(); const rejected = new Map(); const thrSince = new Map();
  const tpl = createTemplateCache();
  let fine = null; let hour = null; let throttledTotal = 0; let budgetTotal = 0; let lastClose = null;

  const newWindow = (res, now) => { const ts = bucketStart(now, res); return { ts, res, agg: createFlowAgg(), coveredMs: 0, activeSince: active ? ts : null }; };
  const coverOf = (w, upTo) => w.coveredMs + (w.activeSince != null ? Math.max(0, upTo - Math.max(w.activeSince, w.ts)) : 0);
  function close(w, now) {
    if (!w) return;
    const end = w.ts + w.res * 1000;
    const cover = Math.min(w.res * 1000, coverOf(w, Math.min(end, now)));
    const r = w.agg.result();
    lastClose = { at: clock(), res: w.res, ts: w.ts, records: r.records, coverMs: cover };
    if (cover <= 0 && !r.records && !r.throttled) return;   // 받지 않은 구간 — 쓰지 않는다(0 이 아니다)
    const partial = cover < w.res * 1000 - CLOSE_GRACE_MS;
    try { onClose({ res: w.res, ts: w.ts, ...r, partial, coverMs: partial ? cover : null }); } catch { /* 쓰기 실패는 호출부가 센다 */ }
  }
  function ensure(now) {
    if (!fine) { fine = newWindow(FINE_SEC, now); hour = newWindow(HOUR_SEC, now); return; }
    // 시계가 크게 뒤로 — 지금 창을 (덮은 만큼) 닫고 새로
    if (now < fine.ts - CLOCK_BACK_MS) { close(fine, fine.ts + FINE_SEC * 1000); close(hour, hour.ts + HOUR_SEC * 1000); fine = newWindow(FINE_SEC, now); hour = newWindow(HOUR_SEC, now); return; }
    if (now >= fine.ts + FINE_SEC * 1000) { close(fine, now); fine = newWindow(FINE_SEC, now); }
    if (now >= hour.ts + HOUR_SEC * 1000) { close(hour, now); hour = newWindow(HOUR_SEC, now); }
  }
  function expStat(addr, proto, now) {
    const k = `${addr}|${proto}`;
    let e = exp.get(k);
    if (!e) {
      if (exp.size >= EXPORTERS_MAX) {
        let ok = null; let oa = Infinity;
        for (const [kk, v] of exp) if (v.lastAt < oa) { oa = v.lastAt; ok = kk; }
        if (ok != null) exp.delete(ok);
      }
      e = { exporter: addr, proto, firstAt: now, lastAt: now, datagrams: 0, records: 0, seqLost: 0, rateLast: null, unscaled: 0, rateFromSetting: 0, noTemplate: 0, bad: 0, dropped: 0, agentAddr: null };
      exp.set(k, e);
    }
    e.lastAt = now;
    return e;
  }
  function noteRejected(addr, proto, now) {
    const cur = rejected.get(addr);
    if (cur) { cur.n += 1; cur.lastAt = now; cur.proto = proto; return; }
    if (rejected.size >= REJECTED_MAX) {
      let oldK = null; let oldT = Infinity;
      for (const [k, v] of rejected) if (v.lastAt < oldT) { oldT = v.lastAt; oldK = k; }
      if (oldK != null) rejected.delete(oldK);
    }
    rejected.set(addr, { n: 1, lastAt: now, proto });
  }
  const sumDropped = (d) => { let n = 0; for (const v of Object.values(d || {})) n += Number(v) || 0; return n; };
  function addFlows(addr, flows, e) {
    for (const f of flows) {
      let r = f;
      if (!f.scaled && defaultRate) {
        // 설정의 표본 비율로 보정한 값 — 장비 줄에 그 사실을 남긴다(화면이 '설정값으로 보정' 이라 밝힌다)
        r = { ...f, bytes: f.bytes == null ? null : f.bytes * defaultRate, pkts: f.pkts == null ? null : f.pkts * defaultRate, rate: defaultRate, scaled: true, rateFromSetting: true };
        if (e) e.rateFromSetting += 1;
      }
      fine.agg.add(addr, r);
      hour.agg.add(addr, r);
    }
  }
  const throttle = (addr) => { fine.agg.addThrottled(1); hour.agg.addThrottled(1); throttledTotal += 1; thrSince.set(addr, (thrSince.get(addr) || 0) + 1); return { throttled: true }; };

  return {
    configure({ maxPps: m, ipfixDefaultRate } = {}) {
      if (Number.isInteger(m) && m > 0) { maxPps = m; limiter.set(m); perSource.clear(); }
      defaultRate = Number.isInteger(ipfixDefaultRate) && ipfixDefaultRate > 0 ? ipfixDefaultRate : null;
    },
    /** 허용 목록 — devices = [{mgmtIp, cvpId, key, hostname}] · sources = 설정 더한 송신원. */
    setAllow(devices = [], sources = []) {
      const by = new Map();
      for (const d of devices) {
        if (!d?.mgmtIp) continue;
        const ip = normAddr(d.mgmtIp);
        if (!by.has(ip)) by.set(ip, { cvpId: d.cvpId, key: d.key, hostname: d.hostname || '' });
      }
      devByIp = by; allow = makeAllow(by.keys(), sources); allowCount = by.size; allowAt = clock();
    },
    /** 받는 중인가(켜짐 ∧ CVP 있음 ∧ 소켓 listening). 바뀔 때마다 창의 덮은 시간을 쌓는다. */
    setActive(on, now = clock()) {
      ensure(now);
      for (const w of [fine, hour]) {
        if (on && w.activeSince == null) w.activeSince = now;
        else if (!on && w.activeSince != null) { w.coveredMs += Math.max(0, now - Math.max(w.activeSince, w.ts)); w.activeSince = null; }
      }
      active = !!on;
    },
    isActive() { return active; },
    tick(now = clock()) { ensure(now); },
    /** 끝낼 때 — 덮은 만큼 닫는다(같은 구간을 다시 열면 저장소가 합친다). */
    closeAll(now = clock()) { if (!fine) return; this.setActive(false, now); close(fine, now); close(hour, now); fine = null; hour = null; },
    /** 데이터그램 하나(핫 패스). proto = 'sflow' | 'ipfix'(NetFlow v9 포함). */
    handle(proto, msg, address, now = clock()) {
      ensure(now);
      const addr = normAddr(address);
      // 허용 대조가 상한보다 먼저 — 목록 밖 주소의 홍수가 정상 장비 몫을 먹지 않는다(집합 조회 하나라 싸다)
      if (!allow(addr)) { noteRejected(addr, proto, now); return { rejected: true }; }
      const w = Math.floor(now / 1000);
      if (w !== perSourceWin) { perSourceWin = w; perSource.clear(); }
      let lim = perSource.get(addr);
      if (!lim) { lim = { n: makeLimiter(Math.max(200, Math.floor(maxPps / 4))), t: makeBudget(SOURCE_MS_PER_SEC) }; perSource.set(addr, lim); }
      // 송신원 상한 → 노드 상한 → 처리 시간 예산(송신원 · 노드)
      if (!lim.n.take(now) || !limiter.take(now)) return throttle(addr);
      if (!lim.t.ok(now) || !nodeBudget.ok(now)) { budgetTotal += 1; return throttle(addr); }
      const t0 = perf();
      try {
        if (proto === 'sflow') {
          const d = decodeSflow(msg);
          const e = expStat(addr, 'sflow', now);
          if (!d.ok) { e.bad += 1; fine.agg.addBad(1); hour.agg.addBad(1); return { bad: true }; }
          e.datagrams += 1; e.records += d.flows.length; e.dropped += sumDropped(d.dropped);
          if (sumDropped(d.dropped)) { fine.agg.addDropped(sumDropped(d.dropped)); hour.agg.addDropped(sumDropped(d.dropped)); }
          e.agentAddr = d.agent || e.agentAddr;
          const sk = `${addr}|${d.agent}|${d.subAgent}`;
          e.seqLost += seqLost(seq.get(sk), d.seq, thrSince.get(addr) || 0);
          thrSince.delete(addr);
          seq.delete(sk); seq.set(sk, d.seq);
          while (seq.size > SEQ_MAX) seq.delete(seq.keys().next().value);
          const last = d.flows.length ? d.flows[d.flows.length - 1].rate : null;
          if (Number.isInteger(last) && last > 0) e.rateLast = last;
          addFlows(addr, d.flows, e);
          return { ok: true, flows: d.flows.length };
        }
        const d = decodeIpfix(msg, addr, tpl, { now });
        const e = expStat(addr, d.ok && d.version === 9 ? 'nfv9' : 'ipfix', now);
        if (!d.ok) { e.bad += 1; fine.agg.addBad(1); hour.agg.addBad(1); return { bad: true }; }
        e.datagrams += 1; e.records += d.flows.length; e.noTemplate += d.dropped?.noTemplate || 0;
        if (sumDropped(d.dropped)) { fine.agg.addDropped(sumDropped(d.dropped)); hour.agg.addDropped(sumDropped(d.dropped)); }
        e.dropped += sumDropped(d.dropped) - (d.dropped?.noTemplate || 0);
        for (const f of d.flows) { if (!f.scaled) e.unscaled += 1; else if (Number.isInteger(f.rate)) e.rateLast = f.rate; }
        addFlows(addr, d.flows, e);
        return { ok: true, flows: d.flows.length };
      } finally {
        const ms = perf() - t0;
        lim.t.spend(ms); nodeBudget.spend(ms);
      }
    },
    /** 장비 → CVP 장비(송신원 · sFlow agent 주소 순 — agent 주소는 송신원을 통과한 뒤 이름 잇기에만). */
    deviceOf(addr, agentAddr = null) { return devByIp.get(addr) || (agentAddr ? devByIp.get(normAddr(agentAddr)) : null) || null; },
    exporterRows() {
      const out = [];
      for (const e of exp.values()) {
        const d = this.deviceOf(e.exporter, e.agentAddr);
        out.push({ exporter: e.exporter, proto: e.proto, cvpId: d?.cvpId ?? null, key: d?.key ?? null, hostname: d?.hostname || null, firstAt: e.firstAt, lastAt: e.lastAt,
          datagrams: e.datagrams, records: e.records, seqLost: e.seqLost, rateLast: e.rateLast, unscaled: e.unscaled > 0, rateFromSetting: e.rateFromSetting > 0,
          noTemplate: e.noTemplate, bad: e.bad, dropped: e.dropped });
      }
      return out;
    },
    status() {
      const rej = [...rejected.entries()].sort((a, b) => b[1].lastAt - a[1].lastAt).slice(0, 16).map(([addr, v]) => ({ addr, n: v.n, lastAt: v.lastAt, proto: v.proto }));
      return {
        active, allowDevices: allowCount, allowAt, maxPps, throttledTotal, budgetThrottled: budgetTotal, exporters: exp.size, rejectedSources: rejected.size, rejected: rej,
        lastClose, templates: tpl.size(), templateFields: tpl.fields(),
        window: fine ? { fineTs: fine.ts, hourTs: hour.ts, ...fine.agg.size() } : null,
      };
    },
  };
}
