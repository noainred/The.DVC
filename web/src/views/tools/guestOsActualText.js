// views/tools/guestOsActualText.js — Guest OS 도구 실제 설치 OS VM 목록(실제 OS 4단계)의 순수 글. 판정은 서버(inventory/osActual.js) — 여기는 글만.
import { LIFE_TEXT, LIFE_TONE, LIFE_ORDER, REASON_TEXT } from './realOsProbeText.js';
import { dayStamp } from '../../dayStamp.js';
import { toCsv } from '../../util/csv.js';   // v3.80 지정 목록 CSV — 수식 가드 한 벌

const n = (v) => (Number.isFinite(v) ? v : 0);

/** 칩(시안 ② — 전체 · 지원 종료 · 표준 지원 종료 · 최신 마이너 아님 · 설정값과 다름 · 확인 안 됨). 0 인 상태 칩은 숨기되 전체 · 확인 안 됨은 늘 보인다. */
export function actualChips(d) {
  const c = d?.counts || {};
  const list = [
    ['all', '전체'], ['ended', LIFE_TEXT.ended], ['standardEnded', '표준 지원 종료'], ['notLatestMinor', LIFE_TEXT.notLatestMinor],
    ['configDiff', '설정값과 다름'], ['unconfirmed', '확인 안 됨'], ['manual', '수동 지정'],   // v3.80 수동 지정 — 누르면 지정 목록
  ];
  return list.map(([key, label]) => ({ key, label, count: n(c[key]) })).filter((x) => x.key === 'all' || x.key === 'unconfirmed' || x.count > 0 || x.key === d?.chip);
}

/** 지원 상태 칸 — 배지(판정) · 어플라이언스 '제조사 관리' · 확인 안 됨 '판정 안 함' + 사유. sort 는 정렬 열쇠. */
export function statusBadge(r) {
  if (!r?.os) return { badge: false, text: '판정 안 함', sub: r?.reason ? (REASON_TEXT[r.reason] || r.reason) : null, sort: 'zz' };
  if (r.status === 'vendor') return { badge: true, text: '제조사 관리', tone: 'gray', sub: null, sort: 'y-vendor' };
  const t = LIFE_TEXT[r.status] || '기준 없음';
  const sub = r.end ? `${r.end} 까지` : null;
  // v3.71(5축 L8): 정렬 열쇠는 심한 순(LIFE_ORDER 순번) — 상태 키의 알파벳 순이 아니다
  const rank = LIFE_ORDER.indexOf(r.status);
  return { badge: true, text: t, tone: LIFE_TONE[r.status] || 'gray', sub, sort: `${String(rank >= 0 ? rank : 98).padStart(2, '0')}-${r.status}` };
}

const productText = (p) => (p && typeof p === 'object' ? [p.vendor, p.name, p.version].filter(Boolean).join(' ') : '');
/**
 * 성격 · 제품 칸 — 어플라이언스(제품 이름 · 제조사) · 시스템 VM · 일반 VM.
 *   v3.80: 수동 지정이면 manual(파란 '수동 지정' 표시) · sub = 지정자 · 날짜(관리자 판본에만 지정자) · 일반 VM 으로 지정했으면 '자동 판정은 어플라이언스(제품)'.
 */
export function natureText(r) {
  const manual = r?.manual === 'appliance' || r?.manual === 'general';
  const day = manual && Number.isFinite(r.manualAt) ? dayStamp(r.manualAt) : '';
  const who = manual ? [r.manualBy, day].filter(Boolean).join(' · ') : '';
  if (r?.nature === 'appliance') {
    const name = productText(r.product);
    return { badge: '어플라이언스', text: name || (manual ? '제품 이름 없음' : '제품 정보'), manual, sub: who || null };
  }
  if (r?.nature === 'system') return { badge: '시스템 VM', text: '', manual, sub: who || null };
  const autoSub = manual && r.auto === 'appliance' ? `자동 판정은 어플라이언스${productText(r.autoProduct) ? `(${productText(r.autoProduct)})` : ''}` : '';
  return { badge: null, text: '일반 VM', manual, sub: [autoSub, who].filter(Boolean).join(' · ') || null };
}

/* ───────────── v3.80 VM 성격 수동 지정(설계 docs/design/real-os-nature · 사용자 컨펌 2026-12-06) ───────────── */

