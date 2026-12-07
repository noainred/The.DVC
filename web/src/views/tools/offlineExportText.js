// offlineExportText.js — 오프라인 포함 전체 내보내기 화면 규칙(순수). 서버 invarchive/rules.js 와 같은 글자 · 판정은 시험이 대조한다
// (offlineExportText.test.js). 설계 docs/design/offline-inventory-export/README.md(컨펌 2026-12-07).
// 실시간 칸(어디서 얻나)은 서버가 정해 응답에 싣는다 — 세대는 g.live(굳힐 때 붙인 칸은 copied) · 지금 값은 row.now.live(rules.currentLiveOf).
//   이 파일은 그 판정을 다시 하지 않고 그리기만 한다(5축 T5 — 판정 사본 금지).
import { numOrNull } from '../../numOrNull.js';
import { fmtBytes } from '../../util/fmt.js';

export const KIND_TEXT = Object.freeze({ latest: '최근본', daily: '일 세대', fail: '장애 직전', drop: '급변 직전' });
export const NOW_TEXT = Object.freeze({ fresh: '정상', old: '지금 값 아님', none: '값 없음', removed: '등록 해제됨', disabled: '비활성' });
export const NOW_TONE = Object.freeze({ fresh: 'var(--green)', old: 'var(--amber)', none: 'var(--red)', removed: 'var(--text-dim)', disabled: 'var(--text-dim)' });
export const WHY_TEXT = Object.freeze({ maintenance: '점검 중', unreachable: '접속 불가', stale: '보고 끊김', pending: '첫 수집 전', stopped: '긴급중단(수집 멈춤)', unknown: '상태 모름' });
export const FILE_TEXT = Object.freeze({
  vm: '01 VM — VM 전체 정보(지금 내보내기와 같은 열)', host: '02 가상화 호스트 — 클러스터 · 호스트별 시트', ds: '03 데이터스토어 — 용량 · 사용량 · 종류',
  net: '04 네트워크 — 포트 그룹 · VLAN', ipLedger: '05 IP 대장 — 그 vCenter 의 IP 대장(대역 정의는 지금 값)',
});
/** 급변 직전 세대를 기본으로 고르는 기간 — 이보다 오래된 급변은 '지금 값' 을 기본으로 둔다(사람이 고를 수는 있다). */
export const DROP_DEFAULT_MS = 24 * 3_600_000;

/** 시각(epoch ms) → 'YYYY-MM-DD HH:MM'(포탈 시각 — offsetMin). 못 읽으면 '—'. */
export function stampText(ms, offsetMin = 540) {
  const n = numOrNull(ms);
  if (n == null || n <= 0) return '—';
  return new Date(n + offsetMin * 60_000).toISOString().slice(0, 16).replace('T', ' ');
}
/** 바이트 → 사람이 읽는 크기(공용 util/fmt.js fmtBytes — 모르면 '—'). */
export const mbText = (b) => fmtBytes(b);

/** 세대 한 줄 글자 — '장애 직전 · 2026-12-04 02:40 · 실시간 칸'. */
export function genLabel(g, offsetMin = 540) {
  if (!g) return '';
  return `${KIND_TEXT[g.kind] || g.kind} · ${stampText(g.at ?? g.savedAt, offsetMin)}${g.live ? ' · 실시간 칸' : ''}`;
}

/**
 * vCenter 한 줄의 시점 선택지 — 지금 값(등록돼 있으면) · 세대(새것부터) · 추적 기록(있으면).
 * @returns {Array<{ value:string, label:string }>}
 */
export function sourceOptions(row, offsetMin = 540) {
  const out = [];
  // 선택 상자에 보이는 글자는 짧게(1440px 표 칸 약 235px — Chromium 측정에서 '보관본 · 일 세대 · 2026-12-07 22:' 까지만 보였다). 실시간 칸은 옆 열이 말한다.
  if (row?.registered && ['fresh', 'old'].includes(row.now?.state)) out.push({ value: 'current', label: row.now.state === 'fresh' ? '지금 값' : '마지막 값(지금 값 아님)' });
  for (const g of row?.archive?.gens || []) out.push({ value: `gen:${g.id}`, label: `${KIND_TEXT[g.kind] || g.kind} · ${stampText(g.at ?? g.savedAt, offsetMin)}` });
  if (row?.roster) out.push({ value: 'roster', label: 'VM 추적 기록(축약 9열)' });
  return out;
}

/** 아직 줄어든 채인가 — 실제로 준 쪽(VM · 호스트)에서 그 뒤 값(cur: { vms, hosts })이 급변 직전 세대가 적은 '줄어든 수' 이하인가(모르면 false). */
function stillLow(d, cur) {
  const dr = d?.drop;
  if (!dr || !cur) return false;
  const n = numOrNull;
  const fell = (from, to) => n(from) != null && n(to) != null && n(to) < n(from);
  const le = (a, b) => n(a) != null && n(b) != null && n(a) <= n(b);
  return (fell(dr.vmsFrom, dr.vmsTo) && le(cur.vms, dr.vmsTo)) || (fell(dr.hostsFrom, dr.hostsTo) && le(cur.hosts, dr.hostsTo));
}
/**
 * 기본 시점 — 반증 2회차 2-1: 데이터 시각이 가장 새 보관본을 고른다(장애 직전이라도 더 옛 값이면 고르지 않는다).
 *   접속 중: 지금 값. 단 하루(DROP_DEFAULT_MS) 안에 급변이 있었고 지금도 줄어든 채면 급변 직전.
 *   끊김: 끊긴 시각 앞뒤 하루 안의 급변 직전이 있고 가장 새 보관본도 줄어든 채면 급변 직전, 아니면 데이터 시각이 가장 새 보관본(장애 직전 · 최근본 · 일 세대).
 *   보관본이 없으면 추적 기록 → 지금 서빙 중인 마지막 값 · 아무것도 없으면 ''.
 */
