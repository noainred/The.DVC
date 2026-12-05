/**
 * CVP › 흐름 분석(⑪ v3.62) · 경로 추적(⑭ v3.62) 화면 문구 · 순수 도우미 — 판정 · 합산은 서버(cvp/flow · cvp/pathTrace) 하나이고 여기는 글자 · 색만.
 * 문구 규칙: 백틱 금지(값 인용은 ‘ ’) · 숫자 상한을 박지 않는다(API 값) · 못 읽은 값은 0 이 아니다('—').
 */
import { numOrNull } from '../../numOrNull.js';

export const TONE = Object.freeze({ green: 'var(--green)', amber: 'var(--amber)', red: 'var(--red)', blue: 'var(--accent-2)', dim: 'var(--text-dim)', purple: '#c4b5fd' });
export const FLOW_RANGES = Object.freeze([['1h', '1시간'], ['6h', '6시간'], ['24h', '24시간'], ['7d', '7일'], ['30d', '30일'], ['90d', '90일'], ['400d', '400일']]);
export const FLOW_DIMS = Object.freeze([['conv', '대화'], ['src', '보내는 쪽'], ['dst', '받는 쪽'], ['app', '응용(포트)'], ['iface', '인터페이스']]);
export const FLOW_NOTE = '스위치가 보낸 표본(sFlow · IPFIX)으로 **추정**한 양입니다 — 표본 하나 × 표본 비율. 법인 엣지가 받아 5분 · 1시간 상위 대화만 중앙으로 올립니다(원 패킷은 저장하지 않습니다). 같은 흐름을 여러 스위치가 표본하면 두 번 셉니다 — 설정 문구는 스위치 사이 포트를 표본에서 뺍니다.';
export const PATH_NOTE = 'A 와 B 가 붙은 스위치 포트(위치 찾기)에서 시작해 LLDP 토폴로지와 스위치 경로 표로 지나는 스위치 · 포트를 잇습니다. 같은 길이 경로(L2)와 경로 표의 다음 홉 갈래(ECMP)는 **갈래마다 따로 그립니다**(많으면 앞 몇 개만 — 찾은 수를 함께 보입니다). 실제 패킷은 그중 하나를 지납니다. 경로 표를 못 읽었거나 CVP 밖 장비(방화벽 · 라우터)를 지나면 그 갈래는 거기서 끊고 이유를 밝힙니다. 대역(게이트웨이)을 확인하지 못해 L2 로만 그린 경로 · 끝 포트 후보가 여럿인 경우는 **일부만 확인** 으로 둡니다.';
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

/** 범위 · 근사 · 보관 경계 안내(서버 값 — 숫자 경계를 박지 않는다). */
export function rangeNote(r) {
  if (!r) return '';
  const parts = [];
  // 구간이 둘 이상이면 순위 · 양은 '구간마다 남긴 상위 대화의 합' — 하한(점검 정직 H2)
  if (r.approx) parts.push(`순위와 줄마다의 양은 구간마다 남긴 상위 대화의 합이라 하한(근사)입니다${r.daily ? ' — 오래된 날은 하루 묶음(시간별 상위의 합)이라 더 거칩니다' : ''}`);
  const off = numOrNull(r.dayOffsetMin);
  if (r.daily && off != null) parts.push(`하루 묶음은 UTC${off >= 0 ? '+' : '−'}${Math.abs(off) % 60 ? (Math.abs(off) / 60).toFixed(1) : Math.abs(off) / 60} 자정 기준입니다`);
  if (r.clippedFrom) parts.push(`이 노드 보관 기간 밖이라 ${new Date(r.clippedFrom).toLocaleDateString('ko-KR')} 부터만 봅니다`);
  const keep = numOrNull(r.keepFrom); const from = numOrNull(r.from); const first = numOrNull(r.firstTs);
  if (keep != null && from != null && from < keep) parts.push(`보관 기간(설정) 밖인 ${new Date(keep).toLocaleString('ko-KR')} 앞은 지워졌습니다`);
  if (first != null && from != null && first > Math.max(from, keep ?? -Infinity) + 60_000) parts.push(`이 범위의 첫 기록은 ${new Date(first).toLocaleString('ko-KR')} 입니다(그 앞은 받은 것이 없습니다)`);
  return parts.join(' · ');
}

