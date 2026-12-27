/**
 * snapText.js — 특수 기능 ‘스냅샷 있는 VM’ 화면의 순수 로직(v3.26.0 · 설계 docs/design/snapshots).
 *
 * 판정은 서버(snaphist/view.js — hygieneFindings)가 한다. 여기서는 서버가 준 sig · band · judged 로 **거르고 · 묶고 · 세기만** 한다
 * (판정 코어는 하나 — 루트 CLAUDE.md). 못 읽은 값(null)은 합에 넣지 않고 따로 센다 · 정렬에서는 늘 뒤로.
 */
import { numOrNull } from '../../../numOrNull.js';
import { unitText } from '../../unitText.js';
import { writeOutcome, statusWrite } from '../../../writeOutcome.js';   // v3.80 쓰기 결과 판정 한 벌

export const BANDS = Object.freeze(['d90', 'd30', 'd7', 'new', 'skip', 'unk']);
export const BAND_COLOR = Object.freeze({ new: '#4b7bb8', d7: '#f59e0b', d30: '#f0865a', d90: '#ef4444', skip: '#64748b', unk: '#475569' });
export const BAND_FG = Object.freeze({ new: '#c3cfe2', d7: '#fcd34d', d30: '#fdba74', d90: '#fca5a5', skip: '#c3cfe2', unk: '#8b9bb4' });

/** 나이 구간 이름 — 기준 일수 · 경계는 응답의 thresholds 값(화면에 숫자를 박지 않는다). */
export function bandLabels(th) {
  const a = numOrNull(th?.snapAgeDays); const [e1, e2] = th?.ageEdgesDays || [];
  return {
    new: a != null ? `${a}일 미만` : '기준 미만', d7: a != null ? `${a}–${e1}일` : `${e1}일 미만`, d30: `${e1}–${e2}일`, d90: `${e2}일 이상`,
    skip: '판정 안 함', unk: '생성일 못 읽음',
  };
}

/** 빠른 보기(칩) — 한 번에 하나. */
export const VIEWS = Object.freeze([
  ['all', '전체'], ['old', '사내 기준 넘김'], ['h72', '72시간 넘김'], ['first', '먼저 볼 것'], ['cons', '통합 필요'], ['backup', '백업 도구가 남긴 것'], ['off', '전원 꺼짐'], ['skip', '판정 안 함'],
]);
export const VIEW_KEYS = Object.freeze(VIEWS.map(([k]) => k));

/** 신호(패널) — 누르면 그 신호만 본다. grow 는 이력 DB 가 있을 때만(값이 없으면 숨긴다). */
export function signalDefs(th) {
  const a = numOrNull(th?.snapAgeDays);
  return [
    ['old', `사내 기준(${a != null ? `${a}일` : '설정 없음'})을 넘김`, '‘VM 구성 점검’ · ‘오래된 스냅샷’ 카드와 같은 판정', '#fbbf24'],
    ['h72', `VMware 권고(${unitText(th?.adviseHours ?? 72, '시간')})를 넘김`, '참고선 — 판정은 사내 기준입니다', '#fde68a'],
    ['count', `한 VM 에 ${unitText(th?.snapCount, '개')} 넘음`, '줄기가 길수록 디스크 입출력이 느려집니다', '#fdba74'],
    ['size', `${unitText(th?.snapSizeGB, ' GB')} 넘음`, '크기 기준', '#93c5fd'],
    ['ds', `데이터스토어 사용 ${unitText(th?.dsHighPct ?? 85, '%')} 이상`, '스냅샷이 커지면 그 데이터스토어가 찹니다', '#fca5a5'],
    ['cons', '디스크 통합 필요', 'vCenter 가 ‘통합 필요’ 로 표시한 VM', '#fca5a5'],
    ['backup', '백업 도구가 남긴 임시 스냅샷', '백업이 끝났는데 남아 있을 수 있습니다', '#d8b4fe'],
    ['mem', '메모리까지 담은 스냅샷', '켜진 채로 찍어 파일이 메모리 크기만큼 더 큽니다', '#d8b4fe'],
    ['grow', '7일 사이 10 GB 넘게 커짐', '스냅샷 이력으로 셉니다', '#fca5a5'],
    ['noDesc', '설명이 없음', '왜 만들었는지 적혀 있지 않습니다', '#c3cfe2'],
  ];
}
export const SIGNAL_KEYS = Object.freeze(['old', 'h72', 'count', 'size', 'ds', 'cons', 'backup', 'mem', 'grow', 'noDesc']);
export const GROW_GB = 10;

/** 항목이 이 보기 · 신호에 드는가. grow 는 change(이력)가 있어야 판정한다. */
export function matchKey(it, key, change = null) {
  const s = it?.sig || {};
  switch (key) {
    case 'all': return true;
    case 'old': return s.age === true;
    case 'h72': return s.h72 === true;
    case 'first': return s.age === true && (s.size === true || s.ds === true || s.cons === true);
    case 'count': return s.count === true;
    case 'size': return s.size === true;
    case 'ds': return s.ds === true;
    case 'cons': return s.cons === true;
    case 'backup': return s.backup === true;
    case 'mem': return s.mem === true;
    case 'noDesc': return s.noDesc === true;
    case 'off': return it?.powerState != null && it.powerState !== 'POWERED_ON';
    case 'skip': return it?.judged === false;
    case 'grow': { const c = change?.get?.(changeKey(it)); return !!c && c.kind === 'grew' && c.gb >= GROW_GB; }
    default: return false;
  }
}

export const changeKey = (it) => `${it?.vcenterId}\n${it?.id}`;

/** 정렬 — 못 읽은 값(null)은 방향과 무관하게 늘 뒤. */
export function sortItems(items, key, dir, change = null) {
  const val = {
    name: (x) => String(x.name || '').toLowerCase(), oldest: (x) => (x.oldestName == null ? null : String(x.oldestName).toLowerCase()),
    days: (x) => numOrNull(x.days), count: (x) => numOrNull(x.snapshotCount), gb: (x) => numOrNull(x.snapGB),
    chg: (x) => { const c = change?.get?.(changeKey(x)); return c && c.gb != null ? c.gb : null; },
    power: (x) => (x.powerState === 'POWERED_ON' ? 1 : 0), sig: (x) => sigCount(x), corp: (x) => String(x.corpName || ''),
  }[key] || ((x) => numOrNull(x.days));
  const sgn = dir === 'asc' ? 1 : -1;
  return [...items].sort((a, b) => {
    const x = val(a); const y = val(b);
    if (x == null && y == null) return String(a.name).localeCompare(String(b.name));
    if (x == null) return 1;
    if (y == null) return -1;
    if (x < y) return -sgn;
    if (x > y) return sgn;
    return String(a.name).localeCompare(String(b.name));
  });
}

export function sigCount(it) {
  const s = it?.sig || {};
  return ['age', 'count', 'size', 'ds', 'cons', 'backup', 'mem'].reduce((n, k) => n + (s[k] === true ? 1 : 0), 0) + (s.h72 === true && s.age !== true ? 1 : 0);
}

/** 크기 합 — 못 읽은 것은 빼고 그 수를 따로. */
export function gbSum(items) {
  let gb = 0; let unknown = 0;
  for (const x of items) { const g = numOrNull(x.snapGB); if (g == null) unknown += 1; else gb += g; }
  return { gb: Math.round(gb * 10) / 10, unknown };
}

