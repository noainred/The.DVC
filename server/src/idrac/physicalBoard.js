/**
 * idrac/physicalBoard.js — 물리서버 관리 화면(`#/tools/physical-servers`)의 행·법인 요약을 만든다(순수 — 의존 주입).
 *
 * 시안: docs/design/physical-server/ (2026-12-18 사용자 컨펌 '이 시안으로 구현').
 * 사용자 결정(같은 날): 보증 만료·랙 위치는 수집하지 않으므로 1차에서 뺀다 · 식별 LED 등 새 Redfish 쓰기 경로는 만들지 않는다.
 *
 * ⚠ 판정을 새로 만들지 않는다 — 전부 기존 코어를 그대로 쓴다:
 *   · 부품 상태   : idrac/serverParts.js serverPartsCell(→ partfault 추출기·redfishPartState). 라우트가 주입한다.
 *   · 흡기 센서   : idrac/roomTemp.js classifySensor · 흡기 기준 inletStatus(ASHRAE A1 권장 18~27℃).
 *   · 표본 신선도 : idrac/roomTemp.js sampleMaxAgeMs(폴 주기에 맞춰 넓힌 경계 — v2.634).
 *   · 가상화/베어메탈 : insights/analysisScope.js serverInScope({ baremetal }) — 서버 분석 › 구분 과 같은 판정.
 *   · 법인        : serverInScope 와 같은 dcOf(명시 datacenterId → vCenter→DataCenter 할당).
 *
 * 못 읽은 값은 0 이 아니다(util/numOrNull.js): CPU·흡기·전력·전원 상태를 못 읽었거나 표본이 낡았으면 null 이고,
 * 합계·평균에 넣지 않고 따로 센다. 전력 합계는 못 읽은 서버가 있으면 부분 합(partial:true)임을 밝힌다.
 *
 * 상태(행 하나에 하나): fault(부품 장애) > warn(부품 경고 · 흡기 27℃ 초과) > unknown(부품을 판정하지 못함 · 인벤토리 낡음) > ok.
 *   흡기 '못 읽음' 은 상태를 바꾸지 않는다(부품 판정이 정상이면 정상) — 대신 KPI 의 흡기 '못 읽음' 개수로 따로 보인다.
 */
import { numOrNull } from '../util/numOrNull.js';
import { classifySensor, inletStatus, sampleMaxAgeMs, DEFAULT_MAX_AGE_MS } from './roomTemp.js';
import { serverInScope } from '../insights/analysisScope.js';

export const UNASSIGNED_CORP = '__unassigned__';
export const STATUS_ORDER = Object.freeze(['fault', 'warn', 'unknown', 'ok']);
/** 화면의 부품 칩 — 시안의 네 종류(전원·디스크·메모리·팬)와 그 밖의 종류는 '기타' 로 묶지 않고 종류 키 그대로 싣는다. */
export const PART_CHIP_KINDS = Object.freeze(['psu', 'disk', 'dimm', 'fan']);

const str = (v) => String(v ?? '').trim();
const round1 = (n) => Math.round(n * 10) / 10;

/** 행 키 — 로컬 등록부 id 와 엣지 서버 id 가 겹칠 수 있어 출처를 붙인다. */
export function boardKeyOf(s) {
  return s?.remote ? `r:${str(s.collectorId)}:${str(s.id)}` : `l:${str(s.id)}`;
}

/** 최신 표본에서 흡기(가장 높은 흡기 센서)·CPU 를 뽑는다. 낡았거나 시각이 없으면 둘 다 null(+stale). */
export function readSample(latest, { now = Date.now(), remote = false, localCycle = null, maxAgeMs = DEFAULT_MAX_AGE_MS } = {}) {
  if (!latest || typeof latest !== 'object') return { inlet: null, cpu: null, at: null, stale: false, sampled: false };
  const at = numOrNull(latest.t);
  const lim = sampleMaxAgeMs(maxAgeMs, latest, { remote, localCycle });
  if (at == null || now - at > lim) return { inlet: null, cpu: null, at, stale: true, sampled: true };
  let inlet = null;
  const temps = latest.temps && typeof latest.temps === 'object' ? latest.temps : {};
  for (const [name, v] of Object.entries(temps)) {
    const c = numOrNull(v);
    if (c == null || classifySensor(name) !== 'inlet') continue;
    if (inlet == null || c > inlet) inlet = c;
  }
  const cpuRaw = numOrNull(latest.cpu);
  const cpu = cpuRaw != null && cpuRaw >= 0 && cpuRaw <= 100 ? round1(cpuRaw) : null;
  return { inlet, cpu, at, stale: false, sampled: true };
}