/** 숫자 타일 — [[라벨, 값, 설명, 색]]. 구간이 하나도 없으면(합계 null) 값은 '—'(0 · '없음' 을 지어내지 않는다 — 점검 정직 H3). */
export function flowTiles(r) {
  const t = r?.total || {};
  const none = numOrNull(t.bytes) == null;
  const nz = (v) => numOrNull(v) != null && v > 0;
  const quiet = (v, text) => (none ? '기록 없음' : nz(v) ? text : '없음');
  const tone = (v, c) => (nz(v) ? c : TONE.dim);
  const dgDrop = none ? null : (numOrNull(t.throttled) ?? 0) + (numOrNull(t.bad) ?? 0);
  return [
    ['합계(추정)', bytesText(t.bytes), none ? '기록 없음' : `받은 시간 평균 ${rateText(t.bytes, t.coverSec)} · 구간 ${countText(t.buckets)}개${numOrNull(t.nodes) > 1 ? ` · 노드 ${countText(t.nodes)}곳` : ''}${nz(t.assumed) && nz(t.bytes) ? ` · 그중 ${shareText(t.assumed / t.bytes)}는 설정 비율(가정)로 보정` : ''}`, nz(t.assumed) ? TONE.amber : null],
    ['상위 밖', bytesText(t.outsideTop), nz(t.bytes) ? `합계의 ${shareText(t.outsideTop / t.bytes)}${nz(t.unparsed) ? ` · 패킷 머리를 못 읽은 ${bytesText(t.unparsed)} 포함` : ''}` : quiet(0, ''), TONE.dim],
    ['비율 모르는 표본', none ? '—' : `${countText(t.unscaledSamples ?? 0)}개`, quiet(t.unscaledSamples, `보정 전 ${bytesText(t.unscaled)} — 비율을 곱하지 않아 합계와 비교할 수 없음 · 순위에 넣지 않음`), tone(t.unscaledSamples, TONE.amber)],
    ['중복 의심', bytesText(none ? null : t.dup), quiet(t.dup, nz(t.bytes) ? `두 장비 이상이 본 대화 ${shareText(t.dup / t.bytes)}` : ''), tone(t.dup, TONE.amber)],
    ['버린 데이터그램', countText(dgDrop), quiet(dgDrop, `수신 상한 ${countText(t.throttled ?? 0)} · 읽지 못함 ${countText(t.bad ?? 0)} — 그 구간 값은 실제보다 작음`), tone(dgDrop, TONE.red)],
    ['버린 표본 · 레코드', countText(none ? null : t.dropped ?? 0), quiet(t.dropped, '데이터그램 안에서 해석기가 버림(비율 없음 · 잘림 · 템플릿 기다림 등) — 그 구간 값은 실제보다 작음'), tone(t.dropped, TONE.amber)],
    ['키 상한 넘침', countText(none ? null : t.overflow ?? 0), quiet(t.overflow, '구간 안 대화 · 주소가 상한을 넘어 ‘기타’ 로 합침(합계는 맞고 순위에서 빠짐)'), tone(t.overflow, TONE.amber)],
    ['일부만 받은 구간', countText(t.partialBuckets), quiet(t.partialBuckets, '수신을 켜고 끈 구간 · 재기동 · 하루가 다 차지 않은 날'), tone(t.partialBuckets, TONE.amber)],
  ];
}

