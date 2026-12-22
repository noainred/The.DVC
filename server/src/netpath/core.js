/**
 * netpath/core.js — 통신 경로 점검(net-path) 판정 코어(순수 · v3.88 — 사용자 2026-11-26 "VM, 베어메탈 서버가 어디와 통신하고 패킷드랍이나 로스가
 *   어느 구간에서 발생하는지" · 2026-12-08 "구현해줘" — 범위 '1차 + 법인 현황').
 *
 * 새 수집은 없다. 이미 있는 판정을 잇는다:
 *  · 통신 상대  = CVP ⑪ 흐름 기록의 대화 행(cvp/flow/store.js rangeConvFor — **구간마다 상위 N 에 든 대화만** 저장된다: 작은 대화는 안 보인다).
 *  · 경로        = CVP ⑭ 경로 추적(routes/api/cvpPath.js pathCompute — 위치 찾기 · LLDP · 경로 표 · ECMP 갈래).
 *  · 홉 포트 값  = 스위치 포트 표본의 기간 합(cvp/db.js portWindowSums — 값이 없는 표본은 더하지 않고 n 에 세지 않는다).
 *  · 법인 현황   = 포트 일별 합(cvp/db.js errWindow — 링크 품질 ④⑩ 과 같은 창) + MAC 표(FDB) → vCenter NIC MAC.
 * 이 파일은 그 결과를 묶고 판정만 한다(IO 없음 — 시험이 같은 입력으로 대조한다). 못 읽은 값은 0 이 아니다(util/numOrNull.js).
 */
import { numOrNull } from '../util/numOrNull.js';
import { EDGE_FULL_REFRESH_MS } from '../cvp/faults.js';   // 엣지 전량 갱신 주기(한 벌 — 순수 상수 · faults.js 는 부작용 없는 판정 모듈)

const H = 3600_000; const D = 86_400_000;
/** 화면 칩과 같은 값. 포트 원시 표본 보관(기본 7일) 안에서만 — 그 밖은 일별 합(법인 현황)이 다룬다. */
export const NETPATH_RANGES = Object.freeze({ '1h': H, '6h': 6 * H, '24h': D, '7d': 7 * D });
export const PARTNERS_MAX = 50;
/** 경로 위 포트 상한(갈래 4 × 홉 16 × 들고 나는 포트 2 를 넘지 않는다 — 채널 멤버 포함). */
export const HOP_PORTS_MAX = 160;
/** 법인 현황 — 드롭 · 오류가 늘어난 포트 줄 상한(정렬 뒤) · 포트당 서버 이름 상한. */
export const FLEET_PORTS_MAX = 300;
export const FLEET_SERVERS_PER_PORT = 40;

const hex12 = (s) => String(s ?? '').toLowerCase().slice(0, 64).replace(/[^0-9a-f]/g, '');

/** 대화 키 `'<src>><dst>|<proto>|<svc>'` 풀기(못 풀면 null). */
export function parseConvKey(k) {
  const s = String(k ?? '');
  const gt = s.indexOf('>'); if (gt <= 0) return null;
  const b1 = s.indexOf('|', gt + 1); if (b1 < 0) return null;
  const b2 = s.indexOf('|', b1 + 1); if (b2 < 0) return null;
  const p = s.slice(b1 + 1, b2); const sv = s.slice(b2 + 1);
  return { src: s.slice(0, gt), dst: s.slice(gt + 1, b1), proto: p === '' ? null : Number(p), svc: sv === '' ? null : Number(sv) };
}

/**
 * 대화 행 → 통신 상대(상대 주소 · 노드별). 보낸 · 받은 바이트를 따로 더하고 서비스(프로토콜 · 포트)는 바이트 순 상위 3개.
 * @param {string[]} ips  이 서버의 주소들(소문자)
 * @param {Array<[string,string,number,number]>} rows  [agent, k, bytes, pkts]
 * @returns {{ rows:Array<{agent:string, ip:string, via:string, outBytes:number, inBytes:number, bytes:number, pkts:number, svcs:Array<{proto:number|null, svc:number|null, bytes:number}>}>, total:number, truncated:boolean }}
 *   via = 이 서버 쪽 주소(여러 주소 서버 — 경로를 그 주소로 찾는다 · 바이트가 가장 큰 쪽)
 */
export function partnersOf(ips, rows, { max = PARTNERS_MAX } = {}) {
  const own = new Set((Array.isArray(ips) ? ips : []).map((x) => String(x).toLowerCase()));
  const m = new Map();
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!Array.isArray(r)) continue;
    const [agent, k, bytes0, pkts0] = r;
    const c = parseConvKey(k);
    if (!c) continue;
    const bytes = numOrNull(bytes0) ?? 0; const pkts = numOrNull(pkts0) ?? 0;
    let other; let mine; let dir;
    if (own.has(c.src) && !own.has(c.dst)) { other = c.dst; mine = c.src; dir = 'out'; }
    else if (own.has(c.dst) && !own.has(c.src)) { other = c.src; mine = c.dst; dir = 'in'; }
    else continue;   // 자기 자신끼리 · 이 서버와 무관한 행
    const key = `${agent ?? ''}\u0001${other}`;
    let a = m.get(key);
    if (!a) { a = { agent: String(agent ?? ''), ip: other, outBytes: 0, inBytes: 0, bytes: 0, pkts: 0, svc: new Map(), via: new Map() }; m.set(key, a); }
    if (dir === 'out') a.outBytes += bytes; else a.inBytes += bytes;
    a.bytes += bytes; a.pkts += pkts;
    const sk = `${c.proto ?? ''}|${c.svc ?? ''}`;
    a.svc.set(sk, (a.svc.get(sk) || 0) + bytes);
    a.via.set(mine, (a.via.get(mine) || 0) + bytes);
  }
  const all = [...m.values()].sort((x, y) => y.bytes - x.bytes || (x.ip < y.ip ? -1 : x.ip > y.ip ? 1 : 0));
  const top = (map) => [...map].sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1));
  return {
    rows: all.slice(0, max).map((a) => ({
      agent: a.agent, ip: a.ip, via: top(a.via)[0]?.[0] ?? null, outBytes: a.outBytes, inBytes: a.inBytes, bytes: a.bytes, pkts: a.pkts,
      svcs: top(a.svc).slice(0, 3).map(([sk, b]) => { const [p, s] = sk.split('|'); return { proto: p === '' ? null : Number(p), svc: s === '' ? null : Number(s), bytes: b }; }),
    })),
    total: all.length, truncated: all.length > max,
  };
}

