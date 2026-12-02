/**
 * agent/osScanConfigPull.js — 중앙 → 엣지 '실제 OS 게스트 조회' 설정 배포(v3.72 · 실제 OS 5단계).
 *
 * 켜기 · 주기 · 한 번에 조회할 VM 수 · 재조회 일수 · 동시 수는 중앙 포탈(Guest OS › 실제 OS 스캔)에서 관리자가 정한다. 위임 법인은 엣지가 조회하므로
 * 그 설정이 엣지에 내려가야 한다(curUserConfigPull 과 같은 단방향 아웃바운드 GET). 게스트 계정은 이미 GPU 게스트 설정 pull 이 내려준다.
 *
 * 규약
 *  · 중앙은 이 엣지에 해당하는 값만 — 범위(scope)가 다른 엣지의 vCenter 면 이 엣지에는 꺼짐으로 내려준다(routes/central.js).
 *  · `OSSCAN_LOCAL=1` 엣지는 받지 않는다(현장 설정 유지).
 *  · 중앙이 보낸 칸만 병합한다(inventory/osScanner.js applyCentralOsScan — 바뀐 것이 없으면 쓰지 않는다).
 *  · 실패는 조용히 다음 주기(로그 1줄) — 설정이 안 내려와도 로컬 설정으로 계속 돈다. 상태는 `last`(edgelog/spec.js 'pull.osScan').
 */
import { config, clampIntervalMs } from '../config.js';
import { classifyCentral404 } from './central404.js';
import { createChangeLogger } from '../util/logThrottle.js';
import { resilientFetch } from '../util/resilientFetch.js';
import { applyCentralOsScan, osScanWriteRefusal, releaseCentralOsScan } from '../inventory/osScanner.js';
import { osScanPushEnabled } from './osScanPush.js';
import { agentHeaders } from './agentNameCarry.js';
import { readJsonCapped, EDGE_RESPONSE_MAX_BYTES } from '../util/readCapped.js';
const _log404 = createChangeLogger({ windowMs: 10 * 60_000 });

const PULL_MS = clampIntervalMs(Number(process.env.AGENT_OSSCAN_CONFIG_PULL_MS) || 10 * 60_000, 10 * 60_000, 60_000);
let timer = null; let running = false; let last = null;

function enabled() { return osScanPushEnabled() && String(process.env.OSSCAN_LOCAL || '') !== '1'; }
export function osScanConfigPullStatus() { return { enabled: enabled(), intervalMs: PULL_MS, last }; }

export async function pullOsScanConfigNow() {
  if (!enabled()) return { ok: false, reason: 'pull 비활성' };
  if (running) return { ok: false, reason: 'pull 진행 중' };
  running = true;
  try {
    const url = `${config.agent.centralUrl}/api/central/os-scan-config?agent=${encodeURIComponent(config.agent.name)}`;
    const res = await resilientFetch(url, {
      method: 'GET', timeoutMs: 30_000, retries: 1,
      headers: { ...agentHeaders(config.agent.name), ...(config.agent.centralToken ? { 'X-Central-Token': config.agent.centralToken } : {}) },
    });
    if (res.status === 404) {
      const c = await classifyCentral404(res);
      last = { at: Date.now(), ok: c.kind === 'no-endpoint', applied: false, kind: c.kind, note: c.reason };
      if (_log404(c.kind, c.reason)) console.warn(`[os-scan-pull] ${c.reason}`);
      return last;
    }
    // 중앙이 설정 파일을 못 읽는 중(503 settingsUnreadable) — 직전 설정을 유지한다(기본값으로 꺼지지 않게).
    if (res.status === 503) { last = { at: Date.now(), ok: false, applied: false, error: 'os-scan-config -> 503(중앙 설정 파일 읽기 실패 — 직전 설정 유지)' }; console.warn(`[os-scan-pull] ${last.error}`); return last; }
    if (!res.ok) throw new Error(`os-scan-config -> ${res.status}`);
    const body = await readJsonCapped(res, EDGE_RESPONSE_MAX_BYTES, '중앙 응답');
    const s = body?.settings;
    if (!s || typeof s !== 'object' || Array.isArray(s)) throw new Error('설정 본문 없음');
    // 엣지 자기 설정 파일을 못 읽는 중이면 적용하지 않고 그 사실을 상태에(반증 D B5 — '바뀐 것 없음' 과 갈리지 않았다)
    const refusal = osScanWriteRefusal();
    if (refusal) { last = { at: Date.now(), ok: false, applied: false, error: `엣지 설정 파일(os-scan.json)을 읽지 못해 중앙 설정을 적용하지 않았습니다 — ${String(refusal.reason || '').slice(0, 160)}` }; console.warn(`[os-scan-pull] ${last.error}`); return last; }
    const applied = applyCentralOsScan(s);
    if (applied) console.log(`[os-scan-pull] 중앙 설정 적용 — enabled=${s.enabled === true} 주기 ${Number(s.intervalMin) || '—'}분 · 회당 ${Number(s.maxVms) || '—'}대`);
    last = { at: Date.now(), ok: true, applied };
    return last;
  } catch (e) {
    last = { at: Date.now(), ok: false, applied: false, error: e?.message || String(e) };
    console.warn(`[os-scan-pull] 실패: ${last.error}`);
    return last;
  } finally { running = false; }
}

export function startOsScanConfigPull() {
  // push 가 꺼진 엣지가 중앙 배포값으로 계속 게스트에 로그인하지 않게 — 그 설정을 거둬들인다(로컬 저장값은 그대로 · 반증 D 2회차 B5)
  if (!osScanPushEnabled()) { if (releaseCentralOsScan()) console.log('[os-scan-pull] 실제 OS push 가 꺼져 중앙 배포 설정으로 켜 둔 주기 조회를 껐습니다(이 엣지에서 직접 켜면 다시 돕니다)'); return; }
  if (!enabled() || timer) return;
  setTimeout(() => pullOsScanConfigNow().catch(() => {}), 55_000).unref?.();
  timer = setInterval(() => { if (!running) pullOsScanConfigNow().catch(() => {}); }, PULL_MS);
  timer.unref?.();
  console.log(`[os-scan-pull] started — ${Math.round(PULL_MS / 60_000)}분 주기`);
}
export function _resetOsScanConfigPullForTest() { last = null; running = false; }