/** 쓰기 결과 코드(서버 inventory/natureManual.js · routes/api/guestOsNature.js) — writeOutcome.js 에 넘긴다. */
export const NATURE_CODES = Object.freeze({ changed: 'nature-changed', unreadable: 'natureUnreadable' });
export const NATURE_LABEL = Object.freeze({ appliance: '어플라이언스', general: '일반 VM', auto: '자동 판정으로 되돌리기' });
/** 조사까지 붙인 성격(‘(으)로’ 를 쓰지 않는다) — 단추 · 결과 글. */
export const NATURE_TO = Object.freeze({ appliance: '어플라이언스로', general: '일반 VM 으로' });
/** 지원 상태 경고(Summary 4칸 중 경고 셋 — summaryOsActualText.supportCards 와 같은 집합). */
export const WARN_STATUS = Object.freeze(['ended', 'standardEnded', 'notLatestMinor']);
export const rowKey = (r) => `${r?.vcenterId}\n${r?.id}`;
/** 이 줄을 고를 수 없는 이유('' = 고를 수 있음) — 서버가 같은 이유로 전부 거절한다(고유 ID 없음 400 · 쓰기 범위 밖 403). */
export function pickBlock(r) {
  if (r?.noKey) return 'VM 고유 ID 를 읽지 못해 지정할 수 없음';
  if (r?.ro) return '쓰기 범위 밖';
  return '';
}
/**
 * 고른 줄의 성격을 바꾸면 지원 상태 경고 수가 어떻게 바뀌는가(순수 — 저장 전 미리 보기 · 서버와 같은 판정 재료: status · generalStatus · manual · auto).
 *   어플라이언스가 되는 줄은 지금 상태(status)가 경고에서 빠지고, 일반 VM 이 되는 줄은 '일반 VM 이라면' 의 상태(generalStatus)가 경고에 든다.
 *   확인 안 된 줄(OS 를 모름)은 경고 수와 무관하다 — 따로 센다.
 */
export function naturePreview(rows, nature) {
  const p = { n: 0, toAppliance: 0, toGeneral: 0, unchanged: 0, unconfirmed: 0, leave: {}, enter: {} };
  for (const r of Array.isArray(rows) ? rows : []) {
    p.n += 1;
    const before = r?.nature === 'appliance';
    const after = nature === 'appliance' ? true : nature === 'general' ? false : (r?.manual ? r.auto === 'appliance' : before);
    if (before === after) { p.unchanged += 1; continue; }
    if (!r?.os) p.unconfirmed += 1;
    if (after) { p.toAppliance += 1; if (r?.os && WARN_STATUS.includes(r.status)) p.leave[r.status] = (p.leave[r.status] || 0) + 1; }
    else { p.toGeneral += 1; if (r?.os && WARN_STATUS.includes(r.generalStatus)) p.enter[r.generalStatus] = (p.enter[r.generalStatus] || 0) + 1; }
  }
  return p;
}
const statusList = (m) => WARN_STATUS.filter((k) => m[k] > 0).map((k) => `${LIFE_TEXT[k]} ${m[k].toLocaleString('en-US')}`).join(' · ');
const sumOf = (m) => Object.values(m).reduce((a, b) => a + b, 0);
/** 미리 보기 글(한 줄 · **강조** 없음 — 화면이 굵게 할 곳을 나눈다): { lead, tail }. */
export function previewText(p) {
  if (!p || !p.n) return { lead: '', tail: '' };
  const parts = [];
  if (p.toAppliance) {
    const out = sumOf(p.leave);
    parts.push({ lead: out ? `지원 상태 경고에서 ${out.toLocaleString('en-US')}대가 빠집니다` : `어플라이언스가 ${p.toAppliance.toLocaleString('en-US')}대 늘어납니다`, tail: out ? statusList(p.leave) : '' });
  }
  if (p.toGeneral) {
    const inn = sumOf(p.enter);
    parts.push({ lead: inn ? `지원 상태 경고에 ${inn.toLocaleString('en-US')}대가 들어갑니다` : `어플라이언스가 ${p.toGeneral.toLocaleString('en-US')}대 줄어듭니다`, tail: inn ? statusList(p.enter) : '' });
  }
  if (!parts.length) return { lead: '판정이 바뀌는 VM 이 없습니다', tail: p.unchanged ? `이미 그 성격 ${p.unchanged.toLocaleString('en-US')}대` : '' };
  const extra = [p.unchanged ? `이미 그 성격 ${p.unchanged.toLocaleString('en-US')}대` : '', p.unconfirmed ? `OS 확인 안 됨 ${p.unconfirmed.toLocaleString('en-US')}대(경고 수와 무관)` : ''].filter(Boolean);
  return { lead: parts.map((x) => x.lead).join(' · '), tail: [...parts.map((x) => x.tail).filter(Boolean), ...extra].join(' · ') };
}
/**
 * 지정 칸이 보내는 본문(PUT /tools/guest-os/nature) — 대상은 VM id 로(서버가 고유 ID 를 찾는다) · 판 전제는 그 줄의 지정 판(없으면 null) ·
 *   제품 이름은 어플라이언스일 때만 · 되돌리기는 사유를 보내지 않는다(서버가 지웠던 지정의 사유를 감사에 남긴다).
 */