/**
 * 경로 내부 결과(pathCompute internal) → 읽을 포트 목록(중복 없음 · 나온 순서). 채널(Port-Channel)이면 멤버 포트도, **멤버면 채널과 형제 멤버도** 붙인다
 *   (⑭ 는 병렬 링크 · 채널 멤버 중 LLDP 링크 하나만 홉으로 남긴다 — 멤버 이름이 오면 형제 · 채널을 읽지 않아 그쪽 드롭을 놓쳤다 · v3.88 점검 A1).
 *   membersOf 는 '같이 볼 포트' 를 돌려준다(채널 → 멤버 · 멤버 → [채널, 형제 …] — 라우트의 groupOf).
 * @param {{paths:Array<Array<{dev,inPort,outPort}>>, bSide:Array|null, ends:Array<{dev,port}|null>}} internal
 * @param {(dev:string, port:string)=>string[]} membersOf  같이 볼 포트(모르면 [])
 * @returns {{ ports:Array<{dev:string, port:string, lag?:string}>, truncated:boolean }}
 */
export function hopPorts(internal, membersOf = () => [], { max = HOP_PORTS_MAX } = {}) {
  const seen = new Set(); const out = []; let truncated = false;
  const add = (dev, port, lag = null) => {
    if (!dev || !port) return;
    const k = `${dev}\u0000${port}`;
    if (seen.has(k)) return;
    if (out.length >= max) { truncated = true; return; }
    seen.add(k); out.push(lag ? { dev, port, lag } : { dev, port });
    if (!lag) for (const mb of membersOf(dev, port) || []) add(dev, mb, port);
  };
  const e = Array.isArray(internal?.ends) ? internal.ends : [];
  if (e[0]) add(e[0].dev, e[0].port);
  for (const p of Array.isArray(internal?.paths) ? internal.paths : []) for (const h of p || []) { add(h.dev, h.inPort); add(h.dev, h.outPort); }
  for (const h of Array.isArray(internal?.bSide) ? internal.bSide : []) { add(h.dev, h.inPort); add(h.dev, h.outPort); }
  if (e[1]) add(e[1].dev, e[1].port);
  // 끝 위치 후보(같은 MAC 이 보이는 다른 위치 — v3.88 재설계)도 읽는다(경로 포트 다음 · 상한 안에서)
  for (const x of e) for (const a of Array.isArray(x?.alts) ? x.alts : []) add(a.dev, a.port);
  return { ports: out, truncated };
}

/** 둘 다 못 읽었으면 null, 하나라도 읽었으면 읽은 것의 합(부분 합 여부는 partial 로 따로). */
const sum2 = (a, b) => { const x = numOrNull(a); const y = numOrNull(b); return x == null && y == null ? null : (x ?? 0) + (y ?? 0); };

/**
 * 법인 관계 — 'same' · 'other' · 'unknown'(어느 한쪽이든 법인을 모르면 — **모르는 것을 다르다고 단정하지 않는다**).
 *   v3.88 반증 2회차 R2-2b · R5b · 점검 A N1: 법인 미지정 CVP · vCenter(UNASSIGNED_CORP = '')를 '다른 법인' 으로 버려 경로 끝 · 서버를 잘랐다.
 *   경로 끝 좁히기 · 법인 현황 서버 붙이기 · 흐름 노드 법인 판정이 이 하나를 쓴다.
 */
export function corpRel(want, have) {
  const w = String(want ?? ''); const h = String(have ?? '');
  return !w || !h ? 'unknown' : w === h ? 'same' : 'other';
}

/**
 * 후보 좁히기 — 법인이 **알려졌고 다른** 것만 뺀다(모름은 남긴다).
 *   strict=false 면 같음 · 모름 후보가 하나도 없을 때 다른 법인 후보를 버리지 않고 그대로 둔다(onlyOther — 법인 사이 통신의 상대 끝 ·
 *   반증 2회차 R2-2a: KR 서버 → PL DB 대화의 B 끝을 '다른 법인' 으로 잘라 경로를 못 그렸다). strict=true(이 서버 쪽 끝)면 비어도 뺀다 —
 *   이 서버는 법인이 정해져 있어 다른 법인 스위치에 있을 수 없다(같은 사설 주소의 다른 서버 · 법인 지정 어긋남 — 화면이 둘 다 말한다).
 * @param {Array} list  @param {(x)=>'same'|'other'|'unknown'} relOf
 * @returns {{ list:Array, dropped:Array, kept:Array }}  dropped = 뺀 다른 법인 후보 · kept = 다른 법인뿐이라 남긴 후보(strict=false)
 */
export function narrowByCorp(list, relOf, { strict = true } = {}) {
  const arr = Array.isArray(list) ? list : [];
  if (typeof relOf !== 'function') return { list: arr, dropped: [], kept: [] };
  const other = []; const rest = [];
  for (const x of arr) (relOf(x) === 'other' ? other : rest).push(x);
  if (!strict && !rest.length && other.length) return { list: arr, dropped: [], kept: other };
  return { list: rest, dropped: other, kept: [] };
}

/**
 * 경로 끝 후보 좁히기 — **서버 먼저, 위치는 서버 MAC 으로 묶어서**(v3.88 반증 3회차 N1 · 점검 B3-2).
 *   예전에는 위치 행과 서버를 따로 narrowByCorp 해 '경로는 PL VM 의 스위치 포트, 끝 이름 · 앞 구간은 KR VM' 처럼 신원이 섞였고, 뺀 쪽 집계도 한쪽만 셌다.
 *   ① 서버(인벤토리 — vCenter 법인)와 MAC 으로 잇지 못한 위치 행(행의 CVP 법인)을 한 후보 목록으로 보고 같음 · 모름이 하나라도 있는가를 본다.
 *   ② strict=false(상대 끝)이고 그런 후보가 없으면 다른 법인 후보를 모두 남긴다(onlyOther — 법인 사이 통신). 아니면 다른 법인 후보를 뺀다.
 *   ③ 서버 MAC 에 묶인 위치 행은 그 서버(MAC 주인 중 하나라도)가 남을 때만 남는다. 다만 행 자체가 다른 법인이면(반증 4회차 D1 · 점검 A4-2 · B4-5 — 같은 MAC 이
 *      다른 법인 스위치에도 보일 때 그 위치를 끝으로 골랐다) A 끝(strict)은 늘 빼고, B 끝은 **그 MAC 에 같은 법인 · 모름 위치가 없을 때만** 남긴다(옮겨진 서버 →
 *      places.kept 로 밝힌다).
 * @param {{edges:Array<{mac:string,cvpId:string}>, subjects:Array<{macs?:string[],vcenterId:string}>, relRow:Function|null, relSubj:Function|null, strict?:boolean}} a
 * @returns {{ edges:Array, subjects:Array, oc:{places:{kept:Array,dropped:Array}, servers:{kept:Array,dropped:Array}, onlyOther:boolean}|null }}
 *   oc.places.kept = 남긴 위치 중 행 법인이 다른 것 · places.dropped = 뺀 위치 · servers.kept = 남긴 다른 법인 서버 · servers.dropped = 뺀 서버. 거르지 않으면 oc null.
 */