/** 부품 요약 + 흡기 → 행 상태와 그 근거(화면 툴팁). */
export function rowStatus(parts, inlet) {
  const why = [];
  const p = parts && typeof parts === 'object' ? parts : null;
  const iSt = inletStatus(inlet);
  if (p?.judged && p.fault > 0) why.push('part-fault');
  if (p?.judged && p.warn > 0) why.push('part-warn');
  if (iSt === 'warn' || iSt === 'hot') why.push('inlet-high');
  if (!p || !p.judged) why.push('parts-unjudged');
  else if (p.stale) why.push('parts-stale');
  let status = 'ok';
  if (why.includes('part-fault')) status = 'fault';
  else if (why.includes('part-warn') || why.includes('inlet-high')) status = 'warn';
  else if (why.includes('parts-unjudged') || why.includes('parts-stale')) status = 'unknown';
  return { status, why };
}

function emptyCount() { return { total: 0, fault: 0, warn: 0, unknown: 0, ok: 0, virt: 0, baremetal: 0 }; }
function emptyAgg() { return { wattsSum: 0, wattsN: 0, inletSum: 0, inletN: 0, cpuSum: 0, cpuN: 0 }; }
function finishAgg(c, a) {
  return {
    ...c,
    watts: a.wattsN ? Math.round(a.wattsSum) : null,
    wattsMeasured: a.wattsN,
    wattsUnread: c.total - a.wattsN,
    wattsPartial: a.wattsN > 0 && a.wattsN < c.total,
    inletAvg: a.inletN ? round1(a.inletSum / a.inletN) : null,
    inletMeasured: a.inletN,
    inletUnread: c.total - a.inletN,
    cpuAvg: a.cpuN ? round1(a.cpuSum / a.cpuN) : null,
    cpuMeasured: a.cpuN,
  };
}

/**
 * @param {Array} servers 범위로 이미 자른 서버(analysisServersWithRemote 모양 — datacenterId·mappedVcenterId 해석됨)
 * @param {object} d 의존:
 *   latestOf(s) → 센서 최신 표본 | null · invOf(s) → 인벤토리 | null · partsOf(s, inv) → serverPartsCell(withKinds) 결과
 *   wattsOf(s, serviceTag) → 실측 W | null · dcName: Map(id→이름) · assign: {vcId: dcId} · now · localCycle
 */
