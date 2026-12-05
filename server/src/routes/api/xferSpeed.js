/**
 * routes/api/xferSpeed.js — 특수 기능 '법인 간 전송 속도' 화면 API(v2.735).
 *
 * 사용자 요청(2026-10-13): "main 서버와 edge 포탈간에 30분에 1번씩 10MB 파일을 전송해서 법인간 전송 속도를 테스트해서
 * 기록 … DB 로 저장해서 히스토리 보는 기능을 특수기능에".
 *
 * ── 권한: adminOnly + fullScopeOnly ─────────────────────────────────────────
 * 응답에 전 법인 엣지 이름·주소(origin)·측정 오류 원문이 들어간다. operator 는 `tools` 를 기본 보유하므로 `requirePerm('tools')`
 * 만으로는 전 법인 회선 정보가 열린다 — 통신 점검(v2.552)·엣지 로그(v2.549)와 같은 기준이다. 엣지는 vCenter 귀속이 아니라
 * 범위 계정에 나눌 축이 없다 → 403(v2.525 규약). CSV 는 + `data.csv`.
 *
 * ── 이 라우트가 하지 않는 것 ────────────────────────────────────────────────
 *  · 조회는 DB·등록부만 읽는다 — 장비·엣지 왕복 0. 측정은 폴러가 주기로, 또는 '지금 측정' 으로만 한다.
 *  · 요청 본문의 url·token 을 받지 않는다 — 대상은 수집 서버 등록부에서만(v2.480).
 *  · 응답에 토큰을 싣지 않는다. 주소는 origin 만(경로·쿼리에 토큰이 실릴 수 있다 — v2.584 통신 지도와 같은 판단).
 */
import crypto from 'node:crypto';
import { requireRole, requirePerm } from '../../auth/auth.js';
import { logAudit } from '../../audit.js';
import { fullScopeOnlyWith } from '../admin/shared.js';
import { scopeDbStatus } from '../../auth/scopeStatus.js';
import { loadCollectors } from '../../collector/registry.js';
import { allCollectorStatus } from '../../collector/state.js';
import { cmpVersion } from '../../util/cmpVersion.js';
import { csvLine, CSV_BOM } from '../../util/csv.js';
import { fileStamp, localStamp, dayKey, DAY_OFFSET_MIN } from '../../util/dayKey.js';
import { numOrNull } from '../../util/numOrNull.js';
import { createYielder } from '../../util/timeSlice.js';
import { acquireExport } from '../../util/exportBusy.js';
import { loadXferSpeedSettings, saveXferSpeedSettings, xferSpeedEnabled, xferSettingsLoadError, DEFAULTS, RANGES } from '../../xferspeed/settings.js';
import { xferSpeedStatus, xferTargets, startXferRun } from '../../xferspeed/poller.js';
import { latestAll, samplesSince, samplesSinceChunked, recentFailures, dailyOf, oldestOf, exportRows, dbStatus, dataMark, logPage } from '../../xferspeed/db.js';
import { edgeRowsAsync, kpisOf, trafficOf, heatOfAsync, seriesOf, dailySeriesOf, statsOf, staleMsOf, latencyMsOf, MIN_BASELINE, BASELINE_DAYS } from '../../xferspeed/analyze.js';
import { MIN_XFER_EDGE_VERSION, XFER_FAIL_KINDS } from '../../xferspeed/probe.js';
import { SCHEDULE_KINDS, SCHEDULE_MAX, GRACE_MS, MISSED_REASONS } from '../../xferspeed/schedule.js';
import { isDemoGuest } from '../../auth/demoGuest.js';
import { isDemoCollector, isDemoEdgeId } from '../../mock/demo/edge.js';
import { waitDrain } from '../../util/waitDrain.js'; // v2.783(점검 Q5 — O-B4): 공용 백프레셔 대기
import { config } from '../../config.js';
import { getTarget, edgeTargetId } from '../../ping/store.js';
import { windowOf, targetBoundsOf } from '../../ping/service.js';
import { loadPingSettings } from '../../ping/settings.js';
import { textFields } from '../../util/coercionTrap.js';   // 163회차: 본문 값이 객체 · 배열이면 String()/Number()/.trim() 이 던져 500 이었다 — 400

const adminOnly = requireRole('admin');
const csvPerm = requirePerm('data.csv');
const fullScopeOnly = fullScopeOnlyWith('전송 속도 화면은 전체 범위(vCenter 제한 없는) 계정만 조회할 수 있습니다 — 전 법인 엣지의 주소·측정 기록이 들어갑니다.');

const DAY = 86_400_000;
const t = (v) => String(v ?? '').trim();
const originOf = (c) => { try { return new URL(t(c?.url)).origin; } catch { return null; } };
/** 원시로 그리는 최대 일수 — 넘으면 일 요약(하루 평균·최저·최고)이다. 화면이 그 사실을 말한다. */
export const RAW_MAX_DAYS = 31;
const HISTORY_MAX_DAYS = 3650;