export function narrowEnd({ edges = [], subjects = [], relRow = null, relSubj = null, strict = true, sameCorp = null } = {}) {
  const E = Array.isArray(edges) ? edges : []; const S = Array.isArray(subjects) ? subjects : [];
  if (typeof relRow !== 'function' || typeof relSubj !== 'function') return { edges: E, subjects: S, oc: null };
  const owners = new Map();
  S.forEach((x, i) => { for (const m of Array.isArray(x?.macs) ? x.macs : []) { if (!owners.has(m)) owners.set(m, []); owners.get(m).push(i); } });
  const subjRel = S.map((x) => relSubj(x));
  const rowRel = E.map((r) => relRow(r));
  const linked = E.map((r) => owners.has(r?.mac));
  const near = subjRel.some((r) => r !== 'other') || E.some((r, i) => !linked[i] && rowRel[i] !== 'other');
  const onlyOther = !strict && !near && (subjRel.some((r) => r === 'other') || rowRel.some((r) => r === 'other'));
  const subjKeep = S.map((_, i) => subjRel[i] !== 'other' || onlyOther);
  const nearMacs = new Set(E.filter((r, i) => linked[i] && rowRel[i] !== 'other').map((r) => r.mac));
  // 다른 법인 서버뿐이라 남긴 경우(onlyOther) — 그 서버의 '집' 은 서버 자신의 법인이다(반증 5회차 E2: 이 법인 스위치가 L2 확장 포트로 그 MAC 을 배웠으면 그 포트를 끝으로
  //   골라 서버의 진짜 위치를 '다른 법인 서버 후보' 로 뺐다). sameCorp(행, 서버) = 둘의 법인이 같다(알 때만 true) — 그런 행이 있으면 그 행만 남긴다.
  const keptOwners = (m) => owners.get(m).filter((j) => subjKeep[j]);
  const homeMacs = new Map();
  const homeUnknown = new Set();   // 집 후보가 법인 미지정 CVP 스위치인 MAC(반증 7회차 G6 — 안내가 그 스위치를 '서버 법인 스위치' 로 부르지 않게)
  if (typeof sameCorp === 'function') {
    E.forEach((r, i) => {
      if (!linked[i]) return;
      const ko = keptOwners(r.mac);
      if (!ko.length || ko.some((j) => subjRel[j] !== 'other')) return;
      if (ko.some((j) => sameCorp(r, S[j]) === true)) { if (!homeMacs.has(r.mac)) homeMacs.set(r.mac, new Set()); homeMacs.get(r.mac).add(i); }
    });
    // 집 스위치가 법인 미지정 CVP 면(sameCorp 모름) 그 행을 이 법인 행(L2 확장일 수 있다)보다 먼저 — '모름' 행을 집 후보로(반증 6회차 F5)
    E.forEach((r, i) => {
      if (!linked[i] || homeMacs.has(r.mac) || rowRel[i] !== 'unknown') return;
      const ko = keptOwners(r.mac);
      if (!ko.length || ko.some((j) => subjRel[j] !== 'other')) return;
      const thisCorp = E.some((r2, k) => linked[k] && r2.mac === r.mac && rowRel[k] === 'same');
      if (!thisCorp) return;
      const set = new Set(); E.forEach((r2, k) => { if (linked[k] && r2.mac === r.mac && rowRel[k] === 'unknown') set.add(k); });
      homeMacs.set(r.mac, set); homeUnknown.add(r.mac);
    });
  }
  // why: 'own' = 이 서버(같은 법인 · 모름)의 MAC 위치인데 다른 법인 스위치라 뺐다(A 끝 엄격 · 같은 법인 위치가 따로 있음) · 'ext' = 다른 법인 서버의 집 위치가 있어 뺀
  //   이 법인 스위치 위치(L2 확장) · 그 밖 = 다른 법인 서버(또는 그 서버의 위치)라 뺐다
  const why = E.map(() => null);
  const rowKeep = E.map((r, i) => {
    if (!linked[i]) return rowRel[i] !== 'other' || onlyOther;
    const ko = keptOwners(r.mac);
    if (!ko.length) return false;
    if (ko.some((j) => subjRel[j] !== 'other')) {
      const keep = rowRel[i] !== 'other' || (!strict && !nearMacs.has(r.mac));
      if (!keep) why[i] = 'own';
      return keep;
    }
    const home = homeMacs.get(r.mac);
    if (home && !home.has(i)) { why[i] = 'ext'; return false; }
    return true;
  });
  const oc = {
    places: { kept: E.filter((_, i) => rowKeep[i] && rowRel[i] === 'other'), dropped: E.filter((_, i) => !rowKeep[i]),
      droppedOwn: E.filter((_, i) => !rowKeep[i] && why[i] === 'own'), droppedExt: E.filter((_, i) => !rowKeep[i] && why[i] === 'ext') },
    servers: { kept: S.filter((_, i) => subjKeep[i] && subjRel[i] === 'other'), dropped: S.filter((_, i) => !subjKeep[i]) },
    onlyOther,
    // ext 로 뺀 위치의 집이 법인 미지정 CVP 스위치였다(서버 법인 스위치라고 단정하지 않는다)
    ...(E.some((r, i) => !rowKeep[i] && why[i] === 'ext' && homeUnknown.has(r.mac)) ? { extHomeUnknown: true } : {}),
  };
  return { edges: E.filter((_, i) => rowKeep[i]), subjects: S.filter((_, i) => subjKeep[i]), oc };
}

/**
 * 포트 표 링크 상태(oper)를 '지금' 값으로 믿는 나이 — 설정 주기 × 3(이 노드가 모은 포트) + 엣지 행이면 전량 갱신 주기(바뀌지 않은 장비 레코드는 그 주기마다만 온다).
 *   그보다 오래된 행의 oper 는 모름(반증 4회차 · 점검 A4-3 · B4-3). 주기를 못 읽으면 기본 5분. 경로 끝 고르기(cvpPath)와 포트 판정(netPath)이 함께 쓴다.
 */
