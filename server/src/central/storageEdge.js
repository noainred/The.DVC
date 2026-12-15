/**
 * central/storageEdge.js — 엣지들이 push 한 스토리지 스냅샷의 중앙 보관(v2.302).
 * agent → { at, devices:[NormalizedSnapshot] }. 파일 영속: central-agent-storage.json
 * (central-agent-* 는 .gitignore 와일드카드로 이미 커밋 차단 — 계정 목록 포함 데이터).
 * 저장 키는 라우트가 req.centralAuth.agent 로 강제한다(agent 바인딩 — server/CLAUDE.md).
 */
import { numOrNull } from '../util/numOrNull.js'; // v2.618 BUG-2
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { sanitizeEdgeDevices, admitAgent, createDebouncedWriter, isPlainObj, scalarizeFields } from './edgeRecord.js'; // v2.599 CEN-2599-03·04·05
import { capStr } from '../util/capStr.js';
import { canonicalAgent } from '../util/agentKey.js'; // v2.620(EDGE2620-03)

/**
 * v2.606(감사 CEN2606-04 — 재현): `extra.appliances` 를 객체 배열(상한 8 — 수집기와 같은 값)로 좁히고 원소 필드를 글자로.
 *   예전에는 그대로 저장돼 `appliances:'x'`·`[null]` 하나가 SAN '스토리지 용량 요약' 전체를 500 으로 만들었다.
 *   제자리에서 고치지 않고 새 객체를 돌려준다. 좁힌 개수를 돌려준다.
 */
export const APPLIANCES_MAX = 8;
/** v2.607(CEN2607-02): 스토리지 extra 의 표시 글자 필드. */
export const STORAGE_EXTRA_DISPLAY_KEYS = Object.freeze([
  'healthState', 'clusterHealth', 'alertsNote', 'capacityBasisNote', 'versionRaw', 'versionSource', 'modelSource',
  'collectMethod', 'dataReduction', 'storageEfficiency',
]);
/**
 * v2.680(감사 F-06): 소비 전력 결과(`extra.power`·`powerProbe`)를 아는 필드로 좁히고 시각을 수신 시각 이하로 자른다.
 *   엣지 시계가 앞서 있으면 마지막 전력값이 6시간 신선도 경계를 지나서도 전체 소비 전력 합에 남았다. 객체가 아니면 지운다.
 */
/**
 * v2.770(점검 R5-E2-01): 부분 합 표지(`partial`·`missing` — storage/power.js powerResult v2.682 R3D-03)도 받는다. 예전 화이트리스트에
 *   없어서 중앙이 지웠고, power/total.js 가 엣지 장비의 부분 합을 '측정' 으로 셌다. 규칙은 수집기와 같다 — `missing` 이 양의
 *   정수(상한 POWER_MISSING_MAX)일 때만 `partial:true` 이고, 엣지가 `partial:true` 만 보내고 개수가 없으면 표지를 지어내지 않는다.
 */
export const POWER_MISSING_MAX = 10000;
function powerPartialOf(p) {
  const n = numOrNull(p.missing);
  if (n == null || n <= 0 || n > POWER_MISSING_MAX) return {};
  const m = Math.round(n);
  return m > 0 ? { partial: true, missing: m } : {};
}
export function narrowStoragePower(ex, now = Date.now()) {
  let narrowed = 0;
  const atOf = (v) => { const a = numOrNull(v); return a == null ? null : Math.min(a, now); };
  if (Object.hasOwn(ex, 'power') && ex.power != null) {
    const p = ex.power;
    const w = isPlainObj(p) ? numOrNull(p.watts) : null;
    if (w == null || w < 0) { ex.power = null; narrowed += 1; } else {
      ex.power = {
        watts: w, source: capStr(p.source, 200), basis: capStr(p.basis, 32), scope: capStr(p.scope, 32), at: atOf(p.at),
        ...(numOrNull(p.parts) != null ? { parts: numOrNull(p.parts) } : {}),
        ...(Array.isArray(p.keys) ? { keys: p.keys.slice(0, 8).map((k) => capStr(k, 80)) } : {}),
        ...powerPartialOf(p),
      };
    }
  }
  if (Object.hasOwn(ex, 'powerProbe') && ex.powerProbe != null) {
    const q = ex.powerProbe;
    if (!isPlainObj(q)) { ex.powerProbe = null; narrowed += 1; } else {
      ex.powerProbe = {
        tried: q.tried === true, reason: capStr(q.reason, 32), source: capStr(q.source, 200), at: atOf(q.at),
        ...(q.detail != null ? { detail: capStr(q.detail, 200) } : {}),
        ...(Array.isArray(q.seenKeys) ? { seenKeys: q.seenKeys.slice(0, 40).map((k) => capStr(k, 60)) } : {}),
      };
    }
  }
  return narrowed;
}

