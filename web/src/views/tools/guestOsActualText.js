// views/tools/guestOsActualText.js — Guest OS 도구 실제 설치 OS VM 목록(실제 OS 4단계)의 순수 글. 판정은 서버(inventory/osActual.js) — 여기는 글만.
import { LIFE_TEXT, LIFE_TONE, LIFE_ORDER, REASON_TEXT } from './realOsProbeText.js';
import { dayStamp } from '../../dayStamp.js';

const n = (v) => (Number.isFinite(v) ? v : 0);

/** 칩(시안 ② — 전체 · 지원 종료 · 표준 지원 종료 · 최신 마이너 아님 · 설정값과 다름 · 확인 안 됨). 0 인 상태 칩은 숨기되 전체 · 확인 안 됨은 늘 보인다. */
export function actualChips(d) {
  const c = d?.counts || {};
  const list = [
    ['all', '전체'], ['ended', LIFE_TEXT.ended], ['standardEnded', '표준 지원 종료'], ['notLatestMinor', LIFE_TEXT.notLatestMinor],
    ['configDiff', '설정값과 다름'], ['unconfirmed', '확인 안 됨'],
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

/** 성격 · 제품 칸 — 어플라이언스(제품 이름 · 제조사) · 시스템 VM · 일반 VM. */
export function natureText(r) {
  if (r?.nature === 'appliance') {
    const p = r.product || {};
    return { badge: '어플라이언스', text: [p.vendor, p.name, p.version].filter(Boolean).join(' ') || '제품 정보' };
  }
  if (r?.nature === 'system') return { badge: '시스템 VM', text: '' };
  return { badge: null, text: '일반 VM' };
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
