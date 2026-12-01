/**
 * cvp/flow/receiver.js — ⑪ 흐름 수신기(UDP — sFlow v5 · IPFIX · NetFlow v9, v3.62). **포탈의 첫 수신 소켓**이다.
 *
 * 흐름: 소켓 → (초당 상한) → 허용 송신원 대조 → 해석(sflow.js · ipfix.js — 예외를 던지지 않는다) → 장비 통계 → 구간 집계(agg.js 5분 · 1시간).
 *   구간이 끝나면 상위 N 으로 줄여 cvp-flow.db 에 쓴다(worker.js 가 엣지면 중앙으로 보낸다). 원 레코드는 어디에도 쓰지 않는다.
 *
 * 보안 규약(UDP 는 송신원을 위조하기 쉽다 — 응답을 보내지 않으므로 반사 · 증폭은 없지만 자원 소모 · 거짓 자료는 막아야 한다):
 *  - **허용 송신원 = 이 노드 몫 CVP 장비의 관리 IP**(device_latest.mgmt_ip) ∪ 설정의 더한 송신원(소유자 등급 + OTP 로만 더한다).
 *    sFlow 데이터그램 안의 agent 주소는 **보낸 쪽이 스스로 적은 값**이라 허용 판정에 쓰지 않는다(장비 이름 잇기에만 — 송신원을 통과한 뒤).
 *  - 허용 대조를 상한보다 **먼저** 한다(목록 밖 주소의 홍수가 정상 장비 몫을 먹지 않게). 그다음 송신원당 상한(maxPps 의 1/4, 최소 200) →
 *    노드 상한(설정 maxPps). 넘친 데이터그램은 해석하지 않고 센다(구간의 throttled — 화면이 '실제보다 작음' 으로 밝힌다).
 *    허용된 장비 주소를 위조한 홍수는 UDP 로는 가를 수 없다 — 그때도 상한이 CPU 를 지키고 throttled 가 그 사실을 남긴다.
 *  - 버린 송신원(허용 목록 밖)은 최근 64개까지 개수만 기억한다(관리자가 '이 주소에서 오는데 버리는 중' 을 본다 — 내용은 해석하지 않는다).
 *  - 받기 버퍼는 4MB 를 청한다(커널 상한 rmem_max 에 따라 덜 받을 수 있다 — 실패는 무시).
 * 설정이 바뀌면 소켓을 다시 연다(켜짐 · 포트 · 받을 주소). 열지 못하면(포트 사용 중 · 권한) 상태에 사유를 남기고 5분마다 다시 시도한다.
 */
import dgram from 'node:dgram';
import { decodeSflow } from './sflow.js';
import { decodeIpfix, createTemplateCache } from './ipfix.js';
import { createFlowAgg, bucketStart } from './agg.js';
import { loadFlowSettings, onFlowSettingsChange } from './settings.js';
import { ipToNum, numToIp, cidrMatch } from '../../util/ipv4.js';
import { createChangeLogger } from '../../util/logThrottle.js';

export const FINE_SEC = 300;
export const HOUR_SEC = 3600;
export const REJECTED_MAX = 64;
export const EXPORTERS_MAX = 1024;
export const SEQ_GAP_MAX = 1_000_000;   // 이보다 큰 순번 차는 잃은 것이 아니라 장비 재기동 · 다른 흐름으로 본다
export const RETRY_BIND_MS = 5 * 60_000;
export const RECV_BUFFER = 4 * 1024 * 1024;
const CLOSE_GRACE_MS = 5_000;
const warnLog = createChangeLogger({ windowMs: 30 * 60_000, maxKeys: 64 });

/** 받은 주소 정규형 — IPv4-mapped IPv6(::ffff:a.b.c.d)는 IPv4 로. */
export function normAddr(a) {
  const s = String(a ?? '').toLowerCase();
  const m = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(s);
  if (m) return m[1];
  const n = ipToNum(s);
  return n != null ? numToIp(n) : s.slice(0, 64);
}

/**
 * 허용 판정기(순수). ips = Set(정규형 주소) · sources = 설정 더한 송신원(정규형 IPv4 · IPv4/접두 · IPv6 하나).
 * @returns {(addr:string) => boolean}
 */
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