/**
 * v2.730(검토 I-03): OneFS 영역 수집 요약(`extra.areas` + `extra.areas*`)을 **아는 필드만** 받는다. 예전에는 그대로 저장돼
 *   원소의 `error:{…}` 하나가 장비 상세 창을 React #31 로 죽일 수 있었고, 이번에 더한 부분 수집 필드(`expectedEndpoints`·
 *   `attempted`·`notTriedEndpoints`·`partial`·`stopReason`)도 검증 없이 통과했다.
 *   - 구버전 엣지(새 필드 없음)는 **필드를 지어내지 않는다** — 없는 키는 없는 채로 둬야 화면이 구버전 판정 규칙으로 떨어진다.
 *   - 수치는 `numOrNull` 이고 음수는 값이 아니다(null — 0 으로 만들지 않는다). 불리언은 `true` 일 때만 참.
 *   - 원소는 평범한 객체 + 글자 `area` 일 때만, 상한 AREAS_MAX. 뺀 개수는 `areasDropped` 로 밝힌다(조용한 상한 금지).
 *   - `areasAt` 은 엣지 시계라 수신 시각으로 자른다(v2.680 F-06 전력 시각과 같은 판단). `ex` 를 제자리에서 고친다. 좁힌 개수를 돌려준다.
 */
export const AREAS_MAX = 64;
const AREA_NUM_KEYS = Object.freeze(['ok', 'failed', 'expectedEndpoints', 'attempted', 'notTriedEndpoints']);
const AREA_BOOL_KEYS = Object.freeze(['skipped', 'notTried', 'partial']);
const AREA_STR_KEYS = Object.freeze([['area', 64], ['stopReason', 32], ['error', 300]]);
const AREAS_EXTRA_NUM_KEYS = Object.freeze(['areasEndpoints', 'areasExpectedEndpoints', 'areasNotTried', 'areasNotTriedEndpoints', 'areasPartial', 'areasDropped']);
const AREAS_EXTRA_KEYS = Object.freeze(['areas', 'areasAt', 'areasStopped', 'areasError', ...AREAS_EXTRA_NUM_KEYS]);
const countOrNull = (v) => { const n = numOrNull(v); return n == null || n < 0 ? null : n; };
const strOrNull = (v, max) => (typeof v === 'string' ? capStr(v, max) : (typeof v === 'number' && Number.isFinite(v) ? String(v) : null));

export function narrowStorageAreas(ex, now = Date.now()) {
  let narrowed = 0;
  if (Object.hasOwn(ex, 'areas') && ex.areas != null) {
    if (!Array.isArray(ex.areas)) { ex.areas = null; narrowed += 1; } else {
      const out = []; let dropped = 0;
      for (const a of ex.areas) {
        if (!isPlainObj(a) || typeof a.area !== 'string' || !a.area.trim() || out.length >= AREAS_MAX) { dropped += 1; continue; }
        const m = {};
        for (const [k, max] of AREA_STR_KEYS) {
          if (!Object.hasOwn(a, k)) continue;
          const v = a[k];
          if (v == null) { m[k] = v; continue; }
          const sv = strOrNull(v, max);
          if (sv == null || typeof v !== 'string') narrowed += 1;
          m[k] = sv;
        }
        for (const k of AREA_NUM_KEYS) {
          if (!Object.hasOwn(a, k)) continue;
          const v = a[k];
          if (v == null) { m[k] = null; continue; }
          const n = countOrNull(v);
          if (n !== v) narrowed += 1;
          m[k] = n;
        }
        for (const k of AREA_BOOL_KEYS) {
          if (!Object.hasOwn(a, k)) continue;
          if (typeof a[k] !== 'boolean') narrowed += 1;
          m[k] = a[k] === true;
        }
        if (Object.keys(a).some((k) => !Object.hasOwn(m, k))) narrowed += 1; // 모르는 필드는 담지 않는다
        out.push(m);
      }
      ex.areas = out;
      if (dropped) { ex.areasDropped = (countOrNull(ex.areasDropped) || 0) + dropped; narrowed += dropped; }
    }
  }
  for (const k of AREAS_EXTRA_NUM_KEYS) {
    if (!Object.hasOwn(ex, k) || ex[k] == null) continue;
    const n = countOrNull(ex[k]);
    if (n !== ex[k]) { narrowed += 1; ex[k] = n; }
  }
  if (Object.hasOwn(ex, 'areasAt') && ex.areasAt != null) {
    const t = numOrNull(ex.areasAt);
    const c = t == null ? null : Math.min(t, now);
    if (c !== ex.areasAt) { if (t == null) narrowed += 1; ex.areasAt = c; }
  }
  for (const [k, max] of [['areasStopped', 32], ['areasError', 300]]) {
    if (!Object.hasOwn(ex, k) || ex[k] == null) continue;
    if (typeof ex[k] !== 'string') { ex[k] = null; narrowed += 1; } else if (ex[k].length > max) ex[k] = capStr(ex[k], max);
  }
  return narrowed;
}

