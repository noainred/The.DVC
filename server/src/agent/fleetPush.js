/**
 * 엣지 베어메탈 push 워커 — 현장(에이전트) 포탈이 자기 데이터센터의 베어메탈 서버 목록을
 * 중앙(OC2)의 /api/central/fleet 로 주기적으로 보낸다.
 *
 * 전력이 수집되는 베어메탈은 이미 원격 전력(remotePowerByHost) 경로로 중앙에 잡히지만,
 * '전력 미보고' 베어메탈(등록만 됐거나 전원오프)은 그 경로로 안 보이므로 여기서 메타데이터를
 * 보내 중앙의 통합 인벤토리(DC별)에서도 보이게 한다.
 * v2.613 DEPS2613-07: '메타만이라 작다' 는 등록 서버 수에 비례한다(이 현장 1,135대) — gzip + 중앙 BIG_JSON 등록 + 413 로그
 *   (v2.503 push 체크리스트)를 갖춘다. AGENT_PUSH_GZIP=false 로 끈다(inventoryPush 와 같은 env).
 *
 * CENTRAL_URL 설정 시 동작(=에이전트). AGENT_PUSH_FLEET=false 로 끌 수 있다.
 */

import { envPositive } from '../util/envNumber.js';   // 99회차: env 수치는 공용 해석기로(Infinity · 음수 · 숫자 아님 → 기본값)
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { config, loadVcenterConfig, clampIntervalMs } from '../config.js';
import { reqTimeoutMs } from './envTimeout.js';
import { store } from '../store.js';
import { resilientFetch } from '../util/resilientFetch.js';
import { readCentralReply, dropSummaryOf, warnDrop } from './centralReply.js'; // v2.606 EDGE2606-03
import { getFleetInventory } from '../insights/fleetInventory.js';
import { UNREAD_STATUSES } from './inventoryPush.js'; // v2.604 EDGE2604-01: '읽지 못한 vCenter' 판정은 인벤토리 push 와 한 기준
import { agentNameHeader } from '../util/agentNameHeader.js'; // v2.620(RECENT2620-02)
import { registryLoadError, loadRegistry } from '../idrac/registry.js'; // v2.744(감사 EDGE-01) · v2.887 scanRangeId
import { centralStatusOnlySupport, sendStatusOnly, FLEET_STATUS_ONLY_MIN_CENTRAL } from './centralStatusOnly.js'; // v2.744(감사 EDGE-01)
import { createChangeLogger } from '../util/logThrottle.js';
import { summarizeRegistryError } from '../util/registryCore.js'; // v2.744(회귀 검토 GD-R1)
import { getInventory } from '../idrac/invCache.js';
import { idracClaim, packClaim } from '../idrac/deviceTag.js';   // 77회차 — 이 등록이 지금 어느 장비인가(중앙 sanitizeDev 와 짝)
import { hwSummaryOf, mgmtHostOf } from '../idrac/hwSummary.js'; // v3.3.0 물리서버 폴더 하드웨어 요약 · iDRAC 주소(중앙 central/fleet.js 정제와 짝)
import { fwPushOf } from '../bmcheck/fw.js';       // v3.45 물리서버 점검 — 펌웨어 구성요소(중앙 central/fleet.js sanitizeFwPush 와 짝)
import { biosPushOf } from '../bmcheck/bios.js';   // v3.45 물리서버 점검 — BIOS 설정(중앙 sanitizeBiosPush 와 짝)
import { ledOfInv } from '../idrac/ledState.js';      // v3.50 위치 LED 상태(중앙 ledStateOf 로 다시 정제)