/** 토큰 통(초 단위 창) — 순수 상태 객체. now 는 ms. */
export function makeLimiter(perSec) {
  let win = 0; let used = 0;
  return { take(now) { const w = Math.floor(now / 1000); if (w !== win) { win = w; used = 0; } if (used >= perSec) return false; used += 1; return true; }, set(n) { perSec = n; } };
}

/** sFlow 순번 결손(순수) — 직전 순번과 이번 순번 → 잃은 데이터그램 수. 첫 판 · 되감김(재기동) · 큰 차는 0. */
export function seqLost(prev, seq) {
  if (!Number.isInteger(prev) || !Number.isInteger(seq)) return 0;
  const d = seq - prev;
  return d > 1 && d < SEQ_GAP_MAX ? d - 1 : 0;
}

/* ── 상태 ─────────────────────────────────────────────────────────────────── */

const _sockets = { sflow: null, ipfix: null };   // { sock, port, bind, state, err, since, datagrams }
let _settings = null;
let _allow = () => false;
let _allowCount = 0;
let _devByIp = new Map();          // 정규형 관리 IP → { cvpId, key, hostname }
let _allowAt = null;
let _limiter = makeLimiter(2000);
const _perSource = new Map();      // 주소 → limiter(창이 바뀌면 지운다 — 크기는 허용 송신원 수 안)
let _perSourceWin = 0;
const _exp = new Map();            // `${addr}|${proto}` → 장비 통계
const _seq = new Map();            // `${addr}|${agent}|${subAgent}` → 마지막 순번
const _rejected = new Map();       // 주소 → { n, lastAt, proto }
const _tpl = createTemplateCache();
let _fine = null; let _hour = null;   // { ts, agg, startedAt }
let _onClose = null;               // (bucket) => Promise — worker 가 등록(쓰기)
let _throttledTotal = 0;
let _started = null;
let _retryTimer = null;
let _tickTimer = null;
let _lastClose = null;

function newWindow(res, now) { return { ts: bucketStart(now, res), agg: createFlowAgg(), startedAt: now, res }; }

/** 구간 하나를 닫아 결과를 넘긴다(쓰기는 worker). endAt = 받기를 멈춘 시각(끈 경우) — 없으면 구간 끝. */
function closeWindow(w, { endAt = null } = {}) {
  if (!w) return;
  const end = w.ts + w.res * 1000;
  const startCover = Math.max(w.ts, w.startedAt);
  const stopAt = endAt == null ? end : Math.min(end, endAt);
  const coverMs = Math.max(0, stopAt - startCover);
  const partial = coverMs < w.res * 1000 - CLOSE_GRACE_MS;
  const r = w.agg.result();
  if (!r.records && !r.throttled && !partial) { /* 빈 구간도 쓴다 — '받는 중인데 0' 과 '안 받음' 을 가른다 */ }
  const bucket = { res: w.res, ts: w.ts, ...r, partial, coverMs: partial ? coverMs : null };
  _lastClose = { at: Date.now(), res: w.res, ts: w.ts, records: r.records };
  if (_onClose) Promise.resolve().then(() => _onClose(bucket)).catch((e) => { if (warnLog('close', e.message)) console.warn(`[cvp-flow] 구간 저장 실패: ${e.message}`); });
}

/** 지금 구간으로 돌리기(받을 때 · 1초 틱). */
function rotate(now) {
  if (_fine && now >= _fine.ts + FINE_SEC * 1000) { closeWindow(_fine); _fine = newWindow(FINE_SEC, now); }
  if (_hour && now >= _hour.ts + HOUR_SEC * 1000) { closeWindow(_hour); _hour = newWindow(HOUR_SEC, now); }
}

function expStat(addr, proto, now) {
  const k = `${addr}|${proto}`;
  let e = _exp.get(k);
  if (!e) {
    if (_exp.size >= EXPORTERS_MAX) return null;
    e = { exporter: addr, proto, firstAt: now, lastAt: now, datagrams: 0, records: 0, seqLost: 0, rateLast: null, unscaled: 0, noTemplate: 0, bad: 0, agentAddr: null };
    _exp.set(k, e);
  }
  e.lastAt = now;
  return e;
}

