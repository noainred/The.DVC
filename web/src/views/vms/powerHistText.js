/**
 * views/vms/powerHistText.js — VM 전원 이력 화면 문구 · 달력 계산(v3.39.0 · 시안 docs/design/vm-power-calendar A안 · ⑤). 순수 모듈(vitest).
 *   판정(구간 · 경계 불확실 · 기록 없음 · 처음 Power On)은 서버 vmpower/spans.js 하나 — 여기는 받은 조각(segments)을 날짜 · 달로 자르고 글로 바꿀 뿐이다.
 *   날짜 경계는 브라우저 지역 시각(사용자 시계)이다.
 */
import { numOrNull } from '../../numOrNull.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
export const STATES = Object.freeze(['on', 'off', 'est', 'unk']);
export const STATE_LABEL = Object.freeze({ on: '켜짐', off: '꺼짐', est: '경계 불확실', unk: '기록 없음' });
export const WEEKDAYS = Object.freeze(['일', '월', '화', '수', '목', '금', '토']);
/** 칠하는 색(CSS 변수 — powerHist.css 의 .pwh 범위). unk 는 빗금. */
export const STATE_FILL = Object.freeze({ on: 'var(--pwh-on)', off: 'var(--pwh-off)', est: 'var(--pwh-est)', unk: 'transparent' });
const HATCH = 'repeating-linear-gradient(135deg, var(--pwh-hatch) 0 2px, transparent 2px 5px)';

const p2 = (n) => String(n).padStart(2, '0');
/** 'YYYY-MM-DD HH:mm'(지역 시각) · 값이 없으면 '—'. */
export function stampText(ts) {
  const t = numOrNull(ts);
  if (t == null) return '—';
  const d = new Date(t);
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}
export function dayKey(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
}
const hmText = (ts) => { const d = new Date(ts); return `${p2(d.getHours())}:${p2(d.getMinutes())}`; };

/** 길이 → '3일 4시간' · '5시간 20분' · '7분'(0 이상). 값이 없으면 '—'. */
export function durText(ms) {
  const v = numOrNull(ms);
  if (v == null || v < 0) return '—';
  const m = Math.round(v / MIN);
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  const mi = m % 60;
  if (d > 0) return `${d}일${h ? ` ${h}시간` : ''}`;
  if (h > 0) return `${h}시간${mi ? ` ${mi}분` : ''}`;
  return `${mi}분`;
}

/** 길이 범위 글 — 위 끝을 모르면 '… 이상', 거의 같으면 하나, 아니면 '아래 ~ 위'(관측 간격 안에서 바뀐 시각을 모른다). */
export function durRangeText(minMs, maxMs) {
  const lo = numOrNull(minMs);
  const hi = numOrNull(maxMs);
  if (lo == null) return '—';
  if (hi == null) return `${durText(lo)} 이상`;
  if (hi - lo < MIN) return durText(lo);
  return `${durText(lo)} ~ ${durText(hi)}`;
}

/** 전환 시각 글 — 정확하면 그 시각, 아니면 '앞 끝 ~ 뒤 끝 사이'(같은 날이면 뒤는 시:분만). */
export function whenText({ ts, lo, exact } = {}) {
  const t = numOrNull(ts);
  if (t == null) return '—';
  const l = numOrNull(lo);
  if (exact || l == null || l >= t) return stampText(t);
  return `${stampText(l)} ~ ${dayKey(l) === dayKey(t) ? hmText(t) : stampText(t).slice(5)} 사이`;
}

/** 출처 글. */
export function srcText(src, precision = {}, win = null) {
  if (src === 'event') return 'vCenter 이벤트';
  // 오차는 그 전환의 실제 창 폭으로 말한다 — 고정 간격(10분 · 12시간)이 아니다(소급 직후 · 끊김 뒤 창은 훨씬 넓다 — 재검토 #9).
  const w = numOrNull(win);
  const tail = w != null && w > 0 ? ` · 시각 오차 최대 ${durText(w)}` : (src === 'backfill' && precision.backfillMs ? ` · 정밀도 ${durText(precision.backfillMs)}` : precision.watchMs ? ` · 정밀도 ${durText(precision.watchMs)}` : '');
  return `${src === 'backfill' ? 'VM 추적 소급' : '포탈 관측'}${tail}`;
}
/** 사실 · 전환의 창 폭(ts - lo) — 정확하거나 모르면 null. */
export const windowOf = (x) => (x && !x.exact && numOrNull(x.lo) != null && numOrNull(x.ts) != null ? x.ts - x.lo : null);