const nz0 = (v) => numOrNull(v) != null && v > 0;
/** 순위 줄이 없을 때의 문구 — 원인을 단정하지 않고 가른다(점검 정직 M1). */
export function emptyRowsText(r) {
  const t = r?.total || {};
  if (numOrNull(t.bytes) == null) return '이 범위에 받은 흐름 요약이 없습니다 — 고른 노드의 수신이 꺼져 있었거나, 엣지가 아직 중앙에 올리지 않았거나, 보관 기간 밖일 수 있습니다(아래 수신 점검).';
  if (!(numOrNull(t.samples) > 0)) {
    return nz0(t.unscaledSamples)
      ? '비율을 모르는 표본만 받았습니다 — 순위에 넣지 않습니다(CVP 설정 탭의 흐름 구획에서 ‘표본 비율을 모를 때’ 를 넣거나 스위치 설정에 sample 을 넣으세요).'
      : '구간은 기록됐지만 받은 표본이 없습니다 — 수신은 켜져 있었고, 스위치가 아직 보내지 않았거나 송신원이 허용 목록 밖일 수 있습니다(아래 수신 점검의 버린 송신원).';
  }
  return r?.dim === 'iface'
    ? '이 범위 표본에 인터페이스 번호(ifIndex)가 없어 인터페이스로 묶을 수 없습니다(패킷 머리를 못 읽은 표본만 있을 수도 있습니다).'
    : '순위에 넣을 줄이 없습니다 — 패킷 머리를 못 읽은 표본만 있을 수 있습니다(상위 밖 타일).';
}
export const SOCK = Object.freeze({ listening: ['받는 중', TONE.green], opening: ['여는 중', TONE.blue], error: ['열지 못함', TONE.red], off: ['꺼짐', TONE.dim] });
export function sockText(s) { const x = SOCK[s?.state] || SOCK.off; return { label: s?.port ? `${x[0]} · ${s.port}` : x[0], tone: x[1], err: s?.err || '' }; }
export const PROTO_LABEL = Object.freeze({ sflow: 'sFlow', ipfix: 'IPFIX', nfv9: 'NetFlow v9' });