/** 등록부 이름·id → 엣지 버전(통신 점검과 같은 규칙 — id 와 엣지가 보고한 agent 둘 다 키로). */
function versionMap() {
  const out = new Map();
  for (const [id, st] of Object.entries(allCollectorStatus() || {})) {
    const ver = t(st?.version);
    if (!ver) continue;
    if (t(id)) out.set(t(id).toLowerCase(), ver);
    if (t(st?.agent)) out.set(t(st.agent).toLowerCase(), ver);
  }
  return out;
}

/** 이 이름이 등록부나 측정 기록에 있는가(대소문자 무시) — 있으면 저장 표기를 돌려준다. */
async function resolveAgent(name) {
  const k = t(name).toLowerCase();
  if (!k) return null;
  for (const c of loadCollectors()) {
    const id = t(c?.id || c?.name);
    if (id.toLowerCase() === k || t(c?.name).toLowerCase() === k) return { id, col: c };
  }
  for (const r of await latestAll()) if (t(r.agent).toLowerCase() === k) return { id: t(r.agent), col: null };
  return null;
}

/** '지금 측정' 을 시작하지 못한 대상의 사유 — poller.xferTargets 의 reason 코드와 1:1. */
const RUN_SKIP_TEXT = Object.freeze({
  'disabled-central': '설정 › 엣지·원격 › 수집 서버(원격)에서 이 엣지가 꺼져 있습니다',
  'no-url': '수집 서버에 URL 이 없습니다',
  excluded: '전송 속도 설정에서 측정 대상에서 뺐습니다',
});

const daysArg = (v, def, max) => {
  const n = numOrNull(v);
  if (n == null) return def;
  return Math.max(1, Math.min(max, Math.floor(n)));
};

/**
 * 상세 창 — `/history` 와 `/ping`(v2.890)이 **같은 함수**로 만든다(두 차트가 같은 시간 축을 그린다).
 * `end`(ms)가 없거나 숫자가 아니거나 지금보다 뒤면 '지금 창'(past:false — 끝이 열려 있다). 창 = [end − days, end].
 */
export function detailWindowOf(query, now = Date.now()) {
  const days = daysArg(query?.days, 7, HISTORY_MAX_DAYS);
  const wantEnd = numOrNull(query?.end);
  const end = wantEnd == null ? now : Math.max(days * DAY, Math.min(now, Math.floor(wantEnd)));
  const past = end < now;   // 과거 창이면 끝을 닫는다(지금 창은 끝이 열려 있다 — 조회 사이에 들어온 표본을 빼지 않게)
  return { days, now, end, past, since: end - days * DAY };
}

/** 측정 기록 한 행(화면 표 · `/history` 의 log 와 `/log` 가 같은 모양). 실패 행의 속도는 null(0 아님). */
function logRowOf(x) {
  return {
    ts: x.ts, dir: x.dir, ok: Number(x.ok) === 1, mbps: Number(x.ok) === 1 ? numOrNull(x.mbps) : null,
    ttfbMs: latencyMsOf(x), totalMs: numOrNull(x.total_ms), xferMs: numOrNull(x.xfer_ms), bytes: numOrNull(x.bytes),
    basis: x.basis || null, kind: x.kind || null, error: x.err || '',
  };
}
/** `/log` 쪽 크기 — 기본 50, [10, 200]. */
const LOG_LIMIT_DEFAULT = 50;
const LOG_CURSOR_RE = /^(\d{1,15}):(down|up)$/;

/** v2.890 — Ping 패널이 값을 못 그리는 이유(웹 `xferSpeedText.PING_REASON_TEXT` 와 1:1 — 테스트가 대조한다). */
export const PING_REASONS = Object.freeze(['no-target', 'monitor-off', 'disabled', 'before-retention', 'no-samples']);
/** Ping 칸 수 — 기본 240(24시간이면 6분 칸), [60, 480]. */
const PING_POINTS_DEFAULT = 240;

/**
 * 화면 기억(v2.740 E-02·E-04) — 화면이 30초(측정 중 4초)마다 부르는데 데이터는 측정 주기(기본 30분)에만 바뀐다.
 * 키 = DB 표지(`dataMark` — 쓰기 세대 + MAX(rowid), O(1)) + 설정·등록부·엣지 버전 지문. 키가 같고 `MEMO_TTL_MS` 안이면 다시 계산하지 않는다
 * (TTL 은 '지금' 에 기대는 판정 — 오래됨·24시간 창 — 이 굳지 않게). 같은 키를 계산 중이면 그 결과를 기다린다(동시 요청 합류).
 * 진행 상황(`status`)·지금 시각·DB 상태는 기억하지 않고 요청마다 붙인다. DB 를 못 열면(표지 null) 기억하지 않는다.
 */
