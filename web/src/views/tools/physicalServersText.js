/**
 * 물리서버 관리(#/tools/physical-servers) — 글자·필터·묶음·CSV(순수). 시안 docs/design/physical-server.
 *
 * ⚠ 상태·부품·흡기·구분 판정은 서버(`server/src/idrac/physicalBoard.js`)가 한다. 이 파일은 그 결과를 거르고 묶고 글자로 바꿀 뿐이다.
 * ⚠ KPI 는 서버가 낸 법인 요약(`corps`·`totals`)을 그대로 쓴다 — 화면이 합계를 다시 계산하지 않는다(부분 합 판정을 두 벌로 만들지 않게).
 * ⚠ 못 읽은 값은 '—' 이고 단위를 붙이지 않는다. null 은 정렬에서 항상 뒤로(STable 규약 — data-sort 를 비운다).
 */
import { toCsv } from '../../util/csv.js';

export const ALL_CORPS = '__all__';
export const UNASSIGNED_CORP = '__unassigned__';
export const STATUS_KEYS = Object.freeze(['fault', 'warn', 'unknown', 'ok']);
export const STATUS_TEXT = Object.freeze({ fault: '장애', warn: '주의', unknown: '못 읽음', ok: '정상' });
export const STATUS_COLOR = Object.freeze({ fault: 'var(--red)', warn: 'var(--amber)', unknown: 'var(--text-faint)', ok: 'var(--green)' });
export const KIND_TEXT = Object.freeze({ virt: '가상화', baremetal: '베어메탈' });
/** 부품 칩 이름 — 시안의 네 종류를 앞에, 나머지는 partfault 종류 이름. */
export const PART_CHIP_TEXT = Object.freeze({
  psu: '전원', disk: '디스크', dimm: '메모리', fan: '팬', cpu: 'CPU', gpu: 'GPU', controller: '컨트롤러', nic: 'NIC',
  pcie: 'PCIe', battery: '배터리', sensor: '센서', other: '기타',
});
const CHIP_ORDER = ['psu', 'disk', 'dimm', 'fan'];

export const WHY_TEXT = Object.freeze({
  'part-fault': '부품 장애가 있습니다',
  'part-warn': '부품 경고가 있습니다',
  'inlet-high': '흡기 온도가 권장 범위(27℃)를 넘었습니다',
  'parts-unjudged': '부품 상태를 판정하지 못했습니다',
  'parts-stale': '부품 인벤토리가 오래됐습니다',
});

export const BUILTIN_VIEWS = Object.freeze([
  { id: 'cpu70', label: 'CPU 70% 이상', test: (r) => r.cpu != null && r.cpu >= 70 },
  { id: 'inlet28', label: '흡기 28℃ 이상', test: (r) => r.inlet != null && r.inlet >= 28 },
  { id: 'off', label: '전원 꺼짐', test: (r) => r.powerState === 'off' },
]);

const str = (v) => String(v ?? '').trim();
export const dash = (v) => (v == null || v === '' ? '—' : String(v));
export const pctText = (v) => (v == null ? '—' : `${Math.round(v)}%`);
export const tempText = (v) => (v == null ? '—' : `${Math.round(v * 10) / 10}℃`);
export const wattsText = (v) => (v == null ? '—' : `${Math.round(v).toLocaleString('ko-KR')} W`);
export const kwText = (w) => (w == null ? '—' : `${(w / 1000).toFixed(w >= 100_000 ? 0 : 1)} kW`);
export const powerStateText = (p) => (p === 'on' ? '켜짐' : p === 'off' ? '꺼짐' : p === 'other' ? '기타' : '—');
export const pctOf = (n, total) => (total > 0 ? Math.round((n / total) * 100) : null);

/** 위치 — iDRAC 스캔 사이트(데이터센터). 모르면 '—'(법인 이름으로 채우지 않는다 — 법인 칸과 같은 글자가 되고 '위치' 라고 지어내게 된다).
 *  랙은 수집하지 않는다(사용자 결정으로 1차 제외). */
export const locationText = (r) => str(r?.site) || '—';

export function whyText(r) {
  const w = Array.isArray(r?.why) ? r.why : [];
  return w.map((k) => WHY_TEXT[k] || k).join(' · ') || STATUS_TEXT[r?.status] || '';
}