/** 조각들을 [a, b) 로 자른 것(시간순). */
export function clipSegs(segments, a, b) {
  const out = [];
  for (const s of segments || []) {
    const x = Math.max(s.a, a);
    const y = Math.min(s.b, b);
    if (y > x) out.push({ a: x, b: y, st: s.st, src: s.src });
  }
  return out;
}
export function sumsOf(parts) {
  const s = { on: 0, off: 0, est: 0, unk: 0 };
  for (const p of parts || []) if (Object.hasOwn(s, p.st)) s[p.st] += p.b - p.a;
  return s;
}
/** 켜짐 비율(판정된 시간 = 켜짐 + 꺼짐 기준 — 경계 불확실 · 기록 없음은 분모에서 뺀다). 판정된 시간이 없으면 null. */
export function onRatio(sums) {
  const known = (sums?.on || 0) + (sums?.off || 0);
  return known > 0 ? sums.on / known : null;
}
export const pctText = (r, digits = 1) => (r == null ? '—' : `${(r * 100).toFixed(digits)}%`);

/** 하루 띠의 배경(가로 = 0시 → 24시). 칠할 조각이 없으면 null(기록 전 · 미래). */
export function dayBarStyle(parts, a, b) {
  if (!parts.length) return null;
  const span = b - a;
  const stops = [];
  let last = 0;
  for (const p of parts) {
    const x = (((p.a - a) / span) * 100).toFixed(2);
    const y = (((p.b - a) / span) * 100).toFixed(2);
    if (Number(x) > last) stops.push(`transparent ${last}% ${x}%`);
    stops.push(`${STATE_FILL[p.st] || 'transparent'} ${x}% ${y}%`);
    last = Number(y);
  }
  if (last < 100) stops.push(`transparent ${last}% 100%`);
  return { backgroundImage: `linear-gradient(90deg, ${stops.join(', ')}), ${HATCH}` };
}
/** 비율 띠(시간순이 아니라 켜짐 → 꺼짐 → 판정 못함 순). 칠할 것이 없으면 null. */
export function ratioBarStyle(sums) {
  const all = (sums?.on || 0) + (sums?.off || 0) + (sums?.est || 0) + (sums?.unk || 0);
  if (!(all > 0)) return null;
  const x = ((sums.on / all) * 100).toFixed(1);
  const y = (((sums.on + sums.off) / all) * 100).toFixed(1);
  return { backgroundImage: `linear-gradient(90deg, var(--pwh-on) 0 ${x}%, var(--pwh-off) ${x}% ${y}%, transparent ${y}% 100%), ${HATCH}` };
}

/** 최근 n 개월(offset 개월 앞으로 민 것) — [{y, m(1~12), start, end, title}] 오래된 달부터. */
export function monthsBack(now, n = 12, offset = 0) {
  const d = new Date(now);
  const out = [];
  for (let i = n - 1 + offset; i >= offset; i--) {
    const s = new Date(d.getFullYear(), d.getMonth() - i, 1);
    const e = new Date(d.getFullYear(), d.getMonth() - i + 1, 1);
    out.push({ y: s.getFullYear(), m: s.getMonth() + 1, start: s.getTime(), end: e.getTime(), title: `${s.getFullYear()}년 ${s.getMonth() + 1}월` });
  }
  return out;
}

/**
 * 한 달의 달력 칸 — { blanks(첫 주 앞 빈칸 수), days: [{key, n, wd, start, end, parts, sums, changed, future, none, aria}] , sums }.
 *   none = 그 날 칠할 기록이 없다(기록 시작 전) · changed = 그 날 상태가 둘 이상(전원이 바뀐 날) · future = 아직 오지 않은 날.
 */
export function monthCells(month, segments, now) {
  const days = [];
  const total = { on: 0, off: 0, est: 0, unk: 0 };
  const first = new Date(month.start);
  for (let d = new Date(first); d.getTime() < month.end; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
    const a = d.getTime();
    const b = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
    const future = a >= now;
    const parts = future ? [] : clipSegs(segments, a, Math.min(b, now));
    const sums = sumsOf(parts);
    for (const k of STATES) total[k] += sums[k];
    const kinds = ['on', 'off', 'est'].filter((k) => sums[k] > 0).length;
    const none = !future && !parts.length;
    const n = d.getDate();
    const wd = WEEKDAYS[d.getDay()];
    days.push({
      key: dayKey(a), n, wd, start: a, end: b, parts, sums, changed: kinds > 1, future, none,
      aria: `${month.m}월 ${n}일 ${wd}요일 — ${future ? '아직 오지 않은 날' : none ? '기록 전' : sumsText(sums)}`,
    });
  }
  return { blanks: first.getDay(), days, sums: total };
}