export function narrowStorageSnapshot(d) {
  if (!isPlainObj(d) || !Object.hasOwn(d, 'extra') || d.extra == null) return { snap: d, narrowed: 0 };
  if (!isPlainObj(d.extra)) return { snap: { ...d, extra: null }, narrowed: 1 };
  // v2.730(검토 I-03): 영역 요약은 아래 어느 반환 경로든 먼저 거친다(전력 재귀·appliances 조기 반환 포함).
  let na = 0;
  if (AREAS_EXTRA_KEYS.some((k) => Object.hasOwn(d.extra, k))) {
    const exA = { ...d.extra };
    na = narrowStorageAreas(exA);
    d = { ...d, extra: exA };
  }
  // v2.789: 하위 항목(LUN·파일시스템 — extra.resources·resourcesProbe)도 아는 필드·객체만·상한. 일 롤업(db.saveCapacityPoint)과
  //   사용량 보고 화면이 그대로 읽으므로 수신에서 좁힌다('새 엣지 export 필드는 중앙 정제 화이트리스트에도').
  if (Object.hasOwn(d.extra, 'resources') || Object.hasOwn(d.extra, 'resourcesProbe')) {
    const exR = { ...d.extra };
    const o = { extra: exR };
    na += sanitizeEdgeResources(o);
    d = { ...d, extra: o.extra };
  }
  // v3.35.0: Unity 인터페이스 구성(extra.ifaces)도 아는 필드 · 객체만 · 상한 · 시각은 수신 시각 이하(상태 적재 saveIfaceState 와 화면이 그대로 읽는다).
  if (Object.hasOwn(d.extra, 'ifaces')) {
    const o = { extra: { ...d.extra } };
    na += sanitizeEdgeIfaces(o);
    d = { ...d, extra: o.extra };
  }
  const r = narrowStorageSnapshotRest(d);
  return { snap: r.snap, narrowed: r.narrowed + na };
}

/*
 * 전체 점검 23회차 S-4(재현): extra 의 jobs · criticalEvents · clusters · perf 를 원문 그대로 저장했다 — 화면(StorageMonTool)이
 *   `jobs.running.length` · `e.event` 를 그대로 그려, 배열이 아니거나 칸이 객체면 TypeError · React #31 로 상세 탭 전체가 오류 화면이 됐다.
 *   아는 모양으로만: 배열은 배열 · 원소는 객체 · 칸은 글자/수(객체 · 배열 칸은 버림) · 상한. 모양이 틀리면 그 칸을 null(화면이 건너뛴다).
 */
const EXTRA_LIST_MAX = 200;
const EXTRA_ROW_KEYS_MAX = 24;
function scalarRow(o) {
  const out = {};
  let n = 0;
  for (const k of Object.keys(o)) {
    if (n >= EXTRA_ROW_KEYS_MAX) break;
    const v = o[k];
    if (typeof v === 'string') { out[capStr(k, 64)] = capStr(v, 512); n += 1; }
    else if (typeof v === 'number' && Number.isFinite(v)) { out[capStr(k, 64)] = v; n += 1; }
    else if (typeof v === 'boolean' || v === null) { out[capStr(k, 64)] = v; n += 1; }
  }
  return out;
}
function rowList(v) { return Array.isArray(v) ? v.filter(isPlainObj).slice(0, EXTRA_LIST_MAX).map(scalarRow) : null; }
export function narrowStorageExtraLists(ex) {
  let n = 0;
  if (Object.hasOwn(ex, 'clusters') && ex.clusters != null) { const r = rowList(ex.clusters); n += r && r.length === ex.clusters.length ? 0 : 1; ex.clusters = r; }
  if (Object.hasOwn(ex, 'criticalEvents') && ex.criticalEvents != null) { const r = rowList(ex.criticalEvents); n += r && r.length === ex.criticalEvents.length ? 0 : 1; ex.criticalEvents = r; }
  if (Object.hasOwn(ex, 'criticalEventsOmitted')) ex.criticalEventsOmitted = (() => { const x = numOrNull(ex.criticalEventsOmitted); return x != null && x >= 0 ? Math.round(x) : 0; })();
  if (Object.hasOwn(ex, 'jobs') && ex.jobs != null) {
    if (!isPlainObj(ex.jobs)) { ex.jobs = null; n += 1; }
    else {
      const j = {};
      for (const k of ['running', 'paused', 'failed', 'recent']) { const r = rowList(ex.jobs[k]); if (!r && ex.jobs[k] != null) n += 1; j[k] = r || []; }
      ex.jobs = j;
    }
  }
  if (Object.hasOwn(ex, 'perf') && ex.perf != null) {
    if (!isPlainObj(ex.perf)) { ex.perf = null; n += 1; }
    else {   // 성능 칸은 수(못 읽으면 null — 0 으로 위장 금지) · 기준 시각 at 만 글자
      const p = {};
      for (const k of Object.keys(ex.perf).slice(0, EXTRA_ROW_KEYS_MAX)) p[capStr(k, 64)] = k === 'at' ? (typeof ex.perf.at === 'string' ? capStr(ex.perf.at, 40) : null) : numOrNull(ex.perf[k]);
      ex.perf = p;
    }
  }
  return n;
}

