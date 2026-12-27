// ipamHomeCorp.js — IP 관리 '현황' 탭의 시안 ① 복원분(v3.135 — 시안 충실도 점검 2026-12-19 §3 #1 '현황 · 조치 필요 · 법인별').
// 순수 계산만: 조치 필요 목록 · 사용 중 나눔(VM · 물리 · 스캔만) · 스캔 에이전트 요약 · 법인별 표 · 점검 항목 칩.
// 판정은 새로 만들지 않는다 — 대장 행(/tools/ipam rows)의 reconcile · duplicate · reservedExpired/Soon 플래그(서버 ledger),
// 대역 목록(/tools/ipam/subnets)의 kinds · vcIds · occOf, 스캔 일정(/admin/ipam/scan/schedule)의 state, 추천 기능(/tools/ipam/insights)의 값을 읽는다.
// 못 읽은 값은 0 이 아니라 null('—').
import { SUBNET_HOSTS } from './ipamHomeText.js';

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const DAY = 86_400_000;

/** 같은 주소의 행 묶음(대장 순서 그대로). */
function byIp(rows, pred) {
  const m = new Map();
  for (const r of rows || []) {
    if (!pred(r)) continue;
    const a = m.get(r.ip);
    if (a) a.push(r); else m.set(r.ip, [r]);
  }
  return m;
}

/** 한 vCenter 안의 중복 — 같은 주소의 행이 둘 이상인데 vCenter 끼리 다투는 충돌(reconcile 'conflict')은 아닌 것. */
export const isDupSame = (r) => !!r?.duplicate && r?.reconcile !== 'conflict';

/**
 * '지금 확인할 것' 의 주소 단위 수 — 칸 숫자와 조치 필요 목록이 같은 수가 되게 주소로 센다(행으로 세면 충돌 주소 하나가 vCenter 수만큼 2 · 3 으로 셌다).
 * @returns {{conflictIps:number, dupSame:number, reservedIps:number, reservedExpired:number, reservedSoon:number}}
 */
export function addrCounts(rows) {
  const conf = new Set(); const dup = new Set(); const rsv = new Set(); const exp = new Set(); const soon = new Set();
  for (const r of rows || []) {
    if (r.reconcile === 'conflict') conf.add(r.ip);
    if (isDupSame(r)) dup.add(r.ip);
    if (r.reservedExpired) { rsv.add(r.ip); exp.add(r.ip); } else if (r.reservedExpiringSoon) { rsv.add(r.ip); soon.add(r.ip); }
  }
  for (const ip of exp) soon.delete(ip); // 같은 주소의 두 행이 갈리면 만료 쪽으로(한 주소는 한 번)
  return { conflictIps: conf.size, dupSame: dup.size, reservedIps: rsv.size, reservedExpired: exp.size, reservedSoon: soon.size };
}

const vcLabel = (r) => String(r.vcenterName || r.vcenterId || '');
const ownerOf = (r) => String(r.ownerName || r.displayName || r.ip || '');
const kindWord = (rows) => (rows.every((r) => r.ownerType === 'vm') ? 'VM' : rows.every((r) => r.ownerType === 'host') ? '호스트' : '자원');

/** 예약 만료일까지 남은(음수면 지난) 날 수 — 날짜를 못 읽으면 null. */
function daysTo(until, now) {
  const t = Date.parse(String(until || ''));
  if (!Number.isFinite(t)) return null;
  return Math.ceil((t - now) / DAY);
}

/**
 * 조치 필요 목록(시안 ①: 충돌 · 중복 · 예약 만료 · 예약 임박 — 심각한 것부터). 주소 하나에 한 줄.
 * 칸 숫자(addrCounts)와 같은 판정이라 목록 길이 = 충돌 + 중복 + 예약 만료 · 임박(시험이 대조).
 * @returns {Array<{kind:'conflict'|'dup'|'expired'|'soon', ip:string, text:string, when:string, vcIds:string[]}>}
 */
