/**
 * cvp/flow/receiverThread.js — ⑪ 흐름 수신 작업 스레드(v3.62 · 점검 반영 재설계 — 보안 F1 · F4 · 성능 #3).
 *
 * 왜 스레드인가: UDP 데이터그램 해석(sFlow · IPFIX)과 구간 닫기(상위 N 고르기)는 외부 입력 크기에 비례하는 동기 작업이다. 포탈 본체(이벤트 루프)에서 돌면
 *   위조 데이터그램 하나로 포탈 전체 응답이 멈췄다(재현 — 템플릿 하나 7초). 여기서는 소켓 · 해석 · 집계를 모두 이 스레드가 하고, 본체에는 닫힌 구간과
 *   상태 요약만 보낸다. 메모리 상한(resourceLimits)을 넘으면 이 스레드만 죽고 본체(receiver.js)가 다시 띄운다.
 *
 * 메시지: 본체 → { type:'settings', s, hasCvps } · { type:'allow', devices, sources } · { type:'stop' }
 *        스레드 → { type:'bucket', bucket } · { type:'status', status, exporters, sockets } · { type:'stopped' }
 */
import { parentPort } from 'node:worker_threads';
import dgram from 'node:dgram';
import { createReceiverCore } from './receiverCore.js';

export const RECV_BUFFER = 4 * 1024 * 1024;
export const RETRY_BIND_MS = 5 * 60_000;
const STATUS_EVERY_MS = 5_000;

const core = createReceiverCore({ onClose: (bucket) => parentPort.postMessage({ type: 'bucket', bucket }) });
const sockets = { sflow: null, ipfix: null };   // { sock, port, bind, state, err, since, datagrams }
let settings = null; let hasCvps = false;

const anyListening = () => Object.values(sockets).some((x) => x?.state === 'listening');
function syncActive() {
  const on = !!settings?.enabled && hasCvps && anyListening();
  const was = core.isActive();
  core.setActive(on);
  if (on !== was) { try { postStatus(); } catch { /* 시작 전 */ } }   // 소켓 상태가 바뀌면 바로 알린다(5초 기다리지 않게)
}

function closeSocket(kind) {
  const s = sockets[kind];
  if (!s) return;
  try { s.sock?.close(); } catch { /* 이미 닫힘 */ }
  sockets[kind] = { ...s, sock: null, state: 'off', since: Date.now() };
}
function openSocket(kind, port, bind) {
  closeSocket(kind);
  if (!port) { sockets[kind] = { port: 0, bind, state: 'off', err: null, since: Date.now(), datagrams: 0 }; syncActive(); return; }
  const st = { sock: null, port, bind, state: 'opening', err: null, since: Date.now(), datagrams: 0 };
  sockets[kind] = st;
  let sock;
  try { sock = dgram.createSocket({ type: bind.includes(':') ? 'udp6' : 'udp4', reuseAddr: false }); }
  catch (e) { st.state = 'error'; st.err = String(e?.message || e).slice(0, 200); syncActive(); return; }
  st.sock = sock;
  sock.on('error', (e) => {
    st.state = 'error'; st.err = `${e?.code || ''} ${String(e?.message || e)}`.trim().slice(0, 200);
    try { sock.close(); } catch { /* */ }
    st.sock = null;
    syncActive();
  });
  sock.on('listening', () => {
    st.state = 'listening'; st.err = null; st.since = Date.now();
    try { sock.setRecvBufferSize(RECV_BUFFER); } catch { /* 커널 상한 — 덜 받는다 */ }
    syncActive();
  });
  sock.on('message', (msg, rinfo) => {
    st.datagrams += 1;
    try { core.handle(kind, msg, rinfo?.address); } catch { /* 해석기는 던지지 않는다 — 마지막 안전망 */ }
  });
  try { sock.bind({ port, address: bind, exclusive: true }); }
  catch (e) { st.state = 'error'; st.err = String(e?.message || e).slice(0, 200); syncActive(); }
}

function apply(s, cvps) {
  const prev = settings;
  settings = s; hasCvps = !!cvps;
  core.configure({ maxPps: s.maxPps, ipfixDefaultRate: s.ipfixDefaultRate });
  // 켜짐이어도 이 노드에 CVP 가 없으면 포트를 열지 않는다(점검 F5 · 설계 관찰 — 중앙에 직접 CVP 가 없는데 포트만 열리던 것)
  const want = s.enabled && hasCvps;
  if (!want) { closeSocket('sflow'); closeSocket('ipfix'); syncActive(); return; }
  const changed = (k) => !prev || !prev.enabled || prev[k] !== s[k] || prev.bind !== s.bind;
  for (const [kind, pk] of [['sflow', 'sflowPort'], ['ipfix', 'ipfixPort']]) {
    if (changed(pk) || !sockets[kind] || sockets[kind].state === 'error' || sockets[kind].state === 'off') openSocket(kind, s[pk], s.bind);
  }
  syncActive();
}

const sockView = () => Object.fromEntries(Object.entries(sockets).map(([k, x]) => [k, x ? { port: x.port, bind: x.bind, state: x.state, err: x.err, since: x.since, datagrams: x.datagrams } : null]));
function postStatus() { parentPort.postMessage({ type: 'status', status: core.status(), exporters: core.exporterRows(), sockets: sockView() }); }

parentPort.on('message', (m) => {
  if (!m || typeof m !== 'object') return;
  if (m.type === 'settings') { apply(m.s, m.hasCvps); postStatus(); }
  else if (m.type === 'allow') { core.setAllow(m.devices || [], m.sources || []); }
  else if (m.type === 'stop') {
    closeSocket('sflow'); closeSocket('ipfix');
    core.closeAll(Date.now());
    postStatus();
    parentPort.postMessage({ type: 'stopped' });
  }
});
setInterval(() => { try { core.tick(Date.now()); } catch { /* */ } }, 1_000);
setInterval(() => { try { postStatus(); } catch { /* */ } }, STATUS_EVERY_MS);
setInterval(() => {
  if (!settings?.enabled || !hasCvps) return;
  for (const [kind, pk] of [['sflow', 'sflowPort'], ['ipfix', 'ipfixPort']]) if (sockets[kind]?.state === 'error' && settings[pk]) openSocket(kind, settings[pk], settings.bind);
}, RETRY_BIND_MS);