export const operFreshMs = (intervalMs, edge) => 3 * (numOrNull(intervalMs) || 300_000) + (edge ? EDGE_FULL_REFRESH_MS : 0);
/** 링크가 내려간 상태(포트 표 oper) — 'up' · 'unknown' · 빈 값이 아닌 글자. 판정 코어 하나(포트 판정 · 경로 끝 고르기). */
export const isDownOperValue = (o) => typeof o === 'string' && o !== '' && o !== 'up' && o !== 'unknown';

/** 창 앞부분이 비었다고 보는 몫 — 가장 이른 표본이 창 시작에서 이만큼(창 길이의 비율) 넘게 늦으면 '기간 일부'. */
export const LATE_START_SHARE = 0.1;
/**
 * 시간 틈 문턱(포트 표본 앞 공백 · 게스트 스캔 꼬리 공백 공용) = max(창 × 10%, 간격 × 1.5).
 *   짧은 창 · 긴 주기(1시간 창 · 10분 주기)에서 정상 포트가 늘 '기간 일부' 가 되지 않게(점검 A5). 창을 모르면 null.
 */
export function gapLimit(span, step) {
  const sp = numOrNull(span);
  if (sp == null || sp <= 0) return null;
  return Math.max(sp * LATE_START_SHARE, (numOrNull(step) ?? 0) * 1.5);
}
/** 포트 판정 네 칸(받음 · 보냄 × 드롭 · 오류). */
const FIELDS = Object.freeze(['inDrop', 'outDrop', 'inErr', 'outErr']);
/**
 * 표본 덮음 하한 — 값을 읽은 칸마다 (표본이 실제로 덮은 시간 ÷ 창) 이 이보다 작으면 '기간 일부'(가운데 · 끝 공백 — 수집 실패 뒤 첫 표본은 증가분이 없어 저장되지
 *   않는다 · 점검 A N5). v3.88 재설계 A: 덮은 시간은 표본 행의 span_ms(직전 표본 → 이 표본)로 잰다 — 예전 '표본 수 × 설정 주기' 는 실제 간격(주기 + 실행 시간) ·
 *   주기 변경 때 빠진 표본이 없어도 정상 포트를 '기간 일부' 로 말했다(점검 A R3-1 재현).
 */
export const COVER_MIN = 0.75;
/** 꼬리 유예 — 마지막 표본 뒤 '지금' 까지가 마지막 표본 간격의 이 배 안이면 다음 표본이 아직 올 때가 아니다(빠짐으로 세지 않는다). */
export const TAIL_GRACE = 1.5;
/**
 * 덮음(순수) — 값을 읽은 칸 중 가장 덜 덮인 칸의 몫. s = portWindowSums 항목(span:true · covMs/estN/newestTs/newestSpan) · win = { since, span }.
 *   span_ms 를 모르는 행(옛 행 · 옛 엣지)은 추정 간격(estStep — 설정 주기와 관측 간격 중앙값 중 큰 값 · 주기는 하한)으로 대신하고 estimated 를 단다.
 *   추정 간격도 모르면 그 칸은 덮음을 모른다(null — 0 이 아니다). 읽은 칸이 없거나 창을 모르면 null.
 * @returns {{cover:number, estimated:boolean}|null}
 */
export function coverOf(s, { since = null, span = null, estStep = null, tailStep = null, tailSlackMs = 0 } = {}) {
  const sn = numOrNull(since); const sp = numOrNull(span);
  if (!s || sn == null || sp == null || sp <= 0) return null;
  // 덮은 시간이 없는 모양(span:false 로 읽은 합 · 옛 호출자)은 전부 옛 행으로 본다 — 칸별 표본 수 대신 드롭 · 오류 표본 수(dropN · errN)
  const legacy = s.covMs == null || typeof s.covMs !== 'object';
  const covMs = legacy ? {} : s.covMs;
  const estN = legacy ? { inDrop: s.dropN, outDrop: s.dropN, inErr: s.errN, outErr: s.errN } : (s.estN || {});
  // estMs = 옛 행 중 더 오래된 저장 행까지의 간격으로 추정한 몫(portWindowSums — 반증 4회차 D6) · estN = 간격도 모르는 옛 행 수(estStep 으로 곱한다)
  const estMs = legacy ? {} : (s.estMs || {});
  const end = sn + sp;
  // 꼬리 유예의 간격 = 호출자가 준 수집 간격(설정 주기 · 관측 중앙값) — 없을 때만 마지막 표본의 간격(반증 4회차 D7: 마지막 간격이 공백 뒤라 길면 멈춘 수집까지 덮었다)
  const newest = numOrNull(s.newestTs); const ns = numOrNull(tailStep) ?? numOrNull(s.newestSpan);
  //   tailSlackMs = 엣지가 보낸 포트의 전송 지연 여유(중앙은 엣지 push 주기만큼 늦게 받는다)
  const effEnd = newest != null && ns != null && newest <= end && end - newest <= ns * TAIL_GRACE + (numOrNull(tailSlackMs) ?? 0) ? newest : end;
  const denom = effEnd - sn;
  if (!(denom > 0)) return null;
  const est = numOrNull(estStep);
  let min = null; let estimated = false;
  for (const k of FIELDS) {
    if (numOrNull(s[k]) == null) continue;   // 기간 내내 못 읽은 칸은 missing 이 말한다
    const ms = numOrNull(covMs[k]) ?? 0; const en = numOrNull(estN[k]) ?? 0; const em = numOrNull(estMs[k]) ?? 0;
    if (en > 0 && !(est > 0)) return null;
    if (en > 0 || em > 0) estimated = true;
    const c = Math.min(1, (ms + em + en * (en > 0 ? est : 0)) / denom);
    if (min == null || c < min) min = c;
  }
  return min == null ? null : { cover: min, estimated };
}
/** 링크가 내려간 상태(포트 표 oper) — 표본은 링크가 올라온 포트만 저장한다(cvp/db.js sampleWorthy). 'unknown' · 빈 값은 모름. */
const isDownOper = (o) => isDownOperValue(o);

