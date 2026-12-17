/**
 * Alerting — evaluates threshold/condition rules against the current snapshot on
 * an interval and pushes notifications to Slack(incoming webhook) and/or a
 * generic Webhook(JSON POST) · **Email**(v2.454). Dependency-free — HTTP 는 fetch,
 * 메일은 `util/smtp.js`(net/tls 직접 구현)를 `mail/service.js` 경유로 쓴다.
 * 메일 SMTP·수신자는 **설정 › 메일 발송** 한 곳에서만 정하고 여기서는 on/off 만 본다
 * (기능마다 SMTP 를 따로 두면 운영자가 같은 값을 여러 번 입력하게 된다).
 *
 * Config: CONFIG_DIR/alerts.json. Fires on a condition becoming active (new),
 * re-notifies after cooldown while still active, and notes resolution.
 */

import path from 'node:path';
import { config } from './config.js';
import { atomicWriteFileSync, preserveCorrupt, safeLoadText } from './util/atomicWrite.js';
import { writeFileQueued, writeFileNowSync } from './util/queuedWrite.js';   // v3.80 3차: 경보 상태(비밀 없음)의 3초 디바운스 쓰기는 대기열(스레드 풀) — 설정(alerts.json · 봉인 비밀)은 동기 그대로
import { makeJsonFileReader, readJsonFile } from './util/jsonFileRead.js';   // 103회차 F12: 읽기 오류 ≠ 손상
import { store, SITE_STALE_MS, hostCapacityKnown } from './store.js';
import { collectWorkersHealthStatus } from './collectWorker/vcenterDispatch.js';   // v3.98.0: 멈춘 수집 작업자 알림(스냅샷에 없는 상태 — 평가에 따로 넘긴다)
import { logAudit } from './audit.js';
import { resilientFetch } from './util/resilientFetch.js';
import { ssrfBlockReasonResolved } from './collector/registry.js';
import { Agent as UndiciAgent } from 'undici';
import { ssrfLookup } from './util/ssrfLookup.js';
import { clampSetting } from './util/clampSetting.js'; // v2.607 TIM2607-03
import { numOrNull } from './util/numOrNull.js';   // v2.506: DNS 리바인딩(TOCTOU) 차단
import { newVmSum, vmSumAdd } from './vcenter/vmSums.js';   // v3.28.1: 오버커밋 경보의 VM 할당 합 — 못 읽은 vCPU · 메모리는 0 으로 더하지 않고 센다
import { sendPortalMail } from './mail/service.js'; // 공용 메일 발송(v2.454)
import { headerSafeText } from './util/smtp.js'; // v2.743(INJPKG-03): 메일 제목 제어문자 정리(buildMime 과 같은 판정)
import { registerExitFlush } from './util/exitFlush.js';
import { unreadVcenterReasons } from './metrics/unreadVcenters.js';
import { getScanResults, macIpCount, getAgentReports, listScanAgents, loadScanSettings, LOCAL } from './ipam/scanStore.js';   // v3.1.0: IP 충돌 의심 규칙(스캔이 본 ARP MAC)
import { isSeededDemoEdge } from './mock/demo/edge.js';
import { humanClaimedAgentNames } from './central/agentTokens.js';   // v3.76.0(재반증 3차 C3): 사람이 토큰으로 가져간 시드 이름은 데모가 아니다   // v3.75.0: 데모 엣지 스캔 배정은 '보고 끊김' 판정에서 뺀다(v3.76.0 재반증 N2 — 시드가 쓴 이름만)
import { findConflicts } from './ipam/conflict.js';
import { duplicateAlerts, subnetFullAlerts, scanStaleAlerts, DUP_MANY_KEY, dupBundleEndTitle, dupBundledExpiredTitle, DUP_BUNDLED_EXPIRED_DETAIL } from './ipam/instantAlerts.js'; // v3.7.0 바로 알림 3가지 · 결정 62 묶음 문구
import { peekIpamRows, listSubnets } from './ipam/ledger.js';
import { withSubnetNotes } from './ipam/subnetNotes.js';
import { setConflictSuspects } from './ipam/conflictState.js';
import { listDevices as listStorageDevices, registryLoadError as storageRegistryLoadError } from './storage/registry.js';   // v3.35.0 Unity 인터페이스 알림
import { localSnapshots } from './storage/store.js';
import { edgeStorageSnapshots } from './central/storageEdge.js';
import { latestMapByDevice } from './storage/latestSnapshots.js';
import { fleetIfaces, ifaceAlertsOf } from './storage/ifaceSummary.js';
import { isIfaceType } from './storage/ifaces.js';
import { envIntervals as storageEnvIntervals, intervalsForAgent as storageIntervalsForAgent } from './storage/intervals.js';
import { buildGpuAllocTree } from './gpu/allocTree.js';   // v2.939 개선 6: 법인 GPU 할당률 규칙(계층과 같은 합계) // v2.768(점검 R3-C5-03): '지금 값 아님' 판정 한 벌
// v2.604(감사 SEC2604-03): 채널 웹훅 URL 은 그 자체가 비밀(경로에 토큰이 들어 있다)이라 암호화 모드에서 봉인한다.
// 메모리는 평문이다 — 화면·연결 테스트·발송은 예전과 같다. 평문 파일(구버전·평문 모드)은 그대로 읽힌다.
import { openSecretsDeep, sealSecretsDeep, FILE_EXTRA_SECRET_FIELDS } from './security/secretVault.js';

const FILE = path.join(config.configDir, 'alerts.json');
const URL_SECRET_FIELDS = FILE_EXTRA_SECRET_FIELDS['alerts.json'];

const DEFAULTS = {
  channels: {
    slack: { enabled: false, url: '' },
    webhook: { enabled: false, url: '' },
    teams: { enabled: false, url: '' }, // Microsoft Teams incoming webhook (MessageCard)
    // 메일은 URL 이 아니라 전역 SMTP 설정(mail.json)을 쓴다 — 여기서는 이 채널을 쓸지만 정한다.
    email: { enabled: false },
  },
  rules: {
    criticalAlarms: { enabled: true },
    vcenterDown: { enabled: true },
    hostDisconnected: { enabled: true },
    massVmPowerOff: { enabled: true, threshold: 10, perVcenter: {} },
    datastorePct: { enabled: true, threshold: 90 },
    ramOvercommitPct: { enabled: false, threshold: 120 },
    vcpuPerCore: { enabled: false, threshold: 5 },
    // v2.939 개선 6(사용자 결정 '기본 끔 · 켜면 90%'): 법인(vCenter) GPU 할당률 ≥ 임계. 예비가 음수(할당 > 용량)면 위험.
    gpuAllocPct: { enabled: false, threshold: 90 },
    // v3.1.0(설계 docs/design/ipam-alerts-mac-dns ① · 컨펌 '기본값 — 충돌 의심만 켬'): IP 스캔이 본 변화. 충돌 의심은 상태형(이 엔진의 평가 —
    //   threshold = 연속 스캔 수), 나머지 넷은 사건형(ipam/changeNotify.js 가 스캔 한 번 · 종류 하나에 한 건으로 묶어 보낸다 — ipamNewIp.threshold = 묶음 상한).
    ipamConflict: { enabled: true, threshold: 2 },
    ipamMacChange: { enabled: false },
    ipamNewIp: { enabled: false, threshold: 50 },
    ipamReservedUp: { enabled: false },
    ipamRename: { enabled: false },
    // v3.7.0(재설계 묶음 라 — 바로 알림 3가지 · 사용자 결정 '함께 넣는다'): 상태형(처음 넘은 때 한 번 · 회복 한 번). 기본 끔 — 켜면 아래 임계.
    ipamDuplicate: { enabled: false },
    ipamSubnetFull: { enabled: false, threshold: 90 },   // 대역 점유율(%) — 대장 + 예약 + DHCP
    ipamScanStale: { enabled: false, threshold: 3 },     // 주기의 몇 배
    // v3.35.0(Unity SAN · NAS 인터페이스 — 설계 docs/design/unity-iface · 컨펌 '알림도 포함'): 상태형. 링크 다운 · 속도 저하는 기본 켬(실제 장애 신호 —
    //   다운은 직전에 링크 업이던 포트만 · 처음부터 비어 있던 포트는 알리지 않는다), 사용률은 기본 끔(켜면 최근 5분 사용률 ≥ 임계 — REST 수집 장비만).
    unityIfaceDown: { enabled: true },
    unityIfaceSlow: { enabled: true },
    unityIfaceBusy: { enabled: false, threshold: 80 },
  },
  // v3.1.0: IP 변화 알림을 보내지 않을(기록만 할) 스캔 에이전트 — 대역을 새로 넣는 동안 등.
  ipamQuietAgents: [],
  cooldownMin: 60,
  intervalSec: 60,
  // 채널 무관 전역 중복 억제 창(분) — 엔진의 firing/cooldown을 거치지 않고 notify()를 직접
  // 부르는 경로(loginMonitor·netMonitor·guestScanScheduler)까지 같은 key 폭주를 막는다.
  suppressWindowMin: 5,
};

/**
 * v2.605(감사 WEB2605-05 — 재현): 규칙 임계치의 범위. 예전 저장은 body.rules 를 **검증 없이** 병합해, 칸을 비우면
 * `Number('')=0` 이 그대로 저장·표시됐는데 평가는 `Number(0)||90` 이라 실제 기준은 90 이었다(화면 ≠ 실제). 음수(-5)는
 * 그대로 쓰여 전 데이터스토어가 발화했다. 규칙: 빈 값·숫자 아님·0 이하는 **미지정**(이전 값 유지), 그 밖은 범위로 자른다.
 */
export const RULE_THRESHOLD_RANGE = Object.freeze({
  datastorePct: { min: 1, max: 100 },
  ramOvercommitPct: { min: 1, max: 10000 },
  vcpuPerCore: { min: 0.1, max: 1000, float: true },
  massVmPowerOff: { min: 1, max: 100000 },
  gpuAllocPct: { min: 1, max: 100 },
  ipamConflict: { min: 1, max: 10 },   // 연속 스캔 수(같은 MAC 을 이어 본 횟수 — scanStore arp.n)
  ipamNewIp: { min: 1, max: 1000 },    // 묶음 상한 — 넘으면 요약 한 건
  ipamSubnetFull: { min: 50, max: 100 }, // v3.7.0 대역 점유율(%)
  ipamScanStale: { min: 2, max: 48 },    // v3.7.0 주기의 몇 배
  unityIfaceBusy: { min: 10, max: 100 }, // v3.35.0 Unity 포트 사용률(%)
});
/** v3.1.0: 알리지 않을 에이전트 목록 정제 — 글자만 · 64자 · 200개 · 중복 제거(대소문자 무시). */
export function cleanQuietAgents(v) {
  const out = []; const seen = new Set();
  for (const x of Array.isArray(v) ? v.slice(0, 500) : []) {
    if (typeof x !== 'string') continue;
    const t = x.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 64);
    if (!t || seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase()); out.push(t);
    if (out.length >= 200) break;
  }
  return out;
}

/** 임계치 1개 정규화(순수). 미지정이면 prev 를 돌려준다. */
export function normalizeRuleThreshold(rule, v, prev) {
  const n = numOrNull(v);
  if (n == null || n <= 0) return prev;
  const r = RULE_THRESHOLD_RANGE[rule] || { min: 0, max: Infinity, float: true };
  const x = r.float ? n : Math.round(n);
  return Math.max(r.min, Math.min(r.max, x));
}

/** body.rules 를 현재 규칙 위에 병합 — 객체가 아닌 규칙은 버리고, threshold 는 normalizeRuleThreshold 로 좁힌다. */
export function mergeRules(curRules = {}, bodyRules = {}) {
  const out = { ...curRules };
  if (!bodyRules || typeof bodyRules !== 'object' || Array.isArray(bodyRules)) return out;
  for (const [k, v] of Object.entries(bodyRules)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
    const prev = curRules[k] && typeof curRules[k] === 'object' ? curRules[k] : (DEFAULTS.rules[k] || {});
    const merged = { ...prev, ...v };
    if ('threshold' in v || 'threshold' in prev) {
      const prevTh = numOrNull(prev.threshold) != null && Number(prev.threshold) > 0 ? Number(prev.threshold) : DEFAULTS.rules[k]?.threshold;
      merged.threshold = 'threshold' in v ? normalizeRuleThreshold(k, v.threshold, prevTh) : prevTh;
    }
    out[k] = merged;
  }
  return out;
}

