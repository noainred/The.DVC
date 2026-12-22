// views/summaryOsActualText.js — Summary '실제 설치 OS' 합계 카드(실제 OS 4단계 · 시안 docs/design/real-os/Main.dc.html · 컨펌 2026-12-01)의 순수 글 · 묶음.
// 판정은 서버(inventory/osActual.js)가 한다 — 여기는 응답을 줄 · 막대 · 칸 글로 바꿀 뿐이다(사유 글은 realOsProbeText.REASON_TEXT 한 벌).
import { REASON_TEXT, lifeBadges } from './tools/realOsProbeText.js';
import { numOrNull } from '../numOrNull.js';
import { reviewAfterText } from './tools/guestOsActualText.js';   // v3.80 기한 글 한 벌(지정 목록과 같은 말)

const n = (v) => (Number.isFinite(v) ? v.toLocaleString('en-US') : '—');
const num = (v) => { const x = numOrNull(v); return x == null ? 0 : x; };

/** 표에 따로 보이는 종류 수 — 그보다 적은 종류는 '그 밖의 종류' 한 행으로 접는다(시안 ① — 9 종류 + 그 밖). */
export const KIND_SHOW = 9;

/** 확인 출처 막대 색(시안 — Tools 보고 · 사유별). 모르는 사유는 회색. */
export const SOURCE_COLOR = Object.freeze({
  tools: '#2dd4bf', guest: '#60a5fa', toolsOld: '#fbbf24', poweredOff: '#c2410c', other: '#f87171', template: '#64748b', toolsNotRunning: '#94a3b8', toolsUnknown: '#94a3b8',
  notRead: '#475569', notAsked: '#475569', unreadable: '#a78bfa', emptyValues: '#94a3b8', unparsed: '#94a3b8', legacyEdge: '#94a3b8', restFallback: '#475569',
});

/**
 * 확인 출처 막대 조각 — Tools 보고(살아 있는 보고 + 저장된 마지막 확인값) 먼저, 게스트 조회(v3.73), 그다음 '확인 안 됨' 사유를 많은 순으로. 0 인 조각은 뺀다.
 * @returns {{ key:string, label:string, count:number, color:string }[]}
 */
export function sourceSegments(d) {
  const src = d?.source || {};
  const out = [];
  const tools = num(src.live) + num(src.stored);
  if (tools > 0) out.push({ key: 'tools', label: 'VMware Tools 보고', count: tools, color: SOURCE_COLOR.tools });
  // v3.73(실제 OS 5단계): Tools 로 확인되지 않은 VM 을 게스트 안에서 직접 읽은 결과(실제 OS 스캔)
  if (num(src.guest) > 0) out.push({ key: 'guest', label: '게스트 조회', count: num(src.guest), color: SOURCE_COLOR.guest });
  const rs = Object.entries(src.reasons && typeof src.reasons === 'object' ? src.reasons : {}).filter(([, c]) => num(c) > 0).sort((a, b) => num(b[1]) - num(a[1]) || a[0].localeCompare(b[0]));
  for (const [k, c] of rs) out.push({ key: k, label: REASON_TEXT[k] || k, count: num(c), color: SOURCE_COLOR[k] || '#94a3b8' });
  return out;
}

