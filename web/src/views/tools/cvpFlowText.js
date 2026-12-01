/**
 * CVP › 흐름 분석(⑪ v3.62) · 경로 추적(⑭ v3.62) 화면 문구 · 순수 도우미 — 판정 · 합산은 서버(cvp/flow · cvp/pathTrace) 하나이고 여기는 글자 · 색만.
 * 문구 규칙: 백틱 금지(값 인용은 ‘ ’) · 숫자 상한을 박지 않는다(API 값) · 못 읽은 값은 0 이 아니다('—').
 */
import { numOrNull } from '../../numOrNull.js';

export const TONE = Object.freeze({ green: 'var(--green)', amber: 'var(--amber)', red: 'var(--red)', blue: 'var(--accent-2)', dim: 'var(--text-dim)', purple: '#c4b5fd' });
export const FLOW_RANGES = Object.freeze([['1h', '1시간'], ['6h', '6시간'], ['24h', '24시간'], ['7d', '7일'], ['30d', '30일'], ['90d', '90일'], ['400d', '400일']]);
export const FLOW_DIMS = Object.freeze([['conv', '대화'], ['src', '보내는 쪽'], ['dst', '받는 쪽'], ['app', '응용(포트)'], ['iface', '인터페이스']]);
export const FLOW_NOTE = '스위치가 보낸 표본(sFlow · IPFIX)으로 **추정**한 양입니다 — 표본 하나 × 표본 비율. 법인 엣지가 받아 5분 · 1시간 상위 대화만 중앙으로 올립니다(원 패킷은 저장하지 않습니다). 같은 흐름을 여러 스위치가 표본하면 두 번 셉니다 — 설정 문구는 스위치 사이 포트를 표본에서 뺍니다.';
export const PATH_NOTE = 'A 와 B 가 붙은 스위치 포트(위치 찾기)에서 시작해 LLDP 토폴로지와 스위치 경로 표로 지나는 스위치 · 포트를 잇습니다. 같은 길이 경로(L2)와 경로 표의 다음 홉 갈래(ECMP)는 **갈래마다 따로 그립니다**(많으면 앞 몇 개만 — 찾은 수를 함께 보입니다). 실제 패킷은 그중 하나를 지납니다. 경로 표를 못 읽었거나 CVP 밖 장비(방화벽 · 라우터)를 지나면 그 갈래는 거기서 끊고 이유를 밝힙니다.';
export const PATH_EXAMPLES = Object.freeze([['web-01 → db-01', 'web-01', 'db-01'], ['10.20.30.40 → 8.8.8.8', '10.20.30.40', '8.8.8.8']]);

const PROTO = { 1: 'ICMP', 6: 'TCP', 17: 'UDP', 47: 'GRE', 50: 'ESP', 58: 'ICMPv6', 89: 'OSPF', 112: 'VRRP', 132: 'SCTP' };
/** 잘 알려진 서비스 포트(표시용 — 판정에 쓰지 않는다). */
const SVC = {
  22: 'SSH', 53: 'DNS', 67: 'DHCP', 68: 'DHCP', 80: 'HTTP', 88: 'Kerberos', 123: 'NTP', 135: 'MS RPC', 137: 'NetBIOS', 139: 'NetBIOS', 161: 'SNMP', 162: 'SNMP 트랩',
  179: 'BGP', 389: 'LDAP', 443: 'HTTPS', 445: 'SMB', 514: 'Syslog', 636: 'LDAPS', 902: 'VMware 관리(NFC)', 1433: 'MSSQL', 1521: 'Oracle', 2049: 'NFS', 3260: 'iSCSI',
  3306: 'MySQL', 3389: 'RDP', 4789: 'VXLAN', 5432: 'PostgreSQL', 5900: 'VNC', 6379: 'Redis', 8000: 'vMotion', 8080: 'HTTP(대체)', 9101: 'Bareos Director', 9102: 'Bareos 파일 데몬',
  9103: 'Bareos 저장 데몬', 27017: 'MongoDB',
};
export function protoText(p) { const n = numOrNull(p); return n == null ? '—' : PROTO[n] || `프로토콜 ${n}`; }
export function svcText(proto, svc) {
  const s = numOrNull(svc);
  if (s == null) return protoText(proto);
  const nm = SVC[s];
  return `${protoText(proto)}/${s}${nm ? ` · ${nm}` : ''}`;
}