/** 부품 칩 — 이상 종류만(정상 종류는 칩을 만들지 않는다). 판정 못 한 서버는 빈 배열 + 화면이 '판정 불가'. */
export function partChips(parts) {
  if (!parts || !parts.judged) return [];
  const bk = parts.badKinds && typeof parts.badKinds === 'object' ? parts.badKinds : {};
  const keys = Object.keys(bk).sort((a, b) => ((CHIP_ORDER.indexOf(a) + 1 || 99) - (CHIP_ORDER.indexOf(b) + 1 || 99)) || a.localeCompare(b));
  return keys.map((k) => ({ kind: k, state: bk[k] === 'fault' ? 'fault' : 'warn', text: PART_CHIP_TEXT[k] || k }));
}

/** KPI 원천 — 선택한 법인의 서버 요약(없으면 전체). */
export function summaryOf(data, corpId) {
  if (!data) return null;
  if (!corpId || corpId === ALL_CORPS) return data.totals || null;
  return (data.corps || []).find((c) => c.id === corpId) || null;
}

/** 검색 — 이름·서비스 태그·iDRAC 주소·모델(대소문자 무시). */
export function matchesQuery(r, q) {
  const t = str(q).toLowerCase();
  if (!t) return true;
  return [r.name, r.serviceTag, r.host, r.model].some((v) => str(v).toLowerCase().includes(t));
}

/**
 * @param {Array} rows
 * @param {{corp?:string, status?:string, kind?:string, q?:string, views?:Array<{test:Function}>}} f
 */
export function filterRows(rows, f = {}) {
  const views = Array.isArray(f.views) ? f.views : [];
  return (rows || []).filter((r) => (!f.corp || f.corp === ALL_CORPS || r.corpId === f.corp)
    && (!f.status || f.status === 'all' || r.status === f.status)
    && (!f.kind || f.kind === 'all' || r.kind === f.kind)
    && matchesQuery(r, f.q)
    && views.every((v) => v.test(r)));
}

/** 확인이 필요한 서버(장애·주의·못 읽음)와 정상을 가른다. 이슈는 상태 순. */
export function splitIssues(rows) {
  const issues = []; const ok = [];
  for (const r of rows || []) (r.status === 'ok' ? ok : issues).push(r);
  const rank = (s) => STATUS_KEYS.indexOf(s);
  issues.sort((a, b) => rank(a.status) - rank(b.status) || str(a.name).localeCompare(str(b.name)));
  return { issues, ok };
}

const GROUP_OF = {
  site: (r) => [str(r.site) || '—', str(r.site) || '(위치 정보 없음)'],
  model: (r) => [str(r.model) || '—', str(r.model) || '(모델 미상)'],
  kind: (r) => [r.kind, KIND_TEXT[r.kind] || r.kind],
  corp: (r) => [r.corpId, r.corpName],
};
export const GROUP_TEXT = Object.freeze({ site: '데이터센터', model: '모델', kind: '구분', corp: '법인' });