/**
 * v2.604(감사 EDGE2604-01 — 재현): 이 엣지가 **직접 수집하는** vCenter 중 호스트를 아직 읽지 못한 것(순수 판정).
 * 베어메탈 판정(classifyFleet)은 스냅샷의 호스트 목록과 iDRAC 을 대조해 'ESXi 가 아닌 서버' 를 고른다 — 호스트가 비어 있으면
 * ESXi 를 받치는 iDRAC 전부가 **베어메탈로 둔갑**한다(부팅 30초 뒤 첫 push · 재시작 뒤 연결 실패 vCenter). 그 주기는 보내지 않는다.
 *  · 등록돼 있는데 스냅샷에 아직 없는 vCenter(첫 수집 전) → 못 읽음
 *  · 상태가 UNREAD_STATUSES(unreachable·pending·maintenance)이고 그 vCenter 의 호스트가 0 → 못 읽음
 *  · 비활성·위임(site) vCenter 는 이 엣지가 호스트를 가져오지 않으므로 보지 않는다.
 * 반환: 못 읽은 vCenter id 배열(비어 있으면 보내도 된다).
 */
export function unreadHostVcenters(snap, registered = []) {
  const vcs = Array.isArray(snap?.vcenters) ? snap.vcenters : [];
  const hosts = Array.isArray(snap?.hosts) ? snap.hosts : [];
  const byId = new Map(vcs.filter((v) => v && v.id).map((v) => [v.id, v]));
  const hasHosts = (id) => hosts.some((h) => h && h.vcenterId === id);
  const out = [];
  for (const r of registered) {
    if (!r || !r.id || r.enabled === false || r.collectMode === 'site') continue;
    const vc = byId.get(r.id);
    if (!vc) { out.push(r.id); continue; }
    if (vc.status === 'disabled' || vc.collectSource === 'site') continue;
    if (UNREAD_STATUSES.includes(vc.status) && !hasHosts(vc.id)) out.push(r.id);
  }
  return out;
}

/**
 * v2.605(감사 RECENT2605-01 — 재현): 보류에는 반드시 시한(v2.601 RECENT2601-02 규약). 중앙 central/fleet.js 는 30분
 * (CENTRAL_FLEET_TTL_MS) 무보고 엣지 항목을 **지운다** — 못 읽은 vCenter 하나 때문에 매 주기 통째로 보류하면 30분 뒤
 * 나머지 정상 vCenter 의 베어메탈까지 중앙 통합 인벤토리에서 사라졌다(주석의 '중앙은 직전 목록을 유지' 가 거짓이 됐다).
 * 보류는 FLEET_WITHHOLD_MAX_MS(기본 20분 — 중앙 TTL 30분보다 짧게)까지만 하고, 넘으면 **못 읽은 vCenter 귀속분과
 * 귀속 없는 항목만 빼고** 보낸다(그 둘이 ESXi 를 받치는 iDRAC 이 베어메탈로 둔갑할 수 있는 항목이다). 뺀 개수와
 * 못 읽은 vCenter 는 본문·상태·콘솔에 밝힌다(조용한 축약 금지). ⚠ 뺀 항목은 중앙에서 그 동안 보이지 않는다(정직 기록).
 */
export const FLEET_WITHHOLD_MAX_MS = Math.max(60_000, envPositive(process.env.AGENT_FLEET_WITHHOLD_MAX_MS, 20 * 60_000));
let withholdSince = null;

/**
 * 보류 판정(순수 — now·since 를 주입한다). 반환 { mode:'send'|'withhold'|'partial', since }
 *  · unread 0 → send(보류 시작 시각을 지운다)
 *  · 보류 시작 후 maxMs 이내 → withhold · 넘으면 partial
 */
export function fleetWithholdDecision(unread, since, now, maxMs = FLEET_WITHHOLD_MAX_MS, lastFullOkAt = null) {
  if (!Array.isArray(unread) || !unread.length) return { mode: 'send', since: null };
  const s = since || now;
  // v2.606 RECENT2606-03: 시한은 '첫 보류 판정' 이 아니라 **마지막 온전한 push** 부터 잰다 — 중앙 TTL 은 마지막 수신부터 흐른다.
  //   (예전: 주기 10분이면 보류 시작 t=10 → 첫 부분 전송 t=40, 중앙 TTL 30분이 t=30 에 이 엣지 베어메탈을 지워 10분 공백)
  const base = Number.isFinite(lastFullOkAt) && lastFullOkAt < s ? lastFullOkAt : s;
  return { mode: now - base > maxMs ? 'partial' : 'withhold', since: s };
}