/**
 * 포트 기간 합(portWindowSums 항목) → 판정.
 *  · down     — 표본이 없고 포트 표가 링크 내려감이라고 하는 **묶음 멤버**(member — 대역폭이 줄었을 뿐 묶음은 돈다 · 점검 A N3). 경로 판정에서 따로 센다.
 *               묶음 멤버가 아닌 본 포트 · 끝 포트 · 묶음 전체가 내려갔으면 down 이 아니라 unread + linkDown — 그 포트로는 지금 통신하지 않는다는 뜻이라
 *               판정에서 빼면 '경로 위 포트 모두 0'(초록)이 됐다(반증 3회차 N2 · 점검 A R3-2). 링크 상태는 호출자가 창 안의 포트 행일 때만 넘긴다.
 *  · unread   — 표본이 없다(수집 전 · 포트 이름 불일치 · 보관 밖).
 *  · novalue  — 표본은 있는데 드롭 · 오류 값이 한 번도 없다(첫 주기). **칸 하나라도**(받음 드롭 · 보냄 드롭 · 받음 오류 · 보냄 오류) 기간 내내 값이 없고
 *               읽은 칸이 모두 0 이면 그것도 novalue + missing(못 읽은 칸 이름) — '0' 으로 말하면 못 읽은 칸까지 0 이라고 하게 된다
 *               (반증 R2-1 은 드롭 · 오류 단위로만 봐 '보냄 드롭만 못 읽음' 이 0(초록)이 됐다 — 반증 2회차 R2-1. 장비 필드 이름 후보는 방향마다 따로 고른다).
 *  · issue    — 읽은 칸 중 드롭 또는 오류가 늘었다(hasDrop · hasErr). 못 읽은 칸이 있어도 늘었으면 issue(missing 을 같이 싣는다).
 *  · ok       — 네 칸 다 읽었고 0. 일부 표본에만 값이 있으면 partial · 표본 상한이면 truncated · 앞 공백 lateStart · 덮음 부족 sparse(화면이 '기간 일부' 로 밝힌다).
 * 덮음 = coverOf(표본 행의 실제 덮은 시간 — v3.88 재설계 A). 앞 공백(lateStart) 문턱의 간격 · 옛 행 추정 간격 = 관측 간격(중앙값 → 평균)을
 *   [설정 주기, 설정 주기 × 3] 로 묶은 값 — 주기는 하한(실제 간격 = 주기 + 실행 시간 · 점검 A R3-1)이고, 저장된 표본의 간격은 차이 계산 한계(주기 × 3 + 실행 소요)를
 *   넘을 수 없으니 관측 간격이 그보다 크면 표본이 빠진 것이다(3배로 자른다 — 고르게 빠진 옛 표본을 '다 덮음' 으로 읽지 않게). 엣지가 보낸 포트는 주기를 몰라 관측 간격만(타협 — 옛 행만).
 */
export function portState(s, { since = null, span = null, intervalMs = null, oper = null, member = false, tailSlackMs = 0 } = {}) {
  const samples = numOrNull(s?.samples) ?? 0;
  const downNow = isDownOper(oper);
  if (!s || samples <= 0) {
    if (!downNow) return { state: 'unread', samples: 0 };
    return member === true ? { state: 'down', samples: 0, oper: oper.slice(0, 24) } : { state: 'unread', samples: 0, linkDown: true, oper: oper.slice(0, 24) };
  }
  const dropN = numOrNull(s.dropN) ?? 0; const errN = numOrNull(s.errN) ?? 0;
  const inDrop = numOrNull(s.inDrop); const outDrop = numOrNull(s.outDrop); const inErr = numOrNull(s.inErr); const outErr = numOrNull(s.outErr);
  const drop = sum2(inDrop, outDrop); const err = sum2(inErr, outErr);
  const missing = FIELDS.filter((k) => numOrNull(s[k]) == null);
  const oldest = numOrNull(s.oldestTs); const newest = numOrNull(s.newestTs); const sn = numOrNull(since); const sp = numOrNull(span);
  const avg = samples > 1 && oldest != null && newest != null && newest > oldest ? (newest - oldest) / (samples - 1) : null;
  const observed = numOrNull(s.medStep) ?? avg;
  const iv = numOrNull(intervalMs);
  const step = iv != null && iv > 0 ? (observed != null ? Math.min(Math.max(observed, iv), iv * 3) : iv) : observed;
  const lim = gapLimit(sp, step);
  // 앞 공백: 가장 이른 표본이 덮기 시작한 때(oldestStart — span 을 알면 그 표본 시각 − 간격) 기준
  const start = numOrNull(s.oldestStart) ?? oldest;
  const lateStart = start != null && sn != null && lim != null && start - sn > lim;
  // 끝 공백(반증 4회차 · 점검 B4-2): 마지막 표본 뒤가 앞 공백과 같은 문턱을 넘으면 lateEnd(덮음이 75% 를 넘어도 — 24시간 창 꼬리 5시간이 표지 없이 '0' 이었다)
  const slack = numOrNull(tailSlackMs) ?? 0;
  const lateEnd = newest != null && sn != null && sp != null && lim != null && sn + sp - newest > lim + slack;
  const cv = coverOf(s, { since: sn, span: sp, estStep: step, tailStep: step, tailSlackMs: slack });
  const cover = cv ? cv.cover : null;
  const sparse = cover != null && cover < COVER_MIN;
  // 지금 링크가 내려가 있음(호출자가 '지금' 기준으로 신선한 포트 행일 때만 oper 를 준다) — 표본이 있어도 밝힌다(반증 4회차 D4 · 점검 B4-2: 창 끝 13분 전부터 내려간 서버 포트가
  //   앞쪽 표본으로 초록이었다). 묶음 멤버(묶음이 살아 있음)는 대역폭이 줄었을 뿐이라 downNow, 그 밖은 linkDown(경로 판정이 따로 센다)
  const base = { samples, dropN, errN, inDrop, outDrop, inErr, outErr, drop, err, partial: dropN < samples || errN < samples,
    ...(missing.length && missing.length < FIELDS.length ? { missing } : {}),
    ...(s.truncated ? { truncated: true } : {}), ...(lateStart ? { lateStart: true, oldestTs: oldest } : {}), ...(lateEnd ? { lateEnd: true, newestTs: newest } : {}),
    ...(sparse ? { sparse: true, cover: Math.round(cover * 100) / 100 } : {}),
    // 추정 몫이 있으면 덮음 부족이 아니어도 싣는다(반증 5회차 E6 — 0.75 를 넘으면 표지 없이 '0' 이었다 · 화면이 '덮음은 추정' 을 밝힌다)
    ...(cv?.estimated ? { coverEstimated: true } : {}),
    ...(downNow ? (member === true ? { downNow: true, oper: oper.slice(0, 24) } : { linkDown: true, oper: oper.slice(0, 24) }) : {}) };
  if (missing.length === FIELDS.length) return { ...base, state: 'novalue' };
  const hasDrop = (drop ?? 0) > 0; const hasErr = (err ?? 0) > 0;
  if (hasDrop || hasErr) return { ...base, state: 'issue', hasDrop, hasErr };
  if (missing.length) return { ...base, state: 'novalue' };
  return { ...base, state: 'ok' };
}