/** 정상 묶음 — 대수·평균 CPU(읽은 서버만)·전력 합(읽은 서버만, 부분이면 partial). 대수 많은 순. */
export function groupRows(rows, by = 'site') {
  const keyOf = GROUP_OF[by] || GROUP_OF.site;
  const m = new Map();
  for (const r of rows || []) {
    const [k, label] = keyOf(r);
    let g = m.get(k);
    if (!g) { g = { key: String(k), label: label || '—', rows: [], cpuSum: 0, cpuN: 0, watts: 0, wattsN: 0 }; m.set(k, g); }
    g.rows.push(r);
    if (r.cpu != null) { g.cpuSum += r.cpu; g.cpuN += 1; }
    if (r.watts != null) { g.watts += r.watts; g.wattsN += 1; }
  }
  return [...m.values()].map((g) => ({
    key: g.key, label: g.label, rows: g.rows, count: g.rows.length,
    cpuAvg: g.cpuN ? Math.round((g.cpuSum / g.cpuN) * 10) / 10 : null,
    watts: g.wattsN ? g.watts : null, wattsPartial: g.wattsN > 0 && g.wattsN < g.rows.length,
  })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

/** 법인 메뉴 칩 — 이슈 많은 순은 서버가 정했다(corps 순서 그대로). 맨 앞은 '전체 법인'. */
export function corpChips(data) {
  const t = data?.totals || {};
  const all = { id: ALL_CORPS, name: '전체 법인', total: t.total || 0, fault: t.fault || 0, warn: t.warn || 0, unknown: t.unknown || 0 };
  return [all, ...(data?.corps || []).map((c) => ({ id: c.id, name: c.name, total: c.total, fault: c.fault, warn: c.warn, unknown: c.unknown, sites: c.sites || [] }))];
}

export function corpChipTitle(c) {
  const bits = [`${c.name} — ${c.total}대`];
  if (c.fault) bits.push(`장애 ${c.fault}`);
  if (c.warn) bits.push(`주의 ${c.warn}`);
  if (c.unknown) bits.push(`못 읽음 ${c.unknown}`);
  if (!c.fault && !c.warn && !c.unknown && c.total) bits.push('모두 정상');
  return bits.join(' · ');
}

/** 전력 KPI 보조 문구 — 못 읽은 서버가 있으면 부분 합임을 밝힌다. */
export function wattsNote(s) {
  if (!s) return '';
  if (s.watts == null) return s.total ? `${s.total}대 모두 못 읽음` : '';
  return s.wattsPartial ? `부분 합 · ${s.wattsMeasured}대 측정 · ${s.wattsUnread}대 못 읽음` : `${s.wattsMeasured}대 측정`;
}
export function inletNote(s) {
  if (!s) return '';
  if (s.inletAvg == null) return s.total ? `${s.total}대 모두 못 읽음` : '';
  return s.inletUnread ? `${s.inletMeasured}대 평균 · ${s.inletUnread}대 못 읽음` : `${s.inletMeasured}대 평균`;
}

/** iDRAC 웹 주소 — 등록값에 스킴·꼬리 슬래시가 붙어 있어도 정리(상세 모달과 같은 규칙). 없으면 ''. */
export function bmcUrl(host) {
  let h = str(host);
  if (/^https?:\/\//i.test(h)) h = h.replace(/^https?:\/\//i, '');
  while (h.endsWith('/')) h = h.slice(0, -1);
  if (!h || /[\s"'<>]/.test(h)) return '';
  return `https://${h}`;
}

export function csvOf(rows) {
  const head = ['상태', '서버', '서비스 태그', '법인', '위치', '모델', '구분', 'CPU %', '흡기 ℃', '전력 W', '전원', '부품 이상', 'iDRAC 주소', 'iDRAC 펌웨어', '사유'];
  const cell = (v) => (v == null ? '' : String(v));
  const body = (rows || []).map((r) => [
    STATUS_TEXT[r.status] || r.status, r.name, r.serviceTag, r.corpName, locationText(r), r.model, KIND_TEXT[r.kind] || r.kind,
    r.cpu, r.inlet, r.watts, powerStateText(r.powerState) === '—' ? '' : powerStateText(r.powerState),
    r.parts?.judged ? (partChips(r.parts).map((c) => c.text).join(' ') || '이상 없음') : '판정 불가',
    r.host, r.idracFw, whyText(r),
  ].map(cell));
  return toCsv([head, ...body]);
}

/* ── 저장한 보기(브라우저에만 저장 — 서버 설정이 아니다) ─────────────────────── */
export const SAVED_VIEWS_KEY = 'pboard.savedViews.v1';
export const SAVED_VIEWS_MAX = 12;
/** 저장 형태를 검증한다 — 손상·다른 모양이면 빈 목록. */
export function parseSavedViews(text) {
  try {
    const a = JSON.parse(text || '[]');
    if (!Array.isArray(a)) return [];
    return a.filter((v) => v && typeof v === 'object' && typeof v.id === 'string' && typeof v.label === 'string')
      .slice(0, SAVED_VIEWS_MAX)
      .map((v) => ({ id: v.id.slice(0, 40), label: v.label.slice(0, 40), status: STATUS_KEYS.includes(v.status) ? v.status : 'all', kind: ['virt', 'baremetal'].includes(v.kind) ? v.kind : 'all', q: str(v.q).slice(0, 80) }));
  } catch { return []; }
}
export function savedViewLabel(f) {
  const bits = [];
  if (f.status && f.status !== 'all') bits.push(STATUS_TEXT[f.status]);
  if (f.kind && f.kind !== 'all') bits.push(KIND_TEXT[f.kind]);
  if (str(f.q)) bits.push(`‘${str(f.q).slice(0, 20)}’`);
  return bits.join(' · ') || '전체';
}