let cache = null;
/*
 * 103회차 F12(재현 — EISDIR): 예전 catch 하나는 **읽기 오류**도 손상으로 보고 원본(채널 · 봉인된 웹훅 주소 · 규칙 임계)을 `.corrupt.*` 로 옮긴 뒤 기본값을 캐시했다 —
 *   권한을 고쳐도 재시작 전까지 알림이 기본값(채널 꺼짐)으로 돌았고, 다음 저장이 그 기본값 위에 웹훅 주소 없는 파일을 썼다.
 *   읽기 단계는 공용 읽기(util/jsonFileRead.js — 30초 간격 재읽기): 읽기 오류는 원본을 두고 · 기본값을 **캐시하지 않고** · 저장을 409 로 거절한다.
 *   parse · 복호 실패는 예전과 같다(보존본 + 기본값).
 */
const _cfgReader = makeJsonFileReader(() => FILE, { parse: (t) => t, preserve: false, tag: 'alerts' });
let _cfgReadErr = null;   // { at, code }
/** 103회차 F12: 알림 설정 읽기 오류 중의 쓰기 거절(라우트 409) 또는 null. */
export function alertConfigWriteRefusal() {
  loadAlertConfig();
  if (!_cfgReadErr) return null;
  return { ok: false, status: 409, code: 'settings-unreadable', readError: true,
    reason: `알림 설정 파일(${path.basename(FILE)})을 읽지 못한 상태라 저장하지 않았습니다 — 읽기 오류(${_cfgReadErr.code})이고 원본(웹훅 주소 포함)은 그대로 있습니다. 파일 권한 · 소유자 · 디스크를 확인하세요(30초마다 다시 읽고, 읽히면 저장이 다시 열립니다).` };
}
/**
 * '스캔 보고 끊김' 판정 대상 — 스캔 배정이 있는 에이전트 + 이 포탈. v3.75.0: 데모 엣지(mock- — mock/demo/ipscan.js 의 배정)는 뺀다 —
 *   live 로 바꾸면 데모 보고가 멈춰 '끊김' 이 실제 메일 · 채팅으로 나간다. v3.76.0(재반증 N2): 'mock-' 접두가 아니라 시드가 쓴 이름만 뺀다 — 사람이 'mock-lab' 으로 지은 엣지는 끊김을 알린다.
 */
export function scanStaleTargets() {
  // 재반증 3차 C3: 시드 이름이어도 사람이 개별 토큰을 발급했으면 사람 엣지다(끊김을 알린다). 토큰 목록을 못 읽으면 시드 이름은 모두 뺀다(데모 경보가 실제 채널로 가지 않게).
  const claimed = humanClaimedAgentNames();
  const demo = (n) => isSeededDemoEdge(n) && !(claimed && claimed.has(String(n ?? '').trim().toLowerCase()));
  const agents = listScanAgents().filter((a) => !demo(a.name));
  if (!agents.some((a) => a.name === LOCAL)) agents.unshift({ name: LOCAL, ...loadScanSettings(LOCAL) });
  return agents;
}

export function loadAlertConfig() {
  if (cache) return cache;
  const rr = _cfgReader.read();
  if (rr.kind === 'read-error') {
    if (!_cfgReadErr) _cfgReadErr = { at: Date.now(), code: String(rr.error?.code || 'read-error').slice(0, 32) };
    return structuredClone(DEFAULTS);   // 캐시하지 않는다 — 저장은 saveAlertConfig 가 거절한다
  }
  _cfgReadErr = null;
  cache = structuredClone(DEFAULTS);
  try {
    if (rr.kind === 'ok') {
      const s = openSecretsDeep(JSON.parse(rr.value), URL_SECRET_FIELDS);
      cache = {
        channels: {
          slack: { ...DEFAULTS.channels.slack, ...s.channels?.slack },
          webhook: { ...DEFAULTS.channels.webhook, ...s.channels?.webhook },
          teams: { ...DEFAULTS.channels.teams, ...s.channels?.teams },
          email: { ...DEFAULTS.channels.email, ...s.channels?.email }, // v2.479(감사 코어 B-1): 로드에서 탈락돼 메일 알림이 죽어 있었다
        },
        rules: { ...DEFAULTS.rules, ...(s.rules || {}) },
        // v2.607 TIM2607-03: 로드에서도 저장과 같은 범위로 좁힌다 — 손으로 고친 파일·복원한 백업의 '15s' 가 그대로
        //   `Math.max(15, '15s' || 60)` = NaN → setInterval(NaN) = **1ms** 주기가 됐다(재현: 'engine started (every NaNs)').
        //   숫자 아님·빈 값은 기본값(clampSetting — v2.595 규약).
        cooldownMin: clampSetting(s.cooldownMin, { min: 1, max: 10_080, def: DEFAULTS.cooldownMin }),
        intervalSec: clampSetting(s.intervalSec, { min: 15, max: ALERT_INTERVAL_MAX_SEC, def: DEFAULTS.intervalSec }),
        suppressWindowMin: clampSetting(s.suppressWindowMin, { min: 0, max: 10_080, def: DEFAULTS.suppressWindowMin }),
        ipamQuietAgents: cleanQuietAgents(s.ipamQuietAgents),   // v3.1.0
      };
    }
  } catch (e) { preserveCorrupt(FILE, e.message); /* defaults */ }
  return cache;
}
export function saveAlertConfig(body = {}) {
  const ref = alertConfigWriteRefusal();   // 103회차 F12
  if (ref) throw Object.assign(new Error(ref.reason), { status: 409, code: ref.code, readError: true });
  const cur = loadAlertConfig();
  const next = {
    channels: {
      slack: { enabled: !!body.channels?.slack?.enabled, url: body.channels?.slack?.url ?? cur.channels.slack.url },
      webhook: { enabled: !!body.channels?.webhook?.enabled, url: body.channels?.webhook?.url ?? cur.channels.webhook.url },
      teams: { enabled: !!body.channels?.teams?.enabled, url: body.channels?.teams?.url ?? (cur.channels.teams?.url || '') },
      email: { enabled: !!body.channels?.email?.enabled }, // v2.479: 저장에서도 탈락(웹 체크박스가 저장 직후 풀리던 원인)
    },
    rules: mergeRules(cur.rules, body.rules),
    cooldownMin: Math.max(1, Number(body.cooldownMin) || cur.cooldownMin),
    // v2.595(감사 T2595-01): 상한 1일 — 24.8일을 넘기면 setInterval 이 1ms 틱이 되고 저장값이라 재시작해도 남는다.
    intervalSec: Math.min(ALERT_INTERVAL_MAX_SEC, Math.max(15, Number(body.intervalSec) || cur.intervalSec)),
    // v2.607 WEB2607-04: 빈 칸('')은 '미지정' 이다 — 예전 `Number('') || 0` 은 빈 칸 저장을 0(= 억제 끔)으로 바꿨다.
    //   명시적 0 만 값이다(v2.596 규약: numOrNull(v) ?? cur).
    suppressWindowMin: Math.max(0, numOrNull(body.suppressWindowMin) ?? (cur.suppressWindowMin ?? 5)),
    // v3.1.0: 본문에 없으면 이전 값 유지(다른 화면의 저장이 지우지 않게)
    ipamQuietAgents: Array.isArray(body.ipamQuietAgents) ? cleanQuietAgents(body.ipamQuietAgents) : cleanQuietAgents(cur.ipamQuietAgents),
  };
  atomicWriteFileSync(FILE, JSON.stringify(sealSecretsDeep(next, undefined, URL_SECRET_FIELDS), null, 2), { mode: 0o600 });
  cache = next; // 메모리는 평문(sealSecretsDeep 는 복제본을 봉인한다)
  rescheduleAlertEngine(); // 주기(intervalSec) 변경 즉시 반영 — 이전엔 재시작 전까지 저장만 되고 무시됐다
  return next;
}

/** 값을 못 읽어 판정 보류된 발생 알림을 유지하는 최대 시간(v2.598) — 넘으면 해소 알림 없이 끊는다. */
export const HELD_MAX_MS = 6 * 3600_000;
/**
 * v2.720(감사 B1-01): 지금 값을 읽지 못한 vCenter — 그 vCenter 의 alarm/host/ds 알림은 해소 판정을 보류한다.
 * v2.768(점검 R3-C5-03): 공용 판정 `metrics/unreadVcenters.js unreadVcenterReasons`(점검중·연결 불가·**낡은 위임 보고**)에
 *   첫 수집 중(pending)·비활성(disabled)을 더한다. 예전 상태 목록 사본은 stale 을 몰라, 엣지가 push 를 멈춘 위임 vCenter 의
 *   마지막 값(DS 92% 등)을 '지금 발생 중' 으로 쿨다운마다 재발송했고 실제 복구 뒤에도 해소하지 못했다(healthReport 는 같은
 *   데이터를 '확인 불가' 로 센다 — 판정 두 벌이었다). sampler 처럼 pending 을 빼야 할 이유(전체 합계 차단)는 알림엔 없다.
 */
const UNREAD_VC_EXTRA_STATUS = new Set(['pending', 'disabled']);
export function unreadVcenterIds(snap) {
  const out = new Set(unreadVcenterReasons(snap).keys());
  for (const v of snap?.vcenters || []) if (v && v.id != null && UNREAD_VC_EXTRA_STATUS.has(v.status)) out.add(String(v.id));
  return out;
}
const UNREAD_VC_KEY_RE = /^(alarm|host|ds|gpualloc):/;   // 45회차 F1: 수집 꺼짐 · 장기 장애로 인벤토리가 비면 gpualloc 도 노드가 사라져 '해소' 로 기록됐다

/*
 * v2.769(점검 R4-D1-5): '엣지 보고 끊김'(vcstale:) 판정 기준 시각 = max(receivedAt, 프로세스 기동 시각).
 *   receivedAt 은 central-inventory.json 에 영속되므로, 중앙이 SITE_STALE_MS(기본 5분) 넘게 내려가 있다 올라오면 전 위임 vCenter 가
 *   낡은 것으로 보여 첫 평가(기동 8초 뒤)가 위임 vCenter 수만큼 경고를 내고 엣지의 다음 push 에 해소했다 — 원인은 중앙 정지였다.
 *   기동 뒤 SITE_STALE_MS 동안은 엣지가 보고할 기회가 없었으므로 끊김으로 단정하지 않는다. 경보·호스트·DS 신규 억제(fresh)는 그대로다
 *   (기동 직후 값도 지금 값이 아니다).
 */
let processStartMs = Date.now();
export function _setProcessStartForTest(ms) { processStartMs = Number(ms) || Date.now(); }
/** 위임 보고 끊김을 알릴 만큼 낡았는가(순수 — 기준 = max(receivedAt, 기동 시각)). */
export function vcStaleAlertDue(receivedAt, { now = Date.now(), startedAt = processStartMs, staleMs = SITE_STALE_MS } = {}) {
  const at = numOrNull(receivedAt);
  const basis = Math.max(at != null && at > 0 ? at : 0, Number(startedAt) || 0);
  return now - basis > staleMs;
}

/**
 * v3.28.1 — 클러스터 오버커밋 경보 판정(순수). value 는 **읽은 VM 만의 할당 합**으로 낸 값이라 최소값이다.
 *   · 최소값으로 이미 임계 이상 → 'fire'(못 읽은 VM 을 더해도 내려가지 않는다 — 참인 경보)
 *   · 임계 미만인데 못 읽은 VM 이 있다 → 'held'(모름 — 새로 내지도 '해소' 하지도 않는다. 같은 절의 용량 미상 호스트 규칙과 같은 보류 · HELD_MAX_MS 시한)
 *   · 임계 미만이고 다 읽었다 → 'ok'
 * 예전에는 못 읽은 VM 을 0 으로 더해 할당이 작게 잡혀 경보가 안 나거나 발생 중이던 경보가 거짓 '해소' 로 나갔다.
 * @returns {'fire'|'held'|'ok'}
 */
export function overcommitVerdict(value, threshold, unknown) {
  if (Number(value) >= Number(threshold)) return 'fire';
  return (numOrNull(unknown) || 0) > 0 ? 'held' : 'ok';
}
/** 경보 본문 꼬리 — 못 읽은 VM 이 있으면 최소값임을 밝힌다. */
function partialNote(unknown, what) {
  const n = numOrNull(unknown) || 0;
  return n > 0 ? ` · ${what} 미상 VM ${n}대 제외(최소값)` : '';
}