/**
 * v2.606 RECENT2606-03: 실제 보류 상한 — min(FLEET_WITHHOLD_MAX_MS, 중앙 TTL − 2 × push 주기). 주기 입도를 빼지 않으면
 * '시한을 넘긴 다음 주기' 가 TTL 뒤에 온다. 주기가 TTL 의 절반 이상이면 0(보류하지 않고 곧바로 부분 전송). 순수.
 */
export const FLEET_CENTRAL_TTL_MS = clampIntervalMs(process.env.AGENT_FLEET_CENTRAL_TTL_MS, 30 * 60_000, 60_000); // 중앙 CENTRAL_FLEET_TTL_MS 기본값과 같게
export function fleetWithholdMaxMs(intervalMs, ttlMs = FLEET_CENTRAL_TTL_MS, capMs = FLEET_WITHHOLD_MAX_MS) {
  const iv = Number.isFinite(intervalMs) && intervalMs > 0 ? intervalMs : 300_000;
  return Math.max(0, Math.min(capMs, ttlMs - 2 * iv));
}
let lastFullOkAt = null; // 마지막 '온전한'(send 모드) push 성공 시각 — 부분 전송은 기준을 옮기지 않는다(옮기면 보류↔부분이 번갈아 돈다)

/** 부분 전송에서 뺄 항목 — 못 읽은 vCenter 귀속분 + 귀속 없는 항목(순수). 반환 { keep, dropped } */
/**
 * 6차 2(서비스 인벤토리): '태그가 없을 때의 fleetId'(untaggedId · 순수) — 함대 분류(`insights/fleetInventory.js`)와 같은 규칙:
 *   일반 행 norm(serverId) · ESXi 호스트 행(`host:`) norm(name). 태그가 나중에 읽히면 엣지 fleetId 가 태그로 바뀌어 중앙 serverId
 *   (`edge:<agent>:<fleetId>`)도 바뀐다 — 중앙이 그 전에 저장한 서비스 인벤토리 `fl:` 고정을 승계하려면 이 값이 필요하다.
 */
export function fleetUntaggedId(b) {
  const sid = String(b?.serverId || '');
  return (sid.startsWith('host:') ? String(b?.name || '') : sid).trim().toLowerCase();
}
export function partialBareMetal(list, unread) {
  const bad = new Set(unread || []);
  const keep = []; let dropped = 0;
  for (const b of Array.isArray(list) ? list : []) {
    if (!b || !b.vcenterId || bad.has(b.vcenterId)) { dropped++; continue; }
    keep.push(b);
  }
  return { keep, dropped };
}

let timer = null;
let last = null;     // { at, sent, error }
let running = false;  // single-flight

/*
 * v2.744(감사 EDGE-01 — 재현): 엣지 iDRAC 등록부(idrac.json)를 **읽지 못하면** 베어메탈 목록을 보내지 않는다.
 *   v2.743 은 같은 등록부를 읽는 /api/collector/export 만 503 으로 막았다. 이 push 는 손상 → preserveCorrupt → 빈 목록 위에서
 *   `baremetal:[]` 를 표지 없이 보냈고, 중앙 setEdgeFleet 이 그 엣지 목록을 0대로 **교체**했다(검증 a1 재현 — 전력 미보고 서버와
 *   엣지가 정한 vCenter 귀속이 통합 인벤토리에서 사라졌다). 베어메탈 목록은 전부 그 등록부(iDRAC·OME 등록·전력 표본의 서버 id)에서
 *   나오므로 손상 상태에서는 보낼 '온전한 일부' 가 없다.
 *   · 중앙이 v2.744 이상이면 **상태 전용 보고**(`statusOnly` + registryUnreadable)를 보낸다 — 중앙은 직전 목록을 지우지 않고
 *     만료 시각만 미룬다(central/fleet.js holdEdgeFleet, 시한 있음).
 *   · 구버전·버전 미상 중앙에는 보내지 않는다(v2.613 EDGE2613-04 규약 — 구버전은 baremetal 이 없는 본문을 빈 목록 교체로 받는다).
 *     그때는 중앙이 마지막 수신부터 TTL(기본 30분) 뒤에 이 엣지 목록을 만료로 지운다 — 빈 목록으로 지우는 것과 달리 '보고 없음' 이라는
 *     사실 그대로다. ⚠ 이 경우의 보류에는 v2.605 시한(FLEET_WITHHOLD_MAX_MS) 뒤 '부분 전송' 을 하지 않는다 — 부분으로 보낼 목록이
 *     전부 손상 등록부에서 나오므로 그것이 곧 빈 목록 교체(이 결함 자체)다.
 *   상태(last)·콘솔(같은 사유는 10분에 한 줄)에 남긴다(무음 실패 금지).
 */