/** 출처 줄 글 — '게스트 안에서 확인된 VM 3,018 / 6,004 · 확인 안 됨 2,986'(저장된 마지막 확인값 · 게스트 조회 · 확실하지 않은 보고는 덧붙인다). */
export function sourceLine(d) {
  const src = d?.source || {};
  const ok = num(src.live) + num(src.stored) + num(src.guest);
  const parts = [`게스트 안에서 확인된 VM ${n(ok)} / ${n(num(d?.vms))}`, `확인 안 됨 ${n(num(d?.unconfirmed?.vms))}`];
  // 반증 3회차: 저장소의 확실한 판정(기준점)만 — 불확실한 저장 원문은 아래 '확실하지 않은 판정' 에만 센다(한 VM 을 두 번 세지 않게). 옛 응답(storedSure 없음)은 stored.
  const sure = Number.isFinite(src.storedSure) ? num(src.storedSure) : num(src.stored);
  if (sure > 0) {
    // v3.71(반증 C): 저장된 마지막 확실한 판정을 쓴 VM 중에는 **지금 보고가 있지만 형식이 불완전한** VM 도 있다 — '지금 보고 없음' 으로 뭉치지 않는다
    const lu = Math.min(num(src.storedLiveUnsure), sure);
    parts.push(lu > 0
      ? `그중 마지막 확실한 판정 ${n(sure)}(지금 보고 없음 ${n(sure - lu)} · 지금 보고 형식 불완전 ${n(lu)} · 확인 시각 기준)`
      : `그중 마지막 확인값 ${n(sure)}(지금 보고 없음 · 확인 시각 기준)`);
  }
  // Tools 보고가 없거나 불완전해 게스트 안에서 직접 읽은 결과(반증 D 3회차 C2 — 불완전한 보고 대신 더 새로운 게스트 결과를 쓴 VM 도 있다)
  if (num(src.guest) > 0) parts.push(`게스트 조회 ${n(num(src.guest))}(Tools 로 확인되지 않음 · 조회 시각 기준)`);
  // 반증 2회차: 위의 '지금 보고 형식 불완전'(기준점을 씀)과 다른 것 — 기준점도 없어 확실하지 않은 보고로 판정한 VM
  if (num(src.uncertain) > 0) parts.push(`확실하지 않은 판정 ${n(num(src.uncertain))}(보고 형식 불완전 · 마지막 확실한 판정 없음)`);
  return parts.join(' · ');
}

/**
 * 지원 상태 요약 4칸(시안 — 일반 VM 기준 · 어플라이언스는 따로). 칸 글은 대수와 종류 · 버전 상위.
 * @returns {{ key:string, title:string, count:number|null, tone:string, detail:string }[]}
 */
export function supportCards(d) {
  const s = d?.support || {};
  const top = (k) => (Array.isArray(s.top?.[k]) ? s.top[k].map((x) => `${x.name} ${n(x.count)}`).join(' · ') : '');
  return [
    { key: 'ended', title: '지원 종료', count: numOrNull(s.ended), tone: 'red', detail: top('ended') || '없음' },
    { key: 'standardEnded', title: '표준 지원 종료 · 유료 연장 별도', count: numOrNull(s.standardEnded), tone: 'amber', detail: top('standardEnded') || 'ESM · ESU · LTSS · ELS 가입 여부는 이 화면에서 알 수 없음' },
    { key: 'notLatestMinor', title: '최신 마이너 · 서비스 팩 아님', count: numOrNull(s.notLatestMinor), tone: 'amber', detail: top('notLatestMinor') || '없음' },
    { key: 'appliance', title: '어플라이언스 — 제조사 관리', count: numOrNull(s.appliance), tone: 'gray', detail: applianceDetail(s) },
  ];
}
/**
 * v3.80(5축 2회차 — 결정 ③ 의 통제를 첫 화면에도): 어플라이언스 칸 아래 줄 — 이 범위의 수동 지정 수 · 지정(확인)한 지 기한을 넘긴 수(서버 natureReview).
 *   지정이 없거나 옛 서버면 ''(줄을 그리지 않는다). 'OS 가 바뀜' 은 지정 목록에만 있다(15초 폴링 경로에 이력 조회를 더하지 않는다).
 */
export function natureReviewLine(d) {
  const r = d?.natureReview;
  const total = numOrNull(r?.total); const old = numOrNull(r?.old);
  if (!(total > 0)) return '';
  // 기한은 마지막 판(지정 또는 '다시 확인함') 기준이다(서버 natureRevOf) — '지정한 지' 로만 말하지 않는다
  //   old 는 서버가 지정 목록과 같은 판정으로 센 '다시 확인 · 기한 넘음' 수다(정리 대상을 뺀다 — 디버깅 1회차 · natureView.naturePresenceOf). 글은 시안 그대로
  return `수동 지정 ${n(total)}건${old > 0 ? ` · 다시 확인 ${n(old)}건(지정하거나 확인한 지 ${reviewAfterText(numOrNull(r?.afterDays))} 넘음)` : ''}`;
}
/**
 * v3.80 어플라이언스 칸 설명 — 수동 지정이 있으면 '자동 판정 N · 수동 지정 M'(서버 support.manual — 확인된 VM 가운데 지정 수) · 일반 VM 으로 지정한 수는 경고 수에 든다.
 *   지정이 없거나 옛 서버(manual 칸 없음)면 예전 글 그대로.
 */
