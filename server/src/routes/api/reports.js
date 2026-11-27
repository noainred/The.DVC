// 일일 리포트(헬스·스냅샷 나이·좀비·인증서·라이트사이징 등) — api.js(구 2,445줄) 분할(v2.283.0). 본문은 원본 그대로, 등록 순서는 api.js 호출 순서가 보존한다.
import { pageArgs } from '../../util/pageArgs.js';
import { numOrNull } from '../../util/numOrNull.js';
import { scopedVcenterIds } from '../../auth/scope.js';
import { requirePerm } from '../../auth/auth.js'; // v2.479(감사 S-4): /tools 조회 tools 권한
import { demoMailTextView } from '../../auth/demoGuest.js';   // 보안 잔여 11-27 L7 반증 4회차 후속 — 데모 판본의 메일 서버 응답 원문(auth/demoGuest.js demoMailTextView — 판정 하나)
import { store } from '../../store.js';
import { config } from '../../config.js';
import { getLogsDb } from '../../logs/db.js';
import { computeHealthReport } from '../../reports/healthReport.js';
import { computeZombies } from '../../reports/zombies.js';
import { computeRightsizing } from '../../reports/rightsizing.js';
import { computeCompliance } from '../../reports/compliance.js';
import { filterChangeEvents, CHANGE_CATEGORIES } from '../../reports/changes.js';
import { computeUnprotected, mergeSnapRows } from '../../reports/unprotected.js';
import { setPeriodicProvider, SYSTEM_REQ } from '../../periodic/providers.js';
import { loadLogSettings } from '../../logs/settings.js';
import { vmStatsFor, vmStatsMeta } from '../../reports/vmStats.js';
import { certStatus } from '../../security/certMonitor.js';
import { visibleNsxManagers } from '../../nsx/scope.js';   // 결정(56~75) 72: NSX 인증서 귀속 판정은 /nsx 와 같은 함수
import { dailyReportStatus } from '../../reports/dailyReport.js';
import { forecastCapacity } from '../../insights/forecast.js';
import { alertStatus } from '../../alerts.js';
import { memoJson, scopeSlice, scopeKey, hash } from './shared.js';
import { snapMemo, sendCached } from '../../util/snapCache.js';
import { runHeavyExclusive, forecastArgs } from '../insights.js'; // v2.783(P-I2): /insights/forecast 와 같은 직렬 대기열·인자 정규화
import { eventNotCollectedMap, notCollectedList, eventLagForView } from '../../logs/coverage.js'; // v2.733(C1-01): '이 포탈이 지금 이벤트를 수집하지 않는 vCenter' 판정 한 벌(로그 폴러와 같다) · v2.772(Z4-1): 수집이 뒤처진 vCenter

/**
 * v2.632 WEB2632-04: forecastCapacity 는 datastores·gpu 를 **상한 100개**로 자르는데 그 사실을 싣지 않아
 * 화면이 '전부 봤다' 고 말했다(조용한 상한). 잘리기 전 개수는 이 함수 밖이라 모르므로, **상한에 닿았는지**
 * (`capped` — 정확히 100개인 경우도 '더 있을 수 있다' 로 밝힌다)와 상한 값만 싣는다. 개수를 지어내지 않는다.
 */
export const FORECAST_LIST_LIMIT = 100;
export function withForecastCap(r) {
  if (!r || typeof r !== 'object') return r;
  const capOf = (arr) => Array.isArray(arr) && arr.length >= FORECAST_LIST_LIMIT;
  return { ...r, listLimit: FORECAST_LIST_LIMIT, datastoresCapped: capOf(r.datastores), gpuCapped: capOf(r.gpu) };
}

/**
 * v2.710 데모(mock) — 목 서버의 데이터스토어 사용량 롤업은 기동 뒤 몇 시간치뿐이라 회귀식(점 4개 이상 · R² ≥ 0.3)이 하나도 나오지
 * 않아 이 리포트가 데모에서 늘 '0개' 였다. 실제 추세가 하나도 없을 때만 `/tools/capacity-forecast` 와 **같은 합성 증가율**로 채우고
 * 행·응답에 synthesized 를 싣는다(R² 는 지어내지 않고 null). 실제 추세가 하나라도 있으면 건드리지 않는다.
 */