const _regLog = createChangeLogger({ windowMs: 10 * 60_000 });
let _statusOnlyCapImpl = null;
/** 테스트 주입용 — 중앙 버전 확인을 바꾼다(null 이면 health-probe). */
export function _setFleetStatusOnlySupportForTest(fn) { _statusOnlyCapImpl = typeof fn === 'function' ? fn : null; }
function fleetStatusOnlySupport() {
  if (_statusOnlyCapImpl) return Promise.resolve(_statusOnlyCapImpl());
  return centralStatusOnlySupport({ minVersion: FLEET_STATUS_ONLY_MIN_CENTRAL });
}
function idracRegistryError() {
  try { return registryLoadError(); } catch (e) { return { at: Date.now(), reason: String(e?.message || e).slice(0, 200) }; }
}
/**
 * v2.744(회귀 검토 GD-R2): 상태 전용 보고에 대한 **중앙 응답**(routes/central.js /fleet statusOnly 분기)을 사실대로 읽는다(순수).
 *   예전에는 HTTP 200 만 보고 언제나 '직전 목록을 유지하게 했습니다' 라고 적었다 — 중앙이 보류를 받지 않은 세 경우가 같은 문구였다:
 *   ① 공유 토큰 + 중앙이 모르는 이름(`unverifiedAgent` — 아무것도 붙잡지 않는다) ② 중앙에 이 엣지 보관분이 없음(`noPrior`)
 *   ③ 보류 시작부터 유지 시한(기본 24시간)이 지남(`holdExpired` — 만료를 더 미루지 않아 TTL 뒤 목록이 빠진다).
 *   그때 엣지 상태·콘솔·엣지 로그는 '유지 중' 이라 말하고 중앙에서는 목록이 사라졌다. 응답을 읽지 못하면(`null`·statusOnly 표지 없음) **모른다** 고 말한다.
 * @returns {{held:boolean, code:'held'|'unverified-agent'|'no-prior'|'hold-expired'|'unknown', kept:(number|null), text:string}}
 */
export function fleetHoldOutcome(reply) {
  const j = reply && typeof reply === 'object' && !Array.isArray(reply) ? reply : null;
  const kept = j && Number.isInteger(j.kept) && j.kept >= 0 ? j.kept : null;
  if (!j || j.statusOnly !== true) return { held: false, code: 'unknown', kept, text: '중앙 응답에 보류 결과가 없어 직전 목록을 유지했는지 알 수 없습니다(중앙 버전·응답 본문을 확인하세요)' };
  if (j.unverifiedAgent === true) return { held: false, code: 'unverified-agent', kept: 0, text: '중앙이 이 엣지 이름을 검증하지 못해(공유 토큰 · 중앙이 모르는 이름) 직전 목록을 붙잡지 않았습니다 — 중앙은 마지막 수신부터 만료 시간(기본 30분) 뒤 이 엣지 목록을 지웁니다. 엣지별 개별 토큰을 쓰면 유지됩니다' };
  if (j.noPrior === true) return { held: false, code: 'no-prior', kept: 0, text: '중앙에 이 엣지가 보관된 베어메탈 목록이 없어 유지할 것이 없습니다(처음 보내기 전이거나 이미 만료됐습니다)' };
  if (j.holdExpired === true) return { held: false, code: 'hold-expired', kept, text: `중앙의 직전 목록 유지 시한(기본 24시간)이 지나 만료를 더 미루지 않았습니다 — 중앙은 만료 시간(기본 30분) 뒤 이 엣지 목록${kept != null ? ` ${kept}대를` : '을'} 지웁니다` }; // v2.744(최종 검토 RD-R3): 수가 없을 때 '목록를' 이 되던 조사
  return { held: true, code: 'held', kept, text: `중앙이 직전 목록${kept != null ? ` ${kept}대를` : '을'} 유지합니다` };
}