/** 분 글자(API 값 → '15분' · '2시간'). */
export function minutesText(ms) { const m = numOrNull(ms); if (m == null) return ''; const x = Math.round(m / 60_000); return x >= 120 && x % 60 === 0 ? `${x / 60}시간` : `${x}분`; }
/** 보낸 장비 상태 — 알약 목록 [[글자, 색]]. staleMs = 서버 값(소식 없음 기준). */
export function exporterBadges(e, staleMs) {
  const out = [];
  if (e?.stale) out.push([staleMs ? `${minutesText(staleMs)} 넘게 소식 없음` : '소식 없음', TONE.red]);
  if (e?.rateFromSetting) out.push(['설정 비율(가정)로 보정', TONE.amber]);
  else if (e?.unscaled) out.push(['표본 비율 모름', TONE.amber]);
  if (numOrNull(e?.dropped) > 0) out.push([`버린 레코드 ${countText(e.dropped)}`, TONE.amber]);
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

const NUM_KEYS = ['sflowPort', 'ipfixPort', 'maxPps', 'fineHours', 'edgeHourlyDays', 'centralHourlyDays', 'centralDailyDays'];
/** 저장 전 폼 검사 — 숫자가 아닌 칸(예 '16,384' — 예전에는 null 이 되어 가정 비율이 지워졌다 · 점검 정직 M8). 문제 글 목록. */
/** 받을 주소 모양(서버 cleanBind 와 같은 규칙 — 0.0.0.0 · :: · IPv4 정규형). 아니면 서버는 저장하지 않는다(반증 W3 — 화면은 OTP 를 묻고 서버는 무시했다). */
export function bindOk(v) {
  const s = String(v ?? '').trim();
  if (s === '0.0.0.0' || s === '::') return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  return !!m && m.slice(1).every((x) => Number(x) <= 255 && !(x.length > 1 && x[0] === '0'));
}
export function flowFormIssues(f = {}, limits = {}, portMin = null) {
  const out = [];
  if (String(f.bind ?? '').trim() !== '' && !bindOk(f.bind)) out.push('받을 주소: IPv4(예 10.1.2.3) · 0.0.0.0(모든 IPv4) · ::(IPv6 포함) 만 넣을 수 있습니다');
  const ports = ['sflowPort', 'ipfixPort'].map((k) => String(f[k] ?? '').trim());
  if (ports[0] !== '' && ports[0] !== '0' && ports[0] === ports[1]) out.push('sFlow 와 IPFIX 에 같은 포트를 쓸 수 없습니다');
  for (const k of [...NUM_KEYS, 'ipfixDefaultRate']) {
    const v = String(f[k] ?? '').trim();
    if (v === '') continue;
    if (!/^\d+$/.test(v)) { out.push(`${FIELD_LABEL[k] || k}: 숫자만 넣어 주세요(쉼표 · 단위 없이)`); continue; }
    const l = limits[k];
    if (l && (Number(v) < l.min || Number(v) > l.max) && !(k.endsWith('Port') && Number(v) === 0)) out.push(`${FIELD_LABEL[k] || k}: ${l.min}~${l.max} 사이로 넣어 주세요`);
    else if (k.endsWith('Port') && portMin && Number(v) !== 0 && Number(v) < portMin) out.push(`${FIELD_LABEL[k] || k}: ${portMin} 이상(0 = 끔)으로 넣어 주세요`);
  }
  return out;
}
export const FIELD_LABEL = Object.freeze({ sflowPort: 'sFlow 포트', ipfixPort: 'IPFIX 포트', maxPps: '초당 데이터그램 상한', fineHours: '5분 구간 보관', edgeHourlyDays: '엣지 시간 구간 보관',
  centralHourlyDays: '중앙 시간 구간 보관', centralDailyDays: '중앙 하루 구간 보관', ipfixDefaultRate: '표본 비율(모를 때)', bind: '받을 주소' });
/** 넓히는 저장인가(화면 판정 — 서버 widensFlow 와 같은 규칙: 켜기 · 켜진 채 포트 열기 · 받을 주소). OTP 칸을 보일지 정한다(최종 판정은 서버). */
export function widensForm(s = {}, f = {}) {
  const on = f.enabled === true;
  if (!on) return false;
  if (s.enabled !== true) return true;
  for (const k of ['sflowPort', 'ipfixPort']) { const v = String(f[k] ?? '').trim(); if (v !== '' && Number(v) !== 0 && Number(v) !== s[k]) return true; }
  return String(f.bind || '').trim() !== '' && bindOk(f.bind) && String(f.bind).trim() !== s.bind;
}
/** 저장 결과 문구 — 서버가 바꾼 칸을 밝힌다(점검 정직 M8). */
export function savedText(r, node) {
  const adj = Array.isArray(r?.adjusted) ? r.adjusted : [];
  const head = node === 'edge' ? '저장했습니다(이 엣지 현장 값).' : '저장했습니다. 엣지는 다음 설정 pull 에 반영합니다.';
  if (!adj.length) return head;
  return `${head} 서버가 바꾼 값: ${adj.map((a) => `${FIELD_LABEL[a.field] || a.field} ${a.asked} → ${a.saved == null ? '비움' : a.saved === 0 ? '0(끔)' : a.saved}`).join(' · ')}`;
}

/* ── 경로 추적 ─────────────────────────────────────────────────────────── */
export const ROLE = Object.freeze({
  'edge-a': ['A 쪽 가장자리', TONE.blue], 'edge-b': ['B 쪽 가장자리', TONE.blue], 'edge-ab': ['A · B 같은 스위치', TONE.blue], gateway: ['게이트웨이', TONE.purple],
  router: ['라우팅', TONE.purple], vtep: ['VXLAN 끝(VTEP)', TONE.purple], underlay: ['언더레이', TONE.dim], transit: ['지남', TONE.dim],
});
export function roleText(r) { const x = ROLE[r] || ROLE.transit; return { label: x[0], tone: x[1] }; }
export const PATH_STATUS = Object.freeze({ ok: ['이어짐', TONE.green], partial: ['일부만 확인', TONE.amber], unknown: ['잇지 못함', TONE.red] });
export function pathStatusText(s) { const x = PATH_STATUS[s] || PATH_STATUS.unknown; return { label: x[0], tone: x[1] }; }
export const GAP_LABEL = Object.freeze({
  'not-located': '위치를 못 찾음', 'no-link': '링크를 못 이음', 'no-gateway': '게이트웨이를 못 찾음', 'routes-unread': '경로 표를 못 읽음', 'no-route': '경로 없음',
  'no-nexthop': '다음 홉을 못 읽음', outside: 'CVP 밖 다음 홉', loop: '고리', 'gateway-unreachable': '게이트웨이에 닿지 못함', 'hop-limit': '홉 상한', pending: '경로 표 싣는 중',
  'net-unknown': '대역 미확인(L2 로 그림)', 'end-ambiguous': '끝 후보 여럿',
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
