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
/** 표본 덮음 하한 — (표본 수 × 간격) ÷ 창 이 이보다 작으면 '기간 일부'(가운데 · 끝 공백 — 수집 실패 뒤 첫 표본은 증가분이 없어 저장되지 않는다 · 점검 A N5). */
export const COVER_MIN = 0.75;
const FIELDS = Object.freeze(['inDrop', 'outDrop', 'inErr', 'outErr']);
/** 링크가 내려간 상태(포트 표 oper) — 표본은 링크가 올라온 포트만 저장한다(cvp/db.js sampleWorthy). 'unknown' · 빈 값은 모름. */
const isDownOper = (o) => typeof o === 'string' && o !== '' && o !== 'up' && o !== 'unknown';

/**
 * 포트 기간 합(portWindowSums 항목) → 판정.
 *  · down     — 표본이 없고 포트 표가 링크 내려감이라고 한다(채널 멤버 링크 다운 — '못 읽음' 과 가른다 · 점검 A N3). 경로 판정에서 따로 센다.
 *  · unread   — 표본이 없다(수집 전 · 포트 이름 불일치 · 보관 밖).
 *  · novalue  — 표본은 있는데 드롭 · 오류 값이 한 번도 없다(첫 주기). **칸 하나라도**(받음 드롭 · 보냄 드롭 · 받음 오류 · 보냄 오류) 기간 내내 값이 없고
 *               읽은 칸이 모두 0 이면 그것도 novalue + missing(못 읽은 칸 이름) — '0' 으로 말하면 못 읽은 칸까지 0 이라고 하게 된다
 *               (반증 R2-1 은 드롭 · 오류 단위로만 봐 '보냄 드롭만 못 읽음' 이 0(초록)이 됐다 — 반증 2회차 R2-1. 장비 필드 이름 후보는 방향마다 따로 고른다).
 *  · issue    — 읽은 칸 중 드롭 또는 오류가 늘었다(hasDrop · hasErr). 못 읽은 칸이 있어도 늘었으면 issue(missing 을 같이 싣는다).
 *  · ok       — 네 칸 다 읽었고 0. 일부 표본에만 값이 있으면 partial · 표본 상한이면 truncated · 앞 공백 lateStart · 덮음 부족 sparse(화면이 '기간 일부' 로 밝힌다).
 * 간격 = 호출자가 준 수집 주기(intervalMs — 이 노드가 모은 포트) → 없으면 읽은 표본 간격의 중앙값(medStep — 엣지가 보낸 포트는 그 엣지 주기를 모른다) →
 *   없으면 평균. 평균만 쓰면 띄엄띄엄 저장된 포트에서 간격이 커져 앞 공백 · 덮음 부족을 놓쳤다(점검 A N5).
 */
export function portState(s, { since = null, span = null, intervalMs = null, oper = null } = {}) {
  const samples = numOrNull(s?.samples) ?? 0;
  if (!s || samples <= 0) return isDownOper(oper) ? { state: 'down', samples: 0, oper: oper.slice(0, 24) } : { state: 'unread', samples: 0 };
  const dropN = numOrNull(s.dropN) ?? 0; const errN = numOrNull(s.errN) ?? 0;
  const inDrop = numOrNull(s.inDrop); const outDrop = numOrNull(s.outDrop); const inErr = numOrNull(s.inErr); const outErr = numOrNull(s.outErr);
  const drop = sum2(inDrop, outDrop); const err = sum2(inErr, outErr);
  const missing = FIELDS.filter((k) => numOrNull(s[k]) == null);
  const oldest = numOrNull(s.oldestTs); const newest = numOrNull(s.newestTs); const sn = numOrNull(since); const sp = numOrNull(span);
  const avg = samples > 1 && oldest != null && newest != null && newest > oldest ? (newest - oldest) / (samples - 1) : null;
  const step = numOrNull(intervalMs) ?? numOrNull(s.medStep) ?? avg;
  const lim = gapLimit(sp, step);
  const lateStart = oldest != null && sn != null && lim != null && oldest - sn > lim;
  const cover = step != null && step > 0 && sp != null && sp > 0 ? Math.min(1, (samples * step) / sp) : null;
  const sparse = cover != null && cover < COVER_MIN;
  const base = { samples, dropN, errN, inDrop, outDrop, inErr, outErr, drop, err, partial: dropN < samples || errN < samples,
    ...(missing.length && missing.length < FIELDS.length ? { missing } : {}),
    ...(s.truncated ? { truncated: true } : {}), ...(lateStart ? { lateStart: true, oldestTs: oldest } : {}),
    ...(sparse ? { sparse: true, cover: Math.round(cover * 100) / 100 } : {}) };
  if (missing.length === FIELDS.length) return { ...base, state: 'novalue' };
  const hasDrop = (drop ?? 0) > 0; const hasErr = (err ?? 0) > 0;
  if (hasDrop || hasErr) return { ...base, state: 'issue', hasDrop, hasErr };
  if (missing.length) return { ...base, state: 'novalue' };
  return { ...base, state: 'ok' };
}

/**
 * 경로 판정 요약 — 홉마다 붙인 포트 판정(issue · ok · novalue · unread)을 센다. 드롭 · 오류가 늘어난 첫 홉을 '먼저 볼 곳' 으로.
 * @param {Array<{hostname:string, ports:Array<{port:string, side:'in'|'out', st:{state:string, drop:number|null, err:number|null}}>}>} hops
 * @returns {{ state:'issue'|'ok'|'partial'|'unread', issue:number, ok:number, novalue:number, unread:number, thin:number, first:{hop:number, hostname:string, port:string, drop:number|null, err:number|null}|null, ports:number, down?:number }}
 */
export function pathVerdict(hops = []) {
  const c = { issue: 0, ok: 0, novalue: 0, unread: 0 };
  let first = null; let n = 0; let thin = 0; let down = 0;
  (Array.isArray(hops) ? hops : []).forEach((h, i) => {
    for (const p of Array.isArray(h?.ports) ? h.ports : []) {
      const st = p?.st?.state;
      // 링크가 내려간 포트(채널 멤버)는 판정하지 않고 따로 센다 — '값을 못 읽은 포트' 로 세면 정상 묶음이 '일부만 확인' 이 됐다(점검 A N3)
      if (st === 'down') { down++; continue; }
      if (!Object.hasOwn(c, st)) continue;
      c[st]++; n++;
      if (st === 'ok' && (p.st.partial || p.st.truncated || p.st.lateStart || p.st.sparse)) thin++;   // 0 이지만 기간 · 표본 일부만 본 포트
      if (st === 'issue' && !first) first = { hop: i, hostname: h.hostname, port: p.port, drop: p.st.drop ?? null, err: p.st.err ?? null };
    }
  });
  const state = c.issue ? 'issue' : n === 0 || c.unread + c.novalue === n ? 'unread' : c.unread || c.novalue ? 'partial' : 'ok';
  return { state, ...c, thin, first, ports: n, ...(down ? { down } : {}) };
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