/** Evaluate rules against a snapshot → array of { key, severity, title, detail }. */
export function evaluate(snap, cfg = loadAlertConfig(), extra = null) {
  const out = [];
  // 판정 보류 키(값을 못 읽음) — 발생 중이면 해소하지 않는다. 배열 원소가 아니라 숨은 속성이다(기존 소비처·비교 무변경).
  const held = new Set();
  Object.defineProperty(out, 'held', { value: held, enumerable: false });
  // v3.8.1: 키 앞부분으로 보류(이번 회차에 그 종류 전체를 판정하지 못했다 — 어떤 키가 발생 중인지 평가 쪽은 모른다).
  const heldPrefixes = new Set();
  Object.defineProperty(out, 'heldPrefixes', { value: heldPrefixes, enumerable: false });
  const heldPrefixExempt = new Set();   // 130회차: 접두 보류에서 빼는 더 긴 접두(읽힌 vCenter 의 것 — 아래 오버커밋 절)
  Object.defineProperty(out, 'heldPrefixExempt', { value: heldPrefixExempt, enumerable: false });
  // 결정(56~75 남긴 것) 62: 중복 IP 묶음 회차에 보류한 IP 별 키(held 의 부분집합) — 보류 시한을 넘기면 '해소' 가 아니라 '묶음으로 대체' 로 정리 기록한다.
  const bundled = new Set();
  Object.defineProperty(out, 'bundled', { value: bundled, enumerable: false });
  // v2.607 LEFT2607-04: REST 폴백으로 수집된 vCenter 는 경보를 **조회하지 않았다**(restClient.js alarmsUnknown:true —
  //   alarms:[] 는 '경보 0건' 이 아니다). 예전엔 그 vCenter 의 발생 중 위험 알람이 목록에서 빠졌다는 이유로 '해소' 알림이
  //   나갔다. 그 vCenter 의 경보 해소 판정을 보류한다(tick 이 st.alert.vcenterId 로 본다 — 키에는 vCenter 축이 없다).
  const alarmsHeldVc = new Set((snap.vcenters || []).filter((v) => v && v.alarmsUnknown === true && v.id != null).map((v) => String(v.id)));
  Object.defineProperty(out, 'alarmsHeldVcenters', { value: alarmsHeldVc, enumerable: false });
  // v2.720(감사 B1-01): 지금 값을 읽지 못한 vCenter(연결 불가·점검중·첫 수집 중·비활성)의 alarm/host/ds 항목이 목록에서
  //   빠진 것은 '복구' 가 아니라 '모름' 이다 — LASTGOOD_HOLD(6시간)가 지나 인벤토리를 비운 vCenter 가 그 예다. tick 이
  //   st.alert.vcenterId 로 보류한다(HELD_MAX_MS 규칙 그대로).
  const unreadVc = unreadVcenterIds(snap);
  Object.defineProperty(out, 'unreadVcenters', { value: unreadVc, enumerable: false });
  // v2.768(점검 R3-C5-03): 낡은 위임 보고 vCenter 의 alarm/host/ds 는 **새로 내지 않는다**(엣지가 마지막에 보낸 값이지 지금 값이
  //   아니다). 이미 발생 중인 것은 목록에서 빠지지만 위 unreadVc 로 해소가 보류된다(HELD_MAX_MS 규칙 그대로) — 재발송도 없다.
  const reasons = unreadVcenterReasons(snap);
  const staleVc = new Set([...reasons].filter(([, r]) => r === 'stale').map(([id]) => id));
  // 126회차(재현): v2.768 은 신규 억제를 stale(낡은 위임)에만 걸었다 — **점검중**(직전 캐시를 기한 없이 서빙) · **수집 실패 이월**(LASTGOOD — 최대 6시간)
  //   vCenter 의 마지막 값(DS 92% · 끊긴 호스트 · 위험 경보)은 목록에 계속 실려 쿨다운마다 '지금 발생 중' 으로 재발송됐다(점검중은 끝없이).
  //   공용 판정의 세 사유 전부를 '지금 값이 아니다' 로 본다 — 이미 발생 중인 것은 unreadVc 로 해소가 보류되고(HELD_MAX_MS) 다시 읽히면 그때 판정한다.
  const fresh = (x) => !reasons.has(String(x?.vcenterId ?? ''));
  // v2.720(감사 B1-01): 상한으로 잘린 꼬리는 '발생 중인데 이번 목록에 안 실린 것' 이다 — 순서만 바뀌어 101번째로 밀린
  //   알림을 해소로 기록하고 다시 들어오면 새 알림으로 재발송하던 것. 잘린 항목의 키를 판정 보류로 둔다.
  const holdTail = (list, cap, keyOf) => { for (const x of list.slice(cap)) { const k = keyOf(x); if (k) held.add(k); } return list.slice(0, cap); };
  const R = cfg.rules;
  if (R.criticalAlarms?.enabled) {
    for (const a of holdTail((snap.alarms || []).filter((x) => x.severity === 'critical' && fresh(x)), 100, (x) => `alarm:${x.id || x.name}`)) {
      out.push({ key: `alarm:${a.id || a.name}`, vcenterId: a.vcenterId || '', severity: 'critical', title: `위험 알람: ${a.name || a.entity || ''}`, detail: `${a.vcenterId || ''} ${a.entity || ''} ${a.status || ''}`.trim() });
    }
  }
  if (R.vcenterDown?.enabled) {
    for (const v of (snap.vcenters || []).filter((x) => x.status === 'unreachable')) {
      // 수집 작업자 장애가 유예를 넘겨 이어진 경우(code WORKER_*) — vCenter 에 닿지 못한 것이 아니다. 제목이 그것을 말한다(키는 같다 — 해소 · 쿨다운 기억이 이어진다).
      const byWorker = typeof v.code === 'string' && v.code.startsWith('WORKER_');
      out.push({ key: `vc:${v.id}`, vcenterId: v.id, severity: 'critical', title: byWorker ? `수집 작업자 장애로 수집 못 함: ${v.name || v.id}` : `vCenter 수집 실패: ${v.name || v.id}`, detail: v.error || '연결 불가' });
    }
    // 멈춘 수집 작업자(계속 죽어 포탈이 그 vCenter 를 되가져왔다) — 수집은 이어지지만 사람이 봐야 한다(재점검 운영 4 · 반증 E-6: 설정 화면을 열어야만 보였다).
    //   상태는 스냅샷에 없어 호출부가 넘긴다(extra.workers — collectWorkersHealthStatus). 안 넘기면 판정하지 않는다(해소로 치지 않게 접두를 보류).
    //   extra 자체를 안 넘긴 호출(이 평가만 보는 시험 · 다른 호출부)은 이 종류를 다루지 않는다 — 보류도 알림도 없다. 알림 엔진은 늘 넘긴다(못 읽으면 workers:null → 보류).
    if (extra && !extra.workers) heldPrefixes.add('cworker:');
    else if (extra?.workers?.enabled) {
      for (const h of (Array.isArray(extra.workers.halted) ? extra.workers.halted : []).slice(0, 16)) {
        if (!h || typeof h.name !== 'string') continue;
        out.push({ key: `cworker:${h.name}`, vcenterId: '', severity: 'warning', title: `수집 작업자 멈춤: ${h.name}`,
          detail: `${String(h.reason || '사유 미상').slice(0, 300)} — ${h.vcenters === 0 ? '맡은 vCenter 는 없습니다' : `담당 vCenter ${Number.isFinite(h.vcenters) ? h.vcenters : '?'}곳은 이 포탈이 직접 수집 중입니다`}(${h.kind === 'version' ? '포탈을 재시작하면 작업자가 다시 뜹니다' : '설정 › 수집 작업자에서 원인을 확인하고 ‘다시 시도’'})` });
      }
    }
    // v2.768(점검 R3-C5-03): 위임 엣지의 보고 끊김은 '수집 실패(위험)' 가 아니라 '확인 불가' 다(healthReport 와 같은 판단) —
    //   별도 키(vcstale:)·warning 으로 알린다. vc: 키를 쓰면 엣지가 다시 unreachable 을 보낼 때 같은 키가 위험으로 바뀌며
    //   쿨다운·해소 기억이 섞인다. 판정은 공용 unreadVcenterReasons 의 'stale'(점검중·연결 불가가 우선) 한 벌.
    for (const v of snap.vcenters || []) {
      if (!v || v.id == null || !staleVc.has(String(v.id))) continue;
      // 수집 작업자 장애로 잠깐 오래된 직접 수집 vCenter(store 가 staleBy 를 싣는다) — '엣지 보고 끊김' 이 아니다. 유예(몇 분) 안에 회복하거나 수집 실패로 올라가므로 여기서는
      //   알리지 않고 보류한다(해소로 기록하지도 않는다 — 경보 · 호스트 · DS 알림은 위 fresh() 가 이미 보류한다).
      if (v.staleBy === 'collect-worker') { held.add(`vcstale:${v.id}`); continue; }
      // v2.769(점검 R4-D1-5): 중앙 재기동 직후 일괄 경고 방지(위 vcStaleAlertDue). 기동 전부터 발생 중이던 것은 해소로 기록하지 않고 보류한다.
      if (!vcStaleAlertDue(v.receivedAt)) { held.add(`vcstale:${v.id}`); continue; }
      const at = numOrNull(v.receivedAt);
      out.push({ key: `vcstale:${v.id}`, vcenterId: String(v.id), severity: 'warning', title: `엣지 보고 끊김: ${v.name || v.id}`,
        detail: `${v.collectedBy ? `${v.collectedBy} · ` : ''}마지막 보고 ${at != null && at > 0 ? new Date(at).toISOString() : '시각 미상'} — 이 vCenter 의 경보·호스트·데이터스토어 알림은 보고가 다시 올 때까지 판정하지 않습니다` });
    }
  }
  if (R.hostDisconnected?.enabled) {
    for (const h of holdTail((snap.hosts || []).filter((x) => x.connectionState === 'DISCONNECTED' && fresh(x)), 100, (x) => `host:${x.id}`)) {
      out.push({ key: `host:${h.id}`, vcenterId: h.vcenterId || '', severity: 'warning', title: `호스트 연결 끊김: ${h.name}`, detail: `${h.vcenterId} / ${h.cluster || ''}` });
    }
  }
  if (R.datastorePct?.enabled) {
    const th = Number(R.datastorePct.threshold) || 90;
    // v2.598(감사 RECENT2598-03 — 재현): vCenter REST 폴백은 사용량을 못 읽은 DS 를 usagePct:null 로 준다(v2.597 C2597-08).
    // 예전 `(x.usagePct || 0) >= th` 는 그것을 0% 로 읽어 **발생 중이던 용량 알림을 '해소' 로 보냈다**. 못 읽은 값은 초과도
    // 정상도 아니다 — 판정 보류(held)로 두고 tick 이 해소하지 않는다(bmusage·PDU F5 와 같은 규약).
    for (const d of snap.datastores || []) if (numOrNull(d.usagePct) == null && d.id != null) held.add(`ds:${d.id}`);
    for (const d of holdTail((snap.datastores || []).filter((x) => numOrNull(x.usagePct) != null && Number(x.usagePct) >= th && fresh(x)), 200, (x) => (x.id != null ? `ds:${x.id}` : null))) {
      out.push({ key: `ds:${d.id}`, vcenterId: d.vcenterId || '', severity: d.usagePct >= 95 ? 'critical' : 'warning', title: `데이터스토어 용량 ${d.usagePct}%: ${d.name}`, detail: `${d.vcenterId} · 여유 ${d.freeGB}GB` });
    }
  }
  // v2.939 개선 6: 법인 GPU 할당률(GPU 할당율 화면 · 엑셀과 같은 계층 합계 — gpu/allocTree.js). 모르는 값이 섞여 할당률이 없거나
  //   지금 값을 읽지 못한 법인(unreadVc · 낡은 위임 보고)은 판정 보류(held — 해소로 기록하지 않는다). 계층이 상한으로 잘렸으면 어느 법인이
  //   덜 셌는지 몰라 전부 보류한다(새로 내지도 해소하지도 않는다).
  if (R.gpuAllocPct?.enabled) {
    const th = Number(R.gpuAllocPct.threshold) || 90;
    const tree = buildGpuAllocTree(snap);
    if (tree.truncated) heldPrefixes.add('gpualloc:');   // 45회차 F2: 주석대로 '전부' — GPU 호스트가 통째로 잘린 법인은 루프에 없어 해소로 나갔다
    for (const vc of tree.vcenters) {
      const key = `gpualloc:${vc.id}`;
      const t = vc.totals;
      if (tree.truncated || unreadVc.has(String(vc.id)) || staleVc.has(String(vc.id)) || numOrNull(t.allocPct) == null) { held.add(key); continue; }
      if (t.allocPct < th) continue;
      const over = numOrNull(t.spareGB) != null && t.spareGB < 0;
      out.push({ key, vcenterId: vc.id, severity: over ? 'critical' : 'warning', title: `GPU 할당률 ${t.allocPct}%: ${vc.name || vc.id}`,
        detail: `${vc.id} · 할당 ${t.allocGB} / 전체 ${t.capGB} GB · 예비 ${t.spareGB} GB${over ? ' — 할당이 용량을 넘음(확인 필요)' : ''} · GPU ${t.gpus}장 · 호스트 ${t.hosts}대` });
    }
    // 44회차 R3(반증 — 재현): GPU 호스트가 전부 끊긴 법인은 계층 노드가 없다 — 위 루프에 없어 발생 중이던 알림이 '해소' 로 나갔다. 일부만 끊긴 법인과 같이 보류.
    for (const id of Object.keys(tree.hostsDownByVc || {})) held.add(`gpualloc:${id}`);
  }
  // v3.1.0(설계 ipam-alerts-mac-dns ③): IP 충돌 의심 — VM 의 IP 에 그 VM 의 NIC 이 아닌 MAC 이 연속 N회 응답(판정 ipam/conflict.js 하나).
  //   모르는 것(NIC MAC 미수집 · 여러 VM · 지난 스캔에 못 봄 · MAC 이 지워짐) · 지금 값을 못 읽은 vCenter 의 VM 은 판정 보류(held — 해소로 기록하지 않는다).
  //   판정은 규칙을 꺼도 한다(대장 · 추천 카드 표시 — ipam/conflictState.js). 알림만 규칙을 따른다.
  {
    const results = getScanResults();
    const scanOf = (ip) => (Object.prototype.hasOwnProperty.call(results, ip) ? results[ip] : null);
    const reps = getAgentReports() || {};
    const lastScanOf = (a) => { const k = a || '__local__'; return Object.prototype.hasOwnProperty.call(reps, k) ? numOrNull(reps[k]?.at) : null; };
    const { suspects, unknown } = findConflicts(snap, scanOf, { streak: R.ipamConflict?.threshold, macIpCount, lastScanOf });
    setConflictSuspects(suspects);
    if (R.ipamConflict?.enabled) {
      for (const u of unknown) held.add(`ipconflict:${u.ip}`);
      for (const c of suspects) {
        const key = `ipconflict:${c.ip}`;
        if (unreadVc.has(String(c.vm.vcenterId)) || staleVc.has(String(c.vm.vcenterId))) { held.add(key); continue; }
        const scanner = !c.agent || c.agent === '__local__' ? '이 포탈' : c.agent;
        out.push({ key, vcenterId: c.vm.vcenterId, scanAgent: c.agent || '__local__', severity: 'critical', title: `IP 충돌 의심: ${c.ip} (${c.vm.name || c.vm.id})`,
          detail: `${c.vm.vcenterId} · VM 의 NIC MAC ${c.vmMacs.join(', ')} 이 아닌 ${c.mac}${c.vendor ? `(${c.vendor})` : ''} 이 연속 ${c.seen}회 응답 — 스캐너(${scanner})의 이웃 표`
            + `${c.otherVm ? ` · 그 MAC 은 다른 VM(${c.otherVm.name || c.otherVm.id}) 의 NIC 입니다` : ''} · 같은 IP 를 두 장비가 쓰거나 VM 의 IP 보고가 오래됐을 수 있습니다` });
      }
    }
  }
  // v3.7.0(재설계 묶음 라): IP 관리 바로 알림 — 중복 IP · 대역 가득 참 · 스캔 보고 끊김(판정 ipam/instantAlerts.js). 대장은 store 가 30초마다 만드는
  //   캐시(같은 세대면 그대로)를 읽는다 — 규칙을 켠 경우에만. 실패는 격리한다(다른 규칙 평가를 막지 않는다).
  // v3.8.1: 원장은 **캐시에 있을 때만** 읽는다(peekIpamRows) — 없으면(새 스냅샷 직후 원장 동기화가 아직 안 끝남) 그 회차는 판정을 보류한다
  //   (발생 중인 중복 · 가득 참은 해소로 기록하지 않는다 — heldPrefixes). 예전에는 그 자리에서 원장을 동기로 다시 만들어 평가 주기마다 이벤트 루프를 막을 수 있었다.
  //   캐시가 있으면 listSubnets 도 같은 원장 캐시를 쓴다(대역 목록 기억 — 다시 만들지 않는다).
  if (R.ipamDuplicate?.enabled || R.ipamSubnetFull?.enabled) {
    try {
      const led = peekIpamRows(snap, '', null);
      if (!led) {
        if (R.ipamDuplicate?.enabled) heldPrefixes.add('ipdup:');
        if (R.ipamSubnetFull?.enabled) heldPrefixes.add('ipfull:');
      } else {
        if (R.ipamDuplicate?.enabled) {
          const d = duplicateAlerts(led.rows, { unreadVc: new Set([...unreadVc, ...staleVc]) });
          for (const k of d.held) held.add(k);
          for (const k of d.bundled || []) bundled.add(k);
          for (const x of d.alerts.slice(0, 300)) out.push(x);
        }
        // 62회차(60회차 F3 의 형제 — 재현): 상한 300 을 넘은 꼬리는 '발생 중인데 이번 목록에 안 실린 것' 이다 — slice 로 버리면 순서가 밀린
        //   발생 중 '대역 가득 참' 이 해소로 기록 · 발송됐다(305개 중 5개). 다른 상한 목록과 같이 holdTail(판정 보류).
        if (R.ipamSubnetFull?.enabled) for (const x of holdTail(subnetFullAlerts(withSubnetNotes(listSubnets(snap, '', null)), { threshold: R.ipamSubnetFull.threshold }), 300, (a) => a.key)) out.push(x);
      }
    } catch (e) {
      // 평가 실패도 '해소' 가 아니다 — 보류한다.
      heldPrefixes.add('ipdup:'); heldPrefixes.add('ipfull:');
      console.warn(`[alerts] IP 관리 바로 알림 평가 실패: ${e?.message || e}`);
    }
  }
  if (R.ipamScanStale?.enabled) {
    try {
      const agents = scanStaleTargets();
      const st = scanStaleAlerts(agents, getAgentReports() || {}, { threshold: R.ipamScanStale.threshold, label: (a) => (a === LOCAL ? '이 포탈' : a) });
      for (const k of st.held) held.add(k);
      for (const x of st.alerts) out.push(x);
    } catch (e) { console.warn(`[alerts] 스캔 보고 끊김 평가 실패: ${e?.message || e}`); }
  }
  if (R.ramOvercommitPct?.enabled || R.vcpuPerCore?.enabled) {
    const byC = new Map();
    for (const h of snap.hosts || []) {
      const k = `${h.vcenterId} ${h.cluster || 'standalone'}`;
      const c = byC.get(k) || { name: h.cluster || 'standalone', vc: h.vcenterId, cores: 0, memGB: 0, vm: newVmSum(), capUnknown: 0 };
      // 2차 공통 기능 점검 9회차: 못 읽은 용량(연결 끊긴 호스트 · REST 폴백)을 0 으로 더하면 분모만 줄어 그 클러스터 VM 들의 할당은 그대로라
      //   **오버커밋을 부풀린 거짓 알림**이 났다(CLAUDE.md '부분 합은 정상에도 장애에도 넣지 않는다'). 판정은 용량 도구(routes/api/toolsCapacity.js ·
      //   v2.733 C2-06)와 같은 store.hostCapacityKnown 하나 — 못 읽은 호스트가 하나라도 있으면 그 클러스터의 오버커밋 판정은 건너뛴다.
      if (hostCapacityKnown(h)) { c.cores += h.cpuCores; c.memGB += h.memTotalMB / 1024; } else c.capUnknown++;
      byC.set(k, c);
    }
    for (const v of snap.vms || []) {
      if (v.powerState !== 'POWERED_ON' || v.template) continue;
      const k = `${v.vcenterId} ${v.cluster || 'standalone'}`;
      // v3.28.1: 못 읽은 cpuCount · memMB(null · '')를 0 으로 더하지 않는다 — 합은 읽은 VM 만(= 최소값)이고 못 읽은 수는 c.vm.vcpuUnknown · memUnknown.
      const c = byC.get(k); if (c) vmSumAdd(c.vm, v);
    }
    // 126회차(재현): 지금 값을 읽지 못한 vCenter(점검중 · 수집 실패 · 낡은 위임 · 첫 수집 중 · 비활성 — unreadVc)의 클러스터는 판정하지 않는다.
    //   예전에는 ① 그 vCenter 의 마지막 인벤토리로 오버커밋을 새로 내고 쿨다운마다 재발송했고(alarm/host/ds 와 달리 stale 도 거르지 않았다)
    //   ② 보존 창을 넘겨 인벤토리가 비면 클러스터가 byC 에서 사라져 발생 중이던 알림이 **'해소'** 로 나갔다(45회차 F1 gpualloc 과 같은 꼴 —
    //   이 키들은 vcenterId 필드가 없어 tick 의 UNREAD_VC_KEY_RE 보류에도 걸리지 않았다). 키가 `<종류>:<vCenter id>:<클러스터>` 라 접두로 보류한다
    //   (사라진 클러스터까지 덮는다 · 범위 판정 routes/admin/opsSettings.js alertVcenterOf 와 같은 접두 대조).
    for (const id of unreadVc) {
      if (R.ramOvercommitPct?.enabled) heldPrefixes.add(`ramoc:${id}:`);
      if (R.vcpuPerCore?.enabled) heldPrefixes.add(`vcpuoc:${id}:`);
    }
    // 130회차(126 반증 — 재현): vCenter id 에는 콜론이 올 수 있다(v2.598 규약 — routes/admin/opsSettings.js alertVcenterOf · GPU 오버레이의 최장 접두 대조).
    //   못 읽은 vCenter 'a' 의 접두 `ramoc:a:` 가 **읽힌** vCenter 'a:b' 의 키 `ramoc:a:b:<클러스터>` 까지 덮어, 'a:b' 에서 실제로 해소된 오버커밋이
    //   'a' 를 못 읽는 동안 발생 중으로 남고 시한(HELD_MAX_MS) 뒤 해소 알림 없이 끊겼다. 읽힌 vCenter 의 접두를 따로 실어 **더 긴 접두가 이기게** 한다(tick).
    for (const v of snap.vcenters || []) {
      const id2 = v && v.id != null ? String(v.id) : '';
      if (!id2 || unreadVc.has(id2) || ![...unreadVc].some((id) => id2.startsWith(`${id}:`))) continue;
      heldPrefixExempt.add(`ramoc:${id2}:`); heldPrefixExempt.add(`vcpuoc:${id2}:`);
    }
    for (const c of byC.values()) {
      if (unreadVc.has(String(c.vc))) continue;   // 126회차: 위 접두 보류 — 새로 내지도 해소하지도 않는다
      // 9회차 보완: 판정을 건너뛴 클러스터는 '해소' 가 아니라 '모름' 이다 — 이미 발생 중인 오버커밋 알림이 호스트 하나가 끊긴 순간
      //   거짓 '해소' 알림을 내지 않게 보류 키로 둔다(HELD_MAX_MS 시한 그대로 — 오래 못 읽으면 알림 없이 끊긴다).
      if (c.capUnknown) {
        if (R.ramOvercommitPct?.enabled) held.add(`ramoc:${c.vc}:${c.name}`);
        if (R.vcpuPerCore?.enabled) held.add(`vcpuoc:${c.vc}:${c.name}`);
      }
      // v3.28.1: 할당 합은 읽은 VM 만의 합(최소값)이다 — 판정은 overcommitVerdict 하나(최소값으로 이미 임계 이상 → 발생 · 미달인데 못 읽은 VM 이 있으면 모름 → 보류).
      if (R.ramOvercommitPct?.enabled && c.memGB > 0 && !c.capUnknown) {
        const key = `ramoc:${c.vc}:${c.name}`;
        const th = Number(R.ramOvercommitPct.threshold) || 120;
        const pct = Math.round(((c.vm.memMB / 1024) / c.memGB) * 100);
        const vd = overcommitVerdict(pct, th, c.vm.memUnknown);
        if (vd === 'fire') out.push({ key, severity: 'warning', title: `RAM 오버커밋 ${c.vm.memUnknown ? '≥ ' : ''}${pct}%: ${c.name}`, detail: `${c.vc} · 할당 ${Math.round(c.vm.memMB / 1024)}/${Math.round(c.memGB)}GB${partialNote(c.vm.memUnknown, '메모리')}` });
        else if (vd === 'held') held.add(key);
      }
      if (R.vcpuPerCore?.enabled && c.cores > 0 && !c.capUnknown) {
        const key = `vcpuoc:${c.vc}:${c.name}`;
        const th = Number(R.vcpuPerCore.threshold) || 5;
        const ratio = Number((c.vm.vcpu / c.cores).toFixed(1));
        const vd = overcommitVerdict(ratio, th, c.vm.vcpuUnknown);
        if (vd === 'fire') out.push({ key, severity: 'warning', title: `vCPU:코어 ${c.vm.vcpuUnknown ? '≥ ' : ''}${ratio}:1: ${c.name}`, detail: `${c.vc} · vCPU ${c.vm.vcpu}/코어 ${c.cores}${partialNote(c.vm.vcpuUnknown, 'vCPU')}` });
        else if (vd === 'held') held.add(key);
      }
    }
  }
  return out;
}