export function defaultSource(row, now = Date.now()) {
  const gens = (row?.archive?.gens || []).slice();
  const drops = gens.filter((g) => g.kind === 'drop').sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
  if (row?.now?.state === 'fresh') {
    const d = drops.find((g) => now - (g.savedAt || 0) <= DROP_DEFAULT_MS);
    return d && stillLow(d, row.now) ? `gen:${d.id}` : 'current';
  }
  const best = gens.filter((g) => g.kind !== 'drop').sort((a, b) => ((b.at ?? -Infinity) - (a.at ?? -Infinity)) || ((b.savedAt || 0) - (a.savedAt || 0)))[0] || null;
  const ref = numOrNull(row?.archive?.downAt) ?? now;
  const d = drops.find((g) => Math.abs(ref - (g.savedAt || 0)) <= DROP_DEFAULT_MS);
  if (d && (!best || stillLow(d, best))) return `gen:${d.id}`;
  if (best) return `gen:${best.id}`;
  if (drops[0]) return `gen:${drops[0].id}`;
  if (row?.roster) return 'roster';
  return row?.registered && row?.now?.state === 'old' ? 'current' : '';
}
/** 처음 화면을 열 때 고른 채로 둘까 — 끊긴 · 값 없는 등록 vCenter 만(정상 · 비활성 · 등록 해제는 사람이 고른다 — 반증 2회차 추정 항목). */
export function defaultOn(row, source) {
  return !!source && !!row?.registered && ['old', 'none'].includes(row?.now?.state);
}

/** 지금 상태 한 줄 — '정상 · 18:10 수집' · '접속 불가 · 12-04 02:40 부터'. */
export function nowText(row, offsetMin = 540) {
  const n = row?.now || {};
  if (n.state === 'fresh') return `정상 · ${stampText(n.at, offsetMin)} 수집`;
  if (n.state === 'removed') return `등록 해제됨 · ${stampText(row?.archive?.removedAt, offsetMin)}`;
  const why = WHY_TEXT[n.why] || n.whyText || n.why || '';
  const since = row?.archive?.downAt;
  return `${NOW_TEXT[n.state] || n.state}${why ? ` · ${why}` : ''}${since ? ` · ${stampText(since, offsetMin)} 부터` : ''}`;
}

/** 실시간 전용 칸 글자 — 고른 시점 기준. */
export const LIVE_MODE_TEXT = Object.freeze({
  query: '내려받을 때 조회', 'edge-none': '수집 안 됨 — 엣지 위임 vCenter(중앙은 로그인하지 않음) · 엣지가 올린 조회분 없음',
  none: '조회하지 않음 — ‘수집 안 됨’(정상이 아닌 vCenter 에는 로그인하지 않음)',
});
export function liveText(row, source, offsetMin = 540) {
  if (source === 'current') {
    const l = row?.now?.live || { mode: 'none' };
    if (l.mode === 'edge') return `엣지가 올린 조회분 · ${stampText(l.at, offsetMin)}`;
    return LIVE_MODE_TEXT[l.mode] || LIVE_MODE_TEXT.none;
  }
  if (source === 'roster') return '없음 — 9개 열만';
  const g = (row?.archive?.gens || []).find((x) => `gen:${x.id}` === source);
  if (!g) return '—';
  if (!g.live) return '보관 안 됨 — ‘수집 안 됨’';
  return `${g.live.copied ? '앞선 일 세대' : '보관됨'} · ${stampText(g.live.at, offsetMin)} 조회분${g.live.src === 'edge' ? '(엣지)' : ''}`;
}

/** 고른 것 세기 — { total, current, archived, roster, none }(시점이 다른 자료끼리 더하지 않는다). */
export function pickCounts(rows, picks) {
  const c = { total: 0, current: 0, archived: 0, roster: 0, none: 0 };
  for (const r of rows || []) {
    const p = picks?.[r.id];
    if (!p?.on) continue;
    c.total += 1;
    if (!p.source) c.none += 1;
    else if (p.source === 'current') c.current += 1;
    else if (p.source === 'roster') c.roster += 1;
    else c.archived += 1;
  }
  return c;
}

/** 설정 칸 문제 — 서버 LIMITS([기본, 최소, 최대])로 본다(숫자를 박지 않는다). 없으면 ''. */
export function settingIssue(key, value, limits) {
  if (key === 'dailyTime') return /^([01]\d|2[0-3]):([0-5]\d)$/.test(String(value || '')) ? '' : 'HH:MM(00:00~23:59)';
  const lim = limits?.[key];
  if (!Array.isArray(lim)) return '';
  const n = typeof value === 'number' ? value : String(value ?? '').trim() === '' ? NaN : Number(value);
  return Number.isInteger(n) && n >= lim[1] && n <= lim[2] ? '' : `${lim[1]}~${lim[2]} 정수`;
}