export function actionItems(rows, now = Date.now()) {
  const out = [];
  for (const [ip, rs] of byIp(rows, (r) => r.reconcile === 'conflict')) {
    out.push({ kind: 'conflict', ip, text: rs.map((r) => `${vcLabel(r)} ${ownerOf(r)}`.trim()).join(' · '), when: '', vcIds: [...new Set(rs.map((r) => String(r.vcenterId || '')).filter(Boolean))] });
  }
  for (const [ip, rs] of byIp(rows, isDupSame)) {
    const names = [...new Set(rs.map(ownerOf))];
    const vcs = [...new Set(rs.map(vcLabel).filter(Boolean))];
    out.push({ kind: 'dup', ip, text: `${vcs.join(' · ') || 'vCenter 없음'} 안에서 ${kindWord(rs)} ${rs.length}대 — ${names[0] || ip}${names.length > 1 ? ` 외 ${names.length - 1}` : ''}`, when: '',
      vcIds: [...new Set(rs.map((r) => String(r.vcenterId || '')).filter(Boolean))] });
  }
  const rsv = [];
  for (const [ip, rs] of byIp(rows, (r) => r.reservedExpired || r.reservedExpiringSoon)) {
    const expired = rs.some((r) => r.reservedExpired);
    const r = rs.find((x) => (expired ? x.reservedExpired : x.reservedExpiringSoon)) || rs[0];
    const d = daysTo(r.reservedUntil, now);
    const what = String(r.ipPurpose || r.label || '').trim();
    const text = [what ? `‘${what}’` : '용도 없음', r.requester ? `요청자 ${r.requester}` : ''].filter(Boolean).join(' · ');
    const when = d == null ? '' : expired ? `${Math.max(0, -d)}일 지남` : `${Math.max(0, d)}일 남음`;
    rsv.push({ kind: expired ? 'expired' : 'soon', ip, text, when, d, vcIds: [...new Set(rs.map((x) => String(x.vcenterId || '')).filter(Boolean))] });
  }
  // 만료는 오래 지난 것부터, 임박은 가까운 것부터(날짜를 못 읽은 줄은 뒤로)
  const dv = (x, inf) => (x.d == null ? inf : x.d);
  rsv.sort((a, b) => (a.kind === b.kind ? (dv(a, Infinity) - dv(b, Infinity)) : a.kind === 'expired' ? -1 : 1));
  for (const x of rsv) { const { d, ...rest } = x; out.push(rest); }
  return out;
}
export const ACTION_KIND = Object.freeze({
  conflict: { label: '충돌', tone: 'red' }, dup: { label: '중복', tone: 'red' }, expired: { label: '예약 만료', tone: 'amber' }, soon: { label: '예약 임박', tone: 'amber' },
});

/**
 * 사용 중 나눔(시안 ① 'VM 6,912 · 물리 658 · 스캔만 477') — 대역 목록의 kinds 합(서버 subnetsFromRows — 첫 행의 소유 종류 · 해제 이력 제외).
 * kinds 가 없는 옛 응답이면 null(지어내지 않는다).
 */
export function usageKinds(subnets) {
  if (!Array.isArray(subnets) || !subnets.length || subnets.some((s) => !s?.kinds)) return null;
  const k = { vm: 0, bm: 0, scan: 0, man: 0 };
  for (const s of subnets) for (const x of Object.keys(k)) k[x] += Math.max(0, num(s.kinds[x]) ?? 0);
  return k;
}

/** 스캔 일정 요약 — 정상 수 · 전체 · 늦음 목록 · 꺼짐 수. 일정을 못 받았으면(관리자 아님 · 실패) null. */
export function schedSummary(sched) {
  const rows = Array.isArray(sched?.rows) ? sched.rows : null;
  if (!rows) return null;
  const late = rows.filter((r) => r.state === 'late');
  return { ok: rows.filter((r) => r.state === 'ok').length, total: rows.length, late: late.map((r) => r.agent), off: rows.filter((r) => r.state === 'off').length, none: rows.filter((r) => r.state === 'none').length };
}
/** 에이전트 이름 표시 — 이 포탈 자신은 '이 포탈에서 직접'. */
export const agentLabel = (a) => (a === '__local__' ? '이 포탈에서 직접' : String(a || ''));

const STATE_RANK = { late: 4, none: 3, ok: 2, off: 1 };
export const CORP_SCAN = Object.freeze({ ok: { label: '정상', tone: 'green' }, late: { label: '보고 늦음', tone: 'amber' }, none: { label: '기록 없음', tone: 'gray' }, off: { label: '꺼짐', tone: 'gray' } });