/**
 * 동시 다운 감지(상태 전이) — 직전 스냅샷에서 POWERED_ON이던 VM이 현재 POWERED_OFF로
 * 바뀐 수를 vCenter별로 집계해 임계 이상이면 위험 알림. 호스트/스토리지/클러스터 장애 징후.
 * 순수 함수: prevPower(Map: vmId→powerState)와 현재 snap을 받아 알림 배열 반환.
 * 주의: '현재 스냅샷에 존재하며 OFF로 바뀐' VM만 센다 → vCenter 수집 실패(VM 누락)로 인한
 * 오탐을 방지(누락 VM은 전이로 보지 않음).
 */
export function detectMassPowerOff(prevPower, snap, ruleOrThreshold = 10) {
  const out = [];
  if (!prevPower || !prevPower.size) return out;
  // 3번째 인자: 숫자(전역 임계, 하위호환) 또는 규칙객체 { threshold, perVcenter:{vcId:임계} }.
  const rule = (ruleOrThreshold && typeof ruleOrThreshold === 'object') ? ruleOrThreshold : { threshold: ruleOrThreshold };
  const defTh = Math.max(2, Number(rule.threshold) || 10);
  const per = rule.perVcenter || {};
  const thFor = (vc) => { const t = Number(per[vc]); return Number.isFinite(t) && t >= 1 ? Math.round(t) : defTh; };
  const byVc = new Map();
  for (const v of snap.vms || []) {
    if (v.template) continue;
    if (prevPower.get(v.id) === 'POWERED_ON' && v.powerState === 'POWERED_OFF') {
      const g = byVc.get(v.vcenterId) || []; g.push(v); byVc.set(v.vcenterId, g);
    }
  }
  for (const [vc, list] of byVc) {
    const th = thFor(vc);
    if (list.length < th) continue;
    const byHost = {};
    for (const v of list) { const h = v.host || '?'; byHost[h] = (byHost[h] || 0) + 1; }
    const hostStr = Object.entries(byHost).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([h, n]) => `${h}:${n}대`).join(', ');
    const names = list.slice(0, 8).map((v) => v.name).join(', ');
    out.push({
      key: `massoff:${vc}`, severity: 'critical',
      title: `VM 동시 다운 ${list.length}대: ${vc}`,
      detail: `직전 수집 이후 ${list.length}대가 동시에 전원 OFF(임계 ${th}대). 호스트별 ${hostStr}. 대상 ${names}${list.length > 8 ? ` 외 ${list.length - 8}대` : ''}. 호스트/스토리지/클러스터 장애 의심.`,
    });
  }
  return out;
}