export function withDemoForecast(r, snap, vcFilter = '') {
  if (!r || (r.datastores || []).length) return r;
  const now = Date.now();
  const rows = [];
  for (const d of snap?.datastores || []) {
    if (vcFilter && d.vcenterId !== vcFilter) continue;
    // ⚠ Number(null) === 0 — 사용량을 모르는 DS 가 '0 GB 사용' 으로 둔갑하지 않게 numOrNull(자체 테스트가 잡았다).
    const cap = numOrNull(d.capacityGB); const used = numOrNull(d.usedGB);
    if (!(cap > 0) || used == null) continue;
    const slope = Math.max(0, cap * 0.0008 + (hash(d.id) % 5) * 0.2);
    if (!(slope > 0) || used >= cap) continue;
    const daysToLimit = Math.round((cap - used) / slope);
    rows.push({ id: d.id, name: d.name, vcenterId: d.vcenterId, capacityGB: Math.round(cap), usedGB: Math.round(used), usagePct: d.usagePct, current: Math.round(used), slopePerDay: Number(slope.toFixed(2)), r2: null, daysToLimit, etaTs: now + daysToLimit * 86_400_000, synthesized: true });
  }
  rows.sort((a, b) => a.daysToLimit - b.daysToLimit);
  return { ...r, datastores: rows.slice(0, 100), soon: rows.filter((x) => x.daysToLimit <= 30).slice(0, 30), synthesized: rows.length > 0 };
}

// 인증서 목록도 scope 적용 — vCenter 항목은 허용 집합으로 거르고, NSX 는 귀속 vCenter 로 거른다.
// 결정(56~75 남긴 것) 72: 예전에는 범위 계정 · vCenter 필터 조회에 NSX 인증서를 **전부** 숨겼다. v2.929 부터 항목에 vcenterId 가 있어
//   nsx/scope.js visibleNsxManagers(/nsx 화면과 같은 판정 하나)로 거른다 — 범위 계정에는 귀속 vCenter 가 허용 집합 안인 매니저만,
//   **무귀속(vcenterId 없음)은 숨김 유지**(인증서 항목에는 지역이 없어 지역 귀속은 쓰지 않는다). vCenter 필터 조회는 그 vCenter 귀속분만.
//   일일 보고(reports/dailyReport.js — 알림 채널로 보내는 전 함대 보고)는 사용자 범위가 없어 그대로다.
export function scopedCertItems(items, allowed, vcenterId = '', vcenters = []) {
  return (Array.isArray(items) ? items : []).filter((it) => {
    if (!it) return false;
    if (it.kind === 'vcenter') return (!allowed || allowed.has(it.id)) && (!vcenterId || it.id === vcenterId);
    if (it.kind !== 'nsx') return !allowed && !vcenterId;   // 모르는 종류는 예전 규칙(전체 범위 · 필터 없음에서만)
    const vc = typeof it.vcenterId === 'string' ? it.vcenterId : '';
    if (vcenterId && vc !== vcenterId) return false;
    return visibleNsxManagers([{ vcenterId: vc, region: '' }], vcenters, allowed).length > 0;
  });
}
function scopedCerts(user, snap, vcenterId) {
  const c = certStatus();
  const allowed = scopedVcenterIds(user, snap);
  return { ...c, items: scopedCertItems(c.items, allowed, typeof vcenterId === 'string' ? vcenterId : '', snap?.vcenters || []) };
}

/**
 * 미보호 VM 계산(라우트 · 정기 점검 보고 공급자가 같이 쓴다 — v3.32). req.user 로 범위를 먼저 자른다(시스템 계정이면 전체).
 * @param {{user:object}} req @param {object} snap @param {{vcenterId?:string, lookbackDays?:number|string, patterns?:string}} q
 */