/**
 * 법인별 표(시안 ①: 법인 · vCenter N · 사용 중 주소 · 대역 · 사용률 · 조치 필요 · 스캔 에이전트 · 마지막 스캔 보고).
 * 행의 법인: vCenter 행은 법인 묶음(corps — vcenterIds), 스캔 행은 스캔 귀속(datacenterId — 대소문자 무시), 그 밖은 '법인 미지정'(정기 보고 reportModel 의 corpOfRow 와 같은 규칙).
 * ⚠ 반증 D3: 대역 · 사용률은 **그 법인의 주소**로만 센다 — 대역마다 점유 = 그 법인 주소 수 + 그 /24 의 예약 · DHCP(정기 보고 메일의 대역 사용률과 같은 정의).
 *   예전 판은 vcIds 가 겹치는 /24 의 전체 점유를 썼다 — 다른 법인이 250개 쓰는 /24 에 주소 하나만 있는 법인이 98.8% 로 보였다.
 * ⚠ 반증 D2: 범위(vCenter 하나)를 고르면 그 vCenter 가 든 법인만 — 대장 · 대역 목록이 범위로 걸러 오므로 다른 법인을 0 으로 그리면 '못 읽음' 이 0 이 된다.
 * @param {{corps:Array<{id,name,vcenterIds:string[]}>, unassigned?:string[], agents?:Array<{name,datacenterId}>}|null} corpInfo /tools/ipam/corps
 * @param {object[]} rows 대장 행 · @param {object[]|null} subnets 대역 목록(예약 · DHCP — 못 받았으면 사용률 null) · @param {object[]} items actionItems ·
 * @param {object|null} sched 스캔 일정 · @param {string} [scope] 범위 vCenter
 * @returns {Array|null} 법인 목록을 못 받았으면 null
 */
export function corpRows(corpInfo, rows, subnets, items, sched, scope = '') {
  if (!corpInfo || !Array.isArray(corpInfo.corps)) return null;
  const lc = (v) => String(v ?? '').toLowerCase();
  const list = corpInfo.corps.map((c) => ({ id: String(c.id), name: c.name, vcenterIds: (c.vcenterIds || []).map(String) }));
  const vcCorp = new Map();
  for (const c of list) for (const id of c.vcenterIds) vcCorp.set(id, c.id);
  const byLc = new Map(list.map((c) => [lc(c.id), c.id]));
  // 재반증 R3: 정기 보고(reportModel corpOfRow)와 같은 규칙 — VM · 호스트 행만 vCenter 의 법인, 그 밖(스캔 · 수동)은 datacenterId(없으면 미지정)
  const corpOf = (r) => ((r.ownerType === 'vm' || r.ownerType === 'host') ? (vcCorp.get(String(r.vcenterId || '')) ?? '') : (byLc.get(lc(r.datacenterId)) ?? ''));
  const pol = new Map((Array.isArray(subnets) ? subnets : []).map((s) => [s.base, Math.max(0, num(s.rsv) ?? 0) + Math.max(0, num(s.dhcp) ?? 0)]));
  const acc = new Map(); // corp id → { ips:Set, bases: Map(base → Set) }
  const ipCorps = new Map();
  for (const r of rows || []) {
    const id = corpOf(r);
    const set = ipCorps.get(r.ip); if (set) set.add(id); else ipCorps.set(r.ip, new Set([id]));
    if (r.released) continue;
    let a = acc.get(id); if (!a) { a = { ips: new Set(), bases: new Map() }; acc.set(id, a); }
    a.ips.add(r.ip);
    const p = String(r.ip || '').split('.');
    if (p.length === 4) { const b = `${p[0]}.${p[1]}.${p[2]}`; const bs = a.bases.get(b); if (bs) bs.add(r.ip); else a.bases.set(b, new Set([r.ip])); }
  }
  const out = [...list];
  const unassigned = (corpInfo.unassigned || []).map(String);
  if (unassigned.length || acc.has('')) out.push({ id: '', name: '법인 미지정', vcenterIds: unassigned });
  const schedOf = new Map((sched?.rows || []).map((r) => [lc(r.agent), r]));
  const subnetsOk = Array.isArray(subnets);
  return out.filter((c) => !scope || c.vcenterIds.includes(String(scope))).map((c) => {
    const a = acc.get(c.id) || { ips: new Set(), bases: new Map() };
    let occ = 0;
    for (const [b, set] of a.bases) occ += Math.min(SUBNET_HOSTS, set.size + (pol.get(b) || 0));
    const nets = a.bases.size;
    const act = (items || []).filter((x) => ipCorps.get(x.ip)?.has(c.id)).length;
    const agents = Array.isArray(corpInfo.agents) ? corpInfo.agents.filter((g) => c.id && lc(g.datacenterId) === lc(c.id)).map((g) => g.name) : null;
    let scan = null;
    if (agents && sched?.rows) {
      const ss = agents.map((g) => schedOf.get(lc(g))).filter(Boolean);
      if (ss.length) {
        const worst = ss.reduce((w, r) => ((STATE_RANK[r.state] || 0) > (STATE_RANK[w.state] || 0) ? r : w), ss[0]);
        const at = ss.map((r) => num(r.lastDoneAt)).filter((v) => v != null);
        scan = { state: worst.state, at: at.length ? Math.max(...at) : null };
      }
    }
    return {
      id: c.id, name: c.name, vcN: c.vcenterIds.length, ips: a.ips.size, nets,
      pct: subnetsOk && nets ? (occ / (nets * SUBNET_HOSTS)) * 100 : null, act, agents, scan, vcenterIds: c.vcenterIds,
      bases: [...a.bases.keys()], // 행을 누르면 대역 목록을 이 대역들로 거른다(대역 칸 숫자 = 거른 목록 수 — 스캔만 있는 /24 포함)
    };
  }).sort((x, y) => (x.id === '' ? 1 : y.id === '' ? -1 : (y.ips - x.ips) || String(x.name).localeCompare(String(y.name))));
}

