// ipamHomeText.js — IP 관리 '현황' 탭과 대역 주소 맵의 순수 계산(v3.4.0 재설계 묶음 가 · 설계 docs/design/ipam-redesign §3.1).
// 판정은 새로 만들지 않는다 — 대장 행(/tools/ipam rows)과 IpamCore 의 recon 집계 · /tools/ipam/subnets 의 used 를 읽어 모양만 바꾼다.
// 못 읽은 값(목록을 못 받음)은 0 이 아니라 null 이고 화면은 '—' 를 쓴다.

/** /24 한 대역의 주소 수(.1 ~ .254). 서브넷 목록의 used 는 대장에 있는 주소 수다(subnetsFromRows — .1~.255 끝 조각). */
export const SUBNET_HOSTS = 254;

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** 대역 하나의 점유 수 — 대장 주소(used) + 대역 정책의 예약 · DHCP(rsv · dhcp — v3.5.0 서버 policyCellCounts). 254 를 넘지 않는다. */
export function occOf(s) {
  // v3.113(반증 2): 해제(이력) 행(rel — 서버 subnetsFromRows)은 대장 행이지만 지금 쓰는 주소가 아니다 — 점유에서 뺀다(대역 머리 · 맵과 같은 수).
  const used = Math.max(0, (num(s?.used) ?? 0) - Math.max(0, num(s?.rel) ?? 0));
  return Math.min(SUBNET_HOSTS, used + Math.max(0, num(s?.rsv) ?? 0) + Math.max(0, num(s?.dhcp) ?? 0));
}

/**
 * 주소 공간 사용률 — (대장 주소 + 예약 + DHCP) / (대역 수 × 254). v3.5.0(재설계 묶음 나 — 설계 §5-0 '예약 · DHCP 포함'):
 * 예약 · DHCP 는 대장에 없는 주소 가운데 대역 정책이 잡은 것만 센다(서버가 대장 주소를 빼고 센다 — 겹쳐 세지 않는다).
 * @param {Array<{used:number,rsv?:number,dhcp?:number}>|null} subnets 못 읽었으면 null
 */
export function utilSummary(subnets) {
  if (!Array.isArray(subnets)) return null;
  let used = 0; let rsv = 0; let dhcp = 0; let over80 = 0;
  for (const s of subnets) {
    const u = Math.max(0, Math.min(SUBNET_HOSTS, (num(s?.used) ?? 0) - Math.max(0, num(s?.rel) ?? 0))); // v3.113: 해제(이력)는 빼고
    used += u;
    rsv += Math.max(0, num(s?.rsv) ?? 0);
    dhcp += Math.max(0, num(s?.dhcp) ?? 0);
    if (occOf(s) / SUBNET_HOSTS >= 0.8) over80 += 1;
  }
  const cap = subnets.length * SUBNET_HOSTS;
  const occ = Math.min(cap, used + rsv + dhcp);
  return { nets: subnets.length, used, rsv, dhcp, occ, cap, free: Math.max(0, cap - occ), pct: cap ? (occ / cap) * 100 : null, over80 };
}

/** 사용률(%) → 지도 칸 단계 0~4(20% 간격 · 80% 이상이 4). 못 읽음은 null. */
export function heatBin(pct) {
  const p = num(pct);
  if (p == null) return null;
  if (p >= 80) return 4;
  if (p >= 60) return 3;
  if (p >= 40) return 2;
  if (p >= 20) return 1;
  return 0;
}
export const HEAT_LABELS = Object.freeze(['20% 미만', '20 – 40%', '40 – 60%', '60 – 80%', '80% 이상']);

/** 막대 색 단계 — 80% 이상 주의 · 90% 이상 심각(현황 · 대역 목록 공용). */
export function meterTone(pct) {
  const p = num(pct);
  if (p == null) return 'none';
  return p >= 90 ? 'crit' : p >= 80 ? 'warn' : 'ok';
}