export const MEMO_TTL_MS = 60_000;
const _memo = new Map();   // name -> { key, at, value, p }
const fp = (v) => crypto.createHash('sha1').update(JSON.stringify(v ?? null)).digest('hex').slice(0, 16);
async function memoized(name, key, compute, now = Date.now()) {
  const cur = _memo.get(name);
  if (key != null && cur && cur.key === key) {
    if (cur.p) return cur.p;
    if (now - cur.at < MEMO_TTL_MS) return cur.value;
  }
  const entry = { key, at: now, value: null, p: null };
  entry.p = (async () => compute())();
  if (key != null) _memo.set(name, entry);
  try {
    const v = await entry.p;
    entry.value = v; entry.at = Date.now();
    return v;
  } catch (e) {
    if (_memo.get(name) === entry) _memo.delete(name);   // 실패를 기억하지 않는다
    throw e;
  } finally { entry.p = null; }
}
/** 테스트용 — 기억을 비운다 · 기억 함수를 직접 부른다(동시 요청 합류 검증). */
export function _resetXferMemoForTest() { _memo.clear(); }
export const _memoizedForTest = memoized;

/** 등록부 지문 — 화면 계산이 읽는 필드만(토큰을 섞지 않는다). */
const collectorsFp = (cols) => fp((cols || []).map((c) => [t(c?.id), t(c?.name), t(c?.datacenter), originOf(c), c?.enabled !== false, !!t(c?.url)]));

/** 메인 화면의 계산 부분(기억 대상) — 장비·엣지 왕복 0, DB·등록부만. */
async function computeMain({ s, cols, now }) {
  const yielder = createYielder(15);
  const latest = await latestAll();
  const recent = await samplesSinceChunked(now - BASELINE_DAYS * DAY, { yielder });
  const rows = await edgeRowsAsync({ collectors: cols, latest, recent: recent.rows, settings: s, now, originOf }, { yielder });
  const vers = versionMap();
  for (const r of rows) {
    const v = vers.get(t(r.id).toLowerCase()) || vers.get(t(r.name).toLowerCase()) || null;
    r.edgeVersion = v;
    const c = v ? cmpVersion(v, MIN_XFER_EDGE_VERSION) : null;
    r.edgeOld = c == null ? null : c < 0;
  }
  const names = new Map(rows.map((r) => [t(r.id).toLowerCase(), r.name]));
  const failures = (await recentFailures(now - BASELINE_DAYS * DAY, 12)).map((f) => ({
    agent: f.agent, name: names.get(t(f.agent).toLowerCase()) || f.agent, dir: f.dir, ts: f.ts, kind: f.kind, error: f.err || '',
    totalMs: numOrNull(f.total_ms), bytes: numOrNull(f.bytes),
  }));
  const { targets, skipped } = xferTargets(cols, s);
  return {
    kpis: kpisOf(rows), rows,
    traffic: trafficOf(s, targets.length), skippedTargets: skipped,
    failures, staleMs: staleMsOf(s, { now }),
    recentTruncated: recent.truncated, computedAt: now,
  };
}

/**
 * v2.768(점검 R3-C2-2): 데모 계정 판본 — 사람이 등록한 엣지(이름·주소·측정 오류 원문)를 가리고 데모 엣지만 남긴다.
 * 조회 자체는 그대로(audit2743a 가 데모 xfer-speed 200 을 고정 — v2.716 '조회 전부'). ⚠ 기억(`memoized`)의 키에는 사용자 축이 없다 —
 * 가림은 반드시 **기억 밖에서** 한다(기억한 값은 관리자 판본 하나다). 데모 판정은 기존 함수(isDemoGuest·isDemoCollector·isDemoEdgeId).
 */