export function natureBody(rows, nature, product = '', reason = '') {
  return {
    nature, product: nature === 'appliance' ? String(product || '') : '', reason: nature === 'auto' ? '' : String(reason || ''),
    targets: (Array.isArray(rows) ? rows : []).map((r) => ({ vcenterId: r.vcenterId, vmId: r.id, expectRev: r.manual && Number.isFinite(r.manualRev) ? r.manualRev : null })),
  };
}
/** 지정 목록에서 고른 것의 대상(되돌리기 · 다시 확인) — 고유 ID 와 그 줄의 판. */
export const natureListTargets = (rows) => (Array.isArray(rows) ? rows : []).map((r) => ({ vcenterId: r.vcenterId, uuid: r.uuid, expectRev: r.rev }));
/** 처음 고를 성격 — 고른 줄이 모두 어플라이언스면 '일반 VM', 아니면 '어플라이언스'(요구 원문 방향). */
export function defaultNature(rows) {
  const xs = Array.isArray(rows) ? rows : [];
  return xs.length && xs.every((r) => r?.nature === 'appliance') ? 'general' : 'appliance';
}

/** 지정 목록 상태 글(서버 inventory/natureView.js state). */
export const NATURE_STATE_TEXT = Object.freeze({ review: '다시 확인', cleanup: '정리 대상', unknown: '확인 못 함', ok: '정상' });
export const NATURE_STATE_TONE = Object.freeze({ review: 'amber', cleanup: 'gray', unknown: 'gray', ok: '' });
/** 지정 목록 줄의 상태 설명(사유마다 한 줄). */
export function natureWhyText(row) {
  const out = [];
  for (const w of Array.isArray(row?.why) ? row.why : []) {
    if (w === 'osChanged') {
      const c = row.osChange || {};
      const d = Number.isFinite(c.at) ? dayStamp(c.at) : '';
      out.push(`지정한 뒤 OS 가 바뀜${c.from || c.to ? ` — ${c.from || '—'} → ${c.to || '—'}` : ''}${d ? ` (${d})` : ''}`);
    } else if (w === 'old') out.push(row.reviewedAt ? '마지막으로 확인한 지 1년이 넘음' : '지정한 지 1년이 넘음');
    else if (w === 'sameAsAuto') out.push('자동 판정과 같아짐 — 지워도 판정이 같습니다');
    else if (w === 'missing') out.push(`VM 이 인벤토리에 없음${Number.isFinite(row.lastSeenAt) ? ` — 마지막으로 본 날 ${dayStamp(row.lastSeenAt)}` : ''}`);
    else if (w === 'vcRemoved') out.push('vCenter 가 등록에서 빠짐');
  }
  if (row?.present === null) out.push('vCenter 를 다 읽지 못해 VM 이 있는지 모름');
  if (row?.osChangeUnread) out.push('OS 저장소를 읽지 못해 지정 뒤 OS 가 바뀌었는지 확인하지 못함');
  return out;
}
/** 목록 위 수(시안 ② 4칸) — 지정한 성격 · 다시 확인(사유별) · 정리 대상(사유별). */
export function natureKpis(rows) {
  const k = { appliance: 0, general: 0, review: 0, osChanged: 0, old: 0, cleanup: 0, sameAsAuto: 0, missing: 0 };
  for (const r of Array.isArray(rows) ? rows : []) {
    if (r?.nature === 'appliance') k.appliance += 1; else if (r?.nature === 'general') k.general += 1;
    const why = Array.isArray(r?.why) ? r.why : [];
    if (r?.state === 'review') { k.review += 1; if (why.includes('osChanged')) k.osChanged += 1; if (why.includes('old')) k.old += 1; }
    if (r?.state === 'cleanup') { k.cleanup += 1; if (why.includes('sameAsAuto')) k.sameAsAuto += 1; if (why.includes('missing') || why.includes('vcRemoved')) k.missing += 1; }
  }
  return k;
}
/** 지정 목록 CSV(엑셀) — 화면에 보이는 칸만(지정자 · 사유는 서버가 준 판본 그대로 — 관리자가 아니면 칸이 비어 있다) · 수식 가드는 공용 util/csv.js 한 벌. */
export function natureCsv(rows) {
  const head = ['vm', 'vcenter', 'uuid', 'nature', 'product', 'auto', 'os', 'state', 'why', 'reason', 'by', 'at', 'reviewed_by', 'reviewed_at'];
  const body = (Array.isArray(rows) ? rows : []).map((r) => [r.vmName, r.vcenterName || r.vcenterId, r.uuid, NATURE_LABEL[r.nature] || r.nature, r.product || '', r.auto ? NATURE_LABEL[r.auto] : '',
    r.vm ? `${r.vm.os || ''} ${r.vm.version ?? ''}`.trim() : '', NATURE_STATE_TEXT[r.state] || r.state, natureWhyText(r).join(' / '),
    r.reason ?? '', r.by ?? '', Number.isFinite(r.at) ? dayStamp(r.at) : '', r.reviewedBy ?? '', Number.isFinite(r.reviewedAt) ? dayStamp(r.reviewedAt) : '']);
  return `\ufeff${toCsv([head, ...body])}\r\n`;
}