/**
 * 그 달이 소급 기간(facts.backfill {from, to — null 이면 아직 관측 전이라 지금까지})과 겹치는가 — 월 제목 '· 소급'(시안 A안 · v3.133.0).
 *   조각의 src 로 보지 않는다 — 소급 구간이 관측 시작 뒤까지 이어진 조각(같은 상태)은 src 가 backfill 이라 다음 달까지 '소급' 으로 잘못 붙었다(화면 점검).
 *   달력 아래 '… 은(는) VM 추적 기록에서 소급한 구간' 안내와 같은 기간이다.
 */
export function monthBackfilled(month, backfill, now) {
  if (!backfill || numOrNull(backfill.from) == null) return false;
  const to = numOrNull(backfill.to) ?? now;
  return month.start < to && month.end > backfill.from;
}

/**
 * 전환이 그 날 [a, b) 에 속하는가 — '이 날의 전원 전환'(v3.133.0). 정확한 시각(이벤트)은 그 시각의 날만,
 *   관측 창(lo ~ ts)으로만 아는 전환은 창이 걸친 날에도 넣는다(전환이 '05-18 12:00 ~ 05-19 00:00 사이' 면 05-18 에도 — 화면 점검: 바뀐 날인데 목록이 비었다).
 */
export function transOnDay(t, a, b) {
  if (t.ts >= a && t.ts < b) return true;
  const lo = t.exact ? null : numOrNull(t.lo);
  return lo != null && lo < b && t.ts > a;
}

/**
 * 좁은 화면(400px · 시안 ④)에서 보여 줄 한 달 — 고른 달(pick) → 선택한 날의 달 → 가장 최근 달.
 *   pick 이 이 창(12개월) 밖이면 무시한다(창을 옮긴 뒤 이전 창의 달이 남지 않게). 반환은 그 달의 start(없으면 null).
 */
export function pickedMonthStart(months, pick, selKey) {
  if (!months?.length) return null;
  if (pick != null && months.some((m) => m.start === pick)) return pick;
  const hit = selKey ? months.find((m) => m.days?.some((x) => x.key === selKey)) : null;
  return (hit || months[months.length - 1]).start;
}

/** 합계 글 — '켜짐 3시간 · 꺼짐 21시간 · 판정 못함 10분'(0 인 것은 뺀다). */
export function sumsText(s) {
  const bits = [];
  if (s?.on) bits.push(`켜짐 ${durText(s.on)}`);
  if (s?.off) bits.push(`꺼짐 ${durText(s.off)}`);
  if ((s?.est || 0) + (s?.unk || 0)) bits.push(`판정 못함 ${durText((s.est || 0) + (s.unk || 0))}`);
  return bits.join(' · ') || '—';
}

/** 사실 한 칸(처음 · 마지막 Power On/Off) → { main, sub }. before = 기록 시작 전부터 그 상태(날짜를 지어내지 않는다). */
export function factText(f, precision = {}) {
  if (!f) return { main: '기록 없음', sub: '' };
  if (f.before != null) return { main: '기록 시작 전', sub: `${stampText(f.before).slice(0, 10)} 기록 시작 때 이미 이 상태` };
  // 목록에 나타난 구간 — 전원이 켜진 시각이 아니다(생성 · 다른 vCenter 에서 이동 · 다시 등록 — 재검토 #11).
  if (f.appeared) return { main: whenText(f), sub: '이 vCenter 목록에 처음 보인 시각 — 그 전 전원 상태는 모릅니다' };
  return { main: whenText(f), sub: f.exact ? `vCenter 이벤트${f.user ? ` · ${f.user}` : ''}` : srcText(f.src, precision, windowOf(f)) };
}