function demoAgentSet(cols) {
  const ids = new Set();
  for (const c of cols || []) if (isDemoCollector(c)) { if (t(c.id)) ids.add(t(c.id).toLowerCase()); if (t(c.name)) ids.add(t(c.name).toLowerCase()); }
  return (name) => { const k = t(name).toLowerCase(); return !!k && (ids.has(k) || isDemoEdgeId(k)); };
}
export function maskXferMainForDemoGuest(body, { cols = [], settings = {} } = {}) {
  const isDemo = demoAgentSet(cols);
  const rows = (body.rows || []).filter((r) => isDemo(r.id));
  const failures = (body.failures || []).filter((f) => isDemo(f.agent));
  const skippedTargets = (body.skippedTargets || []).filter((x) => isDemo(x.id));
  const { targets } = xferTargets((cols || []).filter((c) => isDemoCollector(c)), settings);
  const st = body.status || {};
  const status = {
    ...st,
    progress: st.progress ? { ...st.progress, current: (st.progress.current || []).filter(isDemo), only: st.progress.only && isDemo(st.progress.only) ? st.progress.only : null } : st.progress,
    last: st.last ? {
      ...st.last,
      only: st.last.only && isDemo(st.last.only) ? st.last.only : null,
      ...(Array.isArray(st.last.notTriedNames) ? { notTriedNames: st.last.notTriedNames.filter(isDemo) } : {}),
      ...(Array.isArray(st.last.skippedReasons) ? { skippedReasons: st.last.skippedReasons.filter((x) => isDemo(x?.id)) } : {}),
    } : st.last,
  };
  const s2 = { ...(body.settings || {}), excluded: (body.settings?.excluded || []).filter(isDemo) };
  return {
    ...body, rows, kpis: kpisOf(rows), failures, skippedTargets, traffic: trafficOf(settings, targets.length), status, settings: s2,
    demoMasked: { rows: (body.rows || []).length - rows.length, failures: (body.failures || []).length - failures.length, skippedTargets: (body.skippedTargets || []).length - skippedTargets.length },
  };
}