/** 바이트(추정) — 1000 단위가 아니라 1024 단위(B · KB · MB · GB · TB · PB). 못 읽으면 '—'. */
export function bytesText(v) {
  const n = numOrNull(v);
  if (n == null || n < 0) return '—';
  const u = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let x = n; let i = 0;
  while (x >= 1024 && i < u.length - 1) { x /= 1024; i += 1; }
  return `${x >= 100 || i === 0 ? Math.round(x) : x.toFixed(1)} ${u[i]}`;
}
/** 평균 속도(구간 바이트 ÷ 초) — bps. */
export function rateText(bytes, seconds) {
  const b = numOrNull(bytes); const s = numOrNull(seconds);
  if (b == null || s == null || s <= 0) return '—';
  const bps = (b * 8) / s;
  const u = ['bps', 'Kbps', 'Mbps', 'Gbps', 'Tbps'];
  let x = bps; let i = 0;
  while (x >= 1000 && i < u.length - 1) { x /= 1000; i += 1; }
  return `${x >= 100 || i === 0 ? Math.round(x) : x.toFixed(1)} ${u[i]}`;
}
export function shareText(v) { const n = numOrNull(v); return n == null ? '—' : `${(n * 100).toFixed(n >= 0.1 ? 0 : 1)}%`; }
export function countText(v) { const n = numOrNull(v); return n == null ? '—' : Math.round(n).toLocaleString('ko-KR'); }

/** 끝점 글자 — 이름이 있으면 이름(종류), 없으면 주소(가렸으면 '(주소 가림)'). */
export function endText(e) {
  if (!e) return '—';
  const kind = e.kind === 'vm' ? 'VM' : e.kind === 'host' ? '호스트' : e.kind === 'switch' ? '스위치' : '';
  if (e.name) return `${e.name}${kind ? ` (${kind})` : ''}`;
  return e.ip || '—';
}
export function endSub(e) { return e && e.name && e.ip ? e.ip : ''; }

/** 범위 · 근사 안내(서버 값). */
export function rangeNote(r) {
  if (!r) return '';
  const parts = [];
  if (r.approx) parts.push('30일 넘는 범위는 하루 묶음(시간별 상위 대화의 합)이라 순위는 근사입니다 — 합계는 정확합니다');
  if (r.clippedFrom) parts.push(`보관 기간 밖이라 ${new Date(r.clippedFrom).toLocaleDateString('ko-KR')} 부터만 봅니다`);
  if (r.firstTs && r.from < r.firstTs) parts.push(`기록은 ${new Date(r.firstTs).toLocaleString('ko-KR')} 부터 있습니다(그 앞은 기록 시작 전)`);
  return parts.join(' · ');
}

/** 숫자 타일 — [[라벨, 값, 설명, 색]]. */
export function flowTiles(r) {
  const t = r?.total || {};
  const span = numOrNull(r?.to) != null && numOrNull(r?.from) != null ? (r.to - r.from) / 1000 : null;
  return [
    ['합계(추정)', bytesText(t.bytes), `평균 ${rateText(t.bytes, span)} · 구간 ${countText(t.buckets)}개`, null],
    ['상위 밖', bytesText(t.outsideTop), t.bytes ? `합계의 ${shareText(t.outsideTop / t.bytes)}` : '', TONE.dim],
    ['표본 비율 모름', bytesText(t.unscaled), t.unscaled ? '순위에 넣지 않음(단위가 달라서)' : '없음', t.unscaled ? TONE.amber : TONE.dim],
    ['중복 의심', bytesText(t.dup), t.dup && t.bytes ? `두 장비 이상이 본 대화 ${shareText(t.dup / t.bytes)}` : '없음', t.dup ? TONE.amber : TONE.dim],
    ['버린 데이터그램', countText(t.throttled), t.throttled ? '수신 상한 — 그 구간 값은 실제보다 작음' : '없음', t.throttled ? TONE.red : TONE.dim],
    ['일부만 받은 구간', countText(t.partialBuckets), t.partialBuckets ? '수신을 켜고 끈 구간 · 재기동' : '없음', t.partialBuckets ? TONE.amber : TONE.dim],
  ];
}

export const SOCK = Object.freeze({ listening: ['받는 중', TONE.green], opening: ['여는 중', TONE.blue], error: ['열지 못함', TONE.red], off: ['꺼짐', TONE.dim] });
export function sockText(s) { const x = SOCK[s?.state] || SOCK.off; return { label: s?.port ? `${x[0]} · ${s.port}` : x[0], tone: x[1], err: s?.err || '' }; }
export const PROTO_LABEL = Object.freeze({ sflow: 'sFlow', ipfix: 'IPFIX', nfv9: 'NetFlow v9' });

/** 보낸 장비 상태 — 알약 목록 [[글자, 색]]. */
export function exporterBadges(e) {
  const out = [];
  if (e?.stale) out.push(['15분 넘게 소식 없음', TONE.red]);
  if (e?.unscaled) out.push(['표본 비율 모름', TONE.amber]);
  if (numOrNull(e?.seqLost) > 0) out.push([`잃은 데이터그램 ${countText(e.seqLost)}`, TONE.amber]);
  if (numOrNull(e?.noTemplate) > 0) out.push([`템플릿 기다림 ${countText(e.noTemplate)}`, TONE.dim]);
  if (numOrNull(e?.bad) > 0) out.push([`읽지 못한 데이터그램 ${countText(e.bad)}`, TONE.amber]);
  if (!out.length) out.push(['정상', TONE.green]);
  return out;
}