/** 묶어 보기 — corp · cluster · band · who · none. 묶음 순서: 기준 넘긴 수 많은 순 → 크기 큰 순(band 는 오래된 구간부터). */
export const GROUPS = Object.freeze([['corp', '법인'], ['cluster', '클러스터'], ['band', '나이 구간'], ['who', '만든 계정'], ['none', '묶지 않음']]);
export function groupItems(items, mode, labels, whoOf = null) {
  if (mode === 'none') return [{ key: '', label: '', items }];
  const keyOf = {
    corp: (x) => [x.corpId, x.corpName],
    cluster: (x) => [`${x.corpId}\n${x.cluster || ''}`, `${x.corpName} › ${x.cluster || '클러스터 없음'}`],
    band: (x) => [x.band, labels?.[x.band] || x.band],
    who: (x) => { const w = whoOf ? whoOf(x) : null; return [w || '', w || '만든 계정 모름']; },
  }[mode] || ((x) => [x.corpId, x.corpName]);
  const map = new Map();
  for (const x of items) {
    const [k, label] = keyOf(x);
    if (!map.has(k)) map.set(k, { key: k, label, items: [] });
    map.get(k).items.push(x);
  }
  const out = [...map.values()];
  if (mode === 'band') out.sort((a, b) => BANDS.indexOf(a.key) - BANDS.indexOf(b.key));
  else out.sort((a, b) => overCount(b.items) - overCount(a.items) || gbSum(b.items).gb - gbSum(a.items).gb || String(a.label).localeCompare(String(b.label)));
  return out;
}
export const overCount = (xs) => xs.filter((x) => x.sig?.age === true).length;

/** 나이 구간 비율 막대(linear-gradient) — 구간 순서는 새것 → 오래된 것. */
export function bandGradient(items) {
  const n = items.length;
  if (!n) return 'transparent';
  let acc = 0; const parts = [];
  for (const k of ['new', 'd7', 'd30', 'd90', 'skip', 'unk']) {
    const c = items.filter((x) => x.band === k).length;
    if (!c) continue;
    const a = Math.round((acc / n) * 1000) / 10; acc += c; const b = Math.round((acc / n) * 1000) / 10;
    parts.push(`${BAND_COLOR[k]} ${a}% ${b}%`);
  }
  return `linear-gradient(to right, ${parts.join(', ')})`;
}

/** 요약 숫자(값이 낡은 vCenter 의 VM 은 빼고 따로 센다). */
export function summaryOf(items) {
  const fresh = items.filter((x) => !x.stale);
  const over = fresh.filter((x) => x.sig?.age === true);
  const all = gbSum(fresh); const ov = gbSum(over);
  const ages = fresh.map((x) => numOrNull(x.days)).filter((d) => d != null);
  return {
    vms: fresh.length, stale: items.length - fresh.length, skip: fresh.filter((x) => x.judged === false).length,
    over: over.length, h72: fresh.filter((x) => x.sig?.h72 === true).length, ageUnknown: fresh.filter((x) => x.judged !== false && numOrNull(x.days) == null).length,
    gb: all.gb, gbUnknown: all.unknown, overGb: ov.gb, overGbUnknown: ov.unknown,
    snaps: fresh.reduce((a, x) => a + (numOrNull(x.snapshotCount) ?? 0), 0), maxAge: ages.length ? Math.max(...ages) : null,
  };
}

/**
 * 지금 값을 못 읽은 vCenter(서버 view.vcReadIssue 가 준 unread) — 값이 낡은 것(stale)은 ‘값이 낡음’ 으로 따로 말하므로 뺀다.
 * 138회차: 이 vCenter 들은 items 에 없다 — ‘0대 · 스냅샷 없음’ 이 아니라 ‘못 읽음’ 이다(못 읽은 값은 0 이 아니다).
 */
export const unreadVcs = (vcs) => (vcs || []).filter((v) => v && v.unread && !v.stale);

/** 법인 카드 — 서버 corps 순서가 아니라 기준 넘긴 수 많은 순. 스냅샷 VM 이 없는 법인도 카드로 남긴다(0대 — 수집은 됐다 · 못 읽은 vCenter 는 unread 로 센다). */
export function corpCards(items, corps) {
  const byCorp = new Map((corps || []).map((c) => [c.id, { id: c.id, name: c.name, stale: (c.vcenters || []).some((v) => v.stale),
    unread: unreadVcs(c.vcenters).length, unreadIds: unreadVcs(c.vcenters).map((v) => String(v.id)), vcN: (c.vcenters || []).length, items: [] }]));
  for (const x of items) {
    if (!byCorp.has(x.corpId)) byCorp.set(x.corpId, { id: x.corpId, name: x.corpName, stale: false, items: [] });
    byCorp.get(x.corpId).items.push(x);
  }
  return [...byCorp.values()].map((c) => {
    const over = c.items.filter((x) => x.sig?.age === true);
    const judged = c.items.filter((x) => x.judged !== false).map((x) => numOrNull(x.days)).filter((d) => d != null);
    const has = new Set(c.items.map((x) => String(x.vcenterId)));
    return { ...c, n: c.items.length, over: over.length, gb: gbSum(c.items), overGb: gbSum(over), oldest: judged.length ? Math.max(...judged) : null,
      unreadHeld: (c.unreadIds || []).filter((id) => has.has(id)).length,   // 못 읽었지만 직전 값(점검중 캐시 — stale 없이 서빙)으로 목록에 든 vCenter(143회차)
      blind: !c.items.length && c.unread > 0 && c.unread === c.vcN };   // 이 법인의 vCenter 를 하나도 못 읽었다 — 수 · 크기를 말하지 않는다
  }).sort((a, b) => b.over - a.over || b.gb.gb - a.gb.gb || String(a.name).localeCompare(String(b.name)));
}

/**
 * 요약 아래 줄의 ‘지금 값을 못 읽은 vCenter’ — 목록에 VM 이 하나도 없는 것만 ‘빠졌습니다’ 이고, 직전 값으로 목록 · 수에 든 것(점검중 — store.js 가
 * 캐시를 stale 표시 없이 서빙한다)은 따로 말한다. 143회차(재현): 138회차 문구가 점검중 vCenter 의 VM 을 수에 넣은 채 ‘빠졌습니다’ 라고 적었다.
 */
export function unreadSumText(cards, corp = '') {
  const cs = (cards || []).filter((c) => !corp || c.id === corp);
  const held = cs.reduce((a, c) => a + (c.unreadHeld || 0), 0);
  const out = cs.reduce((a, c) => a + (c.unread || 0), 0) - held;
  if (out > 0 && held > 0) return ` · 지금 값을 못 읽은 vCenter ${out + held}곳(${out}곳은 빠졌고 ${held}곳은 직전 값으로 셌습니다)`;
  return `${out > 0 ? ` · 지금 값을 못 읽은 vCenter ${out}곳은 빠졌습니다` : ''}${held > 0 ? ` · 지금 값을 못 읽은 vCenter ${held}곳은 직전 값으로 셌습니다` : ''}`;
}

/**
 * 법인 카드 아래 줄 — 못 읽은 법인을 ‘스냅샷 없음’ 으로 적지 않는다(138회차).
 * 143회차(Chromium 1440 · 400): 이 줄은 한 줄 말줄임이라 뒤에 붙인 ‘지금 값을 못 읽은 vCenter N곳’ 이 잘려 보이지 않았다 — 앞에 둔다(카드 title 에도 싣는다).
 */
export function corpFootText(c, cleared = null) {
  const parts = [c.unread ? `지금 값을 못 읽은 vCenter ${c.unread}곳` : null,
    c.oldest != null ? `가장 오래된 것 ${daysText(c.oldest)}` : c.n ? '판정한 스냅샷 없음' : c.blind ? null : '스냅샷 없음'];
  // v3.133.0(시안 ⑪ §4 — ‘법인 카드에도 30일 정리 n건’): cleared = clearedByCorp 의 그 법인 값. 이력을 못 쓰면(null) 말하지 않는다(0 건으로 적지 않는다)
  if (cleared) parts.push(`${GONE_FIXED_DAYS}일 정리 ${cleared.n.toLocaleString('en-US')}건${cleared.more ? ' 이상' : ''}`);
  if (c.stale) parts.push('값이 낡음');
  return parts.filter(Boolean).join(' · ');
}