function noteRejected(addr, proto, now) {
  const cur = _rejected.get(addr);
  if (cur) { cur.n += 1; cur.lastAt = now; cur.proto = proto; return; }
  if (_rejected.size >= REJECTED_MAX) {
    // 가장 오래 소식 없는 것을 뺀다
    let oldK = null; let oldT = Infinity;
    for (const [k, v] of _rejected) if (v.lastAt < oldT) { oldT = v.lastAt; oldK = k; }
    if (oldK != null) _rejected.delete(oldK);
  }
  _rejected.set(addr, { n: 1, lastAt: now, proto });
}

function addFlows(addr, flows, now) {
  const rate = _settings?.ipfixDefaultRate || null;
  for (const f of flows) {
    let r = f;
    if (!f.scaled && rate) r = { ...f, bytes: f.bytes == null ? null : f.bytes * rate, pkts: f.pkts == null ? null : f.pkts * rate, rate, scaled: true, rateFromSetting: true };
    _fine.agg.add(addr, r);
    _hour.agg.add(addr, r);
  }
}

/** 데이터그램 하나(핫 패스). 시험이 직접 부른다(소켓 없이). */
export function handleDatagram(proto, msg, rinfo, now = Date.now()) {
  if (!_fine || !_hour) { _fine = newWindow(FINE_SEC, now); _hour = newWindow(HOUR_SEC, now); }
  rotate(now);
  const addr = normAddr(rinfo?.address);
  // 허용 대조가 상한보다 먼저 — 목록 밖 주소가 쏟아 보내도 노드 상한(정상 장비 몫)을 먹지 않는다(집합 조회 하나라 싸다)
  if (!_allow(addr)) { noteRejected(addr, proto, now); return { rejected: true }; }
  const w = Math.floor(now / 1000);
  if (w !== _perSourceWin) { _perSourceWin = w; _perSource.clear(); }
  let lim = _perSource.get(addr);
  if (!lim) { lim = makeLimiter(Math.max(200, Math.floor((_settings?.maxPps || 2000) / 4))); _perSource.set(addr, lim); }
  // 송신원 상한 → 노드 상한 순(한 장비가 노드 몫을 다 쓰지 못하게)
  if (!lim.take(now) || !_limiter.take(now)) { _fine.agg.addThrottled(1); _hour.agg.addThrottled(1); _throttledTotal += 1; return { throttled: true }; }
  if (proto === 'sflow') {
    const d = decodeSflow(msg);
    const e = expStat(addr, 'sflow', now);
    if (!d.ok) { if (e) e.bad += 1; return { bad: true }; }
    if (e) {
      e.datagrams += 1; e.records += d.flows.length; e.agentAddr = d.agent || e.agentAddr;
      const sk = `${addr}|${d.agent}|${d.subAgent}`;
      e.seqLost += seqLost(_seq.get(sk), d.seq);
      if (_seq.size < EXPORTERS_MAX * 4 || _seq.has(sk)) _seq.set(sk, d.seq);
      const last = d.flows.length ? d.flows[d.flows.length - 1].rate : null;
      if (Number.isInteger(last) && last > 0) e.rateLast = last;
    }
    addFlows(addr, d.flows, now);
    return { ok: true, flows: d.flows.length };
  }
  const d = decodeIpfix(msg, addr, _tpl, { now });
  const pk = d.ok && d.version === 9 ? 'nfv9' : 'ipfix';
  const e = expStat(addr, pk, now);
  if (!d.ok) { if (e) e.bad += 1; return { bad: true }; }
  if (e) {
    e.datagrams += 1; e.records += d.flows.length; e.noTemplate += d.dropped?.noTemplate || 0;
    for (const f of d.flows) { if (!f.scaled) e.unscaled += 1; else if (Number.isInteger(f.rate)) e.rateLast = f.rate; }
  }
  addFlows(addr, d.flows, now);
  return { ok: true, flows: d.flows.length };
}

/* ── 허용 목록 · 소켓 ─────────────────────────────────────────────────────── */

/**
 * 허용 목록 갈아 끼우기(worker 가 60초마다 — 장비 관리 IP 는 DB 에서 읽는다).
 * @param {Array<{mgmtIp:string, cvpId:string, key:string, hostname:string}>} devices
 */