function narrowStorageSnapshotRest(d) {
  if (d.extra.power != null || d.extra.powerProbe != null) {
    const exP = { ...d.extra };
    const np = narrowStoragePower(exP);
    d = { ...d, extra: exP };
    if (np) { const r = narrowStorageSnapshotRest(d); return { snap: r.snap, narrowed: r.narrowed + np }; }
  }
  // v2.607(감사 CEN2607-02 — 재현): 화면이 글자로 그리는 extra 필드(헬스 배지·경보 문구·용량 기준 설명·버전 원문)가
  //   객체면 null 로. 예전에는 `extra.alertsNote:{a:1}` 가 그대로 저장돼 상세 모달이 React #31 로 죽었다.
  const ex0 = { ...d.extra };
  const sc = scalarizeFields(ex0, STORAGE_EXTRA_DISPLAY_KEYS, 4096) + narrowStorageExtraLists(ex0); // 긴 설명문은 자르지 않게 상한을 넓힌다 · 23회차 S-4 목록 칸
  d = { ...d, extra: ex0 };
  if (!Object.hasOwn(d.extra, 'appliances') || d.extra.appliances == null) return { snap: d, narrowed: sc };
  const raw = Array.isArray(d.extra.appliances) ? d.extra.appliances : null;
  let narrowed = (raw ? 0 : 1) + sc;
  const apps = [];
  for (const a of raw || []) {
    if (!isPlainObj(a) || apps.length >= APPLIANCES_MAX) { narrowed += 1; continue; }
    apps.push({ name: capStr(a.name, 128), model: capStr(a.model, 128), serviceTag: capStr(a.serviceTag, 64) });
  }
  return { snap: { ...d, extra: { ...d.extra, appliances: apps } }, narrowed };
}
import { recordActivity } from '../storage/activityLog.js';
import { sanitizeEdgeResources } from '../storage/resources.js'; // v2.789
import { sanitizeEdgeIfaces } from '../storage/ifaces.js'; // v3.35.0 인터페이스 구성
import { noteSampleDiag } from '../storage/sampleDiag.js'; // v3.36.1 표본 진단
import { saveCapacityPoint, saveNodeLoadPoint, saveNodeLoadSample, saveNodeUnits, saveIfaceState } from '../storage/db.js';
import { sanitizeNodeLoadSample, CLIENT_LIMIT_MAX } from '../storage/nodeLoad.js'; // v2.932(2차 ⑨)
import { ackCollect, setCollectBaseResolver } from '../storage/collectRequests.js';

const FILE = path.join(config.configDir, 'central-agent-storage.json');
const MAX_DEVICES_PER_AGENT = 500;
let _map = null;
// 엣지 push 로그 중복 제거 — 엣지는 5분마다 전 장비를 다시 보내므로, 같은 collectedAt 을
// 매번 로그에 남기면 같은 수집이 중복 기록된다. deviceId → 마지막 기록한 collectedAt.
const _lastRec = new Map();
// 23회차 S-7: 적재 실패 콘솔 — 장비당 10분에 한 줄(DB 잠김이 길어도 push 주기마다 찍지 않게)
const capFailLog = (() => { const seen = new Map(); return { note(k, line) { const t = Date.now(); if ((seen.get(k) || 0) > t - 600_000) return; seen.set(k, t); if (seen.size > 2000) seen.clear(); console.warn(line); } }; })();