/** 실제 OS · 버전 칸 — 종류 이름 + 버전 행(모르는 종류는 보고된 이름 그대로). 확인 안 됨은 ''. */
export function osCellText(r) {
  if (!r?.os) return '';
  return r.version ? `${r.os} ${r.version}` : r.os;
}

/** 커널 / 빌드 칸 — Windows 는 빌드(포인트 — 누적 업데이트까지), 그 밖은 커널. */
export function kernelText(r) {
  if (!r?.os) return '';
  if (r.build != null) return `빌드 ${r.point || r.build}`;
  return r.kernel || '';
}

/** 저장된 마지막 확인값이면 그 날짜 · 보고 형식 불완전 표지. */
export function observedText(r) {
  const parts = [];
  const day = Number.isFinite(r?.observedAt) ? dayStamp(r.observedAt) || null : null;   // v3.71(5축 H1): 로컬 날짜(UTC 날짜는 KST 아침 9시 전 관측을 하루 앞으로 보였다)
  // v3.71(반증 C): 지금 보고가 있지만 형식이 불완전해 마지막 확실한 판정을 쓴 VM — '지금 보고 없음' 과 구별(vcenter.md 4단계 표지)
  // 반증 2회차: Summary 출처 줄과 같은 갈래 — 지금 보고가 있지만 형식 불완전(liveUnsure) / 지금 보고 없음(그 뒤 저장 보고가 불완전하면 덧붙임)
  if (r?.source === 'stored' && r?.liveUnsure) parts.push(day ? `지금 보고 형식 불완전 — 마지막 확실한 판정 ${day}` : '지금 보고 형식 불완전 — 마지막 확실한 판정');
  else if (r?.source === 'stored') {
    if (day) parts.push(`마지막 확인 ${day}`);
    if (r?.newerUnsure) parts.push('그 뒤 보고 형식 불완전');
  }
  // v3.73(실제 OS 5단계): Tools 보고가 없어 게스트 안에서 직접 읽은 결과(실제 OS 스캔) — 출처와 마지막 성공 시각
  if (r?.source === 'guest') parts.push(day ? `게스트 조회 ${day}` : '게스트 조회');
  if (r?.uncertain) parts.push(r?.source === 'guest' ? '판정 불완전' : '확실하지 않은 판정(보고 형식 불완전)');
  return parts.join(' · ');
}
