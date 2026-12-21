/**
 * cvp/flow/agg.js — ⑪ 트래픽 흐름 구간 집계(순수, v3.62).
 *
 * 수신기(receiver.js)가 해석한 흐름 레코드(sflow.js · ipfix.js 의 같은 모양 — { src, dst, proto, sport, dport, bytes, pkts, input, scaled, rate })를
 * 구간(5분 · 1시간)마다 모아 **차원별 상위 N** 으로 줄인다. 원 레코드는 저장하지 않는다(엣지에서 상위 N 요약만 — 설계 문서 §5).
 *
 * 차원(dim) — 키 모양은 저장 · 전송 · 화면이 같이 쓴다(바꾸면 저장된 행의 뜻이 바뀐다):
 *   conv  : '<src>><dst>|<proto>|<svc>'   대화(방향 있음). svc = 서비스 포트(두 포트 중 작은 쪽 — 임시 포트가 큰 쪽이라는 관례 · 추정) · 포트 없으면 ''.
 *   src   : '<src>'                      보내는 쪽
 *   dst   : '<dst>'                      받는 쪽
 *   app   : '<proto>|<svc>'              응용(프로토콜 번호 · 서비스 포트)
 *   iface : '<exporter>|<ifIndex>'       들어온 인터페이스(장비 · 수신 ifIndex) — ifIndex 를 모르면 세지 않는다.
 *
 * 레인(lane):
 *   node     : 이 노드가 받은 전부 — **표본 비율로 보정한 값(scaled)만** 순위에 넣는다. 비율을 모르는 레코드(IPFIX · NetFlow 가 비율을 안 알린 경우)는
 *              순위에 섞으면 보정한 값과 단위가 달라 순위가 틀린다 — unscaled 바이트로 따로 센다(화면이 '표본 비율 모름' 으로 밝힌다).
 *   exporter : 보낸 장비마다(그 장비 안에서는 같은 단위라 비율을 몰라도 순위는 뜻이 있다 — unscaledSamples 로 밝힌다). conv · iface 만.
 * 정직 규약:
 *   - 키 수 상한(keyMax)을 넘는 새 키는 'other'(차원별 바이트)로 합치고 overflow 로 센다 — 조용히 버리지 않는다.
 *   - 패킷 머리를 못 읽은 레코드(src/dst null)는 unparsed 바이트로 센다(순위에 넣지 않는다).
 *   - 같은 대화를 **두 장비 이상**이 보냈으면(여러 스위치가 같은 흐름을 표본) dup 바이트로 센다 — 노드 합계에 중복이 섞였다는 표지(설정 안내: 가장자리 포트만 표본).
 *   - 수신 상한으로 버린 데이터그램 수(throttled)를 함께 싣는다 — 그 구간 값은 실제보다 작다.
 */
import { dayIndex, dayStartMs, DAY_OFFSET_MIN } from '../../util/dayKey.js';
export const DIMS = Object.freeze(['conv', 'src', 'dst', 'app', 'iface']);
export const EXPORTER_DIMS = Object.freeze(['conv', 'iface']);
/** 노드 레인 상위 N(저장 · 전송 — 중앙 시간 행 수 산수: 법인 28 × 24 × 90일 × 합계 190 ≈ 1,150만 행 상한). */
export const TOP_NODE = Object.freeze({ conv: 50, src: 30, dst: 30, app: 30, iface: 50 });
/** 장비 레인 상위 N(엣지에만 둔다). */
export const TOP_EXPORTER = Object.freeze({ conv: 10, iface: 20 });
/** 중앙 5분 행에 보내는 상위 N(짧은 범위 화면용 — 48시간만 둔다). */
export const TOP_FINE_CENTRAL = Object.freeze({ conv: 20, src: 10, dst: 10, app: 10, iface: 20 });
export const KEY_MAX = 50_000;
export const EXPORTER_MAX = 512;
export const EXPORTER_KEY_MAX = 1_000;   // 장비 레인은 상위 10 · 20 만 남긴다 — 키 1000 이면 순위에 충분하다(점검 보안 F5 · 성능 #3: 장비 512 × 5000 키가 수 GB)