export async function unprotectedData(req, snap, q = {}) {
  const db = await getLogsDb();
  {
    const scoped = scopeSlice(snap, req.user, q.vcenterId);
    const lookbackDays = Math.min(90, Math.max(1, Number(q.lookbackDays) || 7));
    const patterns = String(q.patterns || ''); // v2.606 SEC2606-02: computeUnprotected 가 최대 32개·64자로 자르고 버린 개수를 config.patternsOmitted 로 밝힌다
    // 'Snapshot' 선필터(type LIKE)로 창 내 스냅샷 이벤트만 가져온다. scope 는 post-filter 대신 SQL 로
    // 밀어넣어, 범위 밖 vCenter 스냅샷이 20k 창을 밀어내 in-scope VM 이 '미보호'로 오탐되지 않게 한다.
    const vcParam = q.vcenterId || '';
    const allowed = scopedVcenterIds(req.user, snap);
    const now = Date.now();
    const lf = { vcenterId: vcParam, q: 'Snapshot', since: now - lookbackDays * 86_400_000 };
    if (allowed) lf.vcenterIds = vcParam ? (allowed.has(vcParam) ? [vcParam] : []) : [...allowed];
    const ROW_LIMIT = 20_000;
    // v2.732(점검 2회차 B6-03): 'Snapshot' 4열 LIKE 를 조회 창 전체에 한 문장으로 돌려(합성 7일 80만 행 · 431ms, 범위 계정 693ms 정지 — 재현)
    //   60초 폴링·사용자·조건마다 이벤트 루프를 멈췄다. 같은 결과를 1시간 조각(최신부터) + 조각 사이 시간 기준 양보로 읽는다
    //   (logs/db.js queryAsync — 한 문장 판과 행 순서·내용이 같다. 테스트가 대조한다).
    // v2.763(V4-1): 한국어 검색어도 · 상한은 검색어마다
    const read = (q) => (db.queryAsync ? db.queryAsync({ ...lf, q }, ROW_LIMIT) : db.query({ ...lf, q }, ROW_LIMIT, 0));
    const parts = [await read('Snapshot'), await read('스냅샷')];
    const rows = mergeSnapRows(parts);
    const truncated = parts.some((x) => x.length >= ROW_LIMIT);
    // v2.622(감사 DATA-05): 조회 창 안에 이벤트(종류 무관)가 1건이라도 저장된 vCenter 만 '판정 가능' 이다 — 엣지 위임·
    //   수집 실패로 이벤트가 없는 vCenter 의 VM 을 미보호로 세면 거짓 백업 공백이다. (vcenterId, ts) 인덱스 LIMIT 2 조회라 가볍다.
    const coveredVcenterIds = new Set();
    // v2.732(점검 2회차 B4-01 후속): 중앙이 지금 직접 수집하지 않는 vCenter(비활성·점검중·엣지 위임)는 창 안에 옛 이벤트가 남아 있어도
    //   '판정 가능' 이 아니다 — 수집을 멈춘 뒤의 스냅샷 이벤트가 없으므로 그 VM 을 미보호로 세면 거짓 백업 공백이다(로그 폴러가 2.732 부터 그 셋을 건너뛴다).
    // v2.733(점검 3회차 C1-01): 판정은 logs/coverage.js 하나(형제 리포트와 같다). mock 모드는 로그 폴러가 스냅샷 vCenter 전부를 모으므로 빈 맵이다.
    //   id → 사유 맵을 그대로 넘겨 summary.notCollectedVcenters 가 사유를 함께 싣는다.
    const ncMap = eventNotCollectedMap();
    const notCollectedVcenterIds = new Map();
    for (const vc of scoped.vcenters || []) {
      const why = ncMap.get(String(vc.id));
      if (why) { notCollectedVcenterIds.set(String(vc.id), why); continue; }
      if (db.countCapped({ vcenterId: vc.id, since: lf.since }, 1).total > 0) coveredVcenterIds.add(String(vc.id));
    }
    // v2.772(Z4-1): 수집은 하지만 완결 시각이 허용치보다 낡은 vCenter(따라잡기 중 포함) — 보호 근거가 없는 VM 은 미보호가 아니라
    //   판정 불가('collect-lag'). 판정은 logs/coverage.js 한 벌(VM 가용성의 측정 끝과 같은 코어 · 같은 허용치). 범위는 이미 거른 scoped.vcenters.
    //   판정을 못 하면(null — 등록부·폴러를 못 읽음) 예전처럼 판정한다(근거 없이 '판정 불가' 로 몰지 않는다). memo 30초라 지연 변화는 30초 안에 반영된다.
    const lag = await eventLagForView({ db, now, only: (scoped.vcenters || []).map((v) => String(v.id)), notCollected: ncMap });
    return computeUnprotected(scoped.vms, rows, { patterns, lookbackDays, rowLimit: ROW_LIMIT, truncated, logSettings: loadLogSettings(), coveredVcenterIds, notCollectedVcenterIds, laggingVcenters: Array.isArray(lag) ? lag : undefined });
  }
}