export function applianceDetail(s) {
  const base = '제품 업데이트로 올라가는 VM — OS 지원 상태를 경고로 세지 않음';
  const m = s?.manual && typeof s.manual === 'object' ? s.manual : null;
  const ma = numOrNull(m?.appliance); const mg = numOrNull(m?.general); const all = numOrNull(s?.appliance);
  if (!m || (!(ma > 0) && !(mg > 0))) return base;
  const parts = [];
  if (ma > 0 && all != null) parts.push(`제품 정보로 판정 ${n(Math.max(0, all - ma))} · 수동 지정 ${n(ma)}`);   // 점검 카드와 같은 말(5축 L6)
  if (mg > 0) parts.push(`일반 VM 으로 수동 지정 ${n(mg)}대는 지원 상태 판정에 포함`);
  return `${parts.join(' · ')} · ${base}`;
}

/** 자원 합 둘을 더한다(못 읽은 수도 더하고, 값은 둘 다 null 이면 null). allocOut 모양(vcpu · ramGB · diskGB · *Unknown). */
export function addAllocOut(a, b) {
  if (!a) return b || null;
  if (!b) return a;
  const plus = (x, y) => (x == null && y == null ? null : num(x) + num(y));
  return { vcpu: plus(a.vcpu, b.vcpu), ramGB: plus(a.ramGB, b.ramGB), diskGB: plus(a.diskGB, b.diskGB),
    vcpuUnknown: num(a.vcpuUnknown) + num(b.vcpuUnknown), ramUnknown: num(a.ramUnknown) + num(b.ramUnknown), diskUnknown: num(a.diskUnknown) + num(b.diskUnknown) };
}

/**
 * 종류 행을 많은 순으로 KIND_SHOW 개만 따로 보이고, 나머지 종류 + 분류하지 못한 이름(보고된 이름 그대로)을 '그 밖의 종류' 한 행으로 접는다.
 * v3.71(반증 A · C): 서버 목록 상한으로 잘린 것(classify.omitted — 종류 · 이름 수와 그 VM · 자원 · 상태 합)도 이 행에 더한다(행 합 = 합계) ·
 *   접힌 종류의 지원 상태 · 설정값과 다름도 이 행에 합으로 싣는다(합계 행의 '설정값과 다름' 이 보이는 칸의 합과 같게).
 * @returns {{ shown: object[], others: { count:number, alloc:object|null, items: object[], kinds:number, status:object, appliance:number, configDiff:number|null, configUnread:number, omittedKinds:number } | null }}
 */
export function foldKinds(classify, show = KIND_SHOW) {
  const kinds = (Array.isArray(classify?.kinds) ? classify.kinds : []).filter((k) => k && typeof k === 'object').slice().sort((a, b) => num(b.count) - num(a.count) || String(a.name).localeCompare(String(b.name)));
  const shown = kinds.slice(0, show);
  const rest = kinds.slice(show);
  const un = (Array.isArray(classify?.unclassified) ? classify.unclassified : []).filter((u) => u && typeof u === 'object');
  const om = classify?.omitted && typeof classify.omitted === 'object' ? classify.omitted : null;
  if (!rest.length && !un.length && !(om && num(om.count) > 0)) return { shown, others: null };
  const items = [];
  let alloc = null; let count = 0; let appliance = 0; let configDiff = 0; let configUnread = 0; let anyDiff = false;
  const status = {};
  const addStatus = (st) => { for (const [k, c] of Object.entries(st && typeof st === 'object' ? st : {})) status[k] = (status[k] || 0) + num(c); };
  for (const k of rest) for (const v of Array.isArray(k.versions) ? k.versions : []) {
    items.push({ name: k.name, version: v.version ?? null, count: num(v.count), alloc: v.alloc || null, unclassified: false });
  }
  for (const k of rest) {
    count += num(k.count); alloc = addAllocOut(alloc, k.alloc); appliance += num(k.appliance); addStatus(k.status);
    if (Number.isFinite(k.configDiff)) { configDiff += k.configDiff; anyDiff = true; }
    configUnread += num(k.configUnread);
  }
  for (const u of un) {
    items.push({ name: u.name, version: u.version ?? null, count: num(u.count), alloc: u.alloc || null, unclassified: true });
    count += num(u.count); alloc = addAllocOut(alloc, u.alloc); appliance += num(u.appliance);
    if (Number.isFinite(u.configDiff)) { configDiff += u.configDiff; anyDiff = true; }   // v3.73 분류 못 한 이름의 '설정값과 다름'(지금 코어는 모르는 배포판을 단정하지 않아 0 — 서버가 세면 그대로 받는다)
    configUnread += num(u.configUnread);
  }
  let omittedKinds = 0;
  if (om && num(om.count) > 0) {
    omittedKinds = num(om.kinds);
    const parts = [num(om.kinds) > 0 ? `종류 ${n(num(om.kinds))}가지` : '', num(om.names) > 0 ? `이름 · 버전 ${n(num(om.names))}가지` : ''].filter(Boolean).join(' · ');
    items.push({ name: `목록 상한으로 생략 — ${parts}`, version: null, count: num(om.count), alloc: om.alloc || null, unclassified: false, omitted: true });
    count += num(om.count); alloc = addAllocOut(alloc, om.alloc); appliance += num(om.appliance); addStatus(om.status);
    if (Number.isFinite(om.configDiff)) { configDiff += om.configDiff; anyDiff = true; }
    configUnread += num(om.configUnread);
  }
  items.sort((a, b) => (a.omitted ? 1 : 0) - (b.omitted ? 1 : 0) || b.count - a.count || String(a.name).localeCompare(String(b.name)));
  // 가짓수 = 접힌 종류 + 생략된 종류 + 분류 못 한 이름(버전과 무관 — 서버가 센 전체 이름 수가 있으면 그것: 생략된 이름까지 · 5축 2회차 N4)
  const unNames = Number.isFinite(classify?.unclassifiedNames) ? classify.unclassifiedNames : new Set(un.map((u) => u.name)).size;
  return { shown, others: { count, alloc, items, kinds: rest.length + omittedKinds + unNames, omittedKinds, status, appliance, configDiff: anyDiff ? configDiff : null, configUnread } };
}