/** 서비스 포트(두 포트 중 작은 쪽). 포트를 모르면 null. */
export function svcPortOf(r) {
  const a = r?.sport; const b = r?.dport;
  if (!Number.isInteger(a) || !Number.isInteger(b)) return null;
  return Math.min(a, b);
}
const svcStr = (r) => { const s = svcPortOf(r); return s == null ? '' : String(s); };
const protoStr = (r) => (Number.isInteger(r?.proto) ? String(r.proto) : '');

/** 레코드 → 차원 키(순수 — 시험 · 저장이 같은 함수). 패킷을 못 읽었으면 null. */
export function keysOf(exporter, r) {
  if (!r || typeof r.src !== 'string' || typeof r.dst !== 'string' || !r.src || !r.dst) return null;
  const svc = svcStr(r); const p = protoStr(r);
  return {
    conv: `${r.src}>${r.dst}|${p}|${svc}`, src: r.src, dst: r.dst, app: `${p}|${svc}`,
    iface: Number.isInteger(r.input) && r.input > 0 ? `${exporter}|${r.input}` : null,
  };
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);

function newLane(dims) {
  const maps = {}; const other = {};
  for (const d of dims) { maps[d] = new Map(); other[d] = 0; }
  return { bytes: 0, pkts: 0, samples: 0, unparsed: 0, unscaled: 0, unscaledSamples: 0, assumed: 0, overflow: 0, rateMin: null, rateMax: null, maps, other };
}
function bump(lane, dim, key, b, p, keyMax) {
  const m = lane.maps[dim];
  const cur = m.get(key);
  if (cur) { cur[0] += b; cur[1] += p; return true; }
  if (m.size >= keyMax) { lane.other[dim] += b; lane.overflow += 1; return false; }
  m.set(key, [b, p]);
  return true;
}
/** 상위 N 고르기(순수) — 크기 N 최소 힙으로 O(M log N)(점검 성능 #3: 키 5만 전부를 정렬해 구간 닫기가 0.6~3초 멈췄다). 순서: 바이트 큰 것 · 같으면 키 글자순. */
const worse = (a, b) => a[1] < b[1] || (a[1] === b[1] && a[0] > b[0]);
export function topEntries(entries, n) {
  const heap = []; let rest = 0;
  const up = (i) => { while (i > 0) { const p = (i - 1) >> 1; if (!worse(heap[i], heap[p])) break; [heap[i], heap[p]] = [heap[p], heap[i]]; i = p; } };
  const down = (i) => {
    for (;;) {
      const l = 2 * i + 1; const r = l + 1; let m = i;
      if (l < heap.length && worse(heap[l], heap[m])) m = l;
      if (r < heap.length && worse(heap[r], heap[m])) m = r;
      if (m === i) return;
      [heap[i], heap[m]] = [heap[m], heap[i]]; i = m;
    }
  };
  for (const e of entries) {
    if (n <= 0) { rest += e[1]; continue; }
    if (heap.length < n) { heap.push(e); up(heap.length - 1); continue; }
    if (worse(heap[0], e)) { rest += heap[0][1]; heap[0] = e; down(0); } else rest += e[1];
  }
  heap.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return { top: heap, rest };
}
function* mapEntries(map) { for (const [k, v] of map) yield [k, v[0], v[1]]; }
function topOf(map, n) { return topEntries(mapEntries(map), n); }

/**
 * 구간 집계기 하나. add 는 수신 경로(핫 패스)라 할당을 줄였다 — 차원 키 문자열 5개 + Map 갱신.
 */