/** 이상동작 탐지(동시 다운) 설정 조회 — 전역 임계 + vCenter별 임계. */
export function getAnomalySettings() {
  const cfg = loadAlertConfig();
  const r = cfg.rules.massVmPowerOff || { enabled: true, threshold: 10, perVcenter: {} };
  return { enabled: r.enabled !== false, threshold: r.threshold ?? 10, perVcenter: r.perVcenter || {}, intervalSec: cfg.intervalSec };
}

/** 이상동작 탐지 설정 저장 — 채널/쿨다운 등 기존 알림 설정은 보존하고 동시다운 규칙만 갱신. */
export function saveAnomalySettings(body = {}) {
  const cur = loadAlertConfig();
  const perVcenter = {};
  for (const [k, v] of Object.entries(body.perVcenter || {})) {
    const n = Number(v);
    if (Number.isFinite(n) && n >= 1) perVcenter[k] = Math.min(100000, Math.round(n));
  }
  // v2.606 WEB2606-03: 빈 칸·숫자 아님은 '미지정' — 이전 임계를 유지한다. 예전 'Number(x) || 10' 은 50대 운영 중 칸을
  //   비우고 저장하면 10대로 저장해 동시 OFF 판정 임계가 5배 낮아졌다(v2.605 알림 화면 수정의 형제 경로).
  //   명시적 숫자만 값이고 하한 2 는 그대로다.
  const prevRule = cur.rules?.massVmPowerOff || {};
  const prevThreshold = numOrNull(prevRule.threshold) ?? 10;
  const t = numOrNull(body.threshold);
  const rule = { enabled: body.enabled !== false, threshold: t == null ? prevThreshold : Math.max(2, Math.round(t)), perVcenter };
  saveAlertConfig({ channels: cur.channels, cooldownMin: cur.cooldownMin, intervalSec: cur.intervalSec, rules: { ...cur.rules, massVmPowerOff: rule } });
  return getAnomalySettings();
}

/** 현재 스냅샷의 VM 전원상태로 직전상태 맵을 갱신(존재하는 VM만 → 수집 실패 시 직전값 유지). */
function updatePrevPower(prev, snap) {
  const vms = snap.vms || [];
  // 정상 수집(현재 스냅샷에 VM이 있음)일 때만, 스냅샷에서 사라진 VM 키를 제거한다 — 무한 증식과
  // moref 재사용 시 옛 POWERED_ON 잔재로 인한 오탐(대량 전원차단 감지) 방지. 수집 실패(빈 스냅샷)
  // 시에는 직전값을 보존한다.
  if (vms.length) {
    const live = new Set(vms.map((v) => v.id));
    for (const id of prev.keys()) if (!live.has(id)) prev.delete(id);
  }
  for (const v of vms) { if (!v.template) prev.set(v.id, v.powerState); }
  return prev;
}

// 웹훅은 Slack 등 '공인 CA' SaaS가 대상 — 내부 자체서명용 wanAgent(검증 off)로 보내면
// 웹훅 URL(시크릿 포함)이 무검증 TLS로 나간다. 검증 켠 전용 디스패처를 사용한다.
// v2.506(감사 S1 #2): DNS 리바인딩(TOCTOU) 차단 — 검증을 `lookup` 안에서 해 소켓이 실제로 쓸
// 주소를 그 순간에 검사한다. SNI(`servername`)·Host·인증서 검증은 원래 호스트명을 그대로 쓴다.
// 자세한 근거는 util/ssrfLookup.js 머리말.
// 웹훅 URL 은 관리자가 넣는 외부 주소라 리바인딩 표적이 되기 쉽다(223행의 사전 검사만으로는
// 검사-접속 사이가 열려 있었다). `redirect:'manual'` 과 함께 2중으로 막는다.
const webhookAgent = new UndiciAgent({ connect: { rejectUnauthorized: true, lookup: ssrfLookup }, connections: 4 });
async function post(url, payload) {
  // 웹훅 URL 은 사용자 입력 — 전송 **직전**에 해석형 SSRF 가드를 다시 통과시킨다. 저장 시점에만
  // 검사하면 그 뒤 DNS 가 루프백/메타데이터로 바뀌는 경우(TOCTOU/DNS rebinding)를 놓친다. RFC1918
  // 사내 웹훅은 허용, 루프백/링크로컬/우회표기만 차단(pyportal notify._post_webhook 와 동형).
  const ssrf = await ssrfBlockReasonResolved(String(url || ''));
  if (ssrf) throw new Error(`웹훅 대상이 차단됐습니다: ${ssrf}`);
  // 일시적 네트워크 오류로 알림이 조용히 유실되지 않도록 1회 재시도(고RTT 외부 웹훅 대응).
  // redirect:'manual' — 웹훅 응답의 3xx 리다이렉트를 따라가지 않는다(공격자가 302 로 사내
  // 호스트로 되돌리는 우회 SSRF 차단; 정상 Slack/Teams 는 200 직응답이라 영향 없음).
  return resilientFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), timeoutMs: 15000, retries: 1, dispatcher: webhookAgent, redirect: 'manual' });
}
/** Teams incoming webhook용 MessageCard 페이로드 — 순수 함수(테스트 대상). */
export function buildTeamsPayload(alert, text) {
  const color = alert.severity === 'critical' ? 'D73A3A' : alert.severity === 'resolved' ? '2EB67D' : 'E8A33D';
  return {
    '@type': 'MessageCard',
    '@context': 'http://schema.org/extensions',
    themeColor: color,
    summary: alert.title || 'VMware Portal 알림',
    title: alert.title || 'VMware Portal 알림',
    text: (alert.detail || text || '').replace(/\n/g, '\n\n'), // Teams는 단일 \n을 무시
  };
}

/**
 * 전역 중복 억제 판정 — 같은 key가 창(windowMs) 안에서 재발송되면 true. 순수 함수(맵 주입).
 * 엔진 cooldown과 별개로 notify() 직접 호출 경로(브루트포스·네트워크 모니터)의 폭주를 막는다.
 */
export function shouldSuppress(sentMap, key, now, windowMs) {
  if (!key || !windowMs) return false;
  const last = sentMap.get(key) || 0;
  if (now - last < windowMs) return true;
  sentMap.set(key, now);
  // 맵 무한 증식 방지 — 오래된 키 정리(호출 빈도가 낮아 전체 순회 비용 무시 가능).
  if (sentMap.size > 2000) { for (const [k, t] of sentMap) if (now - t > windowMs * 10) sentMap.delete(k); }
  return false;
}
const _sentAt = new Map(); // key -> lastSentTs (전역 억제 창)

/*
 * v2.742(감사 TIMING-01 — 재현): **발송 대기열.**
 *   예전 엔진은 발생한 알림마다 notify() 를 await 없이 띄웠다. 데이터스토어 40개가 한 틱에 임계를 넘으면 SMTP 로그인이
 *   40개 동시에 나갔고, 메일 인증 정지(mail/service.js — v2.591 F4)는 첫 535 응답이 돌아온 **뒤에야** 세워져 나머지가 전부
 *   검사를 통과했다(재현: 잘못된 SMTP 비밀번호로 한 틱에 로그인 40회 — 계정 잠금 경로). 웹훅도 같은 순간 동시 40 POST 였다.
 *   partfault/notify.js 가 v2.547 에 적어 둔 '그 실수를 반복하지 않는다' 의 엔진판이다.
 *   · 엔진과 결과를 기다리지 않는 호출부(relaycheck·로그인 실패 감시·게스트 조사·RMA 점검)는 이 대기열로 보낸다.
 *     결과를 기다리는 호출부(partfault·PDU·CVP·bmusage·svcmon)는 이미 하나씩 보내므로 notify() 를 그대로 부른다
 *     (대기열 뒤에 줄 세우면 그 폴러가 남의 발송 시간만큼 멈춘다).
 *   · 상한(NOTIFY_QUEUE_MAX)을 넘으면 버리지 않고 'queue-full' 로 답한다 — 엔진은 그것을 실패로 보고 짧게 다시 시도하고,
 *     버린 개수는 alertStatus().queue 와 콘솔이 말한다(조용한 상한 금지).
 *
 * v2.743(감사 TIMING-02 — 재현): **줄은 채널마다 따로다.** v2.742 는 알림 하나를 통째로(채널까지) 한 줄에 세워, 응답 없는 웹훅
 *   하나(시한 15초 × 재시도 1 ≈ 30초)가 **모든 알림·모든 채널**을 알림당 30초씩 늦췄다(재현: 알림 4건의 정상 Slack 도착
 *   0.2·30.6·61.0·91.4초 — head-of-line). 직렬화가 필요한 것은 메일뿐이다(위 SMTP 로그인 — 메일 쪽 자동 발송 줄
 *   `mail/service.js _autoChain` 도 계정 있는 SMTP 를 한 번에 하나씩 로그인시킨다. 메일 줄을 1 로 두는 것은 계정 없는 릴레이에서도
 *   v2.742 의 '엔진 발송은 한 번에 하나' 를 지키기 위해서다). 웹훅 채널(slack·webhook·teams)은 채널마다 상한 있는 동시성으로
 *   보낸다 — 한 채널이 막혀도 그 채널의 줄만 늦고, 다른 채널은 제때 나간다. 알림의 결과(채널별 문자열 배열 — 채널 순서 그대로)는
 *   그 알림의 채널이 **모두** 끝난 뒤에 돌려준다(엔진의 재시도 판정은 예전처럼 한 알림 단위다).
 */