export function registerReports(api) {
// v3.32 정기 점검 보고 — 미보호 VM 은 이 계산 하나(시스템 계정 = 전체 범위)를 리더가 공급자로 부른다(periodic/providers.js).
setPeriodicProvider('unprotected', (q = {}) => unprotectedData(SYSTEM_REQ, store.get(), q));

// ① 일일 헬스체크 리포트(vCheck 스타일) — 화면 조회용(발송은 /admin/report/daily).
api.get('/tools/report/health', requirePerm('tools'), (req, res) => memoJson(req, res, 'report-health', (snap) => {
  const scoped = scopeSlice(snap, req.user, req.query.vcenterId);
  return computeHealthReport(scoped, {
    snapshotAgeDays: Number(req.query.snapshotAgeDays) || undefined,
    dsWarnPct: Number(req.query.dsWarnPct) || undefined,
    certs: scopedCerts(req.user, snap, req.query.vcenterId),
  });
}, { extraKey: scopeKey(req.user, store.get()) }));

// ② 스냅샷 나이 감시 — 생성일 기준 오래된 스냅샷(수집 확장으로 snapshotOldestTs 사용 가능).
api.get('/tools/report/snapshot-age', requirePerm('tools'), (req, res) => memoJson(req, res, 'report-snapage', (snap) => {
  const scoped = scopeSlice(snap, req.user, req.query.vcenterId);
  const minAgeDays = Math.max(0, Number(req.query.minAgeDays) || 0);
  const minSizeGB = Math.max(0, Number(req.query.minSizeGB) || 0);
  const now = Date.now();
  const items = scoped.vms.filter((v) => (v.snapshotCount || 0) > 0)
    .map((v) => ({
      id: v.id, name: v.name, vcenterId: v.vcenterId, host: v.host, cluster: v.cluster,
      powerState: v.powerState, snapshotCount: v.snapshotCount, snapshotSizeGB: v.snapshotSizeGB || 0,
      snapshotNames: v.snapshotNames || [],
      oldestTs: v.snapshotOldestTs || null, newestTs: v.snapshotNewestTs || null,
      ageDays: v.snapshotOldestTs ? Math.floor((now - v.snapshotOldestTs) / 86_400_000) : null,
    }))
    .filter((v) => (minAgeDays ? (v.ageDays ?? -1) >= minAgeDays : true) && v.snapshotSizeGB >= minSizeGB)
    .sort((a, b) => (b.ageDays ?? -1) - (a.ageDays ?? -1));
  return {
    count: items.length,
    totalSizeGB: Math.round(items.reduce((a, v) => a + v.snapshotSizeGB, 0) * 10) / 10,
    withAge: items.filter((v) => v.ageDays != null).length,
    items: items.slice(0, 1000),
  };
}, { extraKey: scopeKey(req.user, store.get()) }));

// ③ 좀비/방치 리소스(RVTools 스타일).
api.get('/tools/report/zombies', requirePerm('tools'), (req, res) => memoJson(req, res, 'report-zombies', (snap) => {
  const scoped = scopeSlice(snap, req.user, req.query.vcenterId);
  return computeZombies(scoped, { snapshotMinGB: Number(req.query.snapshotMinGB) || undefined, snapshotAgeDays: Number(req.query.snapshotAgeDays) || undefined });
}, { extraKey: scopeKey(req.user, store.get()) }));

// ④ 인증서 만료 감시 — certMonitor 캐시(12시간 주기 + 관리자 새로고침).
api.get('/tools/report/certs', requirePerm('tools'), (req, res) => {
  res.json(scopedCerts(req.user, store.get(), req.query.vcenterId));
});

// ⑤ VM 라이트사이징 — 관측 평균/피크(vmStats 누적) 기반 축소 추천.
api.get('/tools/report/rightsizing', requirePerm('tools'), (req, res) => memoJson(req, res, 'report-rightsizing', (snap) => {
  const scoped = scopeSlice(snap, req.user, req.query.vcenterId);
  // 72회차 F1: 범위 계정 · vCenter 를 고른 조회의 누적 메타는 그 VM 들만(함대 전체 추적 수를 싣지 않는다).
  const narrowed = !!scopedVcenterIds(req.user, snap) || !!req.query.vcenterId;
  return { ...computeRightsizing(scoped.vms, vmStatsFor), stats: vmStatsMeta(narrowed ? (scoped.vms || []).map((v) => v.id) : undefined) };
}, { extraKey: scopeKey(req.user, store.get()), ttlMs: 30_000 }));

// ⑥ 용량 고갈 예측 — 기존 forecastCapacity(선형회귀) 재사용(특수기능 진입점).
/**
 * ⑥ 용량 예측 — v2.503 성능 수정: `forecastCapacity` 는 **데이터스토어 1대당 시계열 조회**를 돈다
 * (`insights/forecast.js fit()`). `node:sqlite` 는 동기 API 뿐이라 DS 1,100대면 그 루프 전체가
 * 이벤트 루프를 잡는다. 형제 라우트는 전부 memoJson 을 쓰는데 이것만 빠져 있었고, 화면은 이
 * 리포트를 60초마다 폴링한다. `/api/insights/forecast` 는 이미 같은 계산을 60초 snapMemo 로
 * 감싸고 있었다 — 같은 계산의 캐시 유무가 라우트마다 갈려 있던 상태다.
 * 캐시 라우트이므로 `extraKey: scopeKey(...)` 는 필수다(빠지면 무제한 계정 결과가 범위 계정에 샌다).
 */
/*
 * v2.783(점검 Q4 P-I2): /insights/forecast 와 **같은 계산**인데 v2.689 I2 보호를 비켜 갔다 — memoJson 키가 `req.originalUrl` 이라
 *   `&_=난수`·`days=14.0001` 만 바꿔도 매번 재계산했고, runHeavyExclusive(전역 1건 직렬)를 타지 않아 /insights/forecast 와 DS 롤업 스캔이
 *   겹칠 수 있었다. 키는 정규화 인자(forecastArgs — forecast.js forecastCfgArgs 와 같은 함수) + scopeKey, 계산은 같은 직렬 대기열로.
 */
const capArgsKey = (o) => Object.keys(o).sort().map((k) => `${k}=${o[k]}`).join('&');
api.get('/tools/report/capacity', requirePerm('tools'), async (req, res) => {
  try {
    const snap = store.get();
    const args = forecastArgs(req.query);
    const vcId = args.vcenterId || '';
    const key = `${snap.generatedAt}|report-capacity?${capArgsKey(args)}|${scopeKey(req.user, snap)}`;
    const payload = await snapMemo('report-capacity', key, 30_000, () => runHeavyExclusive(async () => {
      const scoped = scopeSlice(snap, req.user, vcId);
      // allowed 를 함께 넘겨 GPU 예측(스냅샷 밖 metrics DB gpu_vc 키)도 범위로 제한(v2.288 확정 버그).
      // v2.710: forecastCapacity 는 async(v2.537~) — await 이 빠져 Promise 를 펼친 빈 객체({listLimit…})가 나가 이 리포트가
      //   모든 모드에서 '추세 산출 0개 · 관측 undefined일' 이었다(데모 전수 조사에서 발견).
      const r = await forecastCapacity(scoped, { ...args, vcenterId: vcId, allowed: scopedVcenterIds(req.user, snap) });
      return withForecastCap(snap.source === 'mock' ? withDemoForecast(r, scoped, vcId) : r);
    }));
    sendCached(req, res, key, payload);
  } catch (e) {
    if (!res.headersSent) res.status(500).json({ ok: false, reason: e?.message || 'internal error' });
  }
});



// ⑦ 알림 채널·이력 — 웹훅 URL(시크릿)은 절대 내리지 않는다(설정 여부만).
api.get('/tools/report/alerts', requirePerm('tools'), (req, res) => {
  const st = alertStatus();
  // v2.479(감사 S-3): 범위 제한 계정에는 자기 vCenter 귀속 알림만(귀속 없는 항목은 미노출 — 규약). 전체 범위는 그대로.
  const allowed = scopedVcenterIds(req.user, store.get());
  const slice = (arr) => (allowed ? (arr || []).filter((a) => a && a.vcenterId && allowed.has(a.vcenterId)) : arr);
  const ch = st.config?.channels || {};
  const chan = (c) => ({ enabled: !!c?.enabled, configured: !!c?.url });
  res.json({
    channels: { slack: chan(ch.slack), webhook: chan(ch.webhook), teams: chan(ch.teams) },
    cooldownMin: st.config?.cooldownMin, suppressWindowMin: st.config?.suppressWindowMin,
    // 4회차 후속(재현): 최근 알림의 채널 결과(channels — 'email:err SMTP 접속 실패(host:port)…' · 웹훅 오류 원문)는 데모 판본에서 고정 문구로. 알림 내용(detail)은 그대로
    engineOn: st.engineOn, firing: slice(st.firing), recent: demoMailTextView(req.user, slice(st.recent), ['channels']),
    daily: (() => { const d = dailyReportStatus(); return { enabled: d.enabled, hour: d.hour, minute: d.minute, lastRunTs: d.lastRunTs }; })(),
  });
});

// ⑧ 버전/패치 준수 리포트.
api.get('/tools/report/compliance', requirePerm('tools'), (req, res) => memoJson(req, res, 'report-compliance', (snap) => {
  const scoped = scopeSlice(snap, req.user, req.query.vcenterId);
  return computeCompliance(scoped);
}, { extraKey: scopeKey(req.user, store.get()) }));

// ⑨ 구성 변경 이력 — vcenter-logs.db에서 변경성 이벤트만. SQL 선필터(기간/vCenter/검색어) 후
// JS 정규식 분류. 창 내 최대 2만 행 스캔(스캔 상한·잘림 여부를 응답에 명시).
api.get('/tools/report/changes', requirePerm('tools'), async (req, res) => {
  try {
    const db = await getLogsDb();
    const snap = store.get();
    const allowed = scopedVcenterIds(req.user, snap);
    const vcParam = req.query.vcenterId || '';
    if (vcParam && allowed && !allowed.has(vcParam)) return res.json({ total: 0, rows: [], categories: CHANGE_CATEGORIES });
    const days = Math.min(90, Math.max(1, Number(req.query.days) || 7));
    const f = { vcenterId: vcParam, q: req.query.q || '', since: Date.now() - days * 86_400_000 };
    // scope 는 SQL 로 밀어넣는다(post-filter 금지) — 그래야 scanned/truncated 가 in-scope 스캔 기준으로
    // 정확해진다. 과거엔 post-filter라 raw가 20k에 걸려도 필터 후 truncated=false 로 조용히 오보됐고,
    // 범위 밖 vCenter가 최신 20k 창을 채우면 scope 계정이 빈 보고를 받았다(감사 지적).
    if (allowed) f.vcenterIds = vcParam ? [vcParam] : [...allowed];
    const SCAN_MAX = 20_000;
    const rows = db.query(f, SCAN_MAX, 0);
    const changes = filterChangeEvents(rows, { category: req.query.category || '', user: req.query.user || '', entity: req.query.entity || '' });
    const { limit, offset } = pageArgs(req.query, { def: 300, max: 1000 });   // v2.594: limit=-1 → slice(o, o-1) 전량이었다
    // v2.733(점검 3회차 C1-01): 이 포탈이 지금 이벤트를 수집하지 않는 vCenter(엣지 위임·비활성·점검중)를 밝힌다 — 그 vCenter 의 '0건' 은
    //   '변경 없음' 이 아니고, 남은 행은 수집을 멈추기 전 것이다. 범위 계정은 범위 안 것만, vCenter 를 골랐으면 그 하나만.
    const names = new Map((snap.vcenters || []).map((v) => [String(v.id), v.name || '']));
    const notCollected = notCollectedList(eventNotCollectedMap(), { allowed, only: vcParam ? [vcParam] : null, names });
    res.json({
      total: changes.length, scanned: rows.length, truncated: rows.length >= SCAN_MAX,
      // v2.772(Z4-3): 실제로 훑은 행의 시각 범위(행은 최신 먼저). 예전 화면 안내 '기간을 줄이세요' 는 틀렸다 — 상한은 종류와 무관한 최신 행 수라
      //   이벤트가 많은 현장에서는 1일로 줄여도 최근 1시간 남짓만 본다. 화면이 'X ~ Y 만 봤습니다' 라 말한다(종류 선필터·조각 읽기는 별 작업 — perf 위험).
      scanMax: SCAN_MAX, scannedFrom: rows.length ? numOrNull(rows[rows.length - 1]?.ts) : null, scannedTo: rows.length ? numOrNull(rows[0]?.ts) : null,
      days, categories: CHANGE_CATEGORIES,
      notCollected,
      rows: changes.slice(offset, offset + limit),
    });
  } catch (e) { res.status(500).json({ ok: false, reason: e.message }); }
});


// ⑩ 미보호 VM(백업 공백) — 백업 계정 패턴의 스냅샷 이벤트가 관측되지 않은 가동 VM.
// v2.503 성능: 이 라우트는 로그 DB 에서 **2만 행을 동기로** 읽어 VM 전량과 대조하는데 memo 가
// 없었다(형제 리포트는 전부 memoJson). 화면은 60초마다 폴링한다 — 사용자 수만큼 그대로 반복됐다.
api.get('/tools/report/unprotected', requirePerm('tools'), (req, res) => memoJson(req, res, 'report-unprotected', async (snap) => unprotectedData(req, snap, req.query), { ttlMs: 30_000, extraKey: scopeKey(req.user, store.get()) }));
}