export function createFlowAgg({ keyMax = KEY_MAX, exporterMax = EXPORTER_MAX, exporterKeyMax = EXPORTER_KEY_MAX } = {}) {
  const node = newLane(DIMS);
  const convOwner = new Map();   // conv 키 → 처음 본 장비 · 둘 이상이면 '\u0000*'
  const exps = new Map();
  let exportersCapped = 0; let throttled = 0; let records = 0; let dropped = 0; let bad = 0;
  const MULTI = '\u0000*';
  return {
    /** 레코드 하나. exporter = 보낸 장비 주소(정규형). */
    add(exporter, r) {
      records += 1;
      const b = num(r?.bytes); const p = num(r?.pkts);
      let ex = exps.get(exporter);
      if (!ex) {
        if (exps.size >= exporterMax) exportersCapped += 1;
        else { ex = newLane(EXPORTER_DIMS); exps.set(exporter, ex); }
      }
      const k = keysOf(exporter, r);
      const scaled = r?.scaled === true;
      if (ex) {
        ex.bytes += b; ex.pkts += p; ex.samples += 1;
        if (!scaled) ex.unscaledSamples += 1;
        const rate = Number.isInteger(r?.rate) && r.rate > 0 ? r.rate : null;
        if (rate != null) { ex.rateMin = ex.rateMin == null ? rate : Math.min(ex.rateMin, rate); ex.rateMax = ex.rateMax == null ? rate : Math.max(ex.rateMax, rate); }
        if (!k) ex.unparsed += b;
        else {
          bump(ex, 'conv', k.conv, b, p, exporterKeyMax);
          if (k.iface) bump(ex, 'iface', k.iface, b, p, exporterKeyMax);
        }
      }
      if (!scaled) { node.unscaled += b; node.unscaledSamples += 1; return; }
      node.bytes += b; node.pkts += p; node.samples += 1;
      // 설정의 '표본 비율을 모를 때' 값(가정)으로 보정한 양 — 합계에는 들어가되 따로 센다(점검 정직 M3)
      if (r?.rateFromSetting === true) node.assumed += b;
      if (!k) { node.unparsed += b; return; }
      if (bump(node, 'conv', k.conv, b, p, keyMax)) {
        const o = convOwner.get(k.conv);
        if (o === undefined) convOwner.set(k.conv, exporter);
        else if (o !== exporter && o !== MULTI) convOwner.set(k.conv, MULTI);
      }
      bump(node, 'src', k.src, b, p, keyMax);
      bump(node, 'dst', k.dst, b, p, keyMax);
      bump(node, 'app', k.app, b, p, keyMax);
      if (k.iface) bump(node, 'iface', k.iface, b, p, keyMax);
    },
    /** 수신 상한으로 버린 데이터그램 수. */
    addThrottled(n = 1) { throttled += Math.max(0, Math.floor(n) || 0); },
    /** 데이터그램 안에서 해석기가 버린 표본 · 레코드(비율 없음 · 잘림 · 모르는 형식 · 템플릿 기다림 · 상한 — 점검 정직 M12). */
    addDropped(n = 1) { dropped += Math.max(0, Math.floor(n) || 0); },
    /** 통째로 읽지 못한 데이터그램. */
    addBad(n = 1) { bad += Math.max(0, Math.floor(n) || 0); },
    size() { return { records, exporters: exps.size, convKeys: node.maps.conv.size }; },
    /** 구간을 닫고 상위 N 으로 줄인 결과(집계기는 다시 쓰지 않는다). */
    result({ topNode = TOP_NODE, topExporter = TOP_EXPORTER } = {}) {
      let dup = 0;
      for (const [ck, o] of convOwner) if (o === MULTI) dup += node.maps.conv.get(ck)?.[0] || 0;
      const lane = (l, dims, tops) => {
        const out = { bytes: l.bytes, pkts: l.pkts, samples: l.samples, unparsed: l.unparsed, overflow: l.overflow, tops: {}, other: {} };
        for (const d of dims) {
          const t = topOf(l.maps[d], tops[d] ?? 0);
          out.tops[d] = t.top;
          out.other[d] = t.rest + l.other[d];
        }
        return out;
      };
      const nodeOut = { ...lane(node, DIMS, topNode), unscaled: node.unscaled, unscaledSamples: node.unscaledSamples, assumed: node.assumed, dropped, bad, dup };
      const exporters = [];
      for (const [exporter, l] of exps) {
        exporters.push({ exporter, ...lane(l, EXPORTER_DIMS, topExporter), unscaledSamples: l.unscaledSamples, rateMin: l.rateMin, rateMax: l.rateMax });
      }
      exporters.sort((a, b) => b.bytes - a.bytes || (a.exporter < b.exporter ? -1 : 1));
      return { node: nodeOut, exporters, throttled, records, ...(exportersCapped ? { exportersCapped } : {}) };
    },
  };
}

