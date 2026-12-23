// views/summaryOsActualText.js — Summary '실제 설치 OS' 합계 카드(실제 OS 4단계 · 시안 docs/design/real-os/Main.dc.html · 컨펌 2026-12-01)의 순수 글 · 묶음.
// 판정은 서버(inventory/osActual.js)가 한다 — 여기는 응답을 줄 · 막대 · 칸 글로 바꿀 뿐이다(사유 글은 realOsProbeText.REASON_TEXT 한 벌).
import { REASON_TEXT, LIFE_SHORT, lifeBadges } from './tools/realOsProbeText.js';
import { josa } from './tools/svcTree/svcSetText.js';   // 은 · 는(수 뒤) — 조사 판정 한 벌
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
 * 지원 상태 요약 4칸(시안 real-os-nature ③ — 앞 시안 real-os ① 의 네 칸을 다시 그린 것이라 이쪽을 따른다). 경고 세 칸의 글은 '가장 많은 것 하나 · 그 밖 N'(합 = 칸의 수),
 *   넷째 칸은 '자동 판정 · 수동 지정'. 디버깅 4회차: 이름을 여섯까지 늘어놓고 나머지를 말하지 않아, 적힌 수를 더해도 칸의 수가 되지 않았다(12-01 실측 분포 951 ↔ 940).
 *   hint — 마우스를 올리면 보이는 설명(시안에 없는 말이라 화면 글로는 두지 않는다).
 * @returns {{ key:string, title:string, count:number|null, tone:string|null, detail:string, hint?:string }[]}
 */
export function supportCards(d) {
  const s = d?.support || {};
  const warn = (key, tone, hint) => {
    const count = numOrNull(s[key]);
    const first = Array.isArray(s.top?.[key]) ? s.top[key][0] : null;
    const rest = first && count != null ? count - num(first.count) : 0;
    return { key, title: LIFE_SHORT[key], count, tone, detail: first ? `${first.name} ${n(first.count)}${rest > 0 ? ` · 그\u00a0밖\u00a0${n(rest)}` : ''}` : count === 0 ? '없음' : '—', ...(hint ? { hint } : {}) };
  };
  return [
    warn('ended', 'red'),
    warn('standardEnded', 'amber', '유료 연장(ESM · ESU · LTSS · ELS 등) 가입 여부는 이 화면에서 알 수 없습니다'),
    warn('notLatestMinor', 'amber'),
    { key: 'appliance', title: '어플라이언스 — 제조사 관리', count: numOrNull(s.appliance), tone: null, detail: applianceDetail(s), manual: numOrNull(s.manual?.appliance) },
  ];
}
/** 지원 상태 줄의 설명(시안 real-os-nature ③ '· 수동 지정을 반영한 수'). 법인 엣지(지정은 중앙에서만) · 지정 파일을 한 번도 못 읽은 동안은 반영하지 않은 수라 그 말을 뺀다(디버깅 3회차). */
export const supportNote = (d) => `확인된 VM 가운데 어플라이언스를 뺀 VM 기준(시스템 VM · 템플릿 포함)${d?.natureEdge || d?.natureNeverRead ? '' : ' · 수동 지정을 반영한 수'} · 어플라이언스는 따로 셉니다 · 지원 기준 표 ${d?.asOf || '—'}`;
/** 배너 — 지금 판정에 영향이 없는 까닭 · 지금 적용하지 못하는 까닭(서버 natureReview.effect 의 칸 → 글). */
const BANNER_NONE = Object.freeze([['same', '자동 판정과 같음'], ['unconfirmed', 'OS 미확인'], ['productUnread', '제품 정보 확인 못 함'], ['gone', 'VM 없음']]);
const BANNER_HELD = Object.freeze([['noKey', 'VM 고유 ID 를 읽지 못함'], ['dupKey', '고유 ID 가 겹침'], ['unread', 'vCenter 를 다 읽지 못함'], ['mock', '데모 데이터로 보이는 vCenter']]);
/**
 * 수동 지정 배너(시안 real-os-nature ③ Summary — 4칸 아래) — '[수동 지정 17] 어플라이언스로 지정 12대는 위 경고 수에서 뺐고, 일반 VM 으로 지정 5대는 경고 수에 넣었습니다. [다시 확인 2] 지정 목록 보기'.
 *   수는 서버 natureReview.effect 를 **센 것뿐**이다(지정마다 칸 하나 · 합 = total — inventory/natureView.js NATURE_BUCKETS). 화면이 빼서 만들지 않는다(디버깅 3회차:
 *   경고에 있던 적 없는 VM 까지 '경고 수에서 뺐습니다' · 성격 필터로 가려진 지정을 '판정에 영향 없음' 으로 말했다).
 *   두 대수 = 판정을 **바꾼** 지정(지정이 없을 때와 판정이 다르다 — 4칸의 '수동 지정 12' 와 같은 수). 그 가운데 경고에 있던 · 들어간 VM 이 일부뿐이면 '… 가운데 N대' 로 말한다.
 *   review = 지정 목록의 '다시 확인' 과 같은 수(서버가 같은 함수로 센다). 지정이 없거나 수를 모르면(옛 서버 · 못 읽음) null.
 * @returns {{ total:number, lead:string, extra:string, review:number, reviewTitle:string } | null}
 */