/** 사용률 높은 대역 — 점유(대장 + 예약 + DHCP) 내림차순(같으면 대역 순) 상위 n개. 대역 용도가 있으면 함께. */
export function topSubnets(subnets, n = 10) {
  if (!Array.isArray(subnets)) return [];
  return subnets
    .map((s, i) => {
      const occ = occOf(s);
      return { base: s.base, subnet: s.subnet, purpose: s.purpose || '', used: occ, free: SUBNET_HOSTS - occ, pct: (occ / SUBNET_HOSTS) * 100, i };
    })
    .sort((a, b) => (b.used - a.used) || (a.i - b.i))
    .slice(0, Math.max(0, n))
    .map(({ i, ...rest }) => rest);
}

/** 퍼센트 글자 — 0.1 단위(100 은 100). 못 읽음은 '—'. */
export function pctText(pct) {
  const p = num(pct);
  if (p == null) return '—';
  return `${p >= 99.95 ? 100 : Math.round(p * 10) / 10}%`;
}

/**
 * '지금 확인할 것' 칸 — 대장 목록의 필터와 1:1(누르면 그 필터로 IP 주소 탭을 연다).
 * recon 은 IpamCore 의 집계(useMemo), data 는 /tools/ipam 응답. 못 받았으면 n 은 null.
 * @returns {Array<{k:string,label:string,n:number|null,sev:'crit'|'warn'|'info',sub:string,go:{recon?:string,row?:string}}>}
 */
export function checkCards(data, recon, sched = null, schedNote = '') {
  const has = !!(data && recon);
  const n = (v) => (has ? (num(v) ?? 0) : null);
  // v3.135(시안 ① — 칸 6개를 한 줄 · 여섯째 칸은 '스캔 보고 늦음'): 충돌 · 중복 · 예약은 **주소** 수(ipamHomeCorp.addrCounts — 조치 필요 목록과 같은 수).
  //   예전에는 충돌을 행(vCenter 마다 한 행 — 주소 하나가 2 · 3)으로, 중복을 충돌 주소까지 포함한 주소 수로 세어 '한 vCenter 안에서 겹침' 이라는 설명과 달랐다.
  //   '복수IP' 칸은 시안에 없다(IP 주소 탭 분류 고르기에 그대로 있다).
  const late = sched ? sched.late.length : null;
  return [
    { k: 'conflict', label: '충돌', n: n(recon?.conflictIps), sev: 'crit', sub: '다른 vCenter 와 같은 주소', go: { recon: 'conflict' } },
    { k: 'duplicate', label: '중복', n: n(recon?.dupSame), sev: 'crit', sub: '한 vCenter 안에서 겹침', go: { recon: 'dupsame' } },
    { k: 'macalert', label: '충돌 의심 · MAC 변경', n: n(recon?.macAlert), sev: 'crit', sub: 'VM 주소에 다른 MAC 이 응답', go: { recon: 'macalert' } },
    { k: 'reserved', label: '예약 만료 · 임박', n: n(recon?.reservedIps), sev: 'warn', sub: has ? `만료 ${(num(recon?.reservedExpired) ?? 0).toLocaleString()} · 임박 ${(num(recon?.reservedSoon) ?? 0).toLocaleString()}` : '정리할 예약', go: { recon: 'reserved' } },
    { k: 'dnsbad', label: 'DNS 불일치', n: n(recon?.dnsBad), sev: 'warn', sub: has && recon?.dns ? `다른 IP ${(num(recon.dns.other) ?? 0).toLocaleString()} · 정방향 없음 ${(num(recon.dns.none) ?? 0).toLocaleString()}` : '역DNS 이름이 이 IP 를 가리키지 않음', go: { recon: 'dnsbad' } },
    { k: 'scanlate', label: '스캔 보고 늦음', n: late, sev: 'warn',
      sub: sched ? [late ? sched.late.slice(0, 1).map((a) => (a === '__local__' ? '이 포탈' : a)).join('') + (late > 1 ? ` 외 ${late - 1}` : '') : '', sched.off ? `꺼짐 ${sched.off}곳은 따로` : ''].filter(Boolean).join(' · ') || '주기의 2배 넘게 완료 보고가 없는 에이전트'
        : schedNote === 'err' ? '스캔 일정을 읽지 못했습니다(늦은 곳이 없다는 뜻이 아닙니다)' : schedNote === 'denied' ? '스캔 일정은 관리자 · 전체 범위 계정만 봅니다' : '스캔 일정을 읽는 중…', go: { page: 'schedule' } },
  ];
}