// v2.599(CEN-2599-04): push 마다 전체 맵을 동기로 쓰던 것 → 디바운스 비동기 + 종료 시 동기 flush.
const writer = createDebouncedWriter(FILE, () => JSON.stringify(Object.fromEntries(load())), { name: 'storageEdge' });

function load() {
  if (_map) return _map;
  try { _map = new Map(Object.entries(JSON.parse(fs.readFileSync(FILE, 'utf8')))); }
  catch { _map = new Map(); } // 캐시 성격 — 다음 push 가 재구축
  // v2.606(CEN2606-04): 수정 전에 저장된 원소도 같은 정제를 거친다.
  for (const [k, v] of _map) if (isPlainObj(v) && Array.isArray(v.devices)) _map.set(k, { ...v, devices: v.devices.map((x) => narrowStorageSnapshot(x).snap) });
  return _map;
}

// v2.591: '지금 수집' 요청 큐의 기준선 — 중앙 재시작 직후에도 보관 중인 엣지 스냅샷의 수집 시각(엣지 시계 값)을 쓴다.
// 59회차(58회차 F1 반증 — SAN 과 같은 꼴 · 재현): 여러 엣지가 같은 장비 사본을 들고 있으면(위임을 옮김) **수집 시각이 가장 늦은 사본**의 값 —
//   첫 일치는 옛 엣지의 낡은 시각을 기준선으로 잡아, 새 엣지가 이미 보관 중인 스냅샷을 다시 보내기만 해도 '지금 수집' 이 완료로 지워졌다.
setCollectBaseResolver((id) => {
  let hit = null;
  for (const rec of load().values()) {
    for (const d of rec?.devices || []) {
      if (String(d?.deviceId || d?.id) !== String(id)) continue;
      if (!hit || (Number(d.collectedAt) || 0) > (Number(hit.collectedAt) || 0)) hit = d;
    }
  }
  return hit ? (Number(hit.edgeCollectedAt ?? hit.collectedAt) || null) : null; // v2.630 A4-02: 엣지 시계 원본
});

/**
 * @param info (선택) 수신 정리 결과를 받을 객체 — `dropped`(사유별 뺀 개수)·`coerced`·`refused`·`evicted`.
 *   ⚠ v2.599(CEN-2599-03·05): 원소를 그대로 저장하지 않는다 — 객체가 아니거나 deviceId 가 식별자가 아니면 빼고,
 *   표시 필드의 객체 값은 null 로 바꾼다(화면 React #31 방지). 뺀 개수는 호출부가 응답에 싣는다.
 */
/**
 * v2.620(EDGE2620-03): 저장 키는 **대소문자를 정규화한 이름**이다(PDU 는 소문자, CVP 는 v2.611 CEN2611-02 canonicalAgent 와 같은 판단).
 *   예전에는 원문 agent 로 키를 잡아, 개별↔공유 토큰 전환 등으로 'Edge-A'/'edge-a' 가 오가면 두 행이 생기고 위임 0대 '목록 비우기'·
 *   장비 제거가 새 표기 행에만 적용돼 **옛 표기 행의 스냅샷이 영구 잔존**했다(화면 orphans·보고 중복·엣지 칸 점유).
 *   이미 보관 중인 표기가 있으면 그것을 쓴다(키가 흔들리지 않게 — 여럿이면 정렬 첫 것).
 */
function storeKeyOf(agent) { return canonicalAgent(agent, [...load().keys()]) || String(agent ?? '').trim(); }
/** 목록을 교체 저장한 뒤 대소문자만 다른 옛 표기 행을 지운다(지운 이름 목록). ⚠ 상태 전용 보고에서는 지우지 않는다 — 목록이 아니다. */
function dropAgentVariants(key) {
  const lo = String(key).toLowerCase(); const gone = [];
  for (const k of [...load().keys()]) if (k !== key && k.toLowerCase() === lo) { load().delete(k); gone.push(k); }
  if (gone.length) console.warn(`[central] ${'storage-data'}: 엣지 '${String(key).slice(0, 64)}' 의 대소문자만 다른 옛 보관분 ${gone.length}행을 정리했습니다`);
  return gone;
}

/**
 * v3.90.0: 엣지가 **실제로 쓰는** 수집 주기(엣지 push 본문 `pollMs`) — 정제(정수 · 1분~24시간 · 아니면 null).
 *   중앙 설정에 엣지별 값이 없고 엣지가 portal.env(STORAGE_POLL_MS)로 현장 값을 잡았으면 중앙은 그 값을 모른다 —
 *   그때 중앙 기본값(10분)으로 낡음을 재면 1시간 주기 엣지의 장비가 매번 '수집 멈춤 · 끊김' 으로 보였다(storageLink3900 ⑧).
 */