async function reportRegistryUnreadable(regErr) {
  // v2.744(회귀 검토 GD-R1): 사유는 원문이 아니라 요약이다 — registryLoadError().reason 은 JSON.parse 오류 원문이라 idrac.json(자격증명 파일)
  //   조각을 싣는다(재현: `..."assword": SuperSecre"...`). 중앙·상태·콘솔(엣지 로그로 중앙에 당겨진다) 어디에도 원문을 싣지 않는다.
  //   분류 코드와 숫자(줄·칸·위치)만 보내고, 원문은 이 엣지의 preserveCorrupt 콘솔 줄(서버 로그)에 있다.
  const sum = summarizeRegistryError(regErr) || summarizeRegistryError({ reason: '' });
  const why = sum.text;
  const base = `엣지 iDRAC 등록부(idrac.json)를 읽지 못해(${why}) 베어메탈 목록을 보내지 않았습니다 — 손상 보존본(idrac.json.corrupt.*)을 되돌리거나 iDRAC 등록 화면에서 저장하면 다음 주기에 다시 보냅니다`;
  const registryUnreadable = { at: Number.isFinite(regErr?.at) ? regErr.at : null, code: sum.code, line: sum.line, column: sum.column, position: sum.position, sysCode: sum.sysCode, reason: why };
  const cap = await fleetStatusOnlySupport();
  if (!cap.ok) {
    const note = `${base}. ${cap.text || '중앙 버전을 확인하지 못해 상태 보고도 보내지 않았습니다'} — 중앙은 마지막 수신부터 만료 시간(기본 30분) 뒤 이 엣지 목록을 지웁니다`;
    last = { at: Date.now(), sent: 0, error: null, skipped: true, registryUnreadable, statusOnly: false, statusOnlyReason: cap.reason || 'central-version-unknown', note };
    if (_regLog('registry', `${why}|${cap.reason}`)) console.warn(`[fleet-push] ${note}`);
    return { ok: false, skipped: true, registryUnreadable: true, reason: note };
  }
  const r = await sendStatusOnly('/api/central/fleet', { registryUnreadable }, {}, { readReply: true });
  if (!r.ok) {
    const note = `${base}. 상태 보고도 실패했습니다(${r.reason})`;
    last = { at: Date.now(), sent: 0, error: r.reason, skipped: true, registryUnreadable, statusOnly: false, note };
    if (_regLog('registry', `${why}|${r.reason}`)) console.warn(`[fleet-push] ${note}`);
    return { ok: false, skipped: true, registryUnreadable: true, statusOnly: false, reason: note };
  }
  // v2.744(회귀 검토 GD-R2): 보냈다 ≠ 유지됐다 — 중앙 응답이 말한 결과를 그대로 적는다. 유지되지 않았으면 error 에도 싣는다(엣지 로그 화면이 '정상' 으로 보이지 않게).
  const hold = fleetHoldOutcome(r.reply);
  const note = `${base}. 중앙에 상태 보고를 보냈습니다 — ${hold.text}`;
  last = { at: Date.now(), sent: 0, error: hold.held ? null : hold.text, skipped: true, registryUnreadable, statusOnly: true, centralHold: { held: hold.held, code: hold.code, kept: hold.kept }, note };
  if (_regLog('registry', `${why}|${hold.code}`)) console.warn(`[fleet-push] ${note}`);
  return { ok: false, skipped: true, registryUnreadable: true, statusOnly: true, held: hold.held, centralHold: hold.code, reason: note };
}

const ENABLED = process.env.AGENT_PUSH_FLEET !== 'false';
const gzipAsync = promisify(zlib.gzip);
const PUSH_GZIP = process.env.AGENT_PUSH_GZIP !== 'false';