export function natureBanner(d) {
  const r = d?.natureReview;
  const total = numOrNull(r?.total);
  const e = r?.effect && typeof r.effect === 'object' ? r.effect : null;
  if (!(total > 0) || !e) return null;
  const c = (k) => num(e[k]);
  const a = c('outWarn') + c('outOther'); const g = c('inWarn') + c('inOther');
  // 한 쪽의 말 — 모두 경고였음(시안 문장) · 일부 · 하나도 아님
  const say = (all, warn, head, did) => (warn === 0 ? `${head} ${n(all)}대는 ${did.none}` : `${head} ${n(all)}대${warn < all ? ` 가운데 ${n(warn)}대` : ''}는 ${did.some}`);
  let lead = '';
  if (a > 0 && g > 0 && !c('outWarn') && !c('inWarn')) lead = `어플라이언스로 지정 ${n(a)}대 · 일반 VM 으로 지정 ${n(g)}대는 위 경고 수를 바꾸지 않았습니다.`;
  else {
    const end = g > 0 ? '고, ' : '습니다.';
    if (a > 0) lead += `${say(a, c('outWarn'), '어플라이언스로 지정', { some: '위 경고 수에서 뺐', none: '위 경고 수를 바꾸지 않았' })}${end}`;
    if (g > 0) lead += `${say(g, c('inWarn'), '일반 VM 으로 지정', { some: '경고 수에 넣었', none: `${a > 0 ? '' : '위 '}경고 수를 바꾸지 않았` })}습니다.`;
  }
  const part = (list) => list.filter(([k]) => c(k) > 0).map(([k, t]) => `${t} ${n(c(k))}`).join(' · ');
  const sum = (list) => list.reduce((x, [k]) => x + c(k), 0);
  const none = sum(BANNER_NONE); const held = sum(BANNER_HELD);
  const extra = [
    none > 0 ? `${lead ? '그 밖 ' : ''}${n(none)}건은 판정에 영향 없음(${part(BANNER_NONE)}).` : '',
    held > 0 ? `${n(held)}건은 지금 적용하지 못함(${part(BANNER_HELD)}).` : '',
    c('filtered') > 0 ? `${n(c('filtered'))}건은 고른 조건 밖.` : '',
  ].filter(Boolean).join(' ');
  const review = num(r?.review);
  return { total, lead, extra, review, reviewTitle: `지정 목록의 ‘다시 확인’ 과 같은 수 — 지정하거나 확인한 뒤 OS 가 바뀌었거나 ${reviewAfterText(numOrNull(r?.afterDays))}이 넘은 지정` };
}
/**
 * 어플라이언스 칸 설명(시안 real-os-nature ③) — 어플라이언스로 지정한 VM 이 있으면 '자동 판정 424 · 수동 지정 12'(합 = 칸의 수), 없으면 예전 글 그대로.
 *   일반 VM 으로 지정한 수는 배너가 말한다.
 */