export function buildPhysicalBoard(servers, d = {}) {
  const now = d.now ?? Date.now();
  const dcName = d.dcName instanceof Map ? d.dcName : new Map();
  const assign = d.assign && typeof d.assign === 'object' ? d.assign : {};
  const rows = [];
  const corpMap = new Map();
  const all = { c: emptyCount(), a: emptyAgg() };
  for (const s of servers || []) {
    if (!s || s.type === 'ome') continue;
    const inv = d.invOf ? d.invOf(s) : null;
    const serviceTag = str(s.serviceTag || inv?.system?.serviceTag);
    const effVc = str(s.vcenterId || s.mappedVcenterId);
    const corpId = str(s.datacenterId || assign[effVc]) || UNASSIGNED_CORP;
    const corpName = corpId === UNASSIGNED_CORP ? '(법인 미지정)' : (dcName.get(corpId) || corpId);
    const kind = serverInScope(s, { baremetal: true }, assign) ? 'baremetal' : 'virt';
    const smp = readSample(d.latestOf ? d.latestOf(s) : null, { now, remote: !!s.remote, localCycle: d.localCycle ?? null });
    const parts = d.partsOf ? d.partsOf(s, inv) : null;
    const watts = numOrNull(d.wattsOf ? d.wattsOf(s, serviceTag) : null);
    const ps = str(inv?.system?.powerState || inv?.powerState);
    const powerState = /^on$/i.test(ps) ? 'on' : /^off$/i.test(ps) ? 'off' : (ps ? 'other' : null);
    const { status, why } = rowStatus(parts, smp.inlet);
    const badKinds = parts?.judged && parts.badKinds && typeof parts.badKinds === 'object' ? parts.badKinds : {};
    const row = {
      key: boardKeyOf(s), id: str(s.id), name: str(s.name) || str(s.host), serviceTag, host: str(s.host),
      vendor: s.vendor === 'hpe' || s.vendor === 'dell' ? s.vendor : '', // 라우트가 채운다(미상은 '' — Dell 로 단정하지 않는다)
      model: str(s.model || inv?.system?.model),
      remote: !!s.remote, collectorId: s.remote ? str(s.collectorId) : '',
      corpId, corpName, site: str(s.scanSite), vcenterId: effVc, kind,
      status, why,
      cpu: smp.cpu, inlet: smp.inlet, inletStatus: inletStatus(smp.inlet), sampleAt: smp.at, sampleStale: smp.stale,
      watts: watts != null && watts > 0 ? Math.round(watts) : null,
      powerState,
      idracFw: str(inv?.idrac?.firmwareVersion) || null,
      parts: parts ? {
        judged: !!parts.judged, reason: parts.reason || null, fault: parts.fault || 0, warn: parts.warn || 0,
        unknown: parts.unknown || 0, absent: parts.absent || 0, total: parts.total || 0, stale: !!parts.stale,
        collectedAt: parts.collectedAt ?? null, badKinds,
      } : null,
    };
    rows.push(row);
    let corp = corpMap.get(corpId);
    if (!corp) { corp = { id: corpId, name: corpName, c: emptyCount(), a: emptyAgg(), sites: new Set() }; corpMap.set(corpId, corp); }
    if (row.site) corp.sites.add(row.site);
    for (const t of [corp, all]) {
      t.c.total += 1; t.c[status] += 1; t.c[kind] += 1;
      if (row.watts != null) { t.a.wattsSum += row.watts; t.a.wattsN += 1; }
      if (row.inlet != null) { t.a.inletSum += row.inlet; t.a.inletN += 1; }
      if (row.cpu != null) { t.a.cpuSum += row.cpu; t.a.cpuN += 1; }
    }
  }
  const corps = [...corpMap.values()].map((x) => ({ id: x.id, name: x.name, sites: [...x.sites].sort(), ...finishAgg(x.c, x.a) }));
  // 이슈(장애 → 주의 → 못 읽음) 많은 순, 같으면 대수 많은 순 · 이름. 미지정은 맨 뒤.
  corps.sort((a, b) => (a.id === UNASSIGNED_CORP) - (b.id === UNASSIGNED_CORP)
    || b.fault - a.fault || b.warn - a.warn || b.unknown - a.unknown || b.total - a.total || a.name.localeCompare(b.name));
  return { rows, corps, totals: finishAgg(all.c, all.a), generatedAt: now };
}

/** 상세 칸 — 24시간 흡기 막대(로컬 시계열만). 버킷마다 그 구간 흡기 최댓값, 못 읽은 버킷은 null. */
export function inletBuckets(samples, { now = Date.now(), hours = 24, buckets = 48 } = {}) {
  const span = hours * 3600_000;
  const start = now - span;
  const w = span / buckets;
  const out = Array.from({ length: buckets }, (_, i) => ({ t: Math.round(start + i * w), v: null }));
  for (const x of Array.isArray(samples) ? samples : []) {
    const t = numOrNull(x?.t);
    if (t == null || t < start || t > now) continue;
    const i = Math.min(buckets - 1, Math.floor((t - start) / w));
    for (const [name, v] of Object.entries(x.temps || {})) {
      const c = numOrNull(v);
      if (c == null || classifySensor(name) !== 'inlet') continue;
      if (out[i].v == null || c > out[i].v) out[i].v = c;
    }
  }
  return out;
}

/** 상세 칸 — 하위 시스템 상태(인벤토리 health 롤업). 값이 없으면 null(못 읽음) — '정상' 으로 채우지 않는다. */
export function subsystemHealth(inv) {
  const h = inv?.health && typeof inv.health === 'object' ? inv.health : {};
  const pick = (v) => {
    const t = str(v).toLowerCase();
    if (!t) return null;
    if (t === 'ok') return 'ok';
    if (t === 'warning') return 'warn';
    if (t === 'critical') return 'fault';
    return 'unknown';
  };
  return {
    cpu: pick(h.processor || inv?.cpu?.health),
    memory: pick(h.memory || inv?.memory?.health),
    psu: pick(h.psu), storage: pick(h.storage), fan: pick(h.fan),
    overall: pick(h.overall || inv?.system?.health),
  };
}

/** 상세 칸 — 메모리 GiB. 숫자(또는 숫자 글자)이고 양수일 때만 — 엣지 축약값의 빈 글자 · 불리언 · 음수는 못 읽음(null). 반증 L-1. */
export function memGiBOf(inv) {
  const v = inv?.memory?.totalGiB;
  if (typeof v !== 'number' && typeof v !== 'string') return null;
  const n = numOrNull(v);
  return n != null && n > 0 ? n : null;
}