export const NOTIFY_QUEUE_MAX = 1000;
/**
 * 채널별 동시 발송 상한. 웹훅 채널은 webhookAgent 의 출처당 연결 수(connections: 4)와 같게 둔다 — 넘기면 undici 안에서 줄을 서며
 * 요청 시한(15초)을 먹어 '응답 없음' 으로 끝난다. 메일은 1(위 머리말 — v2.742 TIMING-01).
 */
export const NOTIFY_LANE_LIMIT = Object.freeze({ slack: 4, webhook: 4, teams: 4, email: 1 });
const CHANNEL_ORDER = Object.freeze(['slack', 'webhook', 'teams', 'email']);
const _lanes = Object.fromEntries(CHANNEL_ORDER.map((n) => [n, { q: [], active: 0, done: 0 }]));
const _nqInflight = new Set();   // 아직 채널이 다 끝나지 않은 알림(의 완료 프라미스)
const _nqStats = { done: 0, dropped: 0, lastDropAt: 0, maxPending: 0 };

/** 알림 본문 한 줄(채널 공용). */
function alertText(alert) {
  return `[${alert.severity === 'critical' ? '🔴 위험' : '🟠 경고'}] ${alert.title}${alert.detail ? `\n${alert.detail}` : ''}`;
}
async function postResult(name, url, payload) {
  try { const r = await post(url, payload); return `${name}:${r.status}`; } catch (e) { return `${name}:err ${e.message}`; }
}
/**
 * 켜진 채널마다 '보내는 일' 하나(채널 순서 그대로). 각 일은 던지지 않고 결과 문자열을 돌려준다.
 * notify()(직접 호출)와 대기열이 같은 목록을 쓴다 — 채널 판정·본문이 두 벌로 갈라지지 않게.
 */
function channelJobs(alert, cfg) {
  const ch = cfg?.channels || {};
  const text = alertText(alert);
  const jobs = [];
  if (ch.slack?.enabled && ch.slack.url) jobs.push({ lane: 'slack', run: () => postResult('slack', ch.slack.url, { text }) });
  if (ch.webhook?.enabled && ch.webhook.url) jobs.push({ lane: 'webhook', run: () => postResult('webhook', ch.webhook.url, { source: 'vmware-portal', ...alert, text, at: new Date().toISOString() }) });
  if (ch.teams?.enabled && ch.teams.url) jobs.push({ lane: 'teams', run: () => postResult('teams', ch.teams.url, buildTeamsPayload(alert, text)) });
  if (ch.email?.enabled) {
    jobs.push({ lane: 'email', run: async () => {
      // sendPortalMail 은 throw 하지 않는다(폴러가 메일 하나로 죽으면 안 된다) — 결과만 기록.
      const r = await sendPortalMail({ kind: 'alert', subject: alertSubject(alert), html: alertHtml(alert), text });
      return `email:${r.ok ? 'ok' : (r.skipped ? 'skip' : 'err')}${r.ok ? '' : ` ${r.reason}`}`;
    } });
  }
  return jobs;
}
function pumpLane(name) {
  const L = _lanes[name];
  const limit = NOTIFY_LANE_LIMIT[name] || 1;
  while (L.active < limit && L.q.length) {
    const job = L.q.shift();
    L.active += 1;
    Promise.resolve().then(job.run)
      .catch((e) => `${name}:err ${String(e?.message || e).slice(0, 120)}`)
      .then((r) => {
        L.active -= 1; L.done += 1;
        try { job.done(r); } catch { /* */ }
        pumpLane(name);
      });
  }
}
/** 대기열로 발송 — 결과(채널별 문자열 배열)는 그 알림의 채널이 모두 끝난 뒤에 돌려준다. 던지지 않는다. */
export function enqueueNotify(alert, cfg) {
  return new Promise((resolve) => {
    if (_nqInflight.size >= NOTIFY_QUEUE_MAX) {
      _nqStats.dropped += 1;
      const now = Date.now();
      if (now - _nqStats.lastDropAt > 60_000) console.warn(`[alerts] 발송 대기열이 가득 찼습니다(${NOTIFY_QUEUE_MAX}건) — '${String(alert?.key || '')}' 를 이번에는 보내지 않습니다(누적 ${_nqStats.dropped}건)`);
      _nqStats.lastDropAt = now;
      resolve(['queue-full']);
      return;
    }
    let jobs;
    try {
      const c = cfg || loadAlertConfig();
      const windowMs = Math.max(0, c.suppressWindowMin ?? 5) * 60_000;
      if (shouldSuppress(_sentAt, alert?.key, Date.now(), windowMs)) { resolve(['suppressed']); return; }
      jobs = channelJobs(alert, c);
    } catch (e) { resolve([`queue:err ${String(e?.message || e).slice(0, 120)}`]); return; }
    if (!jobs.length) { resolve([]); return; }
    const results = new Array(jobs.length);
    let left = jobs.length;
    const fin = new Promise((done) => {
      jobs.forEach((j, i) => _lanes[j.lane].q.push({ run: j.run, done: (r) => { results[i] = r; if (--left === 0) done(); } }));
    }).then(() => {
      _nqInflight.delete(fin);
      _nqStats.done += 1;
      resolve(results);
    });
    _nqInflight.add(fin);
    _nqStats.maxPending = Math.max(_nqStats.maxPending, _nqInflight.size);
    for (const name of new Set(jobs.map((j) => j.lane))) pumpLane(name);
  });
}
export function notifyQueueStatus() {
  const lanes = {};
  for (const n of CHANNEL_ORDER) lanes[n] = { waiting: _lanes[n].q.length, active: _lanes[n].active, done: _lanes[n].done, limit: NOTIFY_LANE_LIMIT[n] };
  return { pending: _nqInflight.size, sending: CHANNEL_ORDER.some((n) => _lanes[n].active > 0), ..._nqStats, max: NOTIFY_QUEUE_MAX, lanes };
}
/** 테스트용 — 대기열이 빌 때까지 기다린다. */
export async function _drainNotifyQueueForTest() { while (_nqInflight.size) await Promise.allSettled([..._nqInflight]); }

/**
 * 발송 결과 판정(순수) — 'delivered'(한 채널이라도 받았다) · 'failed'(받은 채널 없이 오류가 있었다) · 'skipped'(정책으로 보내지
 * 않았다 — 억제·메일 꺼짐·속도 제한·인증 정지 등). 엔진은 failed 만 짧게 다시 시도한다. skipped 를 실패로 세면 인증 정지된 메일이
 * 5분마다 '재시도' 기록을 쌓고, 억제된 것을 다시 보내려 든다.
 */
export function deliveryOutcome(res) {
  const lines = Array.isArray(res) ? res.map((x) => String(x)) : [];
  if (!lines.length) return 'skipped';
  if (lines.some((l) => /^[a-z]+:(2\d\d|ok)\b/i.test(l))) return 'delivered';
  if (lines.includes('queue-full')) return 'failed';
  if (lines.some((l) => /^[a-z]+:err\b/i.test(l) || /^[a-z]+:\d{3}\b/i.test(l))) return 'failed';
  return 'skipped';
}

/**
 * 즉시 발송(결과를 기다리는 호출부용). v2.743(TIMING-02): 채널끼리는 서로 기다리지 않는다 — 응답 없는 웹훅이 같은 알림의 다른
 * 채널을 시한만큼 늦추지 않게. 결과 배열은 채널 순서(slack·webhook·teams·email) 그대로다.
 */
export async function notify(alert, cfg = loadAlertConfig()) {
  const windowMs = Math.max(0, cfg.suppressWindowMin ?? 5) * 60_000;
  if (shouldSuppress(_sentAt, alert.key, Date.now(), windowMs)) return ['suppressed'];
  return Promise.all(channelJobs(alert, cfg).map((j) => j.run()));
}

/**
 * 알림 메일 제목 — 심각도를 앞에 두어 받은 편지함에서 정렬·필터가 쉽게.
 * v2.743(감사 INJPKG-03): 제목의 제어문자(탭·CR·LF)를 공백으로 정리한 **뒤** 자른다 — 호스트명·VM 이름·원격 응답에 탭 하나가
 *   섞이면 buildMime 이 던져 그 알림 메일 전체가 실패했다(Slack·웹훅은 나갔다). buildMime 의 throw 는 마지막 방어선으로 남는다.
 */
export function alertSubject(alert) {
  const sev = alert?.severity === 'critical' ? '[위험]' : alert?.severity === 'info' ? '[안내]' : '[경고]';
  return `${sev} ${(headerSafeText(alert?.title) || '알림').slice(0, 180)}`;
}

/** 알림 메일 본문(HTML) — 메일 클라이언트 호환을 위해 인라인 스타일만 쓴다. */
export function alertHtml(alert) {
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const color = alert?.severity === 'critical' ? '#d92d20' : alert?.severity === 'info' ? '#2e90fa' : '#f79009';
  const label = alert?.severity === 'critical' ? '위험' : alert?.severity === 'info' ? '안내' : '경고';
  return `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Malgun Gothic',sans-serif;max-width:680px;padding:16px;color:#101828;">
  <div style="display:inline-block;padding:2px 10px;border-radius:10px;background:${color};color:#fff;font-size:12px;font-weight:600;">${label}</div>
  <h2 style="margin:10px 0 6px;font-size:17px;">${esc(alert?.title || '알림')}</h2>
  ${alert?.detail ? `<pre style="white-space:pre-wrap;word-break:break-word;font-family:inherit;font-size:13px;line-height:1.7;color:#344054;margin:0;">${esc(alert.detail)}</pre>` : ''}
  <div style="color:#667085;font-size:11.5px;margin-top:16px;border-top:1px solid #eaecf0;padding-top:10px;">
    VMware Global Monitoring Portal — 설정 › 메일 발송에서 수신자와 종류별 on/off 를 바꿀 수 있습니다.
  </div>
</div>`;
}

/**
 * 일반 텍스트 브로드캐스트(일일 리포트 등) — 알림 규칙/억제와 무관하게 활성 채널 전체로 발송.
 * title은 Teams 카드 제목·웹훅 메타에 쓰인다.
 */
export async function sendText(text, title = 'VMware Portal 리포트', kind = 'daily') {
  const cfg = loadAlertConfig();
  const results = await sendChatText(text, title, cfg);
  if (cfg.channels.email?.enabled) {
    // 일일 리포트 등 브로드캐스트는 'daily' 종류로 보낸다 — 알림과 수신자를 따로 둘 수 있게.
    const r = await sendPortalMail({ kind, subject: title, html: alertHtml({ title, detail: text, severity: 'info' }), text });
    results.push(`email:${r.ok ? 'ok' : (r.skipped ? 'skip' : 'err')}${r.ok ? '' : ` ${r.reason}`}`);
  }
  return results;
}

/**
 * v2.871: 채팅 채널(Slack·웹훅·Teams)에만 보내는 텍스트 — 메일은 부르는 쪽이 따로 정한다(이슈 알림은 사람별 메일을 따로 보낸다).
 * sendText 가 이 함수를 쓰므로 두 경로의 채널 판정·본문이 갈라지지 않는다. 던지지 않는다(결과 문자열 배열).
 */
export async function sendChatText(text, title = 'VMware Portal', cfg = loadAlertConfig()) {
  const results = [];
  if (cfg.channels.slack?.enabled && cfg.channels.slack.url) {
    try { const r = await post(cfg.channels.slack.url, { text }); results.push(`slack:${r.status}`); } catch (e) { results.push(`slack:err ${e.message}`); }
  }
  if (cfg.channels.webhook?.enabled && cfg.channels.webhook.url) {
    try { const r = await post(cfg.channels.webhook.url, { source: 'vmware-portal', kind: 'report', title, text, at: new Date().toISOString() }); results.push(`webhook:${r.status}`); } catch (e) { results.push(`webhook:err ${e.message}`); }
  }
  if (cfg.channels.teams?.enabled && cfg.channels.teams.url) {
    try { const r = await post(cfg.channels.teams.url, buildTeamsPayload({ title, detail: text, severity: 'info' }, text)); results.push(`teams:${r.status}`); } catch (e) { results.push(`teams:err ${e.message}`); }
  }
  return results;
}