export const EDGE_POLL_MIN_MS = 60_000;
export const EDGE_POLL_MAX_MS = 24 * 3_600_000;
export function cleanEdgePollMs(v) {
  const n = numOrNull(v);
  if (n == null || !Number.isFinite(n)) return null;
  const r = Math.round(n);
  return r >= EDGE_POLL_MIN_MS && r <= EDGE_POLL_MAX_MS ? r : null;
}
/** 그 엣지가 마지막으로 알려 준 실효 수집 주기(ms) — 모르면 null(옛 엣지 · 보고 없음). */
export function edgeStoragePollMsOf(agent) {
  const rec = load().get(storeKeyOf(agent));
  return rec ? cleanEdgePollMs(rec.pollMs) : null;
}

export function saveEdgeStorage(agent, devices, info = {}, meta = {}) {
  agent = storeKeyOf(agent); // v2.620(EDGE2620-03)
  const { devices: clean, dropped, coerced } = sanitizeEdgeDevices(devices, { idKey: 'deviceId', altIdKey: 'id', max: MAX_DEVICES_PER_AGENT });
  info.dropped = dropped; info.coerced = coerced;
  const adm = admitAgent(load(), agent);
  if (!adm.ok) { info.refused = true; console.warn(`[central] storage-data: 엣지 수 상한 — 새 이름 '${String(agent).slice(0, 64)}' 거절(최근 보고한 엣지를 밀어내지 않는다)`); return 0; }
  if (adm.evicted) { info.evicted = adm.evicted; console.warn(`[central] storage-data: 엣지 수 상한 — 오래 조용한 '${adm.evicted}' 보관분을 내렸다`); }
  let narrowed = 0;
  const list = clean.map((d0) => { const { snap: d, narrowed: n } = narrowStorageSnapshot(d0); narrowed += n; return { ...d, agent }; }); // 표시용 출처 각인(엣지가 뭐라 보냈든 인증된 agent 로 덮음)
  if (narrowed) info.narrowed = narrowed;
  const prev = load().get(agent);
  // v3.90.0: 엣지 실효 수집 주기 — 이번 본문에 없으면(옛 엣지) 직전 값을 지우지 않는다(엣지 업그레이드 · 되돌림 사이에 깜빡이지 않게).
  const pollMs = cleanEdgePollMs(meta?.pollMs) ?? cleanEdgePollMs(prev?.pollMs);
  load().set(agent, { at: Date.now(), devices: list, ...(prev?.status ? { status: prev.status } : {}), ...(pollMs != null ? { pollMs } : {}) });
  const variants = dropAgentVariants(agent); if (variants.length) info.variantsRemoved = variants.length; // v2.620(EDGE2620-03)
  writer.save();
  // 작업 로그(v2.315) — 엣지가 보낸 각 장비의 '완료' 이벤트를 중앙 로그에 남긴다(화면 '완료' 구획).
  // 같은 collectedAt 재push 는 건너뛴다(엣지 5분 push × 10분 수집 = 같은 스냅샷이 두 번 옴).
  for (const dv of list) {
    const key = dv.deviceId || dv.id;
    if (!key) continue;
    const ca = Number(dv.edgeCollectedAt ?? dv.collectedAt) || 0; // v2.630 A4-02: 완료 판정·중복 제거는 엣지 시계 원본(수신 시각 clamp 값이면 빠른 시계의 옛 스냅샷 재전송이 완료로 보인다)
    ackCollect(key, ca || null); // v2.590 P16: 위임 '지금 수집' 요청의 완료 확인(인출 이후 수집분일 때만)
    if (_lastRec.get(key) === ca) continue;
    _lastRec.set(key, ca);
    // 용량 시계열 적재(v2.318, 사용자 요구 '용량 추이 그래프') — 엣지 수집 장비의 추이를
    // **중앙에서도** 보려면 push 수신 시 중앙 DB(capacity_history)에 1점을 적재해야 한다
    // (수집 노드 로컬 DB 원칙의 예외 — 용량 4~8필드뿐이라 WAN/저장 부담 없음. 원문 API 응답은
    // 여전히 엣지 DB). 같은 collectedAt 재push 는 위 dedup 이 걸러 중복 점이 쌓이지 않는다.
    // 실패 스냅샷은 saveCapacityPoint 가 자체 스킵(ok 만 적재 — 그래프 0값 오염 방지).
    // 전체 점검 23회차 S-7(재현): 중복 제거 표지를 적재 결과보다 먼저 세워, 중앙 DB 가 잠긴 동안 받은 점이 영구히 빠지고 기록도 없었다 —
    //   적재가 실패하면(던짐 · DB 없음) 표지를 되돌려 다음 push 가 같은 스냅샷을 다시 적재한다(14회차 C-2 노드 부하 표본과 같은 판단). 콘솔은 조절.
    const unmark = (why) => { if (_lastRec.get(key) === ca) _lastRec.delete(key); capFailLog.note(key, `[storage-edge] 용량 점 적재 실패(${why}) — 다음 push 에 다시 적재합니다: ${capStr(String(key), 64)}`); };
    saveCapacityPoint(dv).then((r) => { if (r && r.saved === false && r.reason === 'db-unavailable') unmark('db-unavailable'); }).catch((e) => unmark(capStr(String(e?.code || e?.message || 'error'), 60)));
    // v2.926 — 노드 부하 시계열도 같은 자리(같은 중복 제거 뒤). 노드 값은 위 sanitizeNodeList(NODE_NUM_KEYS)를 거친 것이다.
    saveNodeLoadPoint(dv).catch(() => { /* DB 비활성 — 스냅샷 보관·로그는 계속 */ });
    // v3.35.0 — Unity 인터페이스 상태 · 변화(같은 중복 제거 뒤 — 같은 스냅샷 재전송은 변화를 만들지 않는다). 포트는 수신 정제(narrowStorageSnapshot → sanitizeEdgeIfaces)를 거친 것이다.
    saveIfaceState(dv).catch(() => { /* DB 비활성 — 스냅샷 보관·로그는 계속 */ });
    try {
      recordActivity({
        deviceId: key, name: dv.name || key, host: dv.host || '', source: agent,
        ok: !!dv.ok, nodes: dv.nodes?.count ?? null,
        usedBytes: dv.capacity?.usedBytes ?? null, totalBytes: dv.capacity?.totalBytes ?? null,
        error: dv.ok ? null : (dv.error || null), at: ca || Date.now(),
      });
    } catch { /* 로그 실패가 push 수신을 막지 않게 */ }
  }
  // v2.606(감사 TIM2606-05): 중복 제거 Map 은 **보관 중인 장비 id 만** 남긴다 — 예전에는 set 만 하고 지우지 않아 매 push 새
  //   deviceId 를 보내는 엣지(재등록 반복·오동작·공유 토큰)가 프로세스 수명 내내 키를 쌓았다. 빠진 장비의 키만 지우므로
  //   dedup 계약(같은 collectedAt 재push 는 기록하지 않는다)은 그대로다.
  pruneLastRec();
  return list.length;
}
function pruneLastRec() {
  const live = new Set();
  for (const v of load().values()) for (const d of v?.devices || []) { const k = d?.deviceId || d?.id; if (k) live.add(k); }
  for (const k of _lastRec.keys()) if (!live.has(k)) _lastRec.delete(k);
}
/** 테스트·진단용 — 중복 제거 Map 크기. */
export function _lastRecSize() { return _lastRec.size; }