/**
 * 끝 위치 후보 판정(순수 — v3.88 재설계 · 반증 6회차 F1 · 7회차 G1~G5 재구성). 끝(A · B)마다 **한 번**.
 *   같은 MAC 이 보이는 다른 위치(MLAG 짝 · 옮기기 전 옛 위치 · 같은 MAC 을 쓰는 다른 서버)는 어느 것이 지금 위치인지 판정하지 않고 전부 읽어 센다.
 *   예전(6회차 재설계)은 경로 판정의 state 를 'altwarn' 으로 바꿔 써서 원래 판정(경로 없음 · 기간 일부 · 일부만 확인)을 덮고(G2), 두 끝의 후보를 모든 판정에 얹어
 *   반복했고(G3), 기점이 내려가고 짝이 살아 있으면 판정 문장이 짝을 말하지 않았다(G1). 이제 경로 판정은 그대로 두고 이 요약을 따로 만든다(withAltEnds 가 표지만 단다).
 *  alts = [{ ports: [{ st }], onPath }] — 위치 하나 = 포트 판정 묶음(묶음 채널이면 멤버까지 · 라우트 sidePorts) · onPath = 경로 · 끝 줄에 이미 든 포트(그 판정이 이미 센다 —
 *    세지 않는다 · G5 이중 셈) · pickSt = 그 끝 기점 포트 묶음([{ st }] — 후보와 같은 sidePorts) 또는 판정 하나(지금 내려간 포트가 있고 살아 있는 포트가 없으면 '기점 내려감').
 *  state: 'altwarn' 후보가 지금 내려갔거나 드롭 · 오류가 늘었다 · 'altlive' 기점은 지금 내려갔고 살아 있는 후보가 있다(이중화 한쪽만 내려감 · 옮김 — G1)
 *    · 'ok' 읽은 후보 모두 0 · 'thin' 0 이지만 기간 · 표본 일부 · 'partial' 일부 못 읽음 · 'unread' 하나도 못 읽음 · 'none' 모두 경로 위 포트와 같음.
 * @returns {{end:string, n:number, onPath:number, issue:number, down:number, live:number, unread:number, thin:number, pickDown:boolean, state:string}|null}
 */
export function altSummary(end, alts = [], pickSt = null) {
  const list = Array.isArray(alts) ? alts : [];
  if (!list.length) return null;
  // pickSt = 기점 포트 묶음([{ st }] — 채널 · 멤버) 또는 판정 하나. 기점 내려감 = 지금 내려간 포트가 있고 읽히는(살아 있는) 포트가 없다(반증 8회차 H2 — 후보와 같은 판정)
  const pickSts = (Array.isArray(pickSt) ? pickSt.map((p) => p?.st ?? null) : [pickSt]).filter((s) => s && typeof s === 'object');
  const liveSt = (s) => !s.linkDown && (numOrNull(s.samples) ?? 0) > 0 && (s.state === 'ok' || s.state === 'issue');
  const c = { end: end === 'b' ? 'b' : 'a', n: 0, onPath: 0, issue: 0, down: 0, live: 0, unread: 0, thin: 0, pickDown: pickSts.some((s) => s.linkDown) && !pickSts.some(liveSt) };
  for (const a of list) {
    if (a?.onPath) { c.onPath++; continue; }
    c.n++;
    const sts = (Array.isArray(a?.ports) ? a.ports : []).map((p) => p?.st).filter(Boolean);
    const down = sts.some((s) => s.linkDown);
    const issue = sts.some((s) => s.state === 'issue');
    const read = sts.some((s) => (numOrNull(s.samples) ?? 0) > 0 && (s.state === 'ok' || s.state === 'issue'));
    if (issue) c.issue++;
    if (down) c.down++;
    else if (read) c.live++;
    if (!down && !read) c.unread++;
    if (!issue && !down && sts.some((s) => s.state === 'ok' && (s.partial || s.truncated || s.lateStart || s.lateEnd || s.sparse))) c.thin++;
  }
  c.state = c.issue || c.down ? 'altwarn' : c.pickDown && c.live ? 'altlive' : !c.n ? 'none' : c.unread === c.n ? 'unread' : c.unread ? 'partial' : c.thin ? 'thin' : 'ok';
  return c;
}

/**
 * 경로 판정에 그 판정이 실제로 지나는 끝의 후보 요약을 단다(순수 — 반증 7회차 G2 · G3). state 는 바꾸지 않는다(원래 판정 문장 · 꼬리가 그대로 남는다).
 *   ends = 그 판정의 포트에 기점 포트가 든 끝의 altSummary 들 · altWarn = 그중 하나라도 'altwarn'(화면이 초록을 주황으로 올린다 — 초록으로 두지 않는다 · F1).
 */
/** 판정 하나가 지나는 끝의 후보 요약만 고른다(순수 — 반증 7회차 G3: 두 끝의 후보를 모든 판정에 얹어 B 쪽 구간에도 A 끝 경고가 붙었다).
 *   keys = 그 판정이 센 포트 키(Set) · picks = [A 기점 포트 키, B 기점 포트 키] · ends = { a, b }(altSummary). */
export function altEndsFor(keys, picks = [], ends = {}) {
  const has = (k) => k != null && keys != null && typeof keys.has === 'function' && keys.has(k);
  return ['a', 'b'].filter((w, i) => ends?.[w] && has(picks?.[i])).map((w) => ends[w]);
}

export function withAltEnds(v, ends = []) {
  if (!v) return v;
  const list = (Array.isArray(ends) ? ends : []).filter((s) => s && typeof s === 'object');
  if (!list.length) return v;
  return { ...v, altEnds: list, ...(list.some((s) => s.state === 'altwarn') ? { altWarn: true } : {}) };
}