/** 합계 행의 '설정값과 다름' — 모든 종류 + 상한 생략분(보이는 칸의 합과 같다). 하나도 셀 수 없으면 null. */
export function totalConfigDiff(classify) {
  const xs = [...(Array.isArray(classify?.kinds) ? classify.kinds : []).map((k) => k?.configDiff), ...(Array.isArray(classify?.unclassified) ? classify.unclassified : []).map((u) => u?.configDiff), classify?.omitted?.configDiff].filter((x) => Number.isFinite(x));
  return xs.length ? xs.reduce((a, b) => a + b, 0) : null;
}

/** 종류 행의 지원 상태 배지(일반 VM) + 어플라이언스 수 — lifeBadges 한 벌. */
export function kindBadges(o) {
  const b = lifeBadges(o?.status);
  if (num(o?.appliance) > 0) b.push({ key: 'appliance', text: '어플라이언스', count: num(o.appliance), tone: 'gray' });
  return b;
}

/** '확인 안 됨' 행의 설정값 참고 — 'CentOS 약 1,150 · Ubuntu 약 550 · …'(vCenter 설정값 — 실제 OS 가 아니다). 상위 5 + 그 밖.
 *  v3.71(반증 F): 이름은 서버가 준 한 벌(osIdentity.configKindName — '기타 Linux' · '기타 Windows' · '미상') — 웹이 따로 매핑하지 않는다. */
export function configRefText(unconfirmed) {
  const list = (Array.isArray(unconfirmed?.config) ? unconfirmed.config : []).filter((c) => c && num(c.count) > 0);
  if (!list.length) return '';
  const name = (c) => (typeof c.name === 'string' && c.name ? c.name : '미상');
  const top = list.slice(0, 5).map((c) => `${name(c)} 약 ${n(num(c.count))}`);
  const restN = list.slice(5).reduce((a, c) => a + num(c.count), 0);
  return `설정값 참고 — ${top.join(' · ')}${restN > 0 ? ` · 그 밖 약 ${n(restN)}` : ''}`;
}

/** 버전 행 부제 — 포인트 판 범위(상위) · 에디션. */
export function versionSub(v) {
  const pts = Array.isArray(v?.points) ? v.points.map((p) => p.value).filter(Boolean) : [];
  const parts = [];
  if (pts.length === 1) parts.push(pts[0]);
  else if (pts.length > 1) parts.push(`${pts[0]} 외 ${n(pts.length - 1 + num(v.pointsOmitted))}가지`);
  return parts.join(' · ');
}