/**
 * v2.932(2차 ⑨) — 엣지가 storage push 본문에 실어 보낸 5분 표본 고리(`nodeLoadSamples: [{ deviceId, samples:[…] }]`)를 중앙 DB 에 적재한다.
 *  · 소유권(중앙 직접 장비 거절 · 개별 토큰은 위임분만)은 라우트가 장비 목록과 같은 함수로 먼저 거른다 — 여기서는 모양·상한·정제만.
 *  · 표본마다 `sanitizeNodeLoadSample`(아는 필드만 · 노드 64 · 클라이언트 상한 · 문자열 수치는 수로) + ts 는 수신 시각 이하로.
 *  · 같은 (장비, ts) 는 DB PK 가 거른다(엣지 재전송 — duplicate 로 센다, 실패가 아니다). 뺀 것은 `dropped` 로 밝힌다(조용한 상한 금지).
 *  · 적재는 표본마다 트랜잭션 1개(db.saveNodeLoadSample) — 장비 500 × 표본 6 상한이라 한 push 에 최대 3,000 개지만 실제는 장비당 ≤3.
 */
export const NODE_LOAD_SAMPLES_MAX_DEVICES = 500;
export const NODE_LOAD_SAMPLES_PER_DEVICE = 6;
export async function saveEdgeNodeLoadSamples(agent, list, { now = Date.now() } = {}) {
  const out = { devices: 0, received: 0, saved: 0, duplicate: 0, dropped: 0 };
  if (!Array.isArray(list)) return out;
  for (const ent of list.slice(0, NODE_LOAD_SAMPLES_MAX_DEVICES)) {
    if (!isPlainObj(ent) || !Array.isArray(ent.samples)) { out.dropped += 1; continue; }
    const id = capStr(ent.deviceId, 128).trim(); // 글자·수만(객체·불리언은 '' — capStr)
    if (!id) { out.dropped += 1; continue; }
    out.devices += 1;
    for (const raw of ent.samples.slice(0, NODE_LOAD_SAMPLES_PER_DEVICE)) {
      out.received += 1;
      const s = sanitizeNodeLoadSample(raw, { clientLimit: CLIENT_LIMIT_MAX, maxTs: now });
      if (!s) { out.dropped += 1; continue; }
      // v3.36.1: 마지막 표본 진단(경로별 항목 수 · 오류 — 원본 probe 를 sampleDiag 가 상한으로 좁힌다). 인터페이스 화면이 사용량이 비는 이유를 말한다.
      noteSampleDiag(id, { at: s.ts, ok: true, sample: raw, source: 'edge' });
      // v2.952: 어레이 단위 카탈로그(표본 안 units — 아는 필드만 · 64 · 이름 60자 · 종류 목록) — 표본이 중복이어도 이름은 갱신한다(이름 바뀜).
      if (Array.isArray(raw.units) && raw.units.length) { try { const su = await saveNodeUnits(id, raw.units, now); out.units = (out.units || 0) + (su?.saved || 0); } catch { /* 표본 적재와 따로 — 조용히 넘기지 않고 아래 saved 로 드러난다 */ } }
      let r;
      try { r = await saveNodeLoadSample(id, s); } catch { r = { saved: false, reason: 'db-error' }; }
      if (r?.saved) out.saved += 1;
      else if (r?.duplicate) out.duplicate += 1;
      else { out.dropped += 1; if (r?.reason === 'db-unavailable' || r?.reason === 'db-error') out.dbUnavailable = true; }   // 전체 점검 14회차(C-2): 쓰기 예외도 '적재 못 함' — 엣지가 고리를 지우지 않게
    }
    if (ent.samples.length > NODE_LOAD_SAMPLES_PER_DEVICE) out.dropped += ent.samples.length - NODE_LOAD_SAMPLES_PER_DEVICE;
  }
  if (list.length > NODE_LOAD_SAMPLES_MAX_DEVICES) out.dropped += list.length - NODE_LOAD_SAMPLES_MAX_DEVICES;
  if (out.saved) console.log(`[central] storage-data: 엣지 '${String(agent).slice(0, 64)}' 노드 부하 표본 ${out.saved}개 적재(장비 ${out.devices} · 중복 ${out.duplicate} · 뺀 것 ${out.dropped})`);
  return out;
}