/**
 * 경로 판정 요약 — 홉마다 붙인 포트 판정(issue · ok · novalue · unread)을 센다. 드롭 · 오류가 늘어난 첫 홉을 '먼저 볼 곳' 으로.
 * @param {Array<{hostname:string, ports:Array<{port:string, side:'in'|'out', st:{state:string, drop:number|null, err:number|null}}>}>} hops
 * @returns {{ state:'issue'|'linkdown'|'ok'|'partial'|'unread', issue:number, ok:number, novalue:number, unread:number, thin:number, first:{hop:number, hostname:string, port:string, drop:number|null, err:number|null}|null, ports:number, down?:number }}
 */
export function pathVerdict(hops = []) {
  const c = { issue: 0, ok: 0, novalue: 0, unread: 0 };
  let first = null; let n = 0; let thin = 0; let down = 0; let linkDown = 0; let linkDownUnread = 0;
  (Array.isArray(hops) ? hops : []).forEach((h, i) => {
    for (const p of Array.isArray(h?.ports) ? h.ports : []) {
      const st = p?.st?.state;
      // 링크가 내려간 포트(채널 멤버)는 판정하지 않고 따로 센다 — '값을 못 읽은 포트' 로 세면 정상 묶음이 '일부만 확인' 이 됐다(점검 A N3)
      if (st === 'down') { down++; continue; }
      if (!Object.hasOwn(c, st)) continue;
      c[st]++; n++;
      if (st === 'ok' && (p.st.partial || p.st.truncated || p.st.lateStart || p.st.lateEnd || p.st.sparse)) thin++;   // 0 이지만 기간 · 표본 일부만 본 포트
      // 지금 링크가 내려간 본 포트 · 끝 포트 · 묶음 전체(표본이 있든 없든 — 반증 4회차 D3 · D4) · sameLink = 내려간 묶음의 멤버(채널 줄이 이미 센 같은 링크 — 반증 9회차 I1)
      //   sameLink 인 못 읽은 멤버도 '못 읽음' 에서 빼도록 linkDownUnread 에는 센다(링크 내려감으로 이미 말했다)
      if (p.st.linkDown) { if (!p.sameLink) linkDown++; if (st === 'unread') linkDownUnread++; }
      if (st === 'issue' && !first) first = { hop: i, hostname: h.hostname, port: p.port, drop: p.st.drop ?? null, err: p.st.err ?? null };
    }
  });
  // linkdown = 드롭 · 오류는 없지만 지금 링크가 내려간 포트가 있다 — '모두 0'(초록) · '일부만 확인' 보다 앞선다(그 포트로는 지금 통신하지 않는다)
  const state = c.issue ? 'issue' : linkDown ? 'linkdown' : n === 0 || c.unread + c.novalue === n ? 'unread' : c.unread || c.novalue ? 'partial' : 'ok';
  return { state, ...c, thin, first, ports: n, ...(down ? { down } : {}), ...(linkDown ? { linkDown } : {}), ...(linkDownUnread ? { linkDownUnread } : {}) };
}

/**
 * vCenter 인벤토리 → MAC(12자리 소문자) → 서버들(VM · ESXi 호스트). 위치 찾기(cvp/locate.js subjectsOf)와 같은 MAC 읽기(VM dev.nics · 호스트 nics).
 * @returns {Map<string, Array<{type:'vm'|'host', id:string, name:string, vcenterId:string, host?:string}>>}
 */
export function macIndexOf(snap = {}) {
  const m = new Map();
  const put = (mac, v) => { if (mac.length !== 12) return; const a = m.get(mac); if (a) { if (!a.some((x) => x.type === v.type && x.id === v.id)) a.push(v); } else m.set(mac, [v]); };
  for (const v of Array.isArray(snap?.vms) ? snap.vms : []) {
    if (!v) continue;
    for (const n of Array.isArray(v.dev?.nics) ? v.dev.nics : []) put(hex12(n?.mac), { type: 'vm', id: String(v.id ?? ''), name: String(v.name || ''), vcenterId: String(v.vcenterId ?? ''), host: String(v.host || '') });
  }
  for (const h of Array.isArray(snap?.hosts) ? snap.hosts : []) {
    if (!h) continue;
    for (const n of Array.isArray(h.nics) ? h.nics : []) put(hex12(n?.mac), { type: 'host', id: String(h.id ?? ''), name: String(h.name || ''), vcenterId: String(h.vcenterId ?? '') });
  }
  return m;
}

/** 한 호스트 판정에서 인벤토리에 없는 MAC 을 봐주는 몫 — 이보다 많으면 한 호스트 포트라고 단정하지 않는다. */
export const SINGLE_HOST_UNKNOWN_MAX = 0.1;
/**
 * MAC 이 많은 포트가 **한 ESXi 호스트의 VM + 그 호스트 NIC** 인가(순수 — v3.88 반증 3회차 N4). LLDP 이웃이 없는 호스트 포트(표준 vSwitch 는 CDP 만 ·
 *   vDS 의 LLDP 는 켜야 한다 — 흔한 정도는 추정)를 '지나는 곳' 으로 불러 VDI 처럼 VM 이 많은 호스트일수록 서버 목록이 사라졌다.
 *   인벤토리가 아는 MAC 이 모두 같은 호스트(VM 의 host · 호스트 자신 — 같은 vCenter)를 가리키고, 모르는 MAC 이 SINGLE_HOST_UNKNOWN_MAX 이하일 때만.
 * @returns {{vcenterId:string, host:string}|null}
 */
export function singleHostOf(macs = [], macIdx = new Map()) {
  const list = Array.isArray(macs) ? macs : [];
  if (!list.length) return null;
  let key = null; let unknown = 0;
  for (const m of list) {
    const ents = macIdx.get(m);
    if (!ents || !ents.length) { unknown++; continue; }
    for (const e of ents) {
      const h = e.type === 'vm' ? e.host : e.type === 'host' ? e.name : '';
      if (!h) return null;
      const k = `${e.vcenterId}\u0000${h}`;
      if (key == null) key = k; else if (key !== k) return null;
    }
  }
  if (key == null || unknown > list.length * SINGLE_HOST_UNKNOWN_MAX) return null;
  const [vcenterId, host] = key.split('\u0000');
  return { vcenterId, host };
}

/**
 * 법인 현황 — 일별 합(errWindow map: `agent␀cvp␀key␀port` → {inErr,outErr,inDrop,outDrop,errDays,days})에서 드롭 · 오류가 늘어난 포트를 고른다.
 *   담당 장비(devInfo 에 있는 키)만 · 드롭 합 → 오류 합 순. 못 읽은 값(null)은 0 으로 세지 않는다 — 둘 다 null 이면 고르지 않는다.
 * @param {Map<string,object>} errMap
 * @param {Map<string,{corpName:string, hostname:string, cvpId:string}>} devInfo  키 `agent␀cvp␀key`
 * @returns {{ rows:Array<{dev:string, port:string, inDrop:number|null, outDrop:number|null, inErr:number|null, outErr:number|null, drop:number|null, err:number|null, days:number}>, total:number, truncated:boolean }}
 */