/*
 * v3.133.0 시안 ⑪ 대조(사용자 ‘A의 주요 차이(1~6번)를 시안대로 고쳐’):
 *   ① 추이 기간은 7일 · 30일 · 기록 시작부터(시안) — 90일 고정 선택지를 걷었다.
 *   ② 추이 기간은 추이에만 — 법인 카드 그림 · ‘정리된 것’ 탭 · 카드의 ‘30일 정리 n건’ 은 30일 고정(시안). 전에는 한 값(tp)이 셋을 함께 바꿨다.
 */
export const GONE_FIXED_DAYS = 30;
export const TREND_PERIODS = Object.freeze([[7, '7일'], [30, '30일'], ['all', '기록 시작부터']]);
const HIST_DAYS_MAX = 400;   // 서버 snaphist/history.js DAYS_MAX 와 같은 값(넘기면 서버가 잘라 낸다)

/**
 * 추이 기간(일). ‘기록 시작부터’ 는 기록 시작일(status.started — 서버 날 열쇠 YYYY-MM-DD)부터 오늘까지(오늘 포함) · 보관 기간 · 400일을 넘지 않는다.
 * 기록 시작일을 모르면 null(받지 않는다 — 지어낸 기간으로 그리지 않는다).
 */
export function trendDays(tp, status, now = Date.now()) {
  if (typeof tp === 'number') return tp;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(status?.started || ''));
  if (!m) return null;
  const d = new Date(now);
  const today = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  const start = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (!Number.isFinite(start) || start > today) return 1;
  const keep = numOrNull(status?.retentionDays);
  const cap = Math.min(HIST_DAYS_MAX, keep != null && keep >= 1 ? Math.floor(keep) : HIST_DAYS_MAX);
  return Math.max(1, Math.min(cap, Math.round((today - start) / 86_400_000) + 1));
}

/** 법인별 30일 정리 건수 — 사유 'vm'(VM 이 없어짐)은 정리 실적이 아니다(goneSummary 와 같은 규칙). more = 목록이 상한에서 잘렸다(그때는 ‘n건 이상’). */
export function clearedByCorp(rows, corpIdOfVc, more = false) {
  const out = new Map();
  for (const r of rows || []) {
    if (!r || r.reason === 'vm') continue;
    const c = corpIdOfVc(String(r.vcenterId));
    if (c == null) continue;
    out.set(c, (out.get(c) || 0) + 1);
  }
  return new Map([...out].map(([k, n]) => [k, { n, more: !!more }]));
}

/** VMware 권고 시간이 사내 기준(일)보다 짧은가 — 기준을 못 읽었으면 null(말하지 않는다). */
export function adviseShorter(th) {
  const a = numOrNull(th?.snapAgeDays); const h = numOrNull(th?.adviseHours ?? 72);
  return a == null || h == null ? null : h < a * 24;
}

/** 로그 눈금 위치(%) — 1 ~ max. */
export function logPos(n, max = 1200) {
  const v = Math.min(max, Math.max(1, Number(n) || 1));
  return Math.round((Math.log10(v) / Math.log10(max)) * 1000) / 10;
}