export function registerXferSpeed(api) {

/** 메인 — 법인별 최신값·평소 대비·24시간 스파크라인·KPI·회선 사용 산수·최근 실패. */
api.get('/tools/xfer-speed', adminOnly, fullScopeOnly, async (req, res) => {
  const now = Date.now();
  const s = loadXferSpeedSettings();
  const cols = loadCollectors();
  const mark = await dataMark();
  const key = mark == null ? null : `${mark}|${fp(s)}|${collectorsFp(cols)}|${fp([...versionMap()])}`;
  const m = await memoized('main', key, () => computeMain({ s, cols, now }), now);
  const body = {
    ok: true, now,
    enabled: xferSpeedEnabled(s), settings: s, defaults: DEFAULTS, ranges: RANGES, settingsLoadError: xferSettingsLoadError(),
    status: xferSpeedStatus(now),
    scheduleRules: { kinds: SCHEDULE_KINDS, max: SCHEDULE_MAX, graceMs: GRACE_MS, missedReasons: MISSED_REASONS },
    kpis: m.kpis, rows: m.rows,
    traffic: m.traffic, skippedTargets: m.skippedTargets,
    failures: m.failures, failKinds: XFER_FAIL_KINDS,
    minEdgeVersion: MIN_XFER_EDGE_VERSION, staleMs: m.staleMs,
    baseline: { days: BASELINE_DAYS, minSamples: MIN_BASELINE }, offsetMin: DAY_OFFSET_MIN,
    recentTruncated: m.recentTruncated,
    computedAt: m.computedAt, memoTtlMs: MEMO_TTL_MS,
    db: scopeDbStatus(await dbStatus(), req.user),   // v2.743 AUTHZ-01: DB 경로는 관리자 상세(데모 계정 제외)에게만
  };
  // v2.768(점검 R3-C2-2): 데모 계정은 실등록 엣지를 가린 판본 — 기억 밖에서(위 maskXferMainForDemoGuest 설명).
  res.json(isDemoGuest(req.user) ? maskXferMainForDemoGuest(body, { cols, settings: s }) : body);
});

/** 시간대 히트맵 — 엣지 × 24시간(포탈 시각) × 방향. 칸 = 그 시간 평균 ÷ 그 엣지 기간 중앙값. 조각 읽기 + 양보 + 기억(v2.740 E-04). */
api.get('/tools/xfer-speed/heat', adminOnly, fullScopeOnly, async (req, res) => {
  const days = daysArg(req.query.days, 14, 30);
  const now = Date.now();
  const mark = await dataMark();
  const m = await memoized(`heat:${days}`, mark == null ? null : mark, async () => {
    const yielder = createYielder(15);
    const r = await samplesSinceChunked(now - days * DAY, { yielder });
    return { rows: await heatOfAsync(r.rows, {}, { yielder }), truncated: r.truncated, computedAt: now };
  }, now);
  // v2.768(점검 R3-C2-2): 데모 계정은 데모 엣지 행만(기억 밖에서 거른다 — 기억 키에 사용자 축이 없다).
  const rows = isDemoGuest(req.user) ? (() => { const isDemo = demoAgentSet(loadCollectors()); return m.rows.filter((r) => isDemo(r.agent)); })() : m.rows;
  res.json({ ok: true, days, offsetMin: DAY_OFFSET_MIN, rows, truncated: m.truncated, computedAt: m.computedAt });
});

/**
 * 한 엣지의 추이 — 31일 이하는 원시(30분 1점), 넘으면 일 요약. 측정 기록(최근 40건)은 언제나 원시.
 * v2.735.3 '이전 구간' 보기: `end`(ms)를 주면 [end − days, end] 창을 준다(지금보다 뒤는 지금으로 자른다). 없으면 예전처럼 '지금까지'.
 * 일 요약은 창 시작일을 빼고 끝 날까지(`days` 개 날짜) — 이웃한 두 창이 경계 날을 두 번 그리지 않게.
 */
api.get('/tools/xfer-speed/history', adminOnly, fullScopeOnly, async (req, res) => {
  const a = await resolveAgent(req.query.agent);
  // v2.768(점검 R3-C2-2): 데모 계정에는 실등록 엣지의 기록이 없는 것과 같다(존재도 흘리지 않게 같은 404).
  if (a && isDemoGuest(req.user) && !demoAgentSet(loadCollectors())(a.id)) return res.status(404).json({ ok: false, reason: '등록부와 측정 기록 어디에도 없는 엣지입니다.' });
  if (!a) return res.status(404).json({ ok: false, reason: '등록부와 측정 기록 어디에도 없는 엣지입니다.' });
  const { days, now, end, past, since } = detailWindowOf(req.query);
  const until = past ? end : null;
  let source; let series; let stats; let truncated = false;
  if (days <= RAW_MAX_DAYS) {
    const r = await samplesSince(since, { agent: a.id, limit: 100_000, until });
    truncated = r.truncated;
    source = 'raw';
    series = seriesOf(r.rows);
    stats = { down: statsOf(r.rows.filter((x) => x.dir === 'down')), up: statsOf(r.rows.filter((x) => x.dir === 'up')) };
  } else {
    const d = await dailyOf(a.id, dayKey(since + DAY), past ? dayKey(end) : '');
    source = 'daily';
    series = dailySeriesOf(d);
    const agg = (dir) => {
      const rows = d.filter((x) => x.dir === dir);
      const n = rows.reduce((s2, x) => s2 + (numOrNull(x.n) ?? 0), 0);
      const okN = rows.reduce((s2, x) => s2 + (numOrNull(x.ok_n) ?? 0), 0);
      const sum = rows.reduce((s2, x) => s2 + (numOrNull(x.mbps_sum) ?? 0), 0);
      const mins = rows.map((x) => numOrNull(x.mbps_min)).filter((v) => v != null);
      const maxs = rows.map((x) => numOrNull(x.mbps_max)).filter((v) => v != null);
      return {
        n, ok: okN, okRate: n ? Math.round((okN / n) * 10_000) / 100 : null,
        avg: okN ? Math.round((sum / okN) * 100) / 100 : null,
        min: mins.length ? Math.min(...mins) : null, max: maxs.length ? Math.max(...maxs) : null,
        median: null, p10: null, ttfbMedian: null,   // 일 요약에서는 분위수를 만들 수 없다(지어내지 않는다)
      };
    };
    stats = { down: agg('down'), up: agg('up') };
  }
  // v2.902: 화면은 측정 기록을 `/log`(창 전체 · 쪽 넘김)로 읽는다 — `log=0` 이면 예전 '끝 이전 14일 중 최근 40건' 을 읽지 않는다(1분 폴링마다 14일을 읽지 않게).
  const log = String(req.query.log ?? '') === '0' ? [] : (await samplesSince(end - 14 * DAY, { agent: a.id, limit: 100_000, until })).rows.slice(-40).reverse().map(logRowOf);
  const col = a.col;
  res.json({
    ok: true, agent: a.id, name: t(col?.name) || a.id, datacenter: t(col?.datacenter), origin: col ? originOf(col) : null, registered: !!col,
    days, source, rawMaxDays: RAW_MAX_DAYS, series, stats, log, truncated, offsetMin: DAY_OFFSET_MIN,
    start: since, end, now, past,
    oldest: await oldestOf(a.id),
    retention: (({ sampleRetentionDays, dailyRetentionDays }) => ({ sampleDays: numOrNull(sampleRetentionDays), dailyDays: numOrNull(dailyRetentionDays) }))(loadXferSpeedSettings()),
  });
});

/**
 * v2.890 — 한 엣지의 Ping 추이(전송 속도 상세의 'Ping 함께 보기' · 시안 docs/design/xfer-ping · 사용자 컨펌 2026-11-05 '기본값대로').
 *
 * 새로 재지 않는다 — Ping 모니터가 엣지 노드를 자동 대상(`edge_<id>` · TCP 연결 · 1분 주기)으로 이미 잰 기록을 읽는다.
 * 창은 `/history` 와 같은 `detailWindowOf` 이고, 값이 없으면 빈 배열 대신 사유(`reason` — PING_REASONS)를 싣는다.
 *  · 권한은 형제 라우트와 같다(adminOnly + fullScopeOnly) · 데모 계정은 데모 엣지만(같은 404).
 *  · 응답에 대상 호스트를 싣지 않는다(id·kind·포트·enabled 만 — 포트는 화면 문구 'TCP 연결(443)' 용).
 *  · 저장소를 못 읽으면 503 — 빈 차트를 '측정 없음' 으로 보이지 않게.
 */
api.get('/tools/xfer-speed/ping', adminOnly, fullScopeOnly, async (req, res) => {
  const a = await resolveAgent(req.query.agent);
  if (a && isDemoGuest(req.user) && !demoAgentSet(loadCollectors())(a.id)) return res.status(404).json({ ok: false, reason: '등록부와 측정 기록 어디에도 없는 엣지입니다.' });
  if (!a) return res.status(404).json({ ok: false, reason: '등록부와 측정 기록 어디에도 없는 엣지입니다.' });
  const { days, now, end, past, since } = detailWindowOf(req.query);
  const pn = numOrNull(req.query.points);
  const points = pn == null ? PING_POINTS_DEFAULT : Math.max(60, Math.min(480, Math.floor(pn)));
  const base = {
    ok: true, agent: a.id, days, start: since, end, now, past, offsetMin: DAY_OFFSET_MIN,
    // v2.964: 주기는 Ping 측정 설정(화면 값 > env) — intervalMs = 요약(저장) 주기, probeIntervalMs = 연속 측정 간격.
    monitorEnabled: !!config.ping.enabled, intervalMs: loadPingSettings().summaryIntervalMs, probeIntervalMs: loadPingSettings().probeIntervalMs, timeoutMs: loadPingSettings().timeoutMs,
    retentionDays: numOrNull(config.ping.retentionDays),
  };
  const tid = edgeTargetId(a.col || { id: a.id });
  const tgt = tid ? getTarget(tid) : null;
  if (!tgt) return res.json({ ...base, reason: 'no-target', target: null, method: null, bucketMs: null, source: null, series: [], stats: null, last: null, oldest: { sampleTs: null } });
  let w; let b;
  try {
    w = await windowOf(tgt.id, { start: since, end, past, points });
    b = await targetBoundsOf(tgt.id);
  } catch (e) {
    return res.status(503).json({ ok: false, reason: `Ping 기록을 읽지 못했습니다 — ${String(e?.message || e).slice(0, 200)}` });
  }
  const oldestTs = numOrNull(b.oldestTs);
  let reason = null;
  if (!config.ping.enabled) reason = 'monitor-off';
  else if (tgt.enabled === false) reason = 'disabled';
  else if (!w.series.length) reason = oldestTs != null && end <= oldestTs ? 'before-retention' : 'no-samples';
  const last = !past && b.latest ? { ts: numOrNull(b.latest.ts), rtt: b.latest.ok ? numOrNull(b.latest.rtt) : null, ok: !!b.latest.ok } : null;
  res.json({
    ...base, reason,
    target: { id: tgt.id, kind: tgt.kind, port: numOrNull(tgt.port), enabled: tgt.enabled !== false },
    method: tgt.kind === 'icmp' ? 'icmp' : 'tcp-connect',
    bucketMs: w.bucketMs, source: w.source, series: w.series, stats: w.stats, last,
    oldest: { sampleTs: oldestTs },
  });
});

/**
 * v2.902 — 한 엣지의 측정 기록(상세 '측정 기록' 표 · 사용자 요청 "히스토리 보는 기능 강화 및 버그 수정").
 * 예전 표는 기간·구간과 상관없이 '끝 이전 14일 중 최근 40건' 이었다. 이제 **보고 있는 창 전체**를 쪽 단위로 준다.
 *  · 창은 `/history` 와 같은 `detailWindowOf`(지금 창은 끝이 열려 있다 — 닫힌 끝은 `/history` 와 같이 ts ≤ end).
 *  · 쪽 넘김은 커서 `before=<ts>:<down|up>`(앞 쪽 응답의 `next`) — 형식이 틀리면 400(field:'before'). `limit` [10, 200] · `only=fail` 은 실패만.
 *  · 원시 측정은 보관 기간(`sampleRetentionDays`)만 남는다 — 창이 그보다 길면 화면이 그 사실을 말하도록 `oldest`·`retention` 을 싣는다.
 *  · 권한·데모 가림은 형제 라우트와 같다(adminOnly + fullScopeOnly · 데모 계정은 데모 엣지만 404).
 */
api.get('/tools/xfer-speed/log', adminOnly, fullScopeOnly, async (req, res) => {
  const a = await resolveAgent(req.query.agent);
  if (a && isDemoGuest(req.user) && !demoAgentSet(loadCollectors())(a.id)) return res.status(404).json({ ok: false, reason: '등록부와 측정 기록 어디에도 없는 엣지입니다.' });
  if (!a) return res.status(404).json({ ok: false, reason: '등록부와 측정 기록 어디에도 없는 엣지입니다.' });
  const { days, now, end, past, since } = detailWindowOf(req.query);
  let before = null;
  const rawBefore = t(req.query.before);
  if (rawBefore) {
    const m = LOG_CURSOR_RE.exec(rawBefore);
    if (!m) return res.status(400).json({ ok: false, field: 'before', reason: '쪽 커서 형식이 다릅니다(앞 쪽 응답의 next 를 그대로 보내세요).' });
    before = { ts: Number(m[1]), dir: m[2] };
  }
  const ln = numOrNull(req.query.limit);
  const limit = ln == null ? LOG_LIMIT_DEFAULT : Math.max(10, Math.min(200, Math.floor(ln)));
  const only = t(req.query.only) === 'fail' ? 'fail' : 'all';
  const r = await logPage(a.id, { sinceTs: since, until: past ? end : null, before, limit, onlyFail: only === 'fail' });
  if (r.error) return res.status(503).json({ ok: false, reason: `측정 기록을 읽지 못했습니다 — ${r.error}` });
  res.json({
    ok: true, agent: a.id, days, start: since, end, now, past, offsetMin: DAY_OFFSET_MIN,
    only, limit, total: r.total, failTotal: r.failTotal, available: r.available,
    rows: r.rows.map(logRowOf),
    next: r.next ? `${r.next.ts}:${r.next.dir}` : null,
    oldest: await oldestOf(a.id),
    retention: { sampleDays: numOrNull(loadXferSpeedSettings().sampleRetentionDays) },
  });
});

/** 지금 측정 — 기다리지 않고 시작만 한다(한 주기가 수 분 걸린다). 화면은 메인 응답의 status.progress 로 진행을 본다. */
api.post('/tools/xfer-speed/run', adminOnly, fullScopeOnly, textFields('agent'), async (req, res) => {
  const want = t(req.body?.agent);
  let only = '';
  if (want) {
    const a = await resolveAgent(want);
    if (!a?.col) return res.status(404).json({ ok: false, reason: '수집 서버 등록부에 없는 엣지입니다.' });
    only = a.id;
  }
  // v2.735.3: 잴 엣지가 0곳이면 시작하지 않고 이유를 말한다 — 예전엔 202 + '1분 안에 나옵니다' 라고 해 놓고 아무것도 나오지 않았다.
  const { targets, skipped } = xferTargets(loadCollectors(), loadXferSpeedSettings(), { only });
  if (!targets.length) {
    const why = skipped.map((x) => RUN_SKIP_TEXT[x.reason] || x.reason);
    return res.status(409).json({ ok: false, noTargets: true, skipped: skipped.slice(0, 20),
      reason: only ? `이 엣지는 지금 잴 수 없습니다 — ${why[0] || '대상이 아닙니다'}.` : `잴 엣지가 없습니다${why.length ? ` — ${[...new Set(why)].join(' · ')}` : ' — 설정 › 엣지·원격 › 수집 서버(원격)에 엣지를 등록하세요'}.` });
  }
  const r = startXferRun({ only });
  if (!r.ok) {
    const reason = r.reason === 'already-running' ? '이미 측정 중입니다 — 끝난 뒤 다시 누르세요.' : r.reason === 'edge-node' ? '엣지 노드에서는 측정하지 않습니다(측정은 중앙이 주도합니다).' : String(r.reason || '시작하지 못했습니다');
    return res.status(409).json({ ok: false, busy: r.reason === 'already-running', reason });
  }
  logAudit({ user: req.user?.username, action: 'xfer-speed.run', target: only || '(전체)', ip: req.ip });
  res.status(202).json({ ok: true, started: true, only: only || null });
});

/** 설정 저장 — 보낸 칸만, 빈 숫자 칸은 이전 값 유지. 전 법인 공통 설정이라 전체 범위 관리자만. */
api.put('/tools/xfer-speed/settings', adminOnly, fullScopeOnly, (req, res) => {
  const before = loadXferSpeedSettings();
  let next;
  try { next = saveXferSpeedSettings(req.body || {}); } catch (e) {
    // 잘못된 일정은 고치지 않고 돌려준다 — 몇 번째 일정의 어느 칸인지 화면이 말한다.
    if (e?.code === 'bad-schedule') return res.status(400).json({ ok: false, reason: e.message, field: 'schedules', errors: e.errors || [] });
    // v2.740 D-04: 범위 밖 숫자는 잘라 저장하지 않는다 — 어느 칸·어느 범위인지 돌려준다.
    if (e?.code === 'bad-range') return res.status(400).json({ ok: false, reason: e.message, field: e.field, range: e.range || null });
    // v2.740 B-12: 설정 파일을 일시적으로 못 읽었다 — 지금 저장하면 기본값 위에 덮어써 원본을 지운다.
    if (e?.code === 'settings-unreadable') return res.status(503).json({ ok: false, code: 'settingsUnreadable', reason: e.message, settingsUnreadable: true });   // code — 지속 503 표지(랙 14회차 P14-1)
    throw e;
  }
  const changed = Object.keys(next).filter((k) => JSON.stringify(next[k]) !== JSON.stringify(before[k]));
  logAudit({ user: req.user?.username, action: 'xfer-speed.settings', target: 'xfer-speed', detail: changed.length ? `바뀐 항목: ${changed.join(', ')}` : '변경 없음', ip: req.ip });
  res.json({ ok: true, settings: next, enabled: xferSpeedEnabled(next), changed });
});

/**
 * CSV — 기간 안 원시 측정 전체(상한 20만 행, 넘으면 끝에 밝힌다).
 * v2.740 E-01: 동시 1건(`acquireExport` — 409) · 조각 읽기 + 시간 기준 양보 · 줄을 조각으로 흘려 보낸다(`res.write` + drain).
 * 예전엔 20만 행을 한 번에 읽고 한 문자열로 이어 붙여 포탈 전체가 1~4초 멈췄다. 형식(BOM·머리·줄 끝 CRLF·마지막 줄 뒤 개행 없음)은 그대로다.
 */
api.get('/tools/xfer-speed/export.csv', adminOnly, fullScopeOnly, csvPerm, async (req, res) => {
  const days = daysArg(req.query.days, 30, 730);
  let agent = '';
  if (t(req.query.agent)) {
    const a = await resolveAgent(req.query.agent);
    if (!a) return res.status(404).json({ ok: false, reason: '등록부와 측정 기록 어디에도 없는 엣지입니다.' });
    agent = a.id;
  }
  const lock = acquireExport('xfer-speed-csv', req);
  if (!lock.ok) return res.status(lock.status).json(lock.body);
  try {
    // v2.735.3: 상세가 '이전 구간' 을 보고 있으면 그 창을 내보낸다(end — 지금보다 뒤는 지금).
    const now = Date.now();
    const wantEnd = numOrNull(req.query.end);
    const end = wantEnd == null ? now : Math.max(days * DAY, Math.min(now, Math.floor(wantEnd)));
    const yielder = createYielder(15);
    const r = await exportRows(end - days * DAY, { agent, until: end < now ? end : null, yielder });
    logAudit({ user: req.user?.username, action: 'xfer-speed.csv', target: agent || '(전체)', detail: `${days}일 ${r.rows.length}행${r.truncated ? ' (잘림)' : ''}`, ip: req.ip });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="xfer-speed-${fileStamp()}.csv"`);
    const head = ['시각(포탈)', '엣지', '방향', '결과', '속도(Mbps)', '바이트', '전송(ms)', '전체(ms)', '지연(ms)', '계산 기준', '실패 종류', '사유', '실행'];
    const send = async (text) => {
      if (res.destroyed || res.writableEnded) return false;
      // 끊기면 기다리지 않는다. v2.783(점검 Q5 — O-B4): 예전 `res.once('drain', ok); res.once('close', ok)` 는 drain 이 먼저 오면
      //   'close' 리스너가 조각마다 남아 쌓였다(2000행 조각이 HWM 을 늘 넘어 약 2.2만 행 이상이면 매번 MaxListenersExceededWarning).
      //   공용 waitDrain 은 먼저 온 쪽 하나로 끝내고 건 리스너를 전부 뗀다.
      if (!res.write(text) && !(await waitDrain(res))) return false;
      return !res.destroyed;
    };
    if (!(await send(CSV_BOM + csvLine(head)))) return;
    const STEP = 2000;
    for (let i = 0; i < r.rows.length; i += STEP) {
      const part = [];
      for (const x of r.rows.slice(i, i + STEP)) {
        part.push(csvLine([
          localStamp(x.ts), x.agent, x.dir === 'down' ? '엣지→메인' : '메인→엣지', Number(x.ok) === 1 ? '성공' : '실패',
          Number(x.ok) === 1 ? x.mbps : '', x.bytes ?? '', x.xfer_ms ?? '', x.total_ms ?? '', latencyMsOf(x) ?? '',
          x.basis || '', x.kind || '', x.err || '', x.trig || '',
        ]));
      }
      if (!(await send(`\r\n${part.join('\r\n')}`))) return;
      await yielder();
    }
    if (r.truncated) await send(`\r\n${csvLine([`(상한 ${r.rows.length}행 — 가장 최근 행만 담았고 더 오래된 행은 뺐습니다. 기간을 줄이세요)`])}`);
    res.end();
  } finally { lock.release(); }
});

}