/** 칸의 배지 — 0 이면 '없음'(정상), 못 읽음은 null(배지 없음). */
export function checkBadge(card) {
  if (card?.n == null) return null;
  if (card.n === 0) return { label: '없음', tone: 'green' };
  if (card.sev === 'crit') return { label: '심각', tone: 'red' };
  if (card.sev === 'warn') return { label: '주의', tone: 'amber' };
  return { label: '정보', tone: 'blue' };
}

/**
 * 대역 주소 맵의 칸 종류 — 서브넷 대장 행(sheet.rows) 하나. 표의 행 색(ROWBG)과 같은 뜻으로 묶는다.
 *  nw 네트워크 주소 · bad 문제(중복) · vm VM · bm 물리 서버(ESXi 호스트 관리 IP) · man 수동 등록 · scan 스캔으로만 확인 ·
 *  rsv 예약(관리상태 · 정책) · dhcp · rel 해제(이력) · free 빈 주소
 * v3.113(시안 충실도 점검 — 시안 ② 의 'VM · 물리 서버' 색 구분): 예전에는 사용 중을 한 색(used)으로만 칠했다. 사용 중은 소유 종류(ownerType)로 나눈다.
 */
export function mapCellKind(r) {
  const st = r?.status || 'empty';
  if (st === 'network') return 'nw';
  if (st === 'empty' && Number(r?.last) === 255) return 'nw'; // v3.113(반증 2): 비어 있는 .255 는 /24 브로드캐스트 — 빈 주소 · 예약 대상이 아니다(쓰는 .255 는 그 상태로 칠한다)
  if (st === 'duplicate') return 'bad';
  // v3.113: 수동 등록 행(override 만 있는 주소)의 관리상태가 예약 · DHCP 면 그 색 — '.N 예약하기' 로 저장한 주소가 '수동 등록' 이 아니라 '예약' 으로 보인다.
  if (r?.ownerType === 'manual' && (st === 'used' || st === 'multihomed')) {
    if (r?.mgmtStatus === 'dhcp') return 'dhcp';
    if (r?.mgmtStatus === 'reserved' || r?.mgmtStatus === 'deprecated') return 'rsv';
    return 'man';
  }
  if (st === 'used' || st === 'multihomed') return r?.ownerType === 'host' ? 'bm' : 'vm';
  if (st === 'scanned') return 'scan';
  if (r?.mgmtStatus === 'dhcp') return 'dhcp';
  if (r?.mgmtStatus === 'reserved' || r?.mgmtStatus === 'deprecated') return 'rsv';
  if (st === 'released') return 'rel';
  return 'free';
}
/** 범례 순서 = 시안 ②(VM · 물리 서버 · 스캔으로만 확인 · 예약 · DHCP · 문제 · 빈 주소). 수동 등록 · 해제(이력)는 시안에 없는 칸이라 있을 때만 보인다(optional). */
export const MAP_KINDS = Object.freeze([
  ['vm', 'VM'], ['bm', '물리 서버'], ['man', '수동 등록', true], ['scan', '스캔으로만 확인'], ['rsv', '예약'], ['dhcp', 'DHCP'], ['bad', '문제(중복)'], ['rel', '해제(이력)', true], ['free', '빈 주소'],
]);
/** 사용 중으로 세는 칸(대역 머리 '사용 중') — 시안의 used = vm + bm + scan + bad 에 수동 등록을 더한다. */
export const OCC_KINDS = Object.freeze(['vm', 'bm', 'man', 'scan', 'bad']);
export function kindLabel(kind) {
  if (kind === 'nw') return '네트워크 · 브로드캐스트 주소';
  return (MAP_KINDS.find(([k]) => k === kind) || ['', kind])[1];
}

/** 맵 칸 개수 집계(범례 숫자) + 대역 머리 숫자(used = 사용 중으로 세는 칸 합). */
export function mapCounts(rows) {
  const c = Object.fromEntries(MAP_KINDS.map(([k]) => [k, 0]));
  c.nw = 0;
  for (const r of rows || []) c[mapCellKind(r)] += 1;
  c.used = OCC_KINDS.reduce((a, k) => a + c[k], 0);
  return c;
}