export const gbText = (gb) => {
  const n = numOrNull(gb);
  if (n == null) return '—';
  if (Math.abs(n) >= 1024) return `${(n / 1024).toFixed(1)} TB`;
  if (Math.abs(n) >= 100) return `${Math.round(n).toLocaleString('en-US')} GB`;
  return `${Math.round(n * 10) / 10} GB`;
};
export const daysText = (d) => { const n = numOrNull(d); return n == null ? '—' : `${n.toLocaleString('en-US')}일`; };
export function dateText(ts) {
  const n = numOrNull(ts);
  if (n == null || n <= 0) return '—';
  const d = new Date(n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** 정리 요청 글 — 그 법인 담당자에게 보낼 목록(onlyOver = 사내 기준 넘긴 VM 만). */
export function requestText(title, items, th, { onlyOver = true, whoOf = null } = {}) {
  const xs = onlyOver ? items.filter((x) => x.sig?.age === true) : items;
  const g = gbSum(xs);
  const head = `[${title}] 스냅샷 정리 요청 — ${onlyOver ? `사내 기준 ${th?.snapAgeDays ?? '—'}일을 넘긴 VM ` : '고른 VM '}${xs.length}대 · 약 ${gbText(g.gb)}${g.unknown ? `(크기 못 읽음 ${g.unknown}대 제외)` : ''}`;
  const lines = xs.map((x, i) => {
    const who = whoOf ? whoOf(x) : null;
    return `${i + 1}. ${x.name} (${x.vcName}${x.cluster ? ` · ${x.cluster}` : ''}) — ${daysText(x.days)} · ${gbText(x.snapGB)} · 스냅샷 ${x.snapshotCount}개`
      + `${x.oldestName ? ` · 가장 오래된 것 ‘${x.oldestName}’` : ''}${who ? ` · 만든 계정 ${who}` : ''}`
      + `${x.sig?.cons ? ' · 통합 필요' : ''}${x.sig?.ds && x.ds ? ` · 데이터스토어 ${x.ds.name} ${x.ds.pct}%` : ''}`;
  });
  return [head, ...(lines.length ? lines : ['(해당하는 VM 이 없습니다)']),
    '지우기 전에 통합 필요 표시와 데이터스토어 여유를 먼저 확인해 주세요. 계속 둘 스냅샷은 사유와 기한을 알려 주세요.'].join('\n');
}

/** CSV 머리 · 줄(보이는 줄 그대로). */
export const CSV_HEAD = ['VM', '법인', 'vCenter', '클러스터', '호스트', '스냅샷 수', '크기(GB)', '지난 일수', '가장 오래된 스냅샷', '만든 날', '설명', '전원', '신호', '판정 안 함 사유', '데이터스토어', '데이터스토어 사용(%)'];
const SIG_TEXT = { age: '사내 기준 넘김', h72: '72시간 넘김', count: '개수', size: '크기', ds: '데이터스토어', cons: '통합 필요', backup: '백업 임시', mem: '메모리 포함' };
const SKIP_TEXT = { template: '템플릿', exception: '예외 목록', 'no-settings': '설정 없음' };
export function csvRow(x) {
  const sig = Object.entries(SIG_TEXT).filter(([k]) => x.sig?.[k] === true).map(([, t]) => t).join(' / ');
  return [x.name, x.corpName, x.vcName, x.cluster || '', x.host || '', x.snapshotCount, x.snapGB ?? '', x.days ?? '', x.oldestName || '', dateText(x.oldestTs) === '—' ? '' : dateText(x.oldestTs),
    x.oldestDesc || '', x.powerState === 'POWERED_ON' ? '켜짐' : '꺼짐', sig, SKIP_TEXT[x.skip] || '', x.ds?.name || '', x.ds?.pct ?? ''];
}

/**
 * 주소 — `#/tools/snapshots/<보기>/<vCenter id 목록>`. id 는 하나씩 encodeURIComponent 한 뒤 쉼표로 잇는다(platformText.hubScopeQuery 와 같은 규칙 —
 * id 에 쉼표 · 빗금이 있어도 갈리지 않는다). 모르는 보기는 null(기본값은 부르는 쪽이 정한다).
 */
export function parseSnapHash(hash) {
  const segs = String(hash || '').replace(/^#\/?/, '').split('/');
  if (segs[0] !== 'tools' || segs[1] !== 'snapshots') return { view: null, vcIds: [] };
  const view = VIEW_KEYS.includes(segs[2]) ? segs[2] : null;
  const raw = segs[3] || '';
  const vcIds = [];
  for (const p of raw.split(',')) {
    if (!p) continue;
    let id = p;
    try { id = decodeURIComponent(p); } catch { /* 잘못된 % — 날 글자 그대로 */ }
    id = id.trim();
    if (id && !vcIds.includes(id) && vcIds.length < 200) vcIds.push(id);
  }
  return { view, vcIds };
}
export function buildSnapHash(view, vcIds = []) {
  const ids = (vcIds || []).filter(Boolean).map((id) => encodeURIComponent(String(id))).join(',');
  return `#/tools/snapshots/${VIEW_KEYS.includes(view) ? view : 'all'}${ids ? `/${ids}` : ''}`;
}

// ── 2단계(v3.27.0) — 스냅샷 이력 DB 로 그리는 것 ──────────────────────────────────────────

/**
 * 7일 변화 — ago7 = 서버 /tools/snapshots/history 의 ago7({day, okVcenters, rows}).
 * 7일 전 그 vCenter 를 'ok' 로 기록하지 않았으면 그 VM 의 변화는 모른다(null — ‘그대로’ 로 적지 않는다).
 * @returns {Map<string, {kind:'new'|'grew'|'shrank'|'same', gb:number|null}>}
 */
export function changeMap(items, ago7) {
  const out = new Map();
  if (!ago7 || !Array.isArray(ago7.rows)) return out;
  const okVc = new Set(ago7.okVcenters || []);
  const before = new Map(ago7.rows.map((r) => [`${r.vcenterId}\n${r.vmId}`, r]));
  for (const x of items) {
    if (!okVc.has(String(x.vcenterId))) continue;
    const k = changeKey(x);
    const b = before.get(k);
    if (!b) { out.set(k, { kind: 'new', gb: numOrNull(x.snapGB) }); continue; }
    const now = numOrNull(x.snapGB); const was = numOrNull(b.gb);
    if (now == null || was == null) { out.set(k, { kind: 'same', gb: null }); continue; }
    const d = Math.round((now - was) * 10) / 10;
    out.set(k, { kind: d >= 0.1 ? 'grew' : d <= -0.1 ? 'shrank' : 'same', gb: d });
  }
  return out;
}

/** 7일 전에는 스냅샷이 있었는데 지금은 없는 VM(정리했거나 VM 이 없어짐) — 값이 낡은 vCenter 는 모른다(뺀다). */
export function clearedSince(items, ago7, staleVcIds = new Set()) {
  if (!ago7 || !Array.isArray(ago7.rows)) return null;
  const now = new Set(items.map(changeKey));
  const out = ago7.rows.filter((r) => !staleVcIds.has(String(r.vcenterId)) && !now.has(`${r.vcenterId}\n${r.vmId}`));
  const g = out.reduce((a, r) => { const n = numOrNull(r.gb); if (n == null) a.unknown += 1; else a.gb += n; return a; }, { gb: 0, unknown: 0 });
  return { n: out.length, gb: Math.round(g.gb * 10) / 10, gbUnknown: g.unknown };
}

/** 추이 한 줄의 값 — metric 'gb' | 'vms' | 'over'. 빠진 날은 null(선이 끊긴다). */
export const seriesValues = (series, metric) => (series || []).map((p) => (p ? numOrNull(p[metric]) : null));

/**
 * 추이 그림과 그 아래 설명의 재료 — 법인을 고르면 그 법인의 줄(byCorp — 없으면 전체 줄) **하나**로 그림 · 처음 · 마지막 · 빠진 날 · 뺀 날을 센다.
 * 143회차(재현): 그림은 법인 줄인데 처음 → 마지막 · 빠진 날은 전체 범위 줄에서 셌다. 서버가 따로 싣는 excluded(점검중 · 비활성으로 그날 묶음에서 뺀
 * vCenter — history.aggregateDays)는 화면이 말하지 않아 그 vCenter 가 빠진 부분 합이 설명 없이 이어졌다.
 */
export function trendOf(hist, corp, metric) {
  const series = (corp && hist?.byCorp?.[corp]) || hist?.series || [];
  const values = seriesValues(series, metric);
  const first = values.find((v) => v != null) ?? null;
  const last = [...values].reverse().find((v) => v != null) ?? null;
  // 값이 있는 날만(뺀 vCenter 하나뿐이면 그날은 null — 더한 것이 없다). 147회차: 그림의 띠와 같은 날(그 지표 값이 있는 날)로 센다
  const idx = excludedMarks(series, values);
  const exDays = idx.map((i) => series[i]);
  const onlyDays = series.filter((p) => p && numOrNull(p.vms) == null && !(p.missing > 0) && p.excluded > 0);   // 뺀 vCenter 뿐이라 합이 없는 날
  // 149회차: 그날 합은 있는데(VM 수) 이 지표만 없는 날 = 크기를 못 읽은 VM 이 있는 날(크기 합 null — 그림은 빗금) · 처음 · 마지막이 일부를 뺀 합인가
  const unknownDays = series.filter((p, i) => p && values[i] == null && numOrNull(p.vms) != null).length;
  const fi = values.findIndex((v) => v != null);
  const li = values.length - 1 - [...values].reverse().findIndex((v) => v != null);
  return { values, first, last, missingDays: series.filter((p) => p && p.missing > 0).length,
    excludedDays: exDays.length, excludedOnlyDays: onlyDays.length, unknownDays,
    excludedWhy: excludedWhyText(exDays), excludedOnlyWhy: excludedWhyText(onlyDays), excludedIdx: idx,
    firstEx: fi >= 0 && idx.includes(fi), lastEx: fi >= 0 && idx.includes(li) };
}

/**
 * 추이 아래 설명 두 줄 [첫 줄, 둘째 줄] — 그림에서 선이 끊긴 날(빗금)과 띠를 사유 · 수로 빠짐없이 밝힌다(149회차 — 147 반증).
 *   · 처음 · 마지막 값이 일부 vCenter 를 뺀 합(띠가 있는 날)이면 그 값에 붙여 말한다 — 147 판은 ‘처음 45 GB → 마지막 10 GB’ 처럼
 *     부분 합끼리(또는 전체 합과) 견준 수를 표시 없이 보였다(뺀 수가 달라 생긴 차이가 정리된 양처럼 읽혔다).
 *   · 합이 하나도 없을 때 사유가 둘 이상(빠진 날 · 뺀 vCenter 뿐인 날 · 크기를 못 읽은 날)이면 한 사유로 단정하지 않고 둘째 줄에 수를 나눠 적는다 —
 *     147 판은 REST 수집 vCenter 뿐인 법인 줄에 빠진 날(오늘 기록 전 포함)이 하루라도 있으면 ‘기록한 날마다 값을 못 읽은 vCenter 가 있어’ · ‘빠진 날 1일’ 만 말하고
 *     나머지 날(REST 로 뺀 날)을 설명하지 않았다.
 *   · 크기를 못 읽은 VM 이 있는 날(크기 합 null)은 빠진 날도 뺀 날도 아니다 — 예전에는 설명이 없었고 모든 날이 그러면 ‘아직 기록이 없습니다’ 였다(v3.27.0 부터).
 * @param {ReturnType<typeof trendOf>} t
 * @param {number} days  기간(일)
 * @param {(v:number|null)=>string} valueText
 * @returns {[string, string]}
 */
export function trendCaption(t, days, valueText) {
  const kinds = [t.missingDays ? 'm' : '', t.excludedOnlyDays ? 'x' : '', t.unknownDays ? 'u' : ''].filter(Boolean);
  let head;
  if (t.first == null) {
    head = !kinds.length ? '아직 기록이 없습니다'
      : kinds.length > 1 ? '합을 그린 날이 없습니다 — 사유는 아래와 같습니다'
        : kinds[0] === 'm' ? '기록한 날마다 값을 못 읽은 vCenter 가 있어 합을 그리지 않았습니다'
          : kinds[0] === 'x' ? `${t.excludedOnlyWhy} vCenter 뿐이라 합을 그리지 않았습니다`
            : '크기를 못 읽은 VM 이 있어 크기 합을 그리지 않았습니다';
  } else {
    const mark = (ex) => (ex ? '(일부 vCenter 를 뺀 합)' : '');
    head = `${days}일 중 처음 ${valueText(t.first)}${mark(t.firstEx)} → 마지막 ${valueText(t.last)}${mark(t.lastEx)}`;
  }
  const detail = t.first != null || kinds.length > 1;   // 사유가 하나뿐이고 그린 합이 없으면 첫 줄이 이미 말했다
  const tail = [t.missingDays ? `빠진 날 ${t.missingDays}일(선이 끊김)` : '',
    t.excludedDays ? `${t.excludedWhy} vCenter 를 빼고 더한 날 ${t.excludedDays}일(아래 띠)` : '',
    detail && t.excludedOnlyDays ? `${t.excludedOnlyWhy} vCenter 뿐이라 합이 없는 날 ${t.excludedOnlyDays}일(선이 끊김)` : '',
    detail && t.unknownDays ? `크기를 못 읽은 VM 이 있어 크기 합이 없는 날 ${t.unknownDays}일(선이 끊김)` : ''].filter(Boolean).join(' · ');
  return [head, tail];
}

/**
 * 뺀 사유 — 서버 history.aggregateDays 의 excluded(뺀 vCenter 수) · excludedRest(그 가운데 REST 수집 — 스냅샷 개수를 받지 않는다).
 * 147회차(143 결정 D1): REST 수집 vCenter 도 그날 묶음에서 뺀다. 그 날들에 실제로 있던 사유만 적는다(한 사유로 단정하지 않는다).
 * excludedRest 가 없는 응답(예전 서버 — REST 를 빼지 않았다)은 전부 점검중 · 비활성이다.
 */
export function excludedWhyText(points) {
  let maint = false; let rest = false;
  for (const p of points || []) {
    const ex = numOrNull(p?.excluded) ?? 0;
    const r = Math.min(ex, numOrNull(p?.excludedRest) ?? 0);
    if (r > 0) rest = true;
    if (ex - r > 0) maint = true;
  }
  return [maint ? '점검중 · 비활성' : '', rest ? 'REST 수집' : ''].filter(Boolean).join(' · ');
}

/** 일부 vCenter 를 빼고 더한 날의 위치(그림에 값이 있는 날만) — 그림이 그날을 표시한다(부분 합을 표시 없이 잇지 않는다 — 147회차). */
export const excludedMarks = (series, values) => (series || []).map((p, i) => (p && values[i] != null && p.excluded > 0 ? i : -1)).filter((i) => i >= 0);

/**
 * SVG 꺾은선 조각 — null 은 선을 끊는다(빠진 날을 0 으로 잇지 않는다). 값은 0 ~ 최대값을 높이 h 에 맞춘다.
 * @returns {{d:string, area:string, max:number|null, gaps:number[]}}  gaps = 빠진 날의 x 위치(%)
 */
export function lineGeom(values, w = 100, h = 30) {
  const n = values.length;
  const nums = values.filter((v) => v != null);
  const max = nums.length ? Math.max(...nums) : null;
  if (!n || max == null) return { d: '', area: '', max, gaps: values.map((_, i) => i) };
  const x = (i) => (n === 1 ? w / 2 : Math.round((i / (n - 1)) * w * 100) / 100);
  const y = (v) => Math.round((h - (max > 0 ? (v / max) * (h - 2) : 0) - 1) * 100) / 100;
  let d = ''; let area = ''; let seg = [];
  const flush = () => {
    if (!seg.length) return;
    d += seg.map(([i, v], j) => `${j ? 'L' : 'M'}${x(i)},${y(v)}`).join('');
    area += `M${x(seg[0][0])},${h}${seg.map(([i, v]) => `L${x(i)},${y(v)}`).join('')}L${x(seg[seg.length - 1][0])},${h}Z`;
    seg = [];
  };
  const gaps = [];
  values.forEach((v, i) => { if (v == null) { flush(); gaps.push(i); } else seg.push([i, v]); });
  flush();
  return { d, area, max, gaps };
}

/** 정리된 스냅샷 줄 — 있었던 기간 = (생성 시각, 없으면 처음 본 시각) → 없어진 것을 처음 본 시각. 기준 안 정리 = 그 기간 < 기준 일수. */
export function goneRows(gone, corpOfVc, ageDays) {
  const DAY = 86_400_000;
  return (gone || []).map((g) => {
    const from = numOrNull(g.createTs) ?? numOrNull(g.firstSeen);
    const lived = from != null && numOrNull(g.goneAt) != null ? Math.max(0, Math.floor((g.goneAt - from) / DAY)) : null;
    return { ...g, corpName: corpOfVc(g.vcenterId), lived, fromCreate: numOrNull(g.createTs) != null,
      inTime: ageDays != null && lived != null ? lived < ageDays : null };
  });
}

/** 정리 실적 요약 — 사유 'vm'(VM 이 없어짐)은 정리 실적에 넣지 않는다. */
export function goneSummary(rows) {
  const snap = rows.filter((r) => r.reason !== 'vm');
  const lived = snap.map((r) => r.lived).filter((d) => d != null);
  const judged = snap.filter((r) => r.inTime != null);
  return {
    n: snap.length, vm: rows.length - snap.length,
    avgLived: lived.length ? Math.round(lived.reduce((a, d) => a + d, 0) / lived.length) : null,
    inTimePct: judged.length ? Math.round((judged.filter((r) => r.inTime).length / judged.length) * 100) : null,
  };
}

/*
 * v3.35.0 보류 목록(시안 ⑫ ⑬ · 사용자 '시안 권장안대로 구현해줘'). 지금 상태는 서버(snaphist/view.js holdRows)가 정한다 — 여기서는 거르고 세기만.
 *   ‘확인 못 함’(그 vCenter 를 지금 못 읽음)은 ‘VM 없음’ 에도 ‘스냅샷 없음’ 에도 세지 않는다(못 읽은 값은 없음이 아니다).
 */
const HOLD_DAY = 86_400_000;
export const HOLD_SOON_DAYS = 7;
export const HOLD_VIEWS = Object.freeze([['all', '전체'], ['soon', '곧 끝남'], ['gone', '대상 없음'], ['none', '스냅샷 없음'], ['unknown', '확인 못 함']]);
const HOLD_WHY = { maintenance: '점검중', unreachable: '수집 실패', stale: '값이 낡음', pending: '첫 수집 중', disabled: '비활성', 'no-snap': 'REST 수집이라 스냅샷 수 없음', 'no-count': '스냅샷 수를 못 읽음' };

/** 남은 일수(올림 · 0 이상). 끝나는 날을 모르면 null. */
export function holdLeftDays(h, now = Date.now()) {
  const u = numOrNull(h?.until);
  return u == null ? null : Math.max(0, Math.ceil((u - now) / HOLD_DAY));
}
export function holdMatch(h, view, now = Date.now()) {
  if (view === 'soon') { const d = holdLeftDays(h, now); return d != null && d <= HOLD_SOON_DAYS; }
  if (view === 'gone' || view === 'none' || view === 'unknown') return h?.state === view;
  return true;
}
/** 숫자 4장 + 확인 못 함 — 법인 수는 보이는 보류의 법인. */
export function holdSummary(rows, now = Date.now()) {
  const xs = rows || [];
  return {
    n: xs.length, corps: new Set(xs.map((h) => h.corpId)).size,
    soon: xs.filter((h) => holdMatch(h, 'soon', now)).length,
    gone: xs.filter((h) => h.state === 'gone').length, none: xs.filter((h) => h.state === 'none').length,
    unknown: xs.filter((h) => h.state === 'unknown').length,
  };
}
/** 지금 상태 글자(표 · 카드 공용). */
export function holdStateText(h) {
  if (h?.state === 'has') {
    const n = numOrNull(h.snapshotCount);   // 못 읽은 개수에 단위를 붙이지 않는다(‘— 개’ 금지 — audit2575 BUG-20 스윕)
    return `스냅샷 ${n == null ? '—' : `${n}개`} · ${gbText(h.snapGB)} · ${daysText(h.days)}`;
  }
  if (h?.state === 'none') return '스냅샷 없음';
  if (h?.state === 'gone') return h.why === 'vc-removed' ? 'VM 없음 · vCenter 등록 삭제' : 'VM 없음';
  return `확인 못 함${HOLD_WHY[h?.why] ? ` · ${HOLD_WHY[h.why]}` : ''}`;
}
export const HOLD_STATE_CLS = Object.freeze({ has: 'g', none: 'a', gone: 'r', unknown: 'x' });
/** 기본 정렬 — 끝나는 날이 이른 것부터(같으면 이름). */
export function holdSort(rows) {
  return [...(rows || [])].sort((a, b) => (numOrNull(a.until) ?? Infinity) - (numOrNull(b.until) ?? Infinity) || String(a.vmName).localeCompare(String(b.vmName)));
}
export const holdKeyOf = (h) => `${h.vcenterId}\n${h.vmId}`;
/** 보류 줄의 자리 글 — 법인 · vCenter(법인 이름이 vCenter 이름과 같으면 한 번) · 클러스터 · 사라진 VM 이면 ‘걸 때의 이름’(이름이 지금 것이 아님). */
export function holdPlaceText(h, withCluster = true) {
  const parts = [h?.corpName];
  if (h?.vcName && h.vcName !== h.corpName) parts.push(h.vcName);
  if (withCluster && h?.cluster) parts.push(h.cluster);
  if (h?.state === 'gone' && h.heldName) parts.push('걸 때의 이름');
  return parts.filter(Boolean).join(' · ');
}

/**
 * v3.77.0(보류 결정 3): VM 줄의 보류 단추 상태 — null(단추 없음: 관리자 아님 · 템플릿 · 예외 목록) · 'locked'(쓰기 범위 밖 — 서버 writable:false · 단추 대신 사유) ·
 *   'change'(보류 중 — 바꾸기 · 풀기) · 'new'(보류 걸기). 쓰기 판정은 서버(snapshotToolView writable — writeScopedVcenterIds)가 한다.
 */
export function holdAction(x, isAdmin) {
  if (!isAdmin || !x || x.skip === 'template' || x.skip === 'exception') return null;
  if (x.writable === false) return 'locked';
  return x.hold ? 'change' : 'new';
}

/**
 * 반증 r3770b: 보류 창 상태 갱신기 — 지금 열린 창이 **같은 키**일 때만 바꾼다(아니면 그대로).
 *   저장 중(A 줄)에 다른 줄(B)의 창을 열면, A 의 응답(성공 닫기 · 409 사유 · 거절 사유)이 B 창을 덮어 B 에 적던 것이 사라졌다.
 *   next 는 값 또는 (지금 창) => 값.
 */
export function sameHoldForm(key, next) {
  return (f) => (f && f.key === key ? (typeof next === 'function' ? next(f) : next) : f);
}

/**
 * v3.77.0 보류 쓰기 결과 · 진행 — **구조 재설계**(r3770 ④ · r3770b · 화면 2차 · r3770c · r3770d 가 부분 수정마다 새 결함을 냈다):
 *   ① 결과(실패 사유)는 **VM 키마다 하나**(여러 건 풀기는 키 ‘*’), 스냅샷 화면(부모)이 갖는다. 창(VM 줄 · 보류 탭 연장)이나 보류 탭의 지역 상태에 두면
 *      창은 펼친 줄 · 탭 · 다른 줄 창에 따라 안 보이거나 버려지고, 보류 탭은 탭을 옮기면 언마운트돼 사유가 어디에도 남지 않았다(옛 holdFailPlace · 풀기 err).
 *   ② 보류를 바꾸는 요청은 **화면에 하나씩**(부모의 runHold — 진행 중이면 보류 단추 · 저장 · 풀기를 모두 잠근다 · 탭을 옮겨도 잠김이 남는다).
 *      동시에 둘을 허용하면 같은 키 창을 닫았다 다시 연 뒤 앞 요청 응답이 새 창을 바꾸고(r3770d D3), 풀기 응답이 다른 확인 줄에 붙었다(D8b).
 *   보이는 곳: VM 줄(펼치면 창 아래 · 접혀 있어도 신호 칸 ‘보류 저장 실패’) · 보류 탭 목록 위(VM 이름 · vCenter) · 그 밖의 탭에서 표에 안 보이는 VM 은 표 위 한 줄.
 *   지우는 때: 그 VM 의 창을 열거나 닫음 · 그 키의 요청 시작 · 그 VM 저장 성공 · 그 VM 이 든 풀기 성공 · ‘지우기’(다른 VM 의 동작은 지우지 않는다 — r3770d D5 · D7).
 */
/**
 * 창 밖에 남기는 보류 실패 글 — 409(판이 바뀜)는 서버 사유 그대로(이미 ‘아무것도 바꾸지 않았습니다’ 를 말한다), 그 밖은 무엇이 실패했는지 붙인다(반증 r3770c).
 *   unsure(재반증 r3770i I3): 결과를 모르면(답을 못 받음 · 5xx — holdStaleAfter) ‘못했습니다’ 라 단정하지 않는다 — 서버가 했을 수 있다.
 */
export function holdNoteText(m, code, { release = false, unsure = false } = {}) {
  if (code === 'hold-changed') return m;
  if (unsure) return `${release ? '보류를 풀었는지' : '보류를 저장했는지'} 확인하지 못했습니다 — ${m} · 다시 받은 목록에서 지금 상태를 확인해 주세요`;
  return `${release ? '보류를 풀지 못했습니다' : '보류를 저장하지 못했습니다'} — ${m}`;
}
/** 진행 중인 보류 요청이 있을 때 단추 title · 겹친 요청의 거절 사유. */
export const HOLD_BUSY_TEXT = '다른 보류 요청을 처리하는 중입니다 — 끝난 뒤 다시 눌러 주세요.';
/**
 * 진행 중인 보류 요청을 말하는 글 — 부모(SnapshotTool)의 holdBusy 하나에서만 만든다(재반증 r3770f F1~F3).
 *   r3770e 는 잠긴 이유 글을 ‘이 탭의 확인 줄 · 연장 창이 진행 중인가’(HoldList 지역 상태 ask · ext)로 가렸는데, 그 상태는 탭을 오가면 버려져
 *   풀기 중에는 아무 글도 없었고(F1) 제가 시작한 연장을 ‘다른 요청’ 이라 했다(F2 · F3 — VM 줄). 무엇이 진행 중인지는 부모만 안다.
 * @param {{ key: string, name?: string } | null} busy  진행 중인 요청(key ‘*’ = 풀기)
 * @param {string | null} here  이 글을 보이는 VM 의 키(보류 탭이면 null)
 */
export function holdBusyText(busy, here = null) {
  if (!busy) return '';
  // r3770g G2 · G3: 풀기는 대상 키(keys)로 ‘이 VM’ 을 가리고, 대상은 이름 · vCenter 로(같은 이름 VM 이 vCenter 마다 있다 — 목 데이터 lb-us-0067 실례)
  const rel = busy.key === '*';
  const act = rel || busy.release ? '보류를 푸는 중입니다' : '보류를 저장하는 중입니다';   // r3770k K2: 창에서 0일(풀기)을 보내는 중도 ‘푸는 중’
  if (here != null && (rel ? (busy.keys || []).includes(here) : busy.key === here)) return `이 VM 의 ${act}`;
  const who = [busy.name, busy.where].filter(Boolean).join(' · ');   // r3770h H6: 이름이 비어도 vCenter 는 남긴다
  return who ? `${act}(${who})` : rel ? act : '다른 보류 요청을 처리하는 중입니다';
}
/**
 * 보류 쓰기가 끝난 뒤 그 판을 읽는 목록을 다시 받는 동안의 글(r3770g G1 · r3770h H2 — 받기 전에 다시 열면 옛 판으로 보내 409 가 났다).
 *   r3770i: ‘보류가 바뀌어’ 는 결과를 모를 때(답 없음) 단정이었다 — 중립으로.
 */
export const HOLD_RESYNC_TEXT = '최신 보류 상태를 다시 받는 중입니다';
/**
 * 접힌 줄의 결과 표시 글 · 색 — 무엇을 했는지(저장 · 풀기 — 창에서 0일을 고르면 풀기)와 결과(실패 · 확인 필요)를 함께(재반증 r3770j J2).
 *   결과를 모르면 ‘실패’ 라 하지 않고(r3770i) 빨강이 아닌 노랑으로 — 서버가 했을 수 있다.
 */
export const holdChip = (n) => `${n?.release ? '보류 풀기' : '보류 저장'} ${n?.unsure ? '확인 필요' : '실패'}`;
export const holdChipCls = (n) => (n?.unsure ? 'a' : 'r');
/**
 * 보류 쓰기 응답의 뜻 — **판정은 이것 하나**(재반증 r3770j · 구조 재설계). HTTP 상태가 먼저, 본문은 그 안에서만 본다:
 *   'ok'       2xx + { ok:true }
 *   'changed'  409 + code 'hold-changed'(판이 바뀜 — 아무것도 바꾸지 않았다 · 우리가 본 판이 옛것)
 *   'gone'     404(대상이 없음 — 아무것도 바꾸지 않았다 · 우리가 본 목록이 옛것)
 *   'refused'  그 밖의 4xx(서버 · 앞단이 받지 않았다 — 400 · 403 · 413 · 429 · OTP 등록 403 · 다른 409 …) · 2xx + { ok:false } ·
 *              503 + code 'holdsUnreadable'(보류 파일을 못 읽어 쓰기 전에 거절 — 라우트 · setHold · releaseHolds 모두 쓰기 앞)
 *   'unknown'  그 밖 — 5xx(처리 도중 예외는 쓰기 뒤일 수 있다) · 앞단 502 · 504 · JSON 이 아닌 2xx · 답 없음 · 상태 없음
 *   r3770i 는 본문 모양(ok:false + 사유 글자)으로 ‘안 바뀜’ 을 골라, 사유 칸이 다른 거절(429 { error } · 413 · OTP 403)을 ‘모름’ 으로 읽어 창을 닫고 입력을 버렸고(J1),
 *   api.js 는 JSON 이 아닌 400 · 409 를 {} 로 돌려줘 changeResult.requireChanged 가 ‘성공’ 으로 읽었다(J4). 상태는 api.sendJsonStatus 가 버리지 않는다.
 */
const HOLD_CODES = Object.freeze({ changed: 'hold-changed', unreadable: 'holdsUnreadable' });   // 쓰는 함수보다 위(TDZ 규칙)
export function holdOutcome(status, data, redirected = false) {
  return writeOutcome(status, data, redirected, HOLD_CODES);   // v3.80: 판정 본문은 writeOutcome.js 한 벌(VM 성격 지정과 같은 규칙)
}
/**
 * 보류 쓰기 하나 — call() 은 api.sendJsonStatus 의 약속({ status, data, redirected }). 성공('ok')이면 본문, 아니면 holdOutcome · status · body 를 단 오류를 던진다.
 *   답을 받지 못했으면(연결 · 시한 — call 이 던짐) 'unknown', 401(세션 끝 — 인증에서 거절)은 'refused'.
 *   okShape(본문) — 그 라우트의 성공 모양(재반증 r3770k K1): 2xx + ok:true 라도 모양이 다르면(다른 라우트의 응답) 결과를 모른다.
 *   v3.80: 본문은 writeOutcome.js statusWrite 한 벌(오류의 결과 속성 이름은 holdOutcome 그대로).
 */
export function holdWrite(call, okShape = () => true) {
  return statusWrite(call, okShape, HOLD_CODES, 'holdOutcome');
}
/**
 * 쓰기 실패 뒤에도 우리가 본 판이 옛것일 수 있는가 — 서버가 받지 않았다고 확실한 것('refused')과 겹친 누름('busy' — 보내지 않았다)만 아니다.
 *   그러면(changed · gone · unknown) 그 키를 다시 받기까지 잠그고 · 열린 창(옛 판)을 닫는다(r3770h H2 · r3770i I2 · I3).
 *   holdOutcome 이 없는 오류(쓰기 길 밖의 예외)는 모른다 — 다시 받는 쪽이 안전하다.
 */
export function holdStaleAfter(e) {
  const o = e?.holdOutcome || 'unknown';
  return o !== 'refused' && o !== 'busy';
}
/**
 * 받지 않은 거절이지만 우리가 본 목록의 **표지**가 옛것일 수 있는가(재반증 r3770k K3) — 잠그지도 창을 닫지도 않고 목록만 다시 받는다:
 *   503 holdsUnreadable(보류 파일을 못 읽음 — 다시 받으면 목록이 ‘못 읽음’ 표지를 보인다) · 403(쓰기 범위 · 역할이 바뀌었을 수 있다 — 다시 받으면 줄의 쓰기 표지가 맞춰진다).
 *   다시 받은 표지는 줄의 단추와 **열린 창**을 함께 잠근다(holdBlockText — 재반증 r3770l L1: 줄만 잠그면 창의 ‘보류’ 가 같은 거절을 되풀이했다).
 *   429 · 413 · 400 은 넣지 않는다(목록과 무관 — 429 에 요청을 더 보내지 않게).
 */
export function holdRefreshAfter(e) {
  return e?.holdOutcome === 'refused' && (e.status === 403 || e.status === 503);
}
/**
 * 보류 파일을 못 읽는 동안 보류 목록만 다시 확인하는 간격(재반증 r3770m M1) — 서버는 못 읽은 파일을 주기적으로 다시 읽는데(jsonFileRead READ_RETRY_MS)
 *   화면은 들어올 때 · ‘다시 받기’ · 보류를 바꾼 뒤에만 목록을 받아, 잠긴 단추가 스스로 풀리지 않았다. 가벼운 조회(보류 목록)만 · 못 읽음인 동안만 다시 받는다.
 */
export const HOLD_RECHECK_MS = 30_000;
const HOLD_BLOCK = Object.freeze({
  unreadable: '보류 목록 파일을 읽지 못해 지금은 보류를 바꿀 수 없습니다 — 서버가 다시 읽으면 저절로 풀립니다',
  scope: '쓰기 범위 밖이라 이 VM 의 보류를 바꿀 수 없습니다',
  off: '지금 받은 목록으로는 이 VM 의 보류를 바꿀 수 없습니다',
});
/**
 * 지금 받은 목록으로는 이 보류를 바꿀 수 없는 이유('' = 바꿀 수 있음) — 재반증 r3770l L1 · L1c.
 *   보류 파일을 못 읽음(holds.unreadable — 서버가 503 으로 거절) · 쓰기 범위 밖(서버 writable:false — 403) · 이제 바꿀 수 없는 줄(관리자 아님 · 템플릿 · 예외 목록).
 *   진행 중 잠금(holdBusyText — 끝나면 풀린다)과 다르다: 다시 받은 목록이 바뀌어야 풀린다. 열린 창은 닫지 않고(적던 사유를 지킨다) 이 글로 잠근다.
 *   VM 줄(‘지금 있는 것’)은 holdAction 과 이것으로 줄 단추 · 창을 함께 판정하고, 보류 탭은 holdRowBlock(이것을 쓴다)으로 줄 · 고르기 · 연장 창 · 풀기 확인 줄을 함께 판정한다.
 * @param {{ unreadable?: boolean, outOfScope?: boolean, off?: boolean }} s
 */
export function holdBlockText({ unreadable = false, outOfScope = false, off = false } = {}) {
  if (unreadable) return HOLD_BLOCK.unreadable;
  if (outOfScope) return HOLD_BLOCK.scope;
  if (off) return HOLD_BLOCK.off;
  return '';
}
/**
 * 보류 탭 줄 하나로 지금 할 수 있는 것 — 줄 단추(연장… · 풀기) · 고르기 · 연장 창 · 풀기 확인 줄이 **모두 이것 하나로** 판정한다(재반증 r3770m M2 · M3:
 *   줄은 canWrite · rowWrite · state 로, 창 · 확인 줄은 따로 봐서 다시 받은 줄이 바뀌면 창 · 확인 줄이 줄이 주지 않는 요청을 보냈다 — 스냅샷이 없는 보류의 연장 · 못 읽음 중 풀기).
 *   연장은 스냅샷이 있는 보류만(줄이 예전부터 그랬다 — 스냅샷 없음 · VM 없음 · 확인 못 함은 풀기만).
 * @param {object} h  보류 목록 줄(서버 holdRows — state · writable)
 * @param {{ admin?: boolean, unreadable?: boolean }} o
 * @returns {{ release: string, extend: string }} 막는 이유('' = 할 수 있음)
 */
export function holdRowBlock(h, { admin = false, unreadable = false } = {}) {
  const base = holdBlockText({ unreadable, outOfScope: h?.writable === false, off: !admin || !h });
  if (base) return { release: base, extend: base };
  return { release: '', extend: h.state === 'has' ? '' : `지금 받은 목록에서 이 보류는 ‘${holdStateText(h)}’ 이라 연장하지 않습니다(풀기는 됩니다)` };
}
/**
 * 실패 결과 하나 — 글 · 확인 필요(unknown) · 다시 받기(stale) · 풀기였는가. VM 줄 창 · 보류 탭 연장 · 고른 것 풀기가 모두 이것으로 결과 표에 싣는다(판정 하나).
 * @param {Error} e  holdWrite 가 던진 오류
 * @param {{ release?: boolean }} o  풀기(보류 탭 풀기 · 창에서 0일)
 */
export function holdFailNote(e, { release = false } = {}) {
  const o = e?.holdOutcome || 'unknown';
  const unsure = o === 'unknown';
  return { text: holdNoteText(String(e?.message || ''), o === 'changed' ? 'hold-changed' : '', { release, unsure }), unsure, stale: holdStaleAfter(e), release: !!release };
}
/**
 * 다시 받기 표: { [VM 키]: { data, holds } } — 값은 ‘이 번호보다 뒤에 시작한 받기가 와야 풀린다’ 는 받기 번호(null = 기다리지 않음).
 *   data = 스냅샷 목록(VM 줄의 x.hold — 받기 번호 seq) · holds = 보류 목록(보류 탭의 h.at — 받기 번호 hgen).
 *   r3770h H1: 참 · 거짓으로 두면, 표시한 뒤 · 새 받기가 시작되기 전에 도착한 **앞서 나간 받기**(옛 판)가 표시를 내렸다 — 번호로 가린다.
 * mark(키들, 지금 번호) 는 둘 다 세우고, done(part, 받기 번호) 는 그 번호가 표시보다 뒤면(성공 · 실패 모두 — 실패면 더 기다려도 오지 않는다) 그 칸을 내린다.
 */
export function holdResyncMark(s, keys, at = { data: 0, holds: 0 }) { const o = { ...(s || {}) }; for (const k of keys || []) o[k] = { data: at.data, holds: at.holds }; return o; }
export function holdResyncDone(s, part, my) {
  const es = Object.entries(s || {}); if (!es.some(([, v]) => v[part] != null && my > v[part])) return s;
  const o = {};
  for (const [k, v] of es) { const n = v[part] != null && my > v[part] ? { ...v, [part]: null } : v; if (n.data != null || n.holds != null) o[k] = n; }
  return o;
}
/** 그 키가 그 목록을 기다리는가. */
export const holdResyncWaits = (s, key, part) => s?.[key]?.[part] != null;
/**
 * 재반증 r3770n N1: 다시 받기 표의 ‘모든 VM 줄’ 칸 — 보류 파일을 못 읽다가 다시 확인으로 읽힌 것을 알면, VM 줄의 보류 표시 · 판(x.hold)은 못 읽던 때 받은
 *   스냅샷 목록이라(못 읽는 채 서버가 다시 시작하면 보류가 모두 빠져 있다) 그 목록을 새로 받을 때까지 VM 줄 보류를 모두 잠근다. 값은 holdResyncMark 와 같은 받기 번호.
 */
export const HOLD_RESYNC_ALL = '*all';
export function holdResyncMarkAll(s, dataAt) { return { ...(s || {}), [HOLD_RESYNC_ALL]: { data: dataAt, holds: null } }; }
/** VM 줄(스냅샷 목록의 x.hold)이 그 키의 보류를 다시 받기를 기다리는가 — 그 키의 쓰기 뒤(holdResyncMark) 또는 못 읽음에서 풀린 뒤(holdResyncMarkAll). */
export const holdDataWaits = (s, key) => holdResyncWaits(s, key, 'data') || holdResyncWaits(s, HOLD_RESYNC_ALL, 'data');
/** 결과 표 갱신(순수) — note 가 null 이면 그 키를 지운다(없으면 같은 객체 — 상태가 바뀌지 않게). */
export function holdNotesSet(notes, key, note) {
  const n = notes || {};
  if (note == null) { if (!Object.hasOwn(n, key)) return n; const o = { ...n }; delete o[key]; return o; }
  return { ...n, [key]: note };
}
/** 결과 줄 — 여러 건 풀기(‘*’)가 먼저, 그 뒤 VM 마다 ‘이름 · vCenter — 사유’(이름만으로는 다른 vCenter 의 같은 이름 VM 을 가르지 못한다 — r3770d E1). label = ‘지우기’ 의 읽는 이름. */
export function holdNoteLines(notes) {
  const es = Object.entries(notes || {});
  return [...es.filter(([k]) => k === '*'), ...es.filter(([k]) => k !== '*')].map(([k, v]) => {
    const who = v?.name ? `${v.name}${v.where ? ` · ${v.where}` : ''}` : '';
    return { key: k, text: who ? `${who} — ${v.text}` : String(v?.text || ''), label: `${who || (k === '*' ? '보류 풀기' : '보류')} 안내 지우기` };
  });
}