/** 에이전트 칸 글자 — 'edge-kr1 외 1'. */
export function agentsText(agents) {
  if (!Array.isArray(agents)) return null;
  if (!agents.length) return '—';
  return `${agentLabel(agents[0])}${agents.length > 1 ? ` 외 ${agents.length - 1}` : ''}`;
}

/**
 * 점검 항목 칩(시안 ① 9개 — 순서 그대로). 값은 추천 기능(insights)의 같은 이름 항목 · recon · 대역 목록 · 호스트명 대조 요약에서.
 * go: {page} 그 화면으로 · {recon} IP 주소 탭 필터 · {chip} 대역 탭 칩. 못 읽은 값은 n=null.
 */
export function homeChips({ insights = null, recon = null, util = null, names = null } = {}) {
  const f = new Map((insights?.features || []).map((x) => [x.key, x]));
  // 추천 기능 항목의 값 글자('12개' · '3건')의 앞 숫자 — 항목이 없거나 숫자로 시작하지 않으면 null
  const insN = (key) => { const x = f.get(key); if (!x) return null; const m = String(x.value ?? '').match(/^(\d[\d,]{0,12})/); return m ? Number(m[1].replace(/,/g, '')) : null; };
  return [
    { k: 'full', label: '가득 찬 대역', n: util ? util.over80 : null, go: { page: 'sheet', chip: 'hi' } },
    { k: 'rogue', label: '미등록 주소', n: insN('rogue'), go: { page: 'insights' } },
    { k: 'reclaim', label: '회수 가능', n: insN('reclaim'), go: { page: 'insights' } },
    { k: 'stale', label: '오래된 주소', n: insN('stale'), go: { page: 'insights' } },
    { k: 'risky', label: '위험 포트 노출', n: insN('risky-ports'), go: { page: 'insights' } },
    { k: 'noname', label: '호스트명 없음(스캔 IP)', n: recon ? num(recon.noname) : null, go: { recon: 'noname' } },
    { k: 'vnic', label: '미등록 가상 NIC', n: recon ? num(recon.vnic) : null, go: { recon: 'vnic' } },
    { k: 'names', label: '이름 대조 — 서로 다름', n: names ? num(names.diff) : null, go: { page: 'names' } },
    { k: 'newip', label: '신규 주소(7일)', n: insN('new-ip'), go: { page: 'insights' } },
  ];
}