export function applianceDetail(s) {
  const base = '제품 업데이트로 올라가는 VM — OS 지원 상태를 경고로 세지 않음';
  const ma = numOrNull(s?.manual?.appliance); const all = numOrNull(s?.appliance);
  return ma > 0 && all != null ? `자동 판정 ${n(Math.max(0, all - ma))} · 수동 지정 ${n(ma)}` : base;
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
  const status = {}; const manual = { appliance: 0, general: 0 };
  const addManual = (m) => { manual.appliance += num(m?.appliance); manual.general += num(m?.general); };   // 접힌 종류의 수동 지정 수도 합으로
  const addStatus = (st) => { for (const [k, c] of Object.entries(st && typeof st === 'object' ? st : {})) status[k] = (status[k] || 0) + num(c); };
  for (const k of rest) for (const v of Array.isArray(k.versions) ? k.versions : []) {
    items.push({ name: k.name, version: v.version ?? null, count: num(v.count), alloc: v.alloc || null, unclassified: false });
  }
  for (const k of rest) {
    count += num(k.count); alloc = addAllocOut(alloc, k.alloc); appliance += num(k.appliance); addStatus(k.status); addManual(k.manual);
    if (Number.isFinite(k.configDiff)) { configDiff += k.configDiff; anyDiff = true; }
    configUnread += num(k.configUnread);
  }
  for (const u of un) {
    items.push({ name: u.name, version: u.version ?? null, count: num(u.count), alloc: u.alloc || null, unclassified: true });
    count += num(u.count); alloc = addAllocOut(alloc, u.alloc); appliance += num(u.appliance); addManual(u.manual);
    if (Number.isFinite(u.configDiff)) { configDiff += u.configDiff; anyDiff = true; }   // v3.73 분류 못 한 이름의 '설정값과 다름'(지금 코어는 모르는 배포판을 단정하지 않아 0 — 서버가 세면 그대로 받는다)
    configUnread += num(u.configUnread);
  }
  let omittedKinds = 0;
  if (om && num(om.count) > 0) {
    omittedKinds = num(om.kinds);
    const parts = [num(om.kinds) > 0 ? `종류 ${n(num(om.kinds))}가지` : '', num(om.names) > 0 ? `이름 · 버전 ${n(num(om.names))}가지` : ''].filter(Boolean).join(' · ');
    items.push({ name: `목록 상한으로 생략 — ${parts}`, version: null, count: num(om.count), alloc: om.alloc || null, unclassified: false, omitted: true });
    count += num(om.count); alloc = addAllocOut(alloc, om.alloc); appliance += num(om.appliance); addStatus(om.status); addManual(om.manual);
    if (Number.isFinite(om.configDiff)) { configDiff += om.configDiff; anyDiff = true; }
    configUnread += num(om.configUnread);
  }
  items.sort((a, b) => (a.omitted ? 1 : 0) - (b.omitted ? 1 : 0) || b.count - a.count || String(a.name).localeCompare(String(b.name)));
  // 가짓수 = 접힌 종류 + 생략된 종류 + 분류 못 한 이름(버전과 무관 — 서버가 센 전체 이름 수가 있으면 그것: 생략된 이름까지 · 5축 2회차 N4)
  const unNames = Number.isFinite(classify?.unclassifiedNames) ? classify.unclassifiedNames : new Set(un.map((u) => u.name)).size;
  return { shown, others: { count, alloc, items, kinds: rest.length + omittedKinds + unNames, omittedKinds, status, appliance, ...(manual.appliance || manual.general ? { manual } : {}), configDiff: anyDiff ? configDiff : null, configUnread } };
}

/** 합계 행의 '설정값과 다름' — 모든 종류 + 상한 생략분(보이는 칸의 합과 같다). 하나도 셀 수 없으면 null. */
export function totalConfigDiff(classify) {
  const xs = [...(Array.isArray(classify?.kinds) ? classify.kinds : []).map((k) => k?.configDiff), ...(Array.isArray(classify?.unclassified) ? classify.unclassified : []).map((u) => u?.configDiff), classify?.omitted?.configDiff].filter((x) => Number.isFinite(x));
  return xs.length ? xs.reduce((a, b) => a + b, 0) : null;
}

/**
 * 종류 행의 지원 상태 배지(일반 VM) + 어플라이언스 수 — lifeBadges 한 벌.
 *   수동 지정(시안 real-os-nature ③ 종류 표): 어플라이언스 배지 뒤 '· 수동 2'(note) · 일반 VM 으로 지정은 kindManualNote(이 표는 어플라이언스가 같은 칸의 배지라
 *   시안의 '왼쪽에' 대신 '지원 상태 수에 포함' — 사용자가 고른 글 '일반 VM 으로 지정 N 은 지원 상태 수에 포함' 그대로 · 2026-12-23).
 */
export function kindBadges(o) {
  const b = lifeBadges(o?.status, LIFE_SHORT);
  const ma = num(o?.manual?.appliance);
  if (num(o?.appliance) > 0) b.push({ key: 'appliance', text: '어플라이언스', count: num(o.appliance), tone: 'gray', ...(ma > 0 ? { note: `· 수동 ${n(ma)}` } : {}) });
  return b;
}
export function kindManualNote(o) {
  const g = num(o?.manual?.general);
  return g > 0 ? `일반 VM 으로 지정 ${n(g)} ${josa(n(g), '은', '는')} 지원 상태 수에 포함` : '';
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