/**
 * v2.581(BUG-D): 엣지의 상태 전용 보고 — 장비 목록(`devices`·`at`)은 그대로 두고 `status` 만 기록한다.
 * 아는 키만 담고(reason·registered·at) 문자열 길이를 자른다(변조 본문이 파일을 부풀리지 않게).
 */
export function saveEdgeStorageStatus(agent, status) {
  agent = storeKeyOf(agent); // v2.620(EDGE2620-03) — 상태도 같은 행에 붙는다
  const src = status && typeof status === 'object' ? status : {};
  const rec = load().get(agent) || { at: 0, devices: [] };
  const registered = numOrNull(src.registered); // v2.618(BUG-2): null(엣지가 등록부를 못 읽음)을 0(위임 0대 — 정상)으로 읽지 않는다
  rec.status = {
    reason: capStr(src.reason, 64) || 'unknown', // v2.607(TIM2607-01)
    registered: Number.isFinite(registered) ? registered : null,
    at: Date.now(),
  };
  if (!load().has(agent) && !admitAgent(load(), agent).ok) return false; // v2.599: 상태 보고도 엣지 수 상한을 따른다
  load().set(agent, rec);
  writer.save();
  return true;
}

/** 엣지별 보고 요약(화면용): 장비 보고 시각·대수 + 마지막 상태 전용 보고. */
export function edgeStorageReports() {
  const out = [];
  for (const [agent, rec] of load()) {
    out.push({ agent, at: rec.at || null, deviceCount: (rec.devices || []).length, status: rec.status || null });
  }
  return out;
}

/** 전 엣지 스냅샷 평탄화(+ 보고 시각). 오래된 보고도 노출하되 staleMs 로 표시(숨기지 않음 — 정직). */
export function edgeStorageSnapshots() {
  const out = [];
  for (const [agent, rec] of load()) {
    for (const d of rec.devices || []) out.push({ ...d, agent, reportedAt: rec.at, staleMs: Date.now() - rec.at });
  }
  return out;
}
export function _resetForTest() { _map = null; }
