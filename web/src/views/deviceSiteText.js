// 결정 D4 2단계: 장비 → 데이터센터(물리) 연결 카드(DeviceSiteCard.jsx)의 순수 판정 · 문구. 시험은 deviceSiteText.test.js.

export const DEVICE_KIND_LABEL = Object.freeze({ storage: '스토리지', sanswitch: 'SAN 스위치', pdu: 'PDU' });

/** 그 법인의 사이트(대소문자 무시 — 서버 sameCorp 와 같은 기준). 법인이 없으면 빈 목록. */
export function sitesOfCorp(sites, corp) {
  const c = String(corp ?? '').toLowerCase();
  if (!c) return [];
  return (Array.isArray(sites) ? sites : []).filter((x) => String(x?.corpId ?? '').toLowerCase() === c);
}

/**
 * 표 줄 — 종류 · 법인 · 찾기 필터. corp 'all' = 모두 · '' = 법인 미지정만.
 * @param {{devices?:object[]}|null} data GET /admin/datacenters/device-sites 응답
 */
export function deviceSiteRows(data, { kind = 'all', corp = 'all', q = '' } = {}) {
  const needle = String(q || '').trim().toLowerCase();
  return (data?.devices || []).filter((d) => (kind === 'all' || d.kind === kind)
    && (corp === 'all' || String(d.corp || '').toLowerCase() === String(corp).toLowerCase())
    && (!needle || `${d.name} ${d.host}`.toLowerCase().includes(needle)))
    .map((d) => ({ ...d, kindLabel: DEVICE_KIND_LABEL[d.kind] || d.kind }));
}

/** 저장 응답 → 한 줄 문구(건너뛴 것을 숨기지 않는다). */
export function deviceSiteSaveText(r) {
  if (!r || typeof r !== 'object') return '저장 결과를 알 수 없습니다.';
  if (!r.ok) return `저장하지 못했습니다: ${r.reason || '알 수 없는 오류'}`;
  const skip = [
    r.unknownDevice ? `등록부에 없는 장비 ${r.unknownDevice}` : '',
    r.unknownSite ? `없는 데이터센터 ${r.unknownSite}` : '',
    r.noCorp ? `법인 미지정 장비 ${r.noCorp}` : '',
    r.corpMismatch ? `다른 법인의 데이터센터 ${r.corpMismatch}` : '',
    r.malformed ? `형식 오류 ${r.malformed}` : '',
  ].filter(Boolean).join(' · ');
  const pruned = r.pruned ? ` · 지워진 장비의 옛 연결 ${r.pruned}건 정리` : '';
  return `${r.changed || 0}건 저장했습니다${skip ? ` · 건너뜀 — ${skip}` : ''}${pruned}.`;
}

/** 법인(소문자) → 사이트 목록 — 표가 행마다 거르지 않게 한 번만 만든다. */
export function sitesByCorp(sites) {
  const m = new Map();
  for (const x of Array.isArray(sites) ? sites : []) {
    const k = String(x?.corpId ?? '').toLowerCase(); if (!k) continue;
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(x);
  }
  return m;
}

/**
 * 저장할 [key, siteId] — 바뀐 것 + '연결이 풀림'(stale) 항목을 '(미지정)' 으로 고른 것(저장값이 남아 있어 지워야 한다 — 반증 2).
 * @param {Record<string,string>} dirty key → 고른 siteId
 * @param {{siteAssign?:object, stale?:object}|null} data
 */
export function dirtyEntries(dirty, data) {
  return Object.entries(dirty || {}).filter(([k, v]) => (data?.siteAssign?.[k] || '') !== v || (!v && data?.stale?.[k] != null));
}