// --- Engine state ---
const firing = new Map();   // key -> { alert, since, lastNotified }
/*
 * v2.597(감사 LC2597-01 — 재현): 발생 중 알림의 since·lastNotified 를 파일에 남긴다. 인메모리뿐이라 재시작(업그레이드 포함)
 * 마다 발생 중인 알림 **전부**가 쿨다운과 무관하게 다시 발송됐다(첫 평가 8초 뒤). bmusage(v2.551)·파트 장애(v2.548)와
 * 같은 이유다. 기동 시 복원하고, 해소되면 지운다. 저장은 디바운스 + 종료 flush.
 */
const STATE_FILE = path.join(config.configDir, 'alerts-state.json');
const STATE_MAX = 5000;
/*
 * v2.742(감사 TIMING-02 — 재현): 이 맵은 **해소된 키의 발송 시각**도 들고 있는다(`resolvedAt` 표지). 예전에는 해소 루프가
 *   firing 항목과 함께 lastNotified 를 버려, 임계 경계에서 오르내리는 지표(90%↔89%)가 쿨다운(60분)이 아니라 전역 억제 창
 *   (5분)마다 다시 발송됐다(재현: 120분 동안 메일 24통). 이제 해소돼도 **쿨다운이 남은 동안** 발송 시각을 기억해, 그 안에 다시
 *   발생하면 이어받는다(발생 시각은 새로 — 새 발생이다). 채널에는 '해소' 를 보내지 않으므로 받는 쪽에서 보면 계속 발생 중인 것과
 *   같다. 쿨다운이 지난 항목은 아래 refreshState 의 정리 루프가 버린다(재시작 복원 항목과 같은 규칙).
 */
let _restored = null;   // key -> { since, lastNotified, resolvedAt?, retries? } (첫 평가에서 소비 · 해소 기억)
function loadAlertState() {
  if (_restored) return _restored;
  _restored = new Map();
  // 103회차 F12: 읽기 오류(EACCES · EIO · EISDIR)는 손상이 아니다 — 원본을 보존본으로 옮기지 않는다(발송 상태라 빈 상태로 시작하고 다음 저장이 다시 쓴다).
  const rr = readJsonFile(STATE_FILE, { parse: (t) => t, preserve: false });
  if (rr.kind === 'read-error') { console.warn(`[alerts] 상태 파일을 읽지 못했습니다(읽기 오류 ${String(rr.error?.code || '').slice(0, 32)}) — 원본은 옮기지 않고 빈 상태로 시작합니다`); return _restored; }
  try {
    if (rr.kind === 'missing') { const e = new Error('ENOENT'); e.code = 'ENOENT'; throw e; }
    const j = JSON.parse(rr.value);
    for (const [k, v] of Object.entries(j?.firing || {})) {
      if (v && Number.isFinite(v.since)) {
        const e = { since: v.since, lastNotified: Number(v.lastNotified) || 0 };
        if (Number.isFinite(v.resolvedAt)) e.resolvedAt = v.resolvedAt;
        _restored.set(k, e);
      }
    }
  } catch (e) {
    if (e?.code !== 'ENOENT') { preserveCorrupt(STATE_FILE, e.message); console.warn(`[alerts] 상태 파일 손상(${safeLoadText(e) || '사유 미상'}) — 보존 후 빈 상태로 시작`); }
  }
  return _restored;
}
let _stateTimer = null;
/*
 * v2.743(감사 TIMING-02 — 재현): **대기 중인 발송은 '보냄' 으로 남기지 않는다.** 엔진은 대기열에 넣는 순간 lastNotified 를 지금으로
 *   세우는데(같은 키를 다음 틱에 다시 넣지 않게), 그 값이 그대로 파일에 남아 대기 중에 재시작하면 **보내지 않은 알림이 쿨다운(60분)
 *   동안 '보냄' 으로 복원**됐다(v2.742 줄 서기로 대기가 길어진 만큼 그 창도 커졌다). 발송 결과를 받기 전에는 파일에 직전 값(prev)을
 *   쓰고, 결과를 받으면 다시 저장한다. key → { mark: 넣은 시각(= 그때의 lastNotified), prev: 그 전 값 }.
 */
const _pendingSend = new Map();
function persistedNotified(key, ln) {
  const p = _pendingSend.get(key);
  return p && p.mark === ln ? p.prev : ln;
}
function writeAlertStateNow({ queued = false } = {}) {
  clearTimeout(_stateTimer); _stateTimer = null;
  const out = {};
  let n = 0;
  for (const [k, st] of firing) { if (n++ >= STATE_MAX) break; out[k] = { since: st.since, lastNotified: persistedNotified(k, st.lastNotified || 0) }; }
  for (const [k, r] of (_restored || new Map())) {
    if (n++ >= STATE_MAX) break;
    if (!out[k]) out[k] = { since: r.since, lastNotified: persistedNotified(k, r.lastNotified || 0), ...(Number.isFinite(r.resolvedAt) ? { resolvedAt: r.resolvedAt } : {}) };
  }
  const body = JSON.stringify({ version: 1, at: Date.now(), firing: out });
  if (queued) { writeFileQueued(STATE_FILE, body, { tag: 'alerts-state' }); return; }   // 실패는 대기열이 10분에 한 번 경고 · 다음 저장 · 종료 flush 가 다시
  try { writeFileNowSync(STATE_FILE, body); } catch (e) { console.warn(`[alerts] 상태 저장 실패: ${e.message}`); }
}
function saveAlertStateSoon() {
  if (_stateTimer) return;
  _stateTimer = setTimeout(() => writeAlertStateNow({ queued: true }), 3_000);
  _stateTimer.unref?.();
}
registerExitFlush('alerts-state', () => { if (_stateTimer) writeAlertStateNow(); });
/** 테스트 전용(103회차) — 알림 설정 캐시 · 읽기 오류 표지. */
export function _resetAlertConfigForTest() { cache = null; _cfgReadErr = null; _cfgReader.reset(); }
/** 테스트 전용(103회차) — 상태 파일을 읽어(첫 평가와 같은 경로) 이어받을 항목 수를 돌려준다. */
export function _loadAlertStateForTest() { return loadAlertState().size; }
export function _resetAlertStateForTest() { firing.clear(); _restored = null; _pendingSend.clear(); clearTimeout(_stateTimer); _stateTimer = null; }
export { refreshState as _refreshStateForTest, writeAlertStateNow as _writeAlertStateForTest };
const recent = [];          // recent notifications (in-memory, newest first)
let timer = null;
let vmPowerPrev = null;      // vmId -> powerState (직전 스냅샷, 동시 다운 감지용)

function pushRecent(entry) { recent.unshift(entry); if (recent.length > 200) recent.pop(); }
/** v3.1.0: 엔진 밖 사건형 발송(IP 변화 묶음 — ipam/changeNotify.js)을 '최근 통지' 목록에도 남긴다. */
export function noteEventSent(alert, channels) { pushRecent({ at: new Date().toISOString(), ...alert, channels }); }

/**
 * v2.908 알람 상태 구독(이슈 자동 등록 — issues/alertIssues.js). 평가가 끝날 때마다 { now, firing:[{key, alert, since}], resolved:[{key, alert}] } 를 준다.
 * 판정 보류(못 읽음)로 끊긴 키는 resolved 에 넣지 않는다(해소가 아니라 모르는 것이다). 구독자는 미뤄서 돈다(setImmediate) — 평가를 막지 않는다.
 * 이 모듈이 이슈를 모르게 한다(의존 방향: 이슈 → 알람).
 */
const _stateListeners = new Set();
export function onAlertState(fn) { if (typeof fn === 'function') _stateListeners.add(fn); return () => _stateListeners.delete(fn); }
function emitAlertState(ev) {
  if (!_stateListeners.size) return;
  for (const fn of _stateListeners) setImmediate(() => { try { const r = fn(ev); if (r?.catch) r.catch(() => {}); } catch { /* 구독자 오류는 알람 평가와 무관 */ } });
}

/**
 * v2.742(감사 TIMING-01): 발송이 **실패**하면(받은 채널 없이 오류) 쿨다운(기본 60분)을 다 기다리지 않고 짧게 다시 시도한다.
 *   예전에는 보내기 전에 lastNotified 를 찍어 웹훅 한 번의 일시 오류로 그 알림이 한 시간 동안 사라졌다.
 *   · 재시도는 키마다 RETRY_DELAYS_MS 길이(2번)까지 — 그 뒤는 예전처럼 쿨다운이다. 메일 인증 실패는 첫 거부에서 메일 쪽 정지가
 *     세워지고 다음 시도는 로그인 없이 'email:skip' 으로 끝나므로(skipped — 재시도하지 않음) 재시도가 계정 잠금을 만들지 않는다.
 *     인증 실패로 분류되지 않는 메일 오류도 시도 횟수 기반 속도 제한(mail rateLimitPerHour)과 2번 상한에 묶인다.
 *   · 간격은 전역 억제 창보다 길게 — 같으면 재시도가 억제돼 'suppressed'(skipped)로 끝나 버린다.
 *   · 정책상 보내지 않은 것(억제·메일 꺼짐·속도 제한·인증 정지)은 실패가 아니다 — 재시도하지 않는다(예전과 같다).
 */
export const RETRY_DELAYS_MS = Object.freeze([5 * 60_000, 15 * 60_000]);
/** 다음 재시도까지의 간격(순수) — 없으면 null(쿨다운을 따른다). */
export function retryDelayMs(attempt, cooldownMs, suppressMs = 0) {
  const base = RETRY_DELAYS_MS[attempt];
  if (base == null) return null;
  const d = Math.max(base, (Number(suppressMs) || 0) + 1000);
  return d >= cooldownMs ? null : d;
}
/** 발송 결과를 그 키의 기록에 반영한다. 기록이 바뀌었으면 true. */
function noteSendOutcome(key, sentMark, res, cfg) {
  // 지금 그 키를 들고 있는 기록에 반영한다 — 발생 중이면 firing, 발송 중에 해소됐으면 해소 기억(_restored), 해소 뒤 다시
  //   발생했으면 발송 시각을 이어받은 새 firing 항목이다. 그 사이 다시 보냈으면(발송 시각이 다르면) 건드리지 않는다.
  const cur = [firing.get(key), _restored && _restored.get(key)].find((x) => x && x.lastNotified === sentMark);
  return cur ? applyOutcome(cur, res, cfg) : false;
}
function applyOutcome(cur, res, cfg) {
  const outcome = deliveryOutcome(res);
  if (outcome === 'delivered') { if (cur.retries) { cur.retries = 0; return true; } return false; }
  if (outcome !== 'failed') return false;
  const cooldownMs = (cfg?.cooldownMin || 60) * 60_000;
  const d = retryDelayMs(cur.retries || 0, cooldownMs, Math.max(0, cfg?.suppressWindowMin ?? 5) * 60_000);
  if (d == null) return false;
  // 기준은 '보낸 시각' 이 아니라 '결과를 받은 시각' 이다 — 대기열에서 기다린 시간만큼 억제 창이 늦게 시작한다.
  cur.lastNotified = Date.now() + d - cooldownMs;
  cur.retries = (cur.retries || 0) + 1;
  return true;
}
/** v2.742(TIMING-02): 끝난(해소·판정 보류 만료) 키의 발송 시각을 쿨다운이 남은 동안 기억한다. */
function rememberEnded(restored, key, st, now, cooldownMs) {
  const ln = Number(st?.lastNotified) || 0;
  if (ln <= 0 || now - ln >= cooldownMs) return;
  restored.set(key, { since: st.since, lastNotified: ln, resolvedAt: now, retries: st.retries || 0 });
}

let _ticking = false;   // v2.595: 재진입 가드(짧은 주기에서 평가가 겹치지 않게 — 폴러 규약)
async function tick() {
  if (_ticking) return;
  _ticking = true;
  try { return await tickInner(); } finally { _ticking = false; }
}
async function tickInner() {
  const cfg = loadAlertConfig();
  if (!cfg.channels.slack?.enabled && !cfg.channels.webhook?.enabled && !cfg.channels.teams?.enabled && !cfg.channels.email?.enabled) { // still track state for UI (v2.479: email 포함)
    refreshState(cfg, false);
    return;
  }
  await refreshState(cfg, true);
}

/**
 * v3.35.0 — Unity 인터페이스 알림을 평가 결과에 붙인다(판정은 storage/ifaceSummary.js ifaceAlertsOf 하나 · 장비 호출 0 — DB · 스냅샷만).
 * 등록부를 못 읽으면 장비가 사라진 것으로 보지 않고 전부 보류한다(발생 중인 것을 '해소' 로 기록하지 않는다).
 */