/** 설정 → 폼(빈 값은 그대로 — 숫자 칸은 글자). */
export function flowSettingsToForm(s = {}) {
  const f = {};
  for (const k of ['sflowPort', 'ipfixPort', 'maxPps', 'fineHours', 'edgeHourlyDays', 'centralHourlyDays', 'centralDailyDays']) f[k] = s[k] == null ? '' : String(s[k]);
  return { enabled: s.enabled === true, bind: s.bind || '0.0.0.0', ipfixDefaultRate: s.ipfixDefaultRate == null ? '' : String(s.ipfixDefaultRate), ...f, newSource: '' };
}
/** 폼 → 저장 본문. 빈 숫자 칸은 보내지 않는다(이전 값 유지) · 표본 비율 칸을 비우면 null(모름 — 보정하지 않음). */
export function flowSettingsPayload(f = {}) {
  const out = { enabled: f.enabled === true, bind: String(f.bind || '').trim() };
  for (const k of ['sflowPort', 'ipfixPort', 'maxPps', 'fineHours', 'edgeHourlyDays', 'centralHourlyDays', 'centralDailyDays']) {
    const v = String(f[k] ?? '').trim();
    if (v !== '') out[k] = Number(v);
  }
  const r = String(f.ipfixDefaultRate ?? '').trim();
  out.ipfixDefaultRate = r === '' ? null : Number(r);
  return out;
}

/* ── 경로 추적 ─────────────────────────────────────────────────────────── */
export const ROLE = Object.freeze({
  'edge-a': ['A 쪽 가장자리', TONE.blue], 'edge-b': ['B 쪽 가장자리', TONE.blue], 'edge-ab': ['A · B 같은 스위치', TONE.blue], gateway: ['게이트웨이', TONE.purple],
  router: ['라우팅', TONE.purple], vtep: ['VXLAN 끝(VTEP)', TONE.purple], underlay: ['언더레이', TONE.dim], transit: ['지남', TONE.dim],
});
export function roleText(r) { const x = ROLE[r] || ROLE.transit; return { label: x[0], tone: x[1] }; }
export const PATH_STATUS = Object.freeze({ ok: ['이어짐', TONE.green], partial: ['일부만 이어짐', TONE.amber], unknown: ['잇지 못함', TONE.red] });
export function pathStatusText(s) { const x = PATH_STATUS[s] || PATH_STATUS.unknown; return { label: x[0], tone: x[1] }; }
export const GAP_LABEL = Object.freeze({
  'not-located': '위치를 못 찾음', 'no-link': '링크를 못 이음', 'no-gateway': '게이트웨이를 못 찾음', 'routes-unread': '경로 표를 못 읽음', 'no-route': '경로 없음',
  'no-nexthop': '다음 홉을 못 읽음', outside: 'CVP 밖 다음 홉', loop: '고리', 'gateway-unreachable': '게이트웨이에 닿지 못함', 'hop-limit': '홉 상한', pending: '경로 표 싣는 중',
});
/** 갈래 수 글자 — { found, drawn, more } → '갈래 3' · '갈래 64개 넘음(그림 4)'. 하나면 ''. */
export function ecmpText(e) {
  const f = numOrNull(e?.found); const d = numOrNull(e?.drawn);
  if (f == null || f <= 1) return '';
  return `갈래 ${f}${e?.more ? '개 넘음' : ''}${d != null && d < f ? `(그림 ${d})` : ''}`;
}
/** L3 결정 한 줄. */
export function stepText(s) {
  if (!s) return '';
  if (s.kind === 'gateway') return `게이트웨이 ${s.hostname} ${s.intf}${s.virtual ? '(가상 · anycast)' : ''} · VRF ${s.vrf}${s.net ? ` · ${s.net}` : ''}`;
  if (s.kind === 'connected') return `${s.hostname} 에 B 대역(${s.intf})이 붙어 있음 · VRF ${s.vrf}`;
  if (s.kind === 'route') {
    const v = (s.vias || []).map((x) => [x.ip, x.intf].filter(Boolean).join(' · ')).join(' / ');
    return `${s.hostname} 경로 표 · VRF ${s.vrf} · ${s.prefix || '—'}${s.type ? `(${s.type})` : ''} → ${v || '다음 홉 없음'}`;
  }
  return '';
}
export function viaText(h) { return h?.via === 'vxlan' ? 'VXLAN' : h?.via === 'route' ? '라우팅' : ''; }