export function setAllowDevices(devices = [], sources = (_settings || loadFlowSettings()).extraSources) {
  const by = new Map();
  for (const d of devices) {
    const ip = normAddr(d?.mgmtIp);
    if (!ip || !d.mgmtIp) continue;
    if (!by.has(ip)) by.set(ip, { cvpId: d.cvpId, key: d.key, hostname: d.hostname || '' });
  }
  _devByIp = by;
  _allow = makeAllow(by.keys(), sources);
  _allowCount = by.size;
  _allowAt = Date.now();
}
/** 장비 주소 → CVP 장비(송신원 · sFlow agent 주소 순). */
export function deviceOf(addr, agentAddr = null) { return _devByIp.get(addr) || (agentAddr ? _devByIp.get(normAddr(agentAddr)) : null) || null; }

function closeSocket(kind) {
  const s = _sockets[kind];
  if (!s) return;
  try { s.sock?.close(); } catch { /* 이미 닫힘 */ }
  _sockets[kind] = { ...s, sock: null, state: 'off', since: Date.now() };
}

function openSocket(kind, port, bind) {
  closeSocket(kind);
  if (!port) { _sockets[kind] = { port: 0, bind, state: 'off', err: null, since: Date.now(), datagrams: 0 }; return; }
  const type = bind.includes(':') ? 'udp6' : 'udp4';
  const st = { sock: null, port, bind, state: 'opening', err: null, since: Date.now(), datagrams: 0 };
  _sockets[kind] = st;
  let sock;
  try { sock = dgram.createSocket({ type, reuseAddr: false }); } catch (e) { st.state = 'error'; st.err = String(e?.message || e).slice(0, 200); return; }
  st.sock = sock;
  sock.on('error', (e) => {
    st.state = 'error'; st.err = `${e?.code || ''} ${String(e?.message || e)}`.trim().slice(0, 200);
    if (warnLog(`sock-${kind}`, st.err)) console.warn(`[cvp-flow] ${kind} 소켓(${bind}:${port}) 오류: ${st.err} — ${Math.round(RETRY_BIND_MS / 60_000)}분 뒤 다시 엽니다`);
    try { sock.close(); } catch { /* */ }
    st.sock = null;
  });
  sock.on('listening', () => {
    st.state = 'listening'; st.err = null; st.since = Date.now();
    try { sock.setRecvBufferSize(RECV_BUFFER); } catch { /* 커널 상한 — 덜 받는다 */ }
    console.log(`[cvp-flow] ${kind === 'sflow' ? 'sFlow' : 'IPFIX · NetFlow v9'} 수신 시작 — ${bind}:${port}(허용 송신원 ${_allowCount}개 + 더한 ${(_settings?.extraSources || []).length}개)`);
  });
  sock.on('message', (msg, rinfo) => {
    st.datagrams += 1;
    try { handleDatagram(kind, msg, rinfo); } catch (e) { if (warnLog('handle', e?.message)) console.warn(`[cvp-flow] 데이터그램 처리 실패: ${e?.message}`); }
  });
  try { sock.bind({ port, address: bind, exclusive: true }); } catch (e) { st.state = 'error'; st.err = String(e?.message || e).slice(0, 200); }
}

/** 설정 반영(켜기 · 끄기 · 포트 · 주소). */
export function applyFlowReceiverSettings(s = loadFlowSettings()) {
  const prev = _settings;
  _settings = s;
  _limiter.set(s.maxPps);
  _perSource.clear();
  if (_allowAt != null) _allow = makeAllow(_devByIp.keys(), s.extraSources);
  if (!s.enabled) {
    const was = _sockets.sflow?.sock || _sockets.ipfix?.sock;
    closeSocket('sflow'); closeSocket('ipfix');
    if (was) {
      // 끈 시각까지만 덮은 구간으로 닫는다(부분)
      const now = Date.now();
      closeWindow(_fine, { endAt: now }); closeWindow(_hour, { endAt: now });
      _fine = null; _hour = null;
      console.log('[cvp-flow] 수신을 멈췄습니다(설정 꺼짐)');
    }
    return;
  }
  const changed = (k) => !prev || prev.enabled !== s.enabled || prev[k] !== s[k] || prev.bind !== s.bind;
  const need = (kind, portKey) => changed(portKey) || !_sockets[kind] || (_sockets[kind].state === 'error');
  if (need('sflow', 'sflowPort')) openSocket('sflow', s.sflowPort, s.bind);
  if (need('ipfix', 'ipfixPort')) openSocket('ipfix', s.ipfixPort, s.bind);
  if (!_fine) { const now = Date.now(); _fine = newWindow(FINE_SEC, now); _hour = newWindow(HOUR_SEC, now); }
}

