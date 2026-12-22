/**
 * perf/stats.js — 서버 성능 측정의 **순수 계산부**(v2.498): 고정 버킷 히스토그램·백분위 근사·
 * 라우트 키 정규화·요약. 부수효과·타이머·I/O 가 없어 테스트로 고정한다.
 *
 * 왜 고정 버킷인가: 요청마다 표본을 배열에 쌓으면(정확한 백분위) 메모리가 트래픽에 비례하고
 * 정렬 비용이 든다. 버킷 카운터는 요청당 `counts[i]++` 한 번(O(1), 상수 메모리)이다.
 * 백분위는 **버킷 경계 사이 선형 보간**이라 근사값이다 — 화면에 '근사' 임을 밝힌다(추정 금지 규칙).
 *
 * ⚠️ v2.503 정직 기록 — v2.498 의 버킷은 **튜닝에 쓸 수 없었다**: 첫 경계가 50ms 라
 * **50ms 미만 요청이 전부 0번 버킷**에 들어갔다. 그러면 p50·p95·p99 가 모두 같은 버킷에서 나오고,
 * `summarizeRoute` 의 '관측 최댓값 상한' 에 걸려 **셋 다 maxMs 로 붕괴**한다. 실측(mock 11 vCenter·
 * 2,242 VM): `/datastores` p50=p95=p99=max=2ms, `/vms` 25ms, `/hosts` 13ms, `/summary` 19ms —
 * 전 라우트가 그 모양이었다. 이 서버의 API 는 스냅샷 집계라 거의 전부 50ms 미만이므로,
 * 표가 사실상 '최댓값' 열 하나를 네 번 보여주고 있었다(측정하고 있다는 착시).
 * 그래서 **1·2·5·10·25ms 경계를 추가**한다. 비용은 라우트당 카운터 5칸(400 라우트 × 8B ≈ 16KB)뿐이고
 * 핫패스는 그대로 O(1) 이다. 이 경계들을 다시 빼면 같은 붕괴가 재발한다.
 */

/**
 * 버킷 상한(ms). 마지막 버킷은 이 값 초과(∞).
 * 앞쪽 5개(1~25ms)는 '스냅샷 집계 라우트끼리의 차이' 를, 뒤쪽은 '초 단위 지연이 얼마나 잦은가' 를 본다.
 * 카운터는 메모리에만 있고 파일로 저장하지 않으므로(설정만 `perf-monitor.json`), 경계를 바꿔도
 * 마이그레이션 대상이 없다 — 프로세스 재시작 시 누계가 0 부터 다시 쌓일 뿐이다.
 */
export const BUCKETS_MS = Object.freeze([1, 2, 5, 10, 25, 50, 100, 250, 500, 1000, 2000, 3000, 5000, 10_000, 20_000, 60_000]);
export const BUCKET_N = BUCKETS_MS.length + 1;

/** ms → 버킷 인덱스(0..BUCKET_N-1). 음수·NaN 은 0번. */
export function bucketIndex(ms) {
  const v = Number(ms);
  if (!Number.isFinite(v) || v <= BUCKETS_MS[0]) return 0;
  for (let i = 1; i < BUCKETS_MS.length; i++) if (v <= BUCKETS_MS[i]) return i;
  return BUCKETS_MS.length;
}

/**
 * 버킷 카운터에서 백분위(ms) 근사. 반환은 ms(숫자) 또는 표본이 없으면 null.
 * 마지막(∞) 버킷에 걸리면 마지막 경계(60000)를 하한으로 돌려주고, 호출부는 `maxMs` 와 함께 보여준다.
 */