let _ifaceErrAt = 0;
function ifaceAlertErrLog(e) {
  const t = Date.now();
  if (t - _ifaceErrAt < 3_600_000) return;
  _ifaceErrAt = t;
  console.warn(`[alerts] Unity 인터페이스 판정 실패(이번 회차 보류): ${String(e?.message || e).slice(0, 160)}`);
}
function ensureHidden(active, name) {
  if (!(active[name] instanceof Set)) Object.defineProperty(active, name, { value: new Set(), enumerable: false, configurable: true });
  return active[name];
}
async function addIfaceAlerts(active, cfg) {
  const R = cfg.rules || {};
  if (!R.unityIfaceDown?.enabled && !R.unityIfaceSlow?.enabled && !R.unityIfaceBusy?.enabled) return;
  const heldP = ensureHidden(active, 'heldPrefixes');
  const held = ensureHidden(active, 'held');
  if (storageRegistryLoadError()) { heldP.add('unityif:'); return; }
  const devices = listStorageDevices().filter((d) => isIfaceType(d.type));
  if (!devices.length) return;
  const snapById = latestMapByDevice([localSnapshots(), edgeStorageSnapshots()]);
  const fleet = await fleetIfaces(devices, snapById, { withCells: false });
  const env = Number(storageEnvIntervals()?.pollMs) || 3_600_000;
  const pollOf = (d) => { try { const v = Number(storageIntervalsForAgent(d.agent || '')?.pollMs); return Number.isFinite(v) && v > 0 ? v : env; } catch { return env; } };
  const r = ifaceAlertsOf(fleet, R, { staleMsOf: (d) => 3 * pollOf(d) });
  for (const a of r.alerts) active.push(a);
  for (const k of r.held) held.add(k);
  for (const k of r.heldPrefixes) heldP.add(k);
  for (const x of fleet) if (!x.view) heldP.add(`unityif:${x.device.id}:`);   // 조립 실패 장비도 보류
}

async function refreshState(cfg, sendEnabled) {
  let active = [];
  const snap = store.get();
  let workers = null;
  try { workers = collectWorkersHealthStatus(); } catch { workers = null; }
  try { active = evaluate(snap, cfg, { workers }); } catch { active = []; }
  // v3.35.0: Unity 인터페이스(링크 다운 · 속도 저하 · 사용률) — DB 를 읽어야 해서 비동기 평가 밖에서 붙인다. 보류 키 · 접두는 아래에서 숨은 속성을 읽기 전에 넣는다.
  try { await addIfaceAlerts(active, cfg); } catch (e) { ifaceAlertErrLog(e); }
  // 판정 보류 키는 아래 concat(새 배열) 전에 잡아 둔다 — 숨은 속성은 concat 으로 옮겨지지 않는다.
  const held = active.held instanceof Set ? active.held : new Set();
  const heldPrefixes = active.heldPrefixes instanceof Set ? [...active.heldPrefixes] : [];   // v3.8.1
  // 130회차: 접두 보류는 **가장 긴 접두**가 정한다 — 못 읽은 vCenter 'a' 의 접두가 읽힌 vCenter 'a:b' 의 키를 덮지 않게(evaluate 의 heldPrefixExempt).
  const heldExempt = active.heldPrefixExempt instanceof Set ? [...active.heldPrefixExempt] : [];
  const longest = (list, key) => list.reduce((n, p) => (p.length > n && key.startsWith(p) ? p.length : n), -1);
  const prefixHeld = (key) => { const h = longest(heldPrefixes, key); return h >= 0 && h > longest(heldExempt, key); };
  const bundled = active.bundled instanceof Set ? active.bundled : new Set();   // 결정 62: 중복 IP 묶음으로 보류한 IP 별 키
  const alarmsHeldVc = active.alarmsHeldVcenters instanceof Set ? active.alarmsHeldVcenters : new Set(); // v2.607 LEFT2607-04
  const unreadVc = active.unreadVcenters instanceof Set ? active.unreadVcenters : new Set(); // v2.720(감사 B1-01)
  // 동시 다운 감지: 직전 스냅샷과 비교(전이). 규칙 켜져 있을 때만 알림에 포함하되,
  // 직전상태 맵은 항상 갱신해 다음 주기 비교를 유지한다.
  try {
    if (vmPowerPrev && cfg.rules?.massVmPowerOff?.enabled) {
      active = active.concat(detectMassPowerOff(vmPowerPrev, snap, cfg.rules.massVmPowerOff));
    }
    vmPowerPrev = updatePrevPower(vmPowerPrev || new Map(), snap);
  } catch { /* */ }
  const now = Date.now();
  const cooldownMs = (cfg.cooldownMin || 60) * 60_000;
  const seen = new Set();
  const restored = loadAlertState();
  let changed = false;
  for (const a of active) {
    seen.add(a.key);
    const prev = firing.get(a.key);
    if (!prev) {
      // 재시작 전에 이미 발생·발송된 알림이면 그 시각을 이어받는다. v2.742(TIMING-02): 쿨다운 안에 해소됐다가 다시 발생한 키는
      //   발송 시각만 이어받는다(발생 시각은 지금 — 새 발생이다).
      const kept = restored.get(a.key);
      const r = kept && Number.isFinite(kept.resolvedAt) ? { ...kept, since: now } : kept;
      firing.set(a.key, { alert: a, since: r ? r.since : now, lastNotified: r ? r.lastNotified : 0, retries: r?.retries || 0 });
      changed = true;
    }
    const st = firing.get(a.key);
    st.alert = a;
    // v2.742(TIMING-01): 대기열로 보낸다(한 번에 하나). 보내는 중인 키는 다시 넣지 않는다.
    if (sendEnabled && !st.sending && now - (st.lastNotified || 0) >= cooldownMs) {
      const sentMark = now;
      // v2.743(TIMING-02): 결과를 받기 전에는 파일에 직전 값을 쓴다(persistedNotified) — 대기 중 재시작이 '보냄' 으로 복원되지 않게.
      _pendingSend.set(a.key, { mark: sentMark, prev: st.lastNotified || 0 });
      st.lastNotified = now;
      st.sending = true;
      changed = true;
      enqueueNotify(a, cfg).then((res) => {
        pushRecent({ at: new Date().toISOString(), ...a, channels: res });
        noteSendOutcome(a.key, sentMark, res, cfg);
      }).catch(() => {}).finally(() => {
        st.sending = false;
        const p = _pendingSend.get(a.key);
        if (p && p.mark === sentMark) _pendingSend.delete(a.key);
        saveAlertStateSoon(); // 결과를 받은 값(또는 재시도 예약)을 남긴다 — 대기 중에 쓴 직전 값을 덮는다
      });
    }
  }
  // resolve
  const resolvedNow = []; // v2.908 이슈 자동 등록 구독자에게
  const dupLeft = active.reduce((n, a) => n + (typeof a?.key === 'string' && a.key.startsWith('ipdup:') && a.key !== DUP_MANY_KEY ? 1 : 0), 0);   // 결정 62
  for (const [key, st] of [...firing.entries()]) {
    if (seen.has(key)) { if (st.heldSince) { st.heldSince = 0; changed = true; } continue; }
    // v2.598 RECENT2598-03: 값을 못 읽은 항목은 해소가 아니다 — 발생 상태를 유지한다. 오래(HELD_MAX_MS) 못 읽으면 알림 없이
    // 끊는다(복구가 아니라 **모르는 것**이다 — '해소' 알림을 내지 않는다).
    const alarmHeld = key.startsWith('alarm:') && alarmsHeldVc.has(String(st.alert?.vcenterId ?? ''));
    const vcUnread = UNREAD_VC_KEY_RE.test(key) && unreadVc.has(String(st.alert?.vcenterId ?? '')); // v2.720(감사 B1-01)
    if (held.has(key) || prefixHeld(key) || alarmHeld || vcUnread) {
      if (!st.heldSince) { st.heldSince = now; changed = true; }
      if (now - st.heldSince < HELD_MAX_MS) continue;
      firing.delete(key); rememberEnded(restored, key, st, now, cooldownMs); changed = true;
      // 결정(56~75 남긴 것) 62: 중복 IP 묶음으로 보류된 IP 별 알림은 시한을 넘겨도 '해소' 가 아니다(중복은 묶음 알림이 계속 알린다) —
      //   알림 없이 조용히 사라지지 않게 '묶음으로 대체 — 개별 상태 모름' 으로 기록만 한다(resolved 구독자에게는 보내지 않는다).
      if (bundled.has(key)) {
        pushRecent({ at: new Date().toISOString(), key, title: dupBundledExpiredTitle(st.alert?.title), detail: DUP_BUNDLED_EXPIRED_DETAIL, severity: 'info',
          ...(st.alert?.vcenterId ? { vcenterId: st.alert.vcenterId } : {}) });
      }
      continue;
    }
    firing.delete(key); rememberEnded(restored, key, st, now, cooldownMs); changed = true;
    // 결정(56~75 남긴 것) 62: 중복 IP 묶음 키가 빠진 것은 '상한 아래로 내려옴' 일 수 있다 — 남은 중복이 있으면 그 수를 사실대로 말한다(개별 알림으로 계속).
    const endTitle = key === DUP_MANY_KEY ? dupBundleEndTitle(dupLeft) : null;
    pushRecent({ at: new Date().toISOString(), key, title: endTitle || `해소: ${st.alert.title}`, severity: 'resolved' });
    resolvedNow.push({ key, alert: endTitle ? { ...st.alert, title: endTitle } : st.alert });
  }
  emitAlertState({ now, firing: [...firing.entries()].map(([key, st]) => ({ key, alert: st.alert, since: st.since })), resolved: resolvedNow });
  // 복원 목록은 **쿨다운이 남은 동안만** 들고 있는다 — 기동 직후에는 스냅샷이 아직 비어(첫 수집 중) 활성 목록이 0 이라
  // 첫 평가에서 비우면 수집이 끝난 뒤 전부 다시 발송된다. 쿨다운이 지난 항목은 어차피 재발송 대상이라 버린다.
  for (const [k, r] of restored) {
    if (firing.has(k) || now - (r.lastNotified || 0) >= cooldownMs) { restored.delete(k); changed = true; }
  }
  if (changed) saveAlertStateSoon();
}

export function alertStatus() {
  const cfg = loadAlertConfig();
  return {
    config: cfg,
    firing: [...firing.values()].map((s) => ({ ...s.alert, since: new Date(s.since).toISOString() })),
    recent: recent.slice(0, 100),
    engineOn: !!timer,
    queue: notifyQueueStatus(), // v2.742(TIMING-01): 발송 대기열(보내는 중·대기·가득 차 보내지 못한 수)
  };
}

export const ALERT_INTERVAL_MAX_SEC = 86_400;

/**
 * 평가 주기(ms) — v2.607 TIM2607-03: 예전 `Math.max(15, v || 60)` 는 '15s' 같은 문자열을 NaN 으로 통과시켜 setInterval 이
 * 1ms 가 됐다. 유한한 숫자가 아니면 기본 60초, 그 밖은 [15초, 1일].
 */
export function alertIntervalMs(v) {
  const n = numOrNull(v);
  const sec = n == null || !Number.isFinite(n) ? 60 : Math.min(ALERT_INTERVAL_MAX_SEC, Math.max(15, n));
  return sec * 1000;
}

export function startAlertEngine() {
  const cfg = loadAlertConfig();
  const iv = alertIntervalMs(cfg.intervalSec);
  setTimeout(() => tick().catch(() => {}), 8000).unref?.();
  timer = setInterval(() => tick().catch(() => {}), iv);
  timer.unref?.();
  console.log(`[alerts] engine started (every ${Math.round(iv / 1000)}s)`);
}

/** 설정 저장 시 평가 주기를 즉시 재적용(엔진이 켜져 있을 때만). */
function rescheduleAlertEngine() {
  if (!timer) return;
  clearInterval(timer);
  const iv = alertIntervalMs(loadAlertConfig().intervalSec);
  timer = setInterval(() => tick().catch(() => {}), iv);
  timer.unref?.();
}

/** Send a test notification to verify channel config. */
export async function testAlert(user) {
  const res = await notify({ key: 'test', severity: 'warning', title: '테스트 알림', detail: `${user || ''} · ${new Date().toLocaleString()}` });
  logAudit({ user: user || 'unknown', action: '알림 테스트 발송', detail: res.join(', ') });
  return { ok: res.some((r) => /:(2\d\d|ok)\b/.test(r)) || res.length === 0, results: res }; // v2.479: 메일 결과 'email:ok' 인식(코어 B-9)
}
