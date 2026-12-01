/**
 * cvp/flow/receiver.js — ⑪ 흐름 수신기 본체 쪽(v3.62 · 점검 반영 재설계). **해석 · 소켓 · 집계는 작업 스레드(receiverThread.js)** 가 하고
 * 여기서는 스레드를 띄우고 · 설정과 허용 목록을 보내고 · 닫힌 구간을 받아 저장(worker.js onClose)하고 · 상태를 기억한다.
 *
 * 보안 규약(UDP 는 송신원을 위조하기 쉽다 — 응답을 보내지 않으므로 반사 · 증폭은 없다):
 *  - 허용 송신원 = 이 노드 몫 CVP 장비의 관리 IP ∪ 설정의 더한 송신원(소유자 등급 + OTP 로만 더한다). sFlow agent 주소(스스로 적은 값)는 허용 판정에 쓰지 않는다.
 *  - 허용 대조 → 송신원 · 노드 데이터그램 상한 → 송신원 · 노드 처리 시간 예산(receiverCore). 버린 것은 throttled 로 센다(그 구간 값은 실제보다 작다).
 *  - 스레드 메모리 상한(STACK · OLD 512MB)을 넘거나 스레드가 죽으면 본체는 영향이 없고, 여기서 늦춰 가며 다시 띄운다(상태에 남긴다).
 *  - **켜짐 ∧ 이 노드에 CVP 가 있을 때만** 스레드를 띄우고 포트를 연다(CVP 가 없는 중앙 · 위임이 빠진 엣지는 포트를 열지 않는다).
 */
import { Worker } from 'node:worker_threads';
import { loadFlowSettings, onFlowSettingsChange } from './settings.js';
import { sourcesForNode } from './sources.js';
import { config } from '../../config.js';
import { serversForThisNode } from '../registry.js';
import { createChangeLogger } from '../../util/logThrottle.js';

export const THREAD_OLD_MB = 512;
const STOP_WAIT_MS = 3_000;
const warnLog = createChangeLogger({ windowMs: 30 * 60_000, maxKeys: 32 });
const threadUrl = new URL('./receiverThread.js', import.meta.url);

let _started = false;
let _onClose = null;
let _worker = null;
let _stopping = null;
let _status = null; let _exporters = []; let _sockets = null; let _statusAt = null;
let _allowMsg = null;
let _restarts = 0; let _lastExit = null; let _restartTimer = null; let _threadSince = null;
let _hasCvps = false;

const hasCvps = () => { try { return serversForThisNode().length > 0; } catch { return _hasCvps; } };

function ensureThread() {
  if (_worker) return _worker;
  let w;
  try { w = new Worker(threadUrl, { resourceLimits: { maxOldGenerationSizeMb: THREAD_OLD_MB } }); }
  catch (e) { _lastExit = { at: Date.now(), error: `작업 스레드를 띄우지 못했습니다: ${String(e?.message || e).slice(0, 200)}` }; return null; }
  _worker = w; _threadSince = Date.now();
  w.on('message', (m) => {
    if (!m || typeof m !== 'object') return;
    if (m.type === 'bucket' && _onClose) Promise.resolve().then(() => _onClose(m.bucket)).catch((e) => { if (warnLog('close', e?.message)) console.warn(`[cvp-flow] 구간 저장 실패: ${e?.message}`); });
    else if (m.type === 'status') { _status = m.status; _exporters = Array.isArray(m.exporters) ? m.exporters : []; _sockets = m.sockets || null; _statusAt = Date.now(); }
  });
  w.on('error', (e) => { _lastExit = { at: Date.now(), error: String(e?.message || e).slice(0, 300), code: e?.code || null }; if (warnLog('thread', e?.message)) console.warn(`[cvp-flow] 수신 작업 스레드 오류: ${e?.message}`); });
  w.on('exit', (code) => {
    if (_worker === w) _worker = null;
    _sockets = null;
    if (_stopping) return;
    _lastExit = { ..._lastExit, at: Date.now(), exitCode: code };
    // 뜻하지 않게 끝났다(메모리 상한 · 오류) — 늦춰 가며 다시 띄운다(30초 · 1분 · … 최대 10분)
    const s = loadFlowSettings();
    if (s.enabled && hasCvps()) {
      const wait = Math.min(10 * 60_000, 30_000 * 2 ** Math.min(5, _restarts));
      _restarts += 1;
      clearTimeout(_restartTimer);
      _restartTimer = setTimeout(() => applyFlowReceiverSettings(), wait);
      _restartTimer.unref?.();
      console.warn(`[cvp-flow] 수신 작업 스레드가 끝났습니다(코드 ${code}) — ${Math.round(wait / 1000)}초 뒤 다시 띄웁니다`);
    }
  });
  return w;
}