export function percentileFromBuckets(counts, p) {
  const total = (counts || []).reduce((a, b) => a + (Number(b) || 0), 0);
  if (!total) return null;
  const want = Math.max(1, Math.ceil((Math.min(100, Math.max(0, p)) / 100) * total));
  let acc = 0;
  for (let i = 0; i < BUCKET_N; i++) {
    const c = Number(counts[i]) || 0;
    if (acc + c >= want) {
      const lo = i === 0 ? 0 : BUCKETS_MS[i - 1];
      const hi = i >= BUCKETS_MS.length ? BUCKETS_MS[BUCKETS_MS.length - 1] : BUCKETS_MS[i];
      if (i >= BUCKETS_MS.length) return hi;               // ∞ 버킷 — 하한만 알 수 있다
      const within = c > 0 ? (want - acc) / c : 1;         // 버킷 안에서의 위치(선형 가정)
      return Math.round(lo + (hi - lo) * within);
    }
    acc += c;
  }
  return BUCKETS_MS[BUCKETS_MS.length - 1];
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX_RE = /^[0-9a-f]{12,}$/i;
const NUM_RE = /^\d+$/;
const MOREF_RE = /^(vm|host|datastore|domain|group|resgroup|network|dvportgroup)-[0-9a-z-]+$/i;

/**
 * 라우트 키 — 집계 카디널리티를 유계로 만든다. express 가 매칭한 템플릿(`req.baseUrl + req.route.path`)이
 * 있으면 그것을 쓰고, 없으면(정적·404·미매칭) 경로의 식별자 세그먼트를 `:id` 로 마스킹한다.
 * 마스킹 대상: 숫자 · UUID · 12자 이상 hex · vCenter moref(vm-123 등) · 콜론이 든 복합 id.
 * 쿼리스트링은 호출부가 이미 제거한다(검색어·vCenter id 유출 방지).
 */
export function routeKeyOf({ baseUrl = '', routePath = '', path = '' } = {}) {
  if (routePath) {
    const joined = `${baseUrl || ''}${routePath === '/' ? '' : routePath}`;
    return (joined || '/').slice(0, 120);
  }
  const raw = String(path || '/').split('?')[0];
  const parts = raw.split('/').map((seg) => {
    if (!seg) return seg;
    if (NUM_RE.test(seg) || UUID_RE.test(seg) || HEX_RE.test(seg) || MOREF_RE.test(seg) || seg.includes(':')) return ':id';
    return seg;
  });
  return (parts.join('/') || '/').slice(0, 120);
}

/** 라우트 누계 엔트리 생성. */
export const newRouteEntry = () => ({ n: 0, sumMs: 0, maxMs: 0, slowN: 0, errN: 0, lastTs: 0, counts: new Array(BUCKET_N).fill(0) });

/** 누계에 1건 반영(O(1)). slow 는 호출부 임계 판정 결과. */
export function addSample(entry, { ms = 0, status = 200, ts = 0, slow = false } = {}) {
  const e = entry;
  const v = Math.max(0, Number(ms) || 0);
  e.n += 1;
  e.sumMs += v;
  if (v > e.maxMs) e.maxMs = v;
  if (slow) e.slowN += 1;
  if (Number(status) >= 500) e.errN += 1;
  if (ts > e.lastTs) e.lastTs = ts;
  e.counts[bucketIndex(v)] += 1;
  return e;
}

/**
 * 화면용 요약(백분위는 버킷 보간 근사).
 * 백분위는 **관측된 최댓값을 넘지 않게 깎는다** — 4ms 요청 1건인 라우트가 'p95 50ms'(버킷 상한)로
 * 보이면 근사가 아니라 오정보다. 최댓값은 정확히 알고 있으므로 상한으로 쓴다.
 */
export function summarizeRoute(route, entry) {
  const e = entry || newRouteEntry();
  const cap = (v) => (v == null ? null : Math.min(v, Math.round(e.maxMs)));
  return {
    route,
    n: e.n,
    avgMs: e.n ? Math.round(e.sumMs / e.n) : null,
    p50Ms: cap(percentileFromBuckets(e.counts, 50)),
    p95Ms: cap(percentileFromBuckets(e.counts, 95)),
    p99Ms: cap(percentileFromBuckets(e.counts, 99)),
    maxMs: Math.round(e.maxMs),
    slowN: e.slowN,
    errN: e.errN,
    lastTs: e.lastTs || null,
    buckets: [...e.counts],
  };
}

/**
 * 상위 N 라우트 정렬 — '느린 건수' 우선, 같으면 p95, 같으면 건수. 튜닝은 '자주 느린 것' 부터다.
 * rows 는 summarizeRoute 결과 배열.
 */
export function rankRoutes(rows, limit = 60) {
  return [...(rows || [])]
    .sort((a, b) => (b.slowN - a.slowN) || ((b.p95Ms || 0) - (a.p95Ms || 0)) || (b.n - a.n))
    .slice(0, Math.max(1, limit));
}

/**
 * 이벤트 루프 창 요약들에서 '정체 구간' 만 고른다(화면 표·hang 판정 공용).
 * windows: [{ts, maxMs, p99Ms, meanMs}] · thresholdMs 이상인 것만.
 */
export function stallWindows(windows, thresholdMs) {
  const th = Math.max(1, Number(thresholdMs) || 1000);
  return (windows || []).filter((w) => Number(w?.maxMs) >= th);
}

/** 시계열 다운샘플 — 화면 차트용(최대 points 개). 균등 간격으로 고른다(평균 왜곡 방지: 최댓값 보존). */
export function downsampleMax(windows, points = 240, key = 'maxMs') {
  const arr = windows || [];
  const n = Math.max(2, Number(points) || 240);
  if (arr.length <= n) return [...arr];
  const step = arr.length / n;
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = Math.floor(i * step); const b = Math.min(arr.length, Math.floor((i + 1) * step));
    let best = arr[a];
    // null(못 읽은 값)은 0 이 아니다 — Number(null)===0 함정을 피해 숫자일 때만 비교하고, 숫자가 있는 창을 null 창보다 앞세운다.
    const val = (x) => (typeof x?.[key] === 'number' && Number.isFinite(x[key]) ? x[key] : null);
    for (let j = a + 1; j < b; j++) {
      const vj = val(arr[j]); const vb = val(best);
      if (vj != null && (vb == null || vj > vb)) best = arr[j];
    }
    if (best) out.push(best);
  }
  return out;
}