/** 지금 상태 머리글 — '켜짐 · 13일 7시간째' / '꺼짐 · 26일째' · 시작을 모르면 '… 이상'. */
export function currentText(facts, now) {
  if (facts && facts.recordStart === null) return { head: '아직 기록 없음', since: '다음 관측부터 기록합니다' };
  const c = facts?.current;
  if (!c) return facts?.gone ? { head: '지금 목록에 없음', since: '' } : { head: '기록 없음', since: '' };
  const label = STATE_LABEL[c.state] || c.state;
  // 관측이 끊긴 채면 지금 상태를 모른다 — '마지막으로 본 상태' 와 그 시각을 말한다(재검토 #4).
  if (c.clockHeld) return { head: `마지막으로 본 상태 · ${label}`, since: '서버 시계가 뒤로 바뀌어 관측을 잠시 멈췄습니다(시계가 따라잡으면 다시 기록합니다)', stale: true };
  if (c.stale && numOrNull(c.seenTs) != null) return { head: `마지막으로 본 상태 · ${label}`, since: `${stampText(c.seenTs)} 이후 관측 없음(${durText(now - c.seenTs)})`, stale: true };
  // 그 사이 '기록 없음'(포탈 중지 · 못 읽음)이 끼어 있으면 길이가 그 시간을 포함한다는 것을 밝힌다(2회차 남은 것).
  const unk = numOrNull(c.unknownMs) > 0 ? ` · 그 사이 기록 없음 ${durText(c.unknownMs)} 포함` : '';
  if (c.before != null) return { head: `${label} · ${durText(Math.max(0, now - c.before))} 이상`, since: `기록 시작(${stampText(c.before).slice(0, 10)}) 전부터${unk}` };
  if (c.appeared) return { head: `${label} · ${durText(Math.max(0, now - c.ts))} 이상`, since: `${whenText(c)} 목록에 나타남 — 그 전 상태는 모름${unk}` };
  return { head: `${label} · ${durText(Math.max(0, now - c.ts))}째`, since: `${whenText(c)} 부터${unk}` };
}

/**
 * 달력에서 선택된 날 — 사용자가 고른 날이 있으면 그 날, 없으면 이 기간의 최근 전환 날, 그것도 없으면 기간의 마지막 날.
 *   to 는 범위 끝(다음 달 1일 0시 — **포함하지 않음**)이라 1ms 앞을 쓴다(그대로 쓰면 기간 밖의 날이 골라졌다 — v3.42.0 점검).
 */
export function selectedDayKey(sel, transitionsInRange, { to, now }) {
  if (sel) return sel;
  const end = Math.min(numOrNull(to) ?? now, now);
  return defaultDayKey(transitionsInRange, end - 1);
}

/** 선택할 기본 날 — 최근에 전원이 바뀐 날(없으면 오늘). */
export function defaultDayKey(transitions, now) {
  const t = (transitions || [])[0];
  return t && numOrNull(t.ts) != null ? dayKey(t.ts) : dayKey(now);
}

/** 마지막 Power Off 아래 글 — 관측 끊김 · 목록에 나타남을 머리글과 같은 판정으로(2회차 N3: 머리글은 '마지막으로 본 상태' 인데 이 칸은 단정했다). */
export function lastOffSub(f, now) {
  if (!f.lastOff) return '기록된 기간에 꺼진 적 없음';
  if (f.lastOff.appeared) return '꺼진 채 목록에 나타남 — 언제 꺼졌는지는 모릅니다';
  if (f.current?.state === 'off') {
    if (f.lastOff.before != null) return '기록 시작 전부터 꺼짐';
    if (f.current.clockHeld) return '서버 시계 변경으로 관측을 멈춘 동안의 상태는 모릅니다';
    if (f.current.stale) return `꺼진 뒤 마지막 관측까지 ${durText(Math.max(0, f.current.seenTs - f.lastOff.ts))} — 그 뒤는 관측 없음`;
    return `꺼진 뒤 ${durText(Math.max(0, now - f.lastOff.ts))} 지남`;
  }
  if (f.lastOffDur) return `${durRangeText(f.lastOffDur.minMs, f.lastOffDur.maxMs)} 동안 꺼져 있었음`;
  return '';
}
/** 마지막 Power On 아래 글 — 지금 켜져 있고 관측이 이어질 때만 'N째 켜져 있음'. */
export function lastOnSub(f, lastOnFact, now) {
  const c = f.current;
  if (c?.state === 'on' && c.ts != null && !c.stale && !c.appeared && c.before == null) return `${durText(Math.max(0, now - c.ts))}째 켜져 있음`;
  if (c?.state === 'on' && c.clockHeld) return '서버 시계 변경으로 관측을 멈춘 동안의 상태는 모릅니다';
  if (c?.state === 'on' && c.stale) return `마지막 관측(${stampText(c.seenTs)})까지 켜져 있었음`;
  return lastOnFact.sub;
}