/**
 * 수신기 시작. onClose(bucket) = 구간 결과 저장(worker). 1초 틱이 받는 것이 없어도 구간을 닫고, 5분마다 열지 못한 소켓을 다시 연다.
 */
export function startFlowReceiver({ onClose } = {}) {
  if (_started) return;
  _started = Date.now();
  _onClose = onClose || null;
  applyFlowReceiverSettings();
  onFlowSettingsChange(() => applyFlowReceiverSettings(loadFlowSettings()));
  _tickTimer = setInterval(() => { if (_fine) rotate(Date.now()); }, 1_000);
  _tickTimer.unref?.();
  _retryTimer = setInterval(() => {
    const s = _settings;
    if (!s?.enabled) return;
    for (const [kind, pk] of [['sflow', 'sflowPort'], ['ipfix', 'ipfixPort']]) if (_sockets[kind]?.state === 'error' && s[pk]) openSocket(kind, s[pk], s.bind);
  }, RETRY_BIND_MS);
  _retryTimer.unref?.();
}

/** 장비 통계(저장 · push 모양) — 장비 이름을 붙인다. */
export function exporterRows() {
  const out = [];
  for (const e of _exp.values()) {
    const d = deviceOf(e.exporter, e.agentAddr);
    out.push({ exporter: e.exporter, proto: e.proto, cvpId: d?.cvpId ?? null, key: d?.key ?? null, hostname: d?.hostname || null, firstAt: e.firstAt, lastAt: e.lastAt,
      datagrams: e.datagrams, records: e.records, seqLost: e.seqLost, rateLast: e.rateLast, unscaled: e.unscaled > 0, noTemplate: e.noTemplate, bad: e.bad });
  }
  return out;
}

/** 상태(화면 · edgelog · push). rejected 는 주소를 싣는다 — 라우트가 관리자 판본에만 보인다. */
export function flowReceiverStatus() {
  const s = _settings || loadFlowSettings();
  const sock = (k) => { const x = _sockets[k]; return x ? { port: x.port, bind: x.bind, state: x.state, err: x.err, since: x.since, datagrams: x.datagrams } : { port: s[`${k}Port`], state: 'off' }; };
  const rejected = [..._rejected.entries()].sort((a, b) => b[1].lastAt - a[1].lastAt).slice(0, 16).map(([addr, v]) => ({ addr, n: v.n, lastAt: v.lastAt, proto: v.proto }));
  return {
    enabled: s.enabled === true, startedAt: _started, sockets: { sflow: sock('sflow'), ipfix: sock('ipfix') },
    allowDevices: _allowCount, allowAt: _allowAt, extraSources: (s.extraSources || []).length, maxPps: s.maxPps, throttledTotal: _throttledTotal,
    exporters: _exp.size, rejectedSources: _rejected.size, rejected, lastClose: _lastClose, templates: _tpl.size(),
    window: _fine ? { fineTs: _fine.ts, hourTs: _hour?.ts ?? null, ...(_fine.agg.size()) } : null,
  };
}

export function _resetFlowReceiverForTest() {
  for (const k of ['sflow', 'ipfix']) { try { _sockets[k]?.sock?.close(); } catch { /* */ } _sockets[k] = null; }
  if (_tickTimer) clearInterval(_tickTimer); if (_retryTimer) clearInterval(_retryTimer);
  _tickTimer = null; _retryTimer = null; _started = null; _settings = null; _allow = () => false; _allowCount = 0; _devByIp = new Map(); _allowAt = null;
  _limiter = makeLimiter(2000); _perSource.clear(); _exp.clear(); _seq.clear(); _rejected.clear(); _fine = null; _hour = null; _onClose = null; _throttledTotal = 0; _lastClose = null;
}
/** 시험 전용 — 구간 결과를 받을 함수 · 설정을 직접 넣는다. */
export function _setFlowReceiverForTest({ onClose = null, settings = null } = {}) { _onClose = onClose; if (settings) { _settings = settings; _limiter.set(settings.maxPps); } }
/** 시험 전용 — 지금 구간을 닫는다(시계를 넘기지 않고). */
export function _closeNowForTest(endAt = Date.now()) { closeWindow(_fine, { endAt }); closeWindow(_hour, { endAt }); _fine = null; _hour = null; }