function headers(extra = {}) {
  return { 'Content-Type': 'application/json', ...agentNameHeader(config.agent.name), ...(config.agent.centralToken ? { 'X-Central-Token': config.agent.centralToken } : {}), ...extra };
}

export async function pushFleetNow() {
  if (!config.agent.centralUrl || !ENABLED) return { ok: false, reason: '비활성' };
  if (running) return { ok: false, reason: '이전 push 진행 중' };
  running = true;
  try {
    // v2.744(감사 EDGE-01): 등록부를 읽지 못했으면 목록을 만들지 않는다(위 주석). 못 읽은 vCenter 보류보다 먼저 본다.
    const regErr = idracRegistryError();
    if (regErr) return await reportRegistryUnreadable(regErr);
    const snap = store.get();
    let registered = [];
    let vcCfg = null;
    try { vcCfg = loadVcenterConfig(); registered = vcCfg?.vcenters || []; } catch { registered = []; }
    // 118회차(84회차 남긴 것 ①): vCenter 등록부를 **못 읽었고 마지막으로 읽은 목록도 없으면** 아래 '호스트 못 읽은 vCenter' 보류가 빈 목록으로 통과한다 —
    //   수집도 그 주기를 건너뛰어(store) 스냅샷에 호스트가 없으므로 ESXi 를 받치는 iDRAC 이 전부 베어메탈로 올라간다. 보내지 않는다(상태 · 콘솔에 사유).
    //   시한: 따로 붙잡지 않는다 — 중앙은 마지막 수신부터 TTL(기본 30분) 뒤 이 엣지 목록을 '보고 없음' 으로 내린다(빈 목록 · 틀린 목록 교체가 아니다).
    if (vcCfg?.readError && !vcCfg.file) {
      const note = `vCenter 등록부(vcenters.json)를 읽지 못해(${vcCfg.readError}) 어느 iDRAC 이 ESXi 호스트인지 판정할 수 없습니다 — 베어메탈 목록을 보내지 않았습니다(파일 권한 · 소유자 · 디스크를 확인하세요 · 읽히면 다음 주기에 보냅니다)`;
      last = { at: Date.now(), sent: 0, error: note, skipped: true, vcRegistryUnreadable: { code: vcCfg.readError }, note };
      if (_regLog('vc-registry', String(vcCfg.readError))) console.warn(`[fleet-push] ${note}`);
      return { ok: false, skipped: true, vcRegistryUnreadable: true, reason: note };
    }
    const unread = unreadHostVcenters(snap, registered);
    const maxMs = fleetWithholdMaxMs(config.agent.inventoryIntervalMs || 300_000);
    const dec = fleetWithholdDecision(unread, withholdSince, Date.now(), maxMs, lastFullOkAt);
    withholdSince = dec.since;
    if (dec.mode === 'withhold') {
      // 조용히 건너뛰지 않는다 — 상태(last)와 콘솔에 사유를 남긴다(v2.549 무음 실패 금지). 중앙은 TTL(기본 30분) 동안만 직전 목록을 유지하므로
      //   보류는 FLEET_WITHHOLD_MAX_MS 까지만 한다(v2.605 RECENT2605-01).
      const note = `호스트를 아직 읽지 못한 vCenter ${unread.length}개(${unread.slice(0, 5).join(', ')}) — ESXi 를 받치는 iDRAC 이 베어메탈로 잘못 분류되지 않도록 이번 주기는 보내지 않았습니다(마지막 정상 전송부터 최대 ${Math.round(maxMs / 60_000)}분 보류 뒤에는 그 vCenter 귀속분·귀속 없는 항목만 빼고 보냅니다)`;
      last = { at: Date.now(), sent: 0, error: null, skipped: true, note, unreadVcenters: unread.slice(0, 32), withholdSince };
      console.warn(`[fleet-push] ${note}`);
      return { ok: false, skipped: true, reason: note };
    }
    const inv = await getFleetInventory(snap);
    // 메타만 — 자격증명/전력 제외. 엣지 베어메탈의 전력은 원격 수집(collector pull) 경로로만
    // 중앙에 반영하므로 watts는 보내지 않는다(이중계상 방지). 중앙은 서비스태그로 dedup해 병합한다.
    // v2.887(서비스 인벤토리 — 4차 검토 반증 3): 그 서버를 등록한 **중앙 스캔 엔트리 id**(등록부 scanRangeId) 를 함께 싣는다.
    //   라벨(서비스명)은 중앙에만 있으므로 조인은 중앙이 한다(엣지가 라벨을 지어내지 않는다). 등록부를 못 읽으면 빈 값.
    const regById = (() => { try { return new Map(loadRegistry().map((r) => [String(r.id), r])); } catch { return null; } })();
    const scanIdOf = (b) => (regById ? String(regById.get(String(b.serverId || ''))?.scanRangeId || '') : '');
    // v3.3.0(물리서버 폴더 하드웨어 — 사용자 요청 'iDRAC 에서 수집한 데이터 보여줘'): 엣지 iDRAC 등록부 서버의 하드웨어 요약 · 관리 주소.
    //   중앙은 엣지가 올린 서버의 인벤토리를 갖지 않는다(수집 서버 pull 과 다르다) — 요약만 싣는다(부품별 목록은 그 엣지 포탈에서).
    //   인벤토리를 아직 못 읽었거나 등록부 밖(OME 등)이면 키를 만들지 않는다(구버전 중앙은 모르는 키를 버린다).
    const invOfBm = (b) => { if (b.source !== 'idrac') return null; try { return getInventory(String(b.serverId || '')) || null; } catch { return null; } };
    const hwOf = (i) => { try { return i ? hwSummaryOf(i) : null; } catch { return null; } };
    const mgmtOf = (b) => (b.source === 'idrac' && regById ? mgmtHostOf(regById.get(String(b.serverId || ''))?.host) : '');
    // v3.45(물리서버 점검 — 펌웨어 기준선 · BIOS 설정 편차를 엣지 서버에도): 대조할 펌웨어 구성요소(종류 · 정규화한 이름 · 버전 — 서버당 최대 40) ·
    //   BIOS 설정(idrac/biosKeys.js 목록만). 인벤토리가 없거나 목록이 비면 **키를 만들지 않는다**(중앙은 '보내지 않음' 으로 따로 센다 — 못 읽은 것을 '없음' 으로 올리지 않는다).
    //   장비 주소 · 계정 · MAC 은 싣지 않는다(이름 끝의 MAC/WWN 은 fwLabelOf 가 뗀다).
    const devOf = (b, i) => { const r = b.source === 'idrac' && regById ? regById.get(String(b.serverId || '')) : null; return r ? packClaim(idracClaim(r, () => i)) : null; };   // 어느 장비인가(77회차 — idrac/deviceTag.js)
    const fwOf = (i) => { try { return i ? fwPushOf(i) : undefined; } catch { return undefined; } };
    const biosOf = (i) => { try { return i ? biosPushOf(i) : undefined; } catch { return undefined; } };
    const ledOf = (i) => { try { return i ? ledOfInv(i) : ''; } catch { return ''; } };   // 못 읽음('')은 키를 만들지 않는다
    let baremetal = (inv.bareMetal || []).map((b) => {
      const bi = invOfBm(b);
      const hw = hwOf(bi); const mgmtHost = mgmtOf(b); const fw = fwOf(bi); const bios = biosOf(bi); const led = ledOf(bi); const dev = devOf(b, bi);
      return {
        fleetId: b.fleetId, name: b.name, model: b.model, serviceTag: b.serviceTag,
        vcenterId: b.vcenterId, source: b.source, scanRangeId: scanIdOf(b), untaggedId: fleetUntaggedId(b),
        ...(dev ? { dev } : {}), ...(hw ? { hw } : {}), ...(mgmtHost ? { mgmtHost } : {}), ...(fw ? { fw } : {}), ...(bios ? { bios } : {}), ...(led ? { led } : {}),
      };
    });
    let partialInfo = null;
    if (dec.mode === 'partial') {
      const { keep, dropped } = partialBareMetal(baremetal, unread);
      baremetal = keep;
      partialInfo = { unreadVcenters: unread.slice(0, 32), withheldItems: dropped, withholdSince };
      console.warn(`[fleet-push] 호스트를 ${Math.round(maxMs / 60_000)}분 넘게 읽지 못한 vCenter ${unread.length}개(${unread.slice(0, 5).join(', ')}) — 그 vCenter 귀속분·귀속 없는 베어메탈 ${dropped}대를 빼고 보냅니다(중앙이 이 엣지 목록을 만료로 지우지 않게)`);
    }
    const json = Buffer.from(JSON.stringify({ agent: config.agent.name, baremetal, generatedAt: snap.generatedAt, ...(partialInfo ? { partial: true, unreadVcenters: partialInfo.unreadVcenters, withheldItems: partialInfo.withheldItems } : {}) }));
    let body = json; let hdrs = headers();
    if (PUSH_GZIP) {
      try { const gz = await gzipAsync(json); body = gz; hdrs = headers({ 'Content-Encoding': 'gzip' }); }
      catch { /* 압축 실패 시 원본 전송 */ }
    }
    const res = await resilientFetch(`${config.agent.centralUrl}/api/central/fleet`, {
      method: 'POST', headers: hdrs, body,
      timeoutMs: reqTimeoutMs(process.env.AGENT_PUSH_TIMEOUT_MS, 60_000), retries: 1,
    });
    // 413 은 재시도 대상이 아니다(resilientFetch RETRYABLE_STATUS 에 없다) — 크기와 함께 찍어야 원인이 보인다(v2.503 규약).
    if (res.status === 413) console.warn(`[fleet-push] 중앙이 본문 크기를 거부(413). 베어메탈 ${baremetal.length}대 · JSON ${Math.round(json.length / 1024)}KB(gzip ${Math.round(body.length / 1024)}KB) — 중앙의 JSON_BODY_LIMIT 또는 중앙 버전(fleet BIG_JSON 등록은 2.613.0+)을 확인하세요.`);
    if (!res.ok) throw new Error(`fleet -> ${res.status}`);
    if (!partialInfo) lastFullOkAt = Date.now();
    // v2.606 EDGE2606-03: 200 이어도 중앙이 상한(omitted)·범위 밖 vCenter 귀속 비움(vcenterBlanked)을 할 수 있다 — 상태·콘솔에.
    const drop = dropSummaryOf(await readCentralReply(res));
    last = { at: Date.now(), sent: baremetal.length, error: null, ...(partialInfo ? { partial: true, ...partialInfo } : {}), ...(drop ? { centralDropped: drop } : {}) };
    warnDrop('fleet-push', drop);
    return { ok: true, sent: baremetal.length, ...(partialInfo ? { partial: true, withheldItems: partialInfo.withheldItems } : {}), ...(drop ? { centralDropped: drop } : {}) };
  } catch (e) {
    last = { at: Date.now(), sent: 0, error: e.message };
    console.warn(`[fleet-push] 실패: ${e.message}`);
    return { ok: false, reason: e.message };
  } finally { running = false; }
}

/** 테스트 전용 — 보류 시작 시각 주입/초기화. */
export function _setFleetWithholdSinceForTest(v, fullOkAt) { withholdSince = v; if (fullOkAt !== undefined) lastFullOkAt = fullOkAt; }

export function fleetPushStatus() {
  return { enabled: !!(config.agent.centralUrl && ENABLED), centralUrl: config.agent.centralUrl, last };
}

export function startFleetPush() {
  if (!config.agent.centralUrl || !ENABLED) return;
  // 첫 수집 이후 보내도록 30초 지연 후 시작, 이후 인벤토리 push 주기와 동일하게 반복.
  setTimeout(() => pushFleetNow().catch(() => {}), 30_000).unref?.();
  timer = setInterval(() => pushFleetNow().catch(() => {}), config.agent.inventoryIntervalMs || 300_000);
  timer.unref?.();
  console.log(`[fleet-push] started → ${config.agent.centralUrl}`);
}
