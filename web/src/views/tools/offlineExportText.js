// offlineExportText.js — 오프라인 포함 전체 내보내기 화면 규칙(순수). 서버 invarchive/rules.js 와 같은 글자 · 판정은 시험이 대조한다
// (offlineExportText.test.js). 설계 docs/design/offline-inventory-export/README.md(컨펌 2026-12-07).

export const KIND_TEXT = Object.freeze({ latest: '최근본', daily: '일 세대', fail: '장애 직전', drop: '급변 직전' });
export const NOW_TEXT = Object.freeze({ fresh: '정상', old: '지금 값 아님', none: '값 없음', removed: '등록 해제됨', disabled: '비활성' });
export const NOW_TONE = Object.freeze({ fresh: 'var(--green)', old: 'var(--amber)', none: 'var(--red)', removed: 'var(--text-dim)', disabled: 'var(--text-dim)' });
export const WHY_TEXT = Object.freeze({ maintenance: '점검 중', unreachable: '접속 불가', stale: '보고 끊김', pending: '첫 수집 전', unknown: '상태 모름' });
export const FILE_TEXT = Object.freeze({
  vm: '01 VM — VM 전체 정보(지금 내보내기와 같은 열)', host: '02 가상화 호스트 — 클러스터 · 호스트별 시트', ds: '03 데이터스토어 — 용량 · 사용량 · 종류',
  net: '04 네트워크 — 포트 그룹 · VLAN', ipLedger: '05 IP 대장 — 그 vCenter 의 IP 대장(대역 정의는 지금 값)',
});
/** 급변 직전 세대를 기본으로 고르는 기간 — 이보다 오래된 급변은 '지금 값' 을 기본으로 둔다(사람이 고를 수는 있다). */
export const DROP_DEFAULT_MS = 24 * 3_600_000;

/** 시각(epoch ms) → 'YYYY-MM-DD HH:MM'(포탈 시각 — offsetMin). 못 읽으면 '—'. */
export function stampText(ms, offsetMin = 540) {
  const n = Number(ms);
  if (ms == null || ms === '' || !Number.isFinite(n) || n <= 0) return '—';
  return new Date(n + offsetMin * 60_000).toISOString().slice(0, 16).replace('T', ' ');
}
/** 바이트 → 'N.N MB'(모르면 '—'). */
export function mbText(b) {
  const n = Number(b);
  if (b == null || b === '' || !Number.isFinite(n) || n < 0) return '—';
  return n >= 1_048_576 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
}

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
  if (row?.registered && ['fresh', 'old'].includes(row.now?.state)) out.push({ value: 'current', label: row.now.state === 'fresh' ? '지금 값' : '지금 서빙 중인 마지막 값(지금 값 아님)' });
  for (const g of row?.archive?.gens || []) out.push({ value: `gen:${g.id}`, label: `보관본 · ${genLabel(g, offsetMin)}` });
  if (row?.roster) out.push({ value: 'roster', label: 'VM 추적 기록(축약 9열)' });
  return out;
}

/**
 * 기본 시점 — 접속 중이면 지금 값(최근 24시간 안에 급변이 있었으면 급변 직전) · 끊겼으면 장애 직전 → 가장 새 세대 · 보관본이 없으면 추적 기록 · 아무것도 없으면 ''.
 */
export function defaultSource(row, now = Date.now()) {
  const gens = (row?.archive?.gens || []).slice().sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
  if (row?.now?.state === 'fresh') {
    const d = gens.find((g) => g.kind === 'drop' && now - (g.savedAt || 0) <= DROP_DEFAULT_MS);
    return d ? `gen:${d.id}` : 'current';
  }
  const f = gens.find((g) => g.kind === 'fail');
  if (f) return `gen:${f.id}`;
  if (gens[0]) return `gen:${gens[0].id}`;
  if (row?.roster) return 'roster';
  return row?.registered && row?.now?.state === 'old' ? 'current' : '';
}

/** 지금 상태 한 줄 — '정상 · 18:10 수집' · '접속 불가 · 12-04 02:40 부터'. */
export function nowText(row, offsetMin = 540) {
  const n = row?.now || {};
  if (n.state === 'fresh') return `정상 · ${stampText(n.at, offsetMin)} 수집`;
  if (n.state === 'removed') return `등록 해제됨 · ${stampText(row?.archive?.removedAt, offsetMin)}`;
  const why = WHY_TEXT[n.why] || n.why || '';
  const since = row?.archive?.downAt;
  return `${NOW_TEXT[n.state] || n.state}${why ? ` · ${why}` : ''}${since ? ` · ${stampText(since, offsetMin)} 부터` : ''}`;
}

/** 실시간 전용 칸 글자 — 고른 시점 기준. */
export function liveText(row, source, offsetMin = 540) {
  if (source === 'current') return row?.now?.state === 'fresh' ? '내려받을 때 조회' : '조회하지 않음 — ‘수집 안 됨’(끊긴 vCenter)';
  if (source === 'roster') return '없음 — 9개 열만';
  const g = (row?.archive?.gens || []).find((x) => `gen:${x.id}` === source);
  if (!g) return '—';
  if (g.live) return `보관됨 · ${stampText(g.live.at, offsetMin)} 조회분`;
  // 최근본만 빌린다 — 그 데이터 시각(at) 이전의 가장 새 일 세대(서버 store.nearestDailyWithLive 와 같은 규칙 · 반증 M3)
  const cut = g.at ?? g.savedAt ?? 0;
  const daily = (row.archive.gens || []).filter((x) => x.kind === 'daily' && x.live && (x.at ?? x.savedAt ?? 0) <= cut).sort((a, b) => (b.at ?? b.savedAt ?? 0) - (a.at ?? a.savedAt ?? 0))[0];
  return daily ? `앞선 일 세대 · ${stampText(daily.live.at, offsetMin)} 조회분` : '보관 안 됨 — ‘수집 안 됨’';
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