function stopThread() {
  const w = _worker;
  if (!w || _stopping) return _stopping || Promise.resolve();
  _stopping = new Promise((resolve) => {
    const done = () => { clearTimeout(t); w.off('message', onMsg); w.terminate().catch(() => {}).finally(() => { _stopping = null; resolve(); }); };
    const onMsg = (m) => { if (m?.type === 'stopped') done(); };
    const t = setTimeout(done, STOP_WAIT_MS);
    w.on('message', onMsg);
    try { w.postMessage({ type: 'stop' }); } catch { done(); }
  });
  return _stopping;
}

/** 설정 반영(켜기 · 끄기 · 포트 · 주소 · 상한) — 스레드를 띄우거나 멈춘다. */
export function applyFlowReceiverSettings(s = loadFlowSettings()) {
  _hasCvps = hasCvps();
  if (!s.enabled || !_hasCvps) { stopThread(); return; }
  if (_stopping) { _stopping.then(() => applyFlowReceiverSettings()); return; }
  const w = ensureThread();
  if (!w) return;
  w.postMessage({ type: 'settings', s, hasCvps: true });
  if (_allowMsg) w.postMessage(_allowMsg);
}

/** 이 노드 몫 CVP 가 생기거나 없어졌으면 다시 맞춘다(worker 가 60초마다). */
export function syncFlowReceiver() { if (hasCvps() !== _hasCvps) applyFlowReceiverSettings(); }

export function startFlowReceiver({ onClose } = {}) {
  if (_started) return;
  _started = true;
  _onClose = onClose || null;
  applyFlowReceiverSettings();
  onFlowSettingsChange(() => applyFlowReceiverSettings());
}

/** 허용 목록(worker 가 60초마다) — devices = [{mgmtIp, cvpId, key, hostname}]. 스레드가 없으면 기억해 두었다가 띄울 때 보낸다. */
/** 이 노드의 이름(송신원 항목의 node) — 엣지 = 엣지 이름 · 중앙 = ''. */
export const selfNode = () => (config.agent?.centralUrl ? String(config.agent?.name || '') : '');
/** 이 노드가 받을 더한 송신원(글자) — '*' 항목 + 이 노드 항목. */
export const mySources = (s = loadFlowSettings()) => sourcesForNode(s.extraSources, selfNode());
export function setAllowDevices(devices = [], sources = mySources()) {
  _allowMsg = { type: 'allow', devices: devices.map((d) => ({ mgmtIp: d.mgmtIp, cvpId: d.cvpId, key: d.key, hostname: d.hostname || '' })), sources: [...sources] };
  if (_worker) _worker.postMessage(_allowMsg);
}

/** 보낸 장비 통계(스레드가 5초마다 보낸 것 — 저장 · push 모양). */
export function exporterRows() { return _exporters.map((x) => ({ ...x })); }

/** 상태(화면 · edgelog · push). rejected 는 주소를 싣는다 — 라우트가 관리자 판본에만 보인다. */
export function flowReceiverStatus() {
  const s = loadFlowSettings();
  const st = _status || {};
  const off = (k) => ({ port: s[`${k}Port`], state: 'off' });
  const sockets = _worker && _sockets ? _sockets : { sflow: off('sflow'), ipfix: off('ipfix') };
  const err = Object.values(sockets).find((x) => x?.state === 'error')?.err || null;
  return {
    enabled: s.enabled === true, hasCvps: _hasCvps, active: !!(_worker && st.active), startedAt: _threadSince, sockets,
    thread: { running: !!_worker, restarts: _restarts, lastExit: _lastExit, statusAt: _statusAt },
    allowDevices: st.allowDevices ?? 0, allowAt: st.allowAt ?? null, extraSources: mySources(s).length, maxPps: s.maxPps,
    throttledTotal: st.throttledTotal ?? 0, budgetThrottled: st.budgetThrottled ?? 0, exporters: st.exporters ?? 0, rejectedSources: st.rejectedSources ?? 0,
    rejected: Array.isArray(st.rejected) ? st.rejected : [], lastClose: st.lastClose ?? null, templates: st.templates ?? 0, window: st.window ?? null,
    ...(err ? { error: err } : {}),
  };
}

export function _stopFlowReceiverForTest() { _started = false; _onClose = null; clearTimeout(_restartTimer); return stopThread(); }