/** 빈 주소 끝 조각 목록(시안 ② '빈 주소 N개' 줄) — 칸 종류 free 만(해제 이력 · 예약 · DHCP 는 빼고). */
export function freeLasts(rows) {
  return (rows || []).filter((r) => mapCellKind(r) === 'free').map((r) => r.last);
}

/** '예약하기' 대상 — 고른 주소가 빈 주소면 그것, 아니면 첫 빈 주소. 없으면 null. */
export function reserveTarget(rows, selIp) {
  const list = (rows || []).filter((r) => mapCellKind(r) === 'free');
  return list.find((r) => r.ip === selIp) || list[0] || null;
}

/** 대장 미리 보기(시안 ② 아래 표) — 고른 주소 앞뒤 span 행(네트워크 주소 제외). 고른 것이 없으면 처음 사용 중인 주소 둘레. */
export function previewRows(rows, selIp, span = 2) {
  const list = (rows || []).filter((r) => r.status !== 'network');
  if (!list.length) return [];
  let i = list.findIndex((r) => r.ip === selIp);
  if (i < 0) i = Math.max(0, list.findIndex((r) => OCC_KINDS.includes(mapCellKind(r))));
  const lo = Math.max(0, Math.min(i - span, list.length - (span * 2 + 1)));
  return list.slice(lo, lo + span * 2 + 1);
}

/** 대역 목록 칩(시안 ②: 전체 · 80% 이상 · 용도 없음 · 정책 있음) — 판정은 목록 막대와 같은 점유율(occOf). */
export const SUBNET_CHIPS = Object.freeze([
  ['all', '전체'], ['hi', '80% 이상'], ['nopur', '용도 없음'], ['pol', '정책 있음'],
]);
export function subnetChipMatch(chip, s) {
  if (chip === 'hi') return occOf(s) / SUBNET_HOSTS >= 0.8;
  if (chip === 'nopur') return !String(s?.purpose || '').trim();
  if (chip === 'pol') return (num(s?.policies) ?? 0) > 0;
  return true;
}
export function subnetChipCounts(subnets) {
  const c = Object.fromEntries(SUBNET_CHIPS.map(([k]) => [k, 0]));
  for (const s of subnets || []) for (const [k] of SUBNET_CHIPS) if (subnetChipMatch(k, s)) c[k] += 1;
  return c;
}

/** 대역 목록 줄 아래 글(시안 ②: 'VC-KR1 · 95% · 정책 2 · 문제 2'). vCenter 이름은 둘까지 + '외 N'. 값이 없는 칸은 싣지 않는다(0 은 쓰지 않는다). */
export function subnetMetaText(s, pct) {
  const parts = [];
  const names = Array.isArray(s?.vcNames) ? s.vcNames.filter(Boolean) : [];
  const total = Math.max(num(s?.vcCount) ?? 0, names.length);
  if (names.length) parts.push(names.slice(0, 2).join(' · ') + (total > 2 ? ` 외 ${total - 2}` : ''));
  parts.push(pctText(pct));
  if ((num(s?.policies) ?? 0) > 0) parts.push(`정책 ${s.policies}`);
  if ((num(s?.bad) ?? 0) > 0) parts.push(`문제 ${s.bad}`);
  return parts.join(' · ');
}

/** 대역 목록 검색 — 대역 글자(10.20.30 · 10.20.30.0/24) · 대역 용도로 찾는다. */
export function filterSubnets(subnets, q) {
  const t = String(q || '').trim().toLowerCase();
  if (!t) return subnets || [];
  return (subnets || []).filter((s) => String(s.subnet || '').toLowerCase().includes(t) || String(s.base || '').startsWith(t) || String(s.purpose || '').toLowerCase().includes(t)
    || (Array.isArray(s.vcNames) && s.vcNames.some((n) => String(n).toLowerCase().includes(t)))); // v3.5.0: 대역 용도로도 · v3.113: vCenter 이름으로도(시안 '대역 · 용도 · 법인 찾기')
}