/**
 * 상위 목록 여러 개를 합쳐 다시 상위 N(순수) — 중앙 하루 묶음 · 범위 조회. **근사다**: 어떤 구간의 상위 N 밖에 있던 몫은 그 구간에서 빠진다
 * (호출부가 '시간별 상위 N 의 합' 이라 밝힌다). 입력 원소 [k, bytes, pkts].
 * @returns {{ top:Array<[string,number,number]>, rest:number, keys:number }}
 */
export function mergeTops(lists, n) {
  const m = new Map();
  for (const list of lists) addTops(m, list);
  const t = topOf(m, n);
  return { top: t.top, rest: t.rest, keys: m.size };
}
/** 상위 목록을 누적 맵(k → [bytes, pkts])에 더한다(순수 — 조각마다 부르고 마지막에 한 번만 고른다). */
export function addTops(m, list) {
  for (const x of Array.isArray(list) ? list : []) {
    if (!Array.isArray(x) || typeof x[0] !== 'string') continue;
    const cur = m.get(x[0]);
    if (cur) { cur[0] += num(x[1]); cur[1] += num(x[2]); } else m.set(x[0], [num(x[1]), num(x[2])]);
  }
  return m;
}
export function topOfMap(m, n) { const t = topOf(m, n); return { top: t.top, rest: t.rest, keys: m.size }; }

/** 구간 시작(정렬) — res 초 단위 구간의 시작 ms. 하루(86400)는 호출부가 현지 자정을 쓴다(localDayStart). */
export const bucketStart = (ms, resSec) => Math.floor(ms / (resSec * 1000)) * resSec * 1000;
/** 이 노드 현지 자정(ms). */
/**
 * 하루 시작 — **포탈 날짜 경계 코어(util/dayKey.js — 한국 시각 · PORTAL_TZ_OFFSET_MIN) 하나**를 쓴다(v3.62 반증 F5 · F5' — 예전에는 서버 현지 시간대(Date)라
 *   서버 시간대를 바꾸면 하루 행 · 조회 경계가 어긋나 같은 시간을 두 번 세거나 빠뜨렸고, 서머타임 23시간 날의 하루 행이 다음 날 묶을 때 지워졌다).
 *   고정 오프셋이라 하루는 늘 24시간이다.
 */
export function localDayStart(ms) { return dayStartMs(dayIndex(ms, _dayOffsetMin), _dayOffsetMin); }
/**
 * 흐름 하루 묶음의 날짜 경계(분) — **흐름 DB 에 처음 정한 값으로 고정**(flow/store.js 가 열 때 flow_meta 에서 읽어 넣는다 · v3.62 반증 F5''').
 *   환경 변수(PORTAL_TZ_OFFSET_MIN)가 나중에 바뀌어도 흐름 하루 행의 경계는 바뀌지 않는다 — 경계가 바뀌면 옛 하루 행과 새 하루 행이 겹쳐
 *   같은 시간을 두 번 세거나(F5) 다시 묶다가 지우거나(F5'') 영구히 비는(F5''') 결함이 회차마다 새로 나왔다. 경계를 바꾸려면 흐름 DB 를 지운다(DB 안내).
 */
let _dayOffsetMin = DAY_OFFSET_MIN;
export function setFlowDayOffset(min) { const n = Number(min); if (Number.isFinite(n) && Math.abs(n) <= 14 * 60) _dayOffsetMin = n; }
export const flowDayOffsetMin = () => _dayOffsetMin;