export function dropPortsOf(errMap, devInfo, { max = FLEET_PORTS_MAX } = {}) {
  const out = [];
  for (const [k, a] of errMap instanceof Map ? errMap : []) {
    const cut = k.lastIndexOf('\u0000'); if (cut < 0) continue;
    const dev = k.slice(0, cut); const port = k.slice(cut + 1);
    if (!devInfo.has(dev)) continue;
    const drop = sum2(a?.inDrop, a?.outDrop); const err = sum2(a?.inErr, a?.outErr);
    if (!((drop ?? 0) > 0 || (err ?? 0) > 0)) continue;
    out.push({ dev, port, inDrop: numOrNull(a?.inDrop), outDrop: numOrNull(a?.outDrop), inErr: numOrNull(a?.inErr), outErr: numOrNull(a?.outErr), drop, err, days: numOrNull(a?.days) ?? 0 });
  }
  out.sort((x, y) => (y.drop ?? 0) - (x.drop ?? 0) || (y.err ?? 0) - (x.err ?? 0) || (x.dev < y.dev ? -1 : x.dev > y.dev ? 1 : x.port < y.port ? -1 : x.port > y.port ? 1 : 0));
  return { rows: out.slice(0, max), total: out.length, truncated: out.length > max };
}

/**
 * 포트 하나에서 배운 MAC → 그 포트를 쓰는 서버(이름 순) + 이름을 모르는 MAC 수. 같은 서버의 NIC 여럿은 한 줄.
 *   rel(server) — 스위치와 그 서버 vCenter 의 법인 관계(corpRel). MAC 색인이 전 법인이라 vCenter 사이 자동 MAC 이 겹치면 다른 법인 VM 이름이 붙었다(반증 R5-4):
 *   'other' 만 빼서 otherMacs 로 따로 센다(이름 모르는 MAC 과 섞지 않는다). 'unknown'(법인 미지정 vCenter)은 붙이고 corpUnknown 으로 표시한다 —
 *   다른 법인이라는 근거가 없다(반증 2회차 R5b: '다른 법인 서버와만 맞은 MAC' 이라고 단정했다).
 * @returns {{ servers:Array<{type:string, id:string, name:string, vcenterId:string, host?:string, corpUnknown?:true}>, serversTotal:number, unknownMacs:number, otherMacs:number, corpUnknown:number, macs:number }}
 */
export function serversOnPort(macs = [], idx = new Map(), { max = FLEET_SERVERS_PER_PORT, rel = null } = {}) {
  const by = new Map(); let unknown = 0; let other = 0;
  const uniq = [...new Set((Array.isArray(macs) ? macs : []).map(hex12).filter((x) => x.length === 12))];
  const relOf = typeof rel === 'function' ? rel : () => 'same';
  for (const mac of uniq) {
    const hit = idx.get(mac);
    if (!hit || !hit.length) { unknown++; continue; }
    const ok = hit.map((x) => [x, relOf(x)]).filter(([, r]) => r !== 'other');
    if (!ok.length) { other++; continue; }
    for (const [s, r] of ok) by.set(`${s.type}\u0000${s.id}`, r === 'unknown' ? { ...s, corpUnknown: true } : s);
  }
  const all = [...by.values()].sort((a, b) => (a.type === b.type ? 0 : a.type === 'host' ? -1 : 1) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { servers: all.slice(0, max), serversTotal: all.length, unknownMacs: unknown, otherMacs: other, corpUnknown: all.filter((x) => x.corpUnknown).length, macs: uniq.length };
}

/**
 * 포트 종류(법인 현황 줄 · 경로 홉 공통): 스위치 사이(LLDP 이웃이 담당 스위치) · 가상화 호스트(이웃이 ESXi) · 가장자리(그 밖 — 서버 · 장비).
 *   채널 멤버면 채널의 종류를 따른다(멤버 → 채널은 호출자가 넘긴다).
 */
export function portKind(dev, port, { uplinks = new Map(), hostPorts = new Map(), lagOf = () => null, norm = (p) => p } = {}) {
  const np = norm(port); const lag = lagOf(dev, port); const nl = lag ? norm(lag) : null;
  const has = (m) => { const s = m.get(dev); return !!(s && (s.has(np) || (nl && s.has(nl)))); };
  if (has(uplinks)) return 'uplink';
  if (has(hostPorts)) return 'host';
  return 'edge';
}

/**
 * 법인별로 묶기(법인 이름 순 · 법인 안은 드롭 순 그대로). 법인 미지정은 맨 뒤.
 *   drop · err 는 **읽은 값의 합**이다 — 값을 못 읽은 포트(null)는 0 으로 더하지 않고 dropUnread · errUnread 로 따로 센다(화면이 부분 합임을 밝힌다).
 *   한 방향(받음 · 보냄)만 못 읽은 포트는 dropHalf · errHalf 로 센다 — 읽은 방향만 더했다(반증 2회차 R2-1 보조: '오류 0' 이 부분 합 표시 없이 나왔다).
 * @returns {Array<{corpName:string, ports:number, drop:number, err:number, dropUnread:number, errUnread:number, dropHalf:number, errHalf:number, rows:Array}>}
 */
export function groupByCorp(rows = []) {
  const m = new Map();
  const half = (a, b) => (numOrNull(a) == null) !== (numOrNull(b) == null);
  for (const r of rows) {
    const c = r.corpName || '';
    if (!m.has(c)) m.set(c, { corpName: c, ports: 0, drop: 0, err: 0, dropUnread: 0, errUnread: 0, dropHalf: 0, errHalf: 0, rows: [] });
    const g = m.get(c);
    const d = numOrNull(r.drop); const e = numOrNull(r.err);
    g.ports++; g.rows.push(r);
    if (d == null) g.dropUnread++; else g.drop += d;
    if (e == null) g.errUnread++; else g.err += e;
    if (half(r.inDrop, r.outDrop)) g.dropHalf++;
    if (half(r.inErr, r.outErr)) g.errHalf++;
  }
  return [...m.values()].sort((a, b) => (a.corpName === '' ? 1 : 0) - (b.corpName === '' ? 1 : 0) || (a.corpName < b.corpName ? -1 : a.corpName > b.corpName ? 1 : 0));
}
