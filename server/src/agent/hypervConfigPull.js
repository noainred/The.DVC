/**
 * agent/hypervConfigPull.js — 엣지가 중앙에서 자기 몫 Hyper-V 등록(자격증명 포함)을 받아 온다(v3.133 — pduConfigPull.js 와 같은 규약).
 *
 *  · 재진입 가드 · 404 는 사유를 가른다(중앙 central 꺼짐 / 거절 / 구버전 중앙에 엔드포인트 없음) · 실패는 상태 + 콘솔(같은 사유는 10분에 한 번).
 *  · 중앙이 등록부를 못 읽으면 503 으로 답한다(빈 목록이 아니다) — 그때 엣지는 직전 목록을 유지한다.
 *  · 목록이 바뀌었으면 적용하고 **바로 한 주기 수집**한다(새 등록이 다음 주기까지 빈 채로 있지 않게 — 수집이 끝나면 폴러가 push 한다).
 *    pull 은 그 수집을 기다리지 않는다(느린 호스트가 다음 설정 pull 을 막지 않게).
 */
import crypto from 'node:crypto';
import { config } from '../config.js';
import { createChangeLogger } from '../util/logThrottle.js';
import { classifyCentral404 } from '../util/central404.js';
import { resilientFetch } from '../util/resilientFetch.js';
import { startAdaptiveTimer } from '../util/adaptiveTimer.js';
import { pullRecoveryNote } from '../util/registryCore.js';
import { applyPulledDevices, registryLoadError } from '../hyperv/registry.js';
import { forgetDevices, pollOnce } from '../hyperv/poller.js';

const PULL_MS = 5 * 60_000;
let _timer = null;
let _lastSig = '';
let _last = null;
let _registryRecovered = null;
const _logChange = createChangeLogger({ windowMs: 10 * 60_000 });
let running = false;

export async function pullHypervConfigNow() {
  if (running) return { ok: false, reason: '이전 pull 진행 중(겹침 방지)' };
  running = true;
  try { return await _pull(); } finally { running = false; }
}

async function _pull() {
  if (!config.agent.centralUrl || !config.agent.centralToken) return { ok: false, reason: 'pull 비활성화(CENTRAL_URL/CENTRAL_TOKEN 미설정)' };
  try {
    const url = `${config.agent.centralUrl}/api/central/hyperv-config?agent=${encodeURIComponent(config.agent.name || '')}`;
    const res = await resilientFetch(url, { method: 'GET', headers: { 'X-Central-Token': config.agent.centralToken }, timeoutMs: 20_000, retries: 2 });
    if (res.status === 404) {
      const c = await classifyCentral404(res);
      _last = { at: Date.now(), ok: false, kind: c.kind, reason: c.reason };
      if (_logChange('404', `${c.kind}: ${c.reason}`)) console.warn(`[hyperv-config] ${c.reason}`);
      return { ok: false, kind: c.kind, reason: c.reason };
    }
    if (!res.ok) throw new Error(`hyperv-config <- ${res.status}`);
    const body = await res.json();
    if (!Array.isArray(body?.devices)) throw new Error('hyperv-config 응답에 devices 목록이 없습니다');
    const devices = body.devices;
    const sig = crypto.createHash('sha1').update(JSON.stringify(devices)).digest('hex');
    let applied = false;
    if (sig !== _lastSig) {
      const regErr = registryLoadError();
      const ap = applyPulledDevices(devices);
      if (regErr && ap?.ok !== false) {
        _registryRecovered = pullRecoveryNote(regErr, { what: 'Hyper-V 등록부(hyperv.json)', restored: devices.length });
        console.warn(`[hyperv-config] ${_registryRecovered.note}`);
      }
      if (ap?.removed?.length) forgetDevices(ap.removed);
      _lastSig = sig; applied = true;
      console.log(`[hyperv-config] 중앙 배포 등록 적용: agent=${config.agent.name} Hyper-V ${devices.length}건`);
      // 기다리지 않는다 — 이미 수집 중이면 pollOnce 가 스스로 물러난다(재진입 가드)
      pollOnce().catch((e) => console.warn(`[hyperv-config] 적용 뒤 수집 실패: ${e?.message || e}`));
    }
    _last = { at: Date.now(), ok: true, devices: devices.length, applied };
    return { ok: true, ..._last };
  } catch (e) {
    _last = { at: Date.now(), ok: false, reason: e.message };
    if (_logChange('pull', e.message)) console.warn(`[hyperv-config] 중앙 설정 pull 실패: ${e.message}`);
    return { ok: false, reason: e.message };
  }
}

export function startHypervConfigPull() {
  if (_timer || !config.agent.centralUrl || !config.agent.centralToken) return;
  _timer = startAdaptiveTimer(() => PULL_MS, () => pullHypervConfigNow(), { firstDelayMs: 25_000, name: 'hyperv-config-pull' });
  console.log(`[hyperv-config] pull started (interval=${Math.round(PULL_MS / 1000)}s)`);
}

export function hypervConfigPullStatus() {
  return { ..._last, ...(_registryRecovered ? { registryRecovered: _registryRecovered } : {}), intervalMs: PULL_MS };
}
