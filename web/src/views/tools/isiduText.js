/**
 * isiduText.js — 특수 기능 '아이실론 디렉터리 사용량'(v2.736) 화면의 문구·좌표(순수 — 테스트가 고정한다).
 *
 * 판정은 서버(`isidu/report.js`·`isidu/collect.js`)가 하고, 이 모듈은 그 결과를 문장·색·좌표로 바꾼다.
 *  · 크기는 du 와 같은 **1024 단위**다(du -h 의 '73G' 는 73 × 1024³ 바이트). 화면 표기 'TB' 는 그 단위다 — 각주가 말한다.
 *  · `-h` 값은 반올림(유효숫자 2자리)이다. 서버가 행마다 해상도(res)를 싣고, 두 관측의 차이가 해상도 안이면 `withinRes` —
 *    화면은 그것을 '변화 없음' 으로 말하고 숫자를 지어내지 않는다.
 *  · 비교 기준(7일·30일 전 수집)이 없으면 증감·신규 판정은 '—' 다(관측 2일로 7일 변화를 만들지 않는다).
 *  · 못 읽은 값은 '—' 이고 단위를 붙이지 않는다(`— TB` 는 0 처럼 읽힌다).
 *  · 문구에 백틱을 쓰지 않는다(BoldText 는 **강조**만 해석한다). 값 인용은 ‘ ’.
 */
import { numOrNull } from '../../numOrNull.js';
import { agoText } from './relTime.js';
import { unitText } from '../unitText.js';

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];

/** 실패 종류 — 서버 `isidu/collect.js FAIL_KINDS` 와 1:1(테스트가 서버 소스와 대조한다). */
export const FAIL_TEXT = Object.freeze({
  'no-key': { title: 'SSH 키 없음', fix: '이 노드의 SSH 키를 만들지 못했습니다 — 설정 창의 ‘키 만들기’ 를 누르고, 그래도 안 되면 서버 로그의 [isidu] 줄을 보세요.' },
  'device-missing': { title: '등록부에 장비 없음', fix: '스토리지 등록부에서 그 아이실론이 지워졌거나, 엣지가 스토리지 설정을 아직 받지 못했습니다 — 설정 › 스토리지에서 장비를 확인하세요.' },
  'device-not-isilon': { title: '아이실론이 아님', fix: '고른 장비의 종류가 아이실론(PowerScale)이 아닙니다 — 대상 설정에서 장비를 다시 고르세요.' },
  auth: { title: '인증 거부', fix: '아이실론이 키(또는 계정)를 받지 않았습니다. 키 인증이면 아래 공개키가 그 계정의 authorized_keys 에 있는지 확인하세요. 주기 수집은 계정 잠금을 막으려 멈췄고, 키·계정이 바뀌면 자동으로 다시 시도합니다.' },
  hostkey: { title: '호스트키 미확인', fix: '처음 보는(또는 바뀐) SSH 호스트키라 접속하지 않았습니다 — 설정 › 보안 › 장비 신뢰에서 지문을 확인하고 승인하세요.' },
  timeout: { title: '시한 초과', fix: 'du 가 시한 안에 끝나지 않았습니다 — 폴더가 매우 크면 시한을 늘리거나(최대 180분 — 설정의 일괄 변경으로 한꺼번에 바꿀 수 있습니다) 더 아래 경로로 나눠 등록하세요.' },
  unreachable: { title: '연결 실패', fix: '그 노드에서 아이실론 SSH(22번) 에 닿지 않습니다 — 주소·방화벽·회선을 확인하세요(엣지 담당이면 그 엣지에서).' },
  exec: { title: '명령 실패', fix: 'du 가 결과 없이 끝났습니다 — 경로가 있는지, 그 계정에 읽기 권한이 있는지 확인하세요(연결 시험으로 경로를 확인할 수 있습니다).' },
  parse: { title: '출력 해석 실패', fix: 'du 출력에서 폴더를 하나도 읽지 못했습니다 — 경로가 비어 있거나 명령이 다른 출력을 냈습니다. 오류 원문을 확인하세요.' },
  'output-cap': { title: '출력 상한 초과', fix: '하위 폴더가 너무 많아 출력이 상한을 넘었습니다 — 더 아래 경로로 나눠 등록하세요.' },
  db: { title: 'DB 저장 실패', fix: '조사는 끝났지만 결과를 DB 에 쓰지 못했습니다 — 디스크 여유와 서버 로그의 [isidu-db] 줄을 보세요.' },
  moved: { title: '접속처가 바뀜', fix: '조사하는 사이 접속처를 고쳤거나 대상을 뺐습니다. 인증 정지가 아닙니다 — 다음 조사부터 지금 등록된 접속처로 붙습니다(바로 보려면 ‘지금 수집’).' },
});

export const failTitle = (kind) => FAIL_TEXT[kind]?.title || (kind ? String(kind) : '실패');

/** 바이트 → 사람이 읽는 크기(1024 단위). 못 읽은 값은 '—'. */
export function bytesText(b, { dash = '—' } = {}) {
  const n = numOrNull(b);
  if (n == null) return dash;
  let v = Math.abs(n); let i = 0;
  while (v >= 1024 && i < UNITS.length - 1) { v /= 1024; i++; }
  const s = i === 0 ? String(Math.round(v)) : v < 100 ? (Math.round(v * 10) / 10).toFixed(1) : String(Math.round(v));
  return `${n < 0 ? '−' : ''}${s} ${UNITS[i]}`;
}

/** 부호를 붙인 크기(+ / −). 0 은 '0'. */
export function signedBytes(b) {
  const n = numOrNull(b);
  if (n == null) return '—';
  if (n === 0) return '0';
  return `${n > 0 ? '+' : '−'}${bytesText(Math.abs(n))}`;
}

/**
 * 증감 칸 하나.
 * @param d     서버 deltaOf 결과 {bytes, withinRes, uncertainty} 또는 null(비교 기준 없음 · 기준에 없던 폴더)
 * @param opts  isNew(서버 new7/new30 — true 면 '신규'), removed(사라진 폴더 행), hasBase(기준 스캔이 있는가)
 * @returns {{text:string, tone:'up'|'down'|'flat'|'new'|'gone'|'none', title:string}}
 */
export function deltaView(d, { isNew = null, removed = false, hasBase = true, unread = false } = {}) {
  if (removed) return { text: '사라짐', tone: 'gone', title: '기준 수집에는 있었는데 지금은 없는 폴더입니다(크기는 그때 값).' };
  if (isNew === true) return { text: '신규', tone: 'new', title: '기준 수집에는 없던 폴더입니다.' };
  // v2.740 D-02: 개요(7일 변화를 싣는 응답)를 받지 못했으면 '관측이 짧다' 가 아니라 '모른다' 다.
  if (!d && unread) return { text: '—', tone: 'none', title: '개요를 읽지 못해 7일 변화를 모릅니다(관측 기간이 짧다는 뜻이 아닙니다).' };
  if (!d) return { text: '—', tone: 'none', title: hasBase ? '비교할 값이 없습니다.' : '비교할 이전 수집이 아직 없습니다(관측 기간이 짧습니다).' };
  const b = numOrNull(d.bytes);
  if (b == null) return { text: '—', tone: 'none', title: '비교할 값이 없습니다.' };
  if (d.withinRes) {
    return { text: '변화 없음', tone: 'flat', title: `차이 ${signedBytes(b)} 가 표기 오차(약 ±${bytesText(d.uncertainty)}) 안이라 변화라고 단정하지 않습니다(-h 값은 반올림입니다).` };
  }
  return { text: signedBytes(b), tone: b > 0 ? 'up' : b < 0 ? 'down' : 'flat', title: '' };
}

/** 비중(0~1) → '9.4%'. 작으면 '<0.1%'. 못 읽으면 '—'. */
export function shareText(s) {
  const n = numOrNull(s);
  if (n == null) return '—';
  const p = n * 100;
  if (p > 0 && p < 0.1) return '<0.1%';
  return `${p < 10 ? (Math.round(p * 10) / 10).toFixed(1) : Math.round(p)}%`;
}

export const countText = (n) => (numOrNull(n) == null ? '—' : Number(n).toLocaleString('ko-KR'));

/** 노드 표기 — 담당 엣지가 있으면 그 엣지, 없으면 메인. */
export const nodeText = (agent) => (agent ? `엣지 ${agent}` : '메인');

/** 주기 표기. */
export function everyText(h) {
  const n = numOrNull(h);
  if (n == null || n <= 0) return '—';
  if (n % 24 === 0) return n === 24 ? '하루마다' : `${n / 24}일마다`;
  return `${n}시간마다`;
}

/** 소요 시간. */
export function durationText(ms) {
  const n = numOrNull(ms);
  if (n == null || n < 0) return '—';
  if (n < 1000) return '1초 미만';
  const s = Math.round(n / 1000);
  if (s < 60) return `${s}초`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}분 ${s % 60}초`;
  return `${Math.floor(m / 60)}시간 ${m % 60}분`;
}

/** 서버 normPath 와 같은 규칙(겹친 / 하나로 · 끝 / 제거). */
export function normPath(p) {
  let out = ''; let prev = false;
  for (const c of String(p ?? '')) {
    if (c === '/') { if (prev) continue; prev = true; } else prev = false;
    out += c;
  }
  while (out.length > 1 && out.endsWith('/')) out = out.slice(0, -1);
  return out;
}

/** 입력 중 안내(서버 pathIssue 와 같은 규칙 — 판정은 서버가 다시 한다). */
export function pathHint(p) {
  const raw = String(p ?? '').trim();
  if (!raw) return '조사할 디렉터리를 입력하세요.';
  if (raw.length > 1024) return '경로가 너무 깁니다(1024자 이하).';
  if (/[\u0000-\u001f\u007f]/.test(raw)) return '경로에 제어 문자가 있습니다.';
  if (/['\\$`]/.test(raw)) return '경로에 작은따옴표·역슬래시·$·백틱은 쓸 수 없습니다.';
  const n = normPath(raw);
  if (!(n === '/ifs' || n.startsWith('/ifs/'))) return '아이실론 경로(/ifs 아래 절대 경로)만 쓸 수 있습니다.';
  if (n.split('/').some((seg) => seg === '.' || seg === '..')) return "경로에 '.' 이나 '..' 조각은 쓸 수 없습니다.";
  return null;
}

/** 실행할 명령 미리보기(서버 duCommand 와 같은 모양 — 표시 전용). */
export function commandText({ username = '', host = '', port = 22, path = '', sizeMode = 'h' } = {}) {
  const flag = sizeMode === 'k' ? '-k' : '-h';
  const who = `${username || '(계정)'}@${host || '(주소)'}`;
  const p = Number(port) && Number(port) !== 22 ? ` -p ${Number(port)}` : '';
  return `ssh${p} ${who} "du -A ${flag} -d 1 '${normPath(path) || '/ifs/…'}'"`;
}

/** 경로 꼬리(표에서 '…/users/aaa' 처럼). */
export function tailPath(path, name) {
  const segs = normPath(path).split('/').filter(Boolean);
  const last = segs[segs.length - 1] || '';
  return `…/${last ? `${last}/` : ''}${name}`;
}

/* ─────────────── 스파크라인 · 추이 차트 ─────────────── */

/**
 * 스파크라인 좌표 — null 은 선을 끊는다(그때는 없던 폴더). 점이 하나뿐인 구간은 점으로.
 * @returns {{d:string, dots:{x:number,y:number}[]}}
 */
export function sparkPath(values, w = 100, h = 24, pad = 2) {
  const vs = Array.isArray(values) ? values.map(numOrNull) : [];
  const ok = vs.filter((v) => v != null);
  if (!ok.length) return { d: '', dots: [] };
  let lo = Math.min(...ok); let hi = Math.max(...ok);
  // 변화가 값의 2% 미만이면 축을 넓힌다 — 잔물결을 급경사로 보이지 않게(v2.670 경영 보기와 같은 판단).
  const minSpan = Math.max(hi * 0.02, 1);
  if (hi - lo < minSpan) { const mid = (hi + lo) / 2; lo = mid - minSpan / 2; hi = mid + minSpan / 2; }
  const n = vs.length;
  const X = (i) => pad + (n <= 1 ? (w - pad * 2) / 2 : (i * (w - pad * 2)) / (n - 1));
  const Y = (v) => pad + (h - pad * 2) * (1 - (v - lo) / (hi - lo));
  let d = ''; const dots = [];
  let run = [];
  const flush = () => {
    if (run.length === 1) dots.push({ x: X(run[0][0]), y: Y(run[0][1]) });
    else if (run.length > 1) d += run.map(([i, v], k) => `${k ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`).join(' ') + ' ';
    run = [];
  };
  vs.forEach((v, i) => { if (v == null) flush(); else run.push([i, v]); });
  flush();
  return { d: d.trim(), dots };
}

/** 1024 단위의 보기 좋은 눈금 간격. */
function niceStep(span, ticks = 4) {
  const raw = span / ticks;
  if (!(raw > 0)) return 1;
  const base = 1024 ** Math.max(0, Math.floor(Math.log(raw) / Math.log(1024)));
  const r = raw / base;
  const steps = [1, 2, 2.5, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000];
  const s = steps.find((x) => x >= r) || 1024;
  return s * base;
}

/** 수집 간격(아래쪽 중앙값) — 선을 끊는 기준. */
export function cadenceOf(ts) {
  const gaps = [];
  for (let i = 1; i < ts.length; i++) { const g = ts[i] - ts[i - 1]; if (g > 0) gaps.push(g); }
  if (!gaps.length) return null;
  gaps.sort((a, b) => a - b);
  return gaps[Math.floor((gaps.length - 1) / 2)];
}

/**
 * 추이 차트 모델.
 * @param points [{ts, bytes, partial?}] (서버 trend)
 * @param box    {w, h, padL, padR, padT, padB}
 * @returns {{hasData, lines:string[], area:string, solid:{x,y}[], hollow:{x,y,ts,bytes}[], yTicks:{y,label}[], xTicks:{x,label}[], last:{x,y,bytes,ts}|null, gapMs:number|null, breaks:number}}
 */
export function trendModel(points, { w = 420, h = 170, padL = 44, padR = 10, padT = 12, padB = 22 } = {}, { now = Date.now(), days = 30 } = {}) {
  const pts = (Array.isArray(points) ? points : []).filter((p) => p && numOrNull(p.ts) != null && numOrNull(p.bytes) != null)
    .map((p) => ({ ts: Number(p.ts), bytes: Number(p.bytes), partial: !!p.partial })).sort((a, b) => a.ts - b.ts);
  const empty = { hasData: false, lines: [], area: '', solid: [], hollow: [], yTicks: [], xTicks: [], last: null, gapMs: null, breaks: 0 };
  if (!pts.length) return empty;
  const end = Math.max(pts[pts.length - 1].ts, Math.min(now, pts[pts.length - 1].ts + DAY));
  const start = Math.min(pts[0].ts, end - days * DAY);
  const full = pts.filter((p) => !p.partial);
  const vals = (full.length ? full : pts).map((p) => p.bytes);
  let lo = Math.min(...vals); let hi = Math.max(...vals);
  const minSpan = Math.max(hi * 0.05, 1024 ** 2);
  if (hi - lo < minSpan) { const mid = (hi + lo) / 2; lo = Math.max(0, mid - minSpan / 2); hi = lo + minSpan; }
  const step = niceStep(hi - lo);
  lo = Math.max(0, Math.floor(lo / step) * step); hi = Math.ceil(hi / step) * step;
  if (hi <= lo) hi = lo + step;
  const X = (t) => padL + ((t - start) / Math.max(1, end - start)) * (w - padL - padR);
  const Y = (v) => padT + (1 - (v - lo) / (hi - lo)) * (h - padT - padB);
  const cad = cadenceOf(full.map((p) => p.ts));
  const gapMs = cad ? Math.max(cad * 2.5, 6 * HOUR) : null;
  const lines = []; let cur = []; let breaks = 0; let prevTs = null;
  for (const p of full) {
    if (prevTs != null && gapMs != null && p.ts - prevTs > gapMs) { if (cur.length) lines.push(cur); cur = []; breaks++; }
    cur.push(p); prevTs = p.ts;
  }
  if (cur.length) lines.push(cur);
  const toD = (seg) => seg.map((p, i) => `${i ? 'L' : 'M'}${X(p.ts).toFixed(1)} ${Y(p.bytes).toFixed(1)}`).join(' ');
  const multi = lines.filter((s) => s.length > 1);
  const longest = multi.reduce((a, s) => (s.length > (a?.length || 0) ? s : a), null);
  const base = Y(lo);
  const area = longest ? `${toD(longest)} L${X(longest[longest.length - 1].ts).toFixed(1)} ${base.toFixed(1)} L${X(longest[0].ts).toFixed(1)} ${base.toFixed(1)} Z` : '';
  const solid = lines.filter((s) => s.length === 1).map((s) => ({ x: X(s[0].ts), y: Y(s[0].bytes) }));
  const hollow = pts.filter((p) => p.partial).map((p) => ({ x: X(p.ts), y: Y(Math.max(lo, p.bytes)), ts: p.ts, bytes: p.bytes }));
  const yTicks = [];
  for (let v = lo; v <= hi + step / 2; v += step) yTicks.push({ y: Y(v), label: bytesText(v).replace(' ', '') });
  const fmtD = (t) => { const d = new Date(t + 9 * HOUR); return `${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`; };
  const xTicks = [{ x: X(start), label: fmtD(start), anchor: 'start' }, { x: X(end), label: fmtD(end), anchor: 'end' }];
  const lp = full.length ? full[full.length - 1] : pts[pts.length - 1];
  return { hasData: true, lines: multi.map(toD), area, solid, hollow, yTicks, xTicks, last: { x: X(lp.ts), y: Y(Math.max(lo, lp.bytes)), bytes: lp.bytes, ts: lp.ts }, gapMs, breaks };
}

/** 추이 아래 해설 — 해상도·부분 합·실패를 말한다. 해상도는 서버가 싣는 마지막 점의 res(없으면 크기로 어림). */
export function trendNotes(tr, { sizeMode = 'h' } = {}) {
  const out = [];
  const pts = (tr?.points || []).filter((p) => p && numOrNull(p.bytes) != null);
  const last = pts[pts.length - 1] || null;
  if (sizeMode !== 'k' && last) {
    const res = numOrNull(last.res) ?? resolutionOf(last.bytes);
    if (res > 1) out.push(`-h 값은 반올림입니다 — 이 크기에서는 약 ${bytesText(res)} 보다 작은 변화가 보이지 않습니다.`);
  }
  const partial = pts.filter((p) => p.partial).length;
  if (partial) out.push(`속이 빈 점 ${partial}개는 권한 오류가 난 수집입니다 — 그때 크기는 실제보다 작을 수 있어 선에 넣지 않았습니다.`);
  const fails = (tr?.failures || []).length;
  if (fails) out.push(`이 기간에 실패한 수집 ${fails}회는 점이 없습니다.`);
  // v2.769(점검 R4-D4-04): 서버가 점을 솎았거나(기간 전체에 고르게) 읽기 상한을 넘어 오래된 쪽을 잘랐으면 그 사실을 말한다.
  const th = tr?.thinned;
  const total = numOrNull(th?.total); const shown = numOrNull(th?.shown);
  if (total != null && shown != null && shown < total) out.push(`수집이 많아 ${total.toLocaleString()}회 중 ${shown.toLocaleString()}회를 기간 전체에 고르게 골라 그렸습니다(첫·마지막 수집은 포함).`);
  if (tr?.truncated) {
    const from = numOrNull(tr.fromTs);
    out.push(`수집이 너무 많아 최근 것부터 읽을 수 있는 만큼만 그렸습니다${from != null ? ` — ${new Date(from).toLocaleDateString()} 이전은 빠졌습니다` : ''}.`);
  }
  return out;
}

/** du -h 표기의 해상도(바이트) 어림 — 서버 res 가 없을 때만 쓴다(10 미만은 소수 1자리, 그 이상은 정수). */
export function resolutionOf(bytes) {
  const n = numOrNull(bytes);
  if (n == null || n <= 0) return 1;
  let v = n; let i = 0;
  while (v >= 1024 && i < 5) { v /= 1024; i++; }
  const unit = 1024 ** i;
  return v < 10 && i > 0 ? unit / 10 : unit;
}

/* ─────────────── KPI · 해설 ─────────────── */

/** 비교 기준 해설 — 기준이 없거나 간격이 7일과 다르면 말한다. */
export function baseNote(rep) {
  if (!rep || rep.state !== 'ok') return null;
  if (!rep.base7) return '7일 전 수집이 아직 없어 7일 변화·신규·사라짐을 판정하지 않았습니다(—). 수집이 쌓이면 채워집니다.';
  const span = numOrNull(rep.base7.spanDays);
  if (span != null && Math.abs(span - 7) >= 1) return `7일 변화의 실제 비교 간격은 ${span}일입니다(그 날짜에 수집이 없어 가장 가까운 이전 수집과 비교했습니다).`;
  return null;
}

/** 수집 결과에 대한 해설(권한 오류·상한·실패·해상도). */
export function scanNotes(rep, now = Date.now()) {
  const out = [];
  if (!rep || rep.state !== 'ok') return out;
  const s = rep.scan || {};
  if (s.errLines > 0) out.push({ tone: 'amber', text: `du 가 권한 오류 **${countText(s.errLines)}줄**을 냈습니다 — 해당 폴더의 크기는 실제보다 작을 수 있습니다.${s.errSample?.[0] ? ` 예: ‘${String(s.errSample[0]).slice(0, 160)}’` : ''}` });
  if (s.truncated) out.push({ tone: 'amber', text: '출력이 상한에 걸려 일부 폴더가 빠졌습니다 — 더 아래 경로로 나눠 등록하세요.' });
  if (s.skipped > 0) out.push({ tone: '', text: `해석하지 못한 줄 ${countText(s.skipped)}개는 뺐습니다(경로가 다르거나 형식이 다른 줄).` });
  if (rep.lastFailure) {
    const f = rep.lastFailure;
    out.push({ tone: 'red', text: `마지막 시도는 실패했습니다(${agoText(f.ts, now)} · ${failTitle(f.kind)}${rep.failStreak > 1 ? ` · 연속 ${rep.failStreak}회` : ''}) — 아래 값은 **${agoText(s.ts, now)}** 성공한 수집입니다.` });
  }
  return out;
}

/**
 * KPI 4칸.
 * @returns {{key,label,value,sub,tone?}[]}
 */
export function kpiCards(rep, target, now = Date.now()) {
  if (!rep || rep.state !== 'ok') return [];
  const k = rep.kpi || {};
  const d7 = deltaView(k.totalDelta7, { hasBase: !!rep.base7 });
  const res = rep.scan?.sizeMode === 'k' ? '정확(-k)' : '반올림(-h)';
  return [
    { key: 'total', label: '디렉터리 전체', value: bytesText(k.denomBytes), sub: `7일 ${d7.text} · ${res}`, tone: d7.tone },
    { key: 'users', label: '사용자 폴더', value: countText(k.users), sub: k.compareLimited ? '신규·사라짐: 폴더 상한으로 잘린 조사라 판정하지 않음' : rep.base7 ? `신규 ${countText(k.new7)} · 사라짐 ${countText(k.removed7)} (7일 전 대비)` : '신규·사라짐: 7일 전 수집 없음' },
    { key: 'top', label: `Top ${k.topN || 10} 비중`, value: shareText(k.topShare), sub: `${bytesText(k.topBytes)} / ${bytesText(k.denomBytes)}`, bar: numOrNull(k.topShare) },
    { key: 'last', label: '마지막 수집', value: agoText(rep.scan?.ts, now), sub: `소요 ${durationText(rep.scan?.durationMs)} · ${everyText(target?.intervalHours)} · ${nodeText(rep.scan?.node || '')}` },
  ];
}

/* ─────────────── 수집 상태 ─────────────── */

/**
 * 대상 하나의 수집 상태(표·칩).
 * 순서가 계약이다 — 장비 문제 → 꺼짐 → 진행 중 → 요청 대기 → 인증 정지 → 최근 실패 → 기록 없음 → 오래됨 → 정상.
 * @returns {{key:string, text:string, tone:'ok'|'warn'|'bad'|'muted'|'run', detail:string}}
 */
export function targetStatus(t, now = Date.now()) {
  if (!t) return { key: 'none', text: '—', tone: 'muted', detail: '' };
  if (t.issue) return { key: 'issue', text: failTitle(t.issue), tone: 'bad', detail: FAIL_TEXT[t.issue]?.fix || '' };
  if (t.enabled === false) return { key: 'off', text: '꺼짐', tone: 'muted', detail: '이 대상은 주기 수집을 하지 않습니다(설정에서 켤 수 있습니다).' };
  if (t.deviceDisabled) return { key: 'off', text: '장비 비활성', tone: 'muted', detail: '스토리지 등록부에서 이 아이실론이 비활성이라 주기 수집을 하지 않습니다.' };
  if (t.running) {
    const since = numOrNull(t.running.since);
    return { key: 'running', text: '조사 중', tone: 'run', detail: `${since ? `${agoText(since, now).replace(' 전', '')}째` : ''} du 실행 중${t.agent ? `(엣지 보고 ${agoText(t.running.reportedAt, now)})` : ''}` };
  }
  // v2.737: 업그레이드·재시작으로 끊긴 조사 — 실행 중 스캔 기록이 기동 2분 뒤 다시 시작한다(분리 실행 중이던 du 면 그 결과를 이어 받는다).
  if (t.interrupted) {
    const it = t.interrupted;
    // nextAt 은 미래 시각이다(다른 조사 때문에 미뤄졌을 때만 있다) — agoText 는 과거만 받으므로 분으로 직접 센다.
    const ahead = numOrNull(it.nextAt) != null ? Math.max(1, Math.round((it.nextAt - now) / 60_000)) : null;
    const when = ahead != null ? `약 ${ahead}분 뒤` : '곧';
    return { key: 'interrupted', text: '재시작으로 중단 · 자동 재개 대기', tone: 'run',
      detail: `업그레이드·재시작으로 조사가 끊겼습니다(${agoText(it.since, now)} 시작). ${when} 자동으로 다시 시작합니다${numOrNull(it.resumes) ? `(재개 ${it.resumes}회째)` : ''}. 장비에서 분리 실행 중이던 du 는 새로 돌리지 않고 결과를 이어 받습니다.` };
  }
  if (t.request) return { key: 'requested', text: t.request.state === 'taken' ? '엣지가 실행 중' : '요청 대기', tone: 'run', detail: t.request.state === 'taken' ? '엣지가 요청을 가져갔습니다 — 결과가 오면 갱신됩니다.' : '엣지가 다음 설정 pull 에 가져갑니다.' };
  if (t.authStopped) return { key: 'auth-stopped', text: '인증 정지', tone: 'bad', detail: FAIL_TEXT.auth.fix };
  const ok = t.okScan; const lt = t.lastTry;
  if (lt && lt.ok === false && (!ok || lt.ts > ok.ts)) {
    return { key: 'failed', text: failTitle(lt.kind), tone: 'bad', detail: `${lt.error ? `${String(lt.error).slice(0, 240)} — ` : ''}${FAIL_TEXT[lt.kind]?.fix || ''}` };
  }
  if (!ok) return { key: 'never', text: '수집 전', tone: 'muted', detail: t.agent ? `엣지 ‘${t.agent}’ 가 첫 수집 결과를 아직 올리지 않았습니다.` : '첫 수집이 아직 없습니다 — 지금 수집을 누르거나 다음 주기를 기다리세요.' };
  const every = (numOrNull(t.intervalHours) || 24) * HOUR;
  const staleMs = every * 2 + (numOrNull(t.timeoutMin) || 120) * MIN + HOUR;   // v2.739: 시한 기본 120분
  if (now - ok.ts > staleMs) return { key: 'stale', text: '보고 늦음', tone: 'warn', detail: `마지막 성공이 ${agoText(ok.ts, now)}입니다(주기 ${everyText(t.intervalHours)}).${t.agent ? ` 엣지 ‘${t.agent}’ 의 상태를 엣지 로그에서 확인하세요.` : ''}` };
  if (ok.errLines > 0) return { key: 'ok-partial', text: '정상(권한 오류 일부)', tone: 'warn', detail: `권한 오류 ${countText(ok.errLines)}줄 — 일부 폴더 크기가 작을 수 있습니다.` };
  return { key: 'ok', text: '정상', tone: 'ok', detail: '' };
}

/** 키 상태 배지. */
export function keyStatus(key) {
  if (!key) return { text: '보고 없음', tone: 'muted' };
  if (key.error) return { text: '키 오류', tone: 'bad' };
  if (key.usable) return { text: '키 있음', tone: 'ok' };
  if (key.present) return { text: '키 사용 불가', tone: 'bad' };
  return { text: '키 없음', tone: 'warn' };
}

/**
 * 키를 등록해야 하는 노드 목록 — 메인 + 키 인증 대상을 맡은 엣지. 엣지가 보고하지 않았으면 '보고 없음'(키가 없다고 단정하지 않는다).
 * @returns {{node:string, agent:string, key:object|null, reportedAt:number|null, targets:string[]}[]}
 */
export function keyRows(targets, mainKey, edges) {
  const byAgent = new Map();
  const need = (Array.isArray(targets) ? targets : []).filter((t) => t && t.auth !== 'device');
  const mainTargets = need.filter((t) => !t.agent).map((t) => t.label || t.id);
  const rows = [{ node: '메인', agent: '', key: mainKey || null, reportedAt: null, targets: mainTargets }];
  for (const t of need.filter((x) => x.agent)) {
    const k = String(t.agent).toLowerCase();
    if (!byAgent.has(k)) byAgent.set(k, { agent: t.agent, targets: [] });
    byAgent.get(k).targets.push(t.label || t.id);
  }
  const edgeOf = new Map((Array.isArray(edges) ? edges : []).map((e) => [String(e.agent || '').toLowerCase(), e]));
  for (const [k, v] of byAgent) {
    const e = edgeOf.get(k) || null;
    rows.push({ node: `엣지 ${v.agent}`, agent: v.agent, key: e?.key || null, reportedAt: numOrNull(e?.at), targets: v.targets });
  }
  return rows;
}

/** '지금 수집' 응답(202) → 한 줄. */
/**
 * 메인 → 엣지 직접 요청(원격 실행·원격 연결 시험)의 실패 종류 — 서버 `central/edgePull.js EDGE_PULL_KINDS` + 'edge-pull'·'demo-edge'
 * (`central/isiduRemote.js` 가 더하는 것)와 1:1(테스트가 서버 소스와 대조한다). iDRAC PUSH 스캔과 같은 길이다.
 */
export const EDGE_CALL_TEXT = Object.freeze({
  'not-registered': '메인의 수집 서버 등록부에 이 엣지가 없습니다 — 설정 › 수집 서버(원격)에 엣지 포탈 URL·토큰을 등록하면 바로 보낼 수 있습니다.',
  ambiguous: '메인의 수집 서버 등록부에 이 표시 이름이 둘 이상이라 어느 엣지인지 정할 수 없습니다 — 설정 › 수집 서버(원격)에서 표시 이름을 겹치지 않게 바꾸세요.',
  'disabled-central': '메인에서 이 수집 서버를 비활성으로 두었습니다 — 설정 › 수집 서버(원격)에서 켜세요.',
  'no-url': '이 수집 서버에 URL 이 없습니다 — 등록부에 엣지 포탈 주소를 넣으세요.',
  timeout: '엣지가 시한 안에 답하지 않았습니다 — 엣지가 바쁘거나 회선이 느립니다.',
  unreachable: '메인에서 엣지 포탈에 닿지 않습니다 — 방화벽·주소를 확인하세요.',
  auth: '수집 서버 토큰이 엣지의 COLLECTOR_TOKEN 과 다릅니다 — 설정 › 수집 서버(원격)의 진단으로 맞추세요.',
  disabled: '엣지의 collector 기능이 꺼져 있습니다(엣지 COLLECTOR_TOKEN 미설정).',
  'old-version': '엣지가 2.736 이전 버전입니다 — 엣지를 업그레이드해야 바로 실행·원격 연결 시험이 됩니다.',
  http: '엣지가 오류로 답했습니다.',
  'bad-body': '엣지 응답 형식이 다릅니다(엣지 포탈이 아닌 서버에 닿았을 수 있습니다).',
  'too-large': '엣지 응답이 메인의 수신 상한(EDGE_RESPONSE_MAX_BYTES)을 넘어 읽기를 멈췄습니다 — 형식 오류가 아니라 크기 문제입니다.',   // 다음 작업 ⑤(c)
  'edge-pull': '엣지가 메인의 설정을 받지 못했습니다 — 엣지 → 메인 통신(CENTRAL_URL·CENTRAL_TOKEN)을 확인하세요.',
  'demo-edge': '데모 엣지입니다 — 데모 모드는 실제 엣지에 접속하지 않습니다(데모 대상은 메인에서만 조사됩니다).',
});
export const edgeCallText = (kind) => EDGE_CALL_TEXT[kind] || (kind ? `엣지 요청 실패(${kind})` : '엣지 요청 실패');

/** '지금 수집' 응답의 엣지별 전달 결과 → 줄 목록 `{ agent, ok, text }`. */
export function nudgeLines(r) {
  return (Array.isArray(r?.nudged) ? r.nudged : []).map((n) => ({
    agent: n.agent || '',
    ok: n.ok === true,
    text: n.ok === true
      ? `엣지 ‘${n.agent}’ 에 바로 전달 — ${numOrNull(n.started) ? `조사 ${n.started}개 시작` : '요청을 받았습니다(이미 조사 중이면 끝난 뒤 반영)'}`
      : `엣지 ‘${n.agent}’ 에 바로 전달하지 못했습니다 — ${edgeCallText(n.kind)}${n.reason && (n.kind === 'http' || n.kind === 'edge-pull' || n.kind === 'unreachable' || n.kind === 'timeout') ? ` (${String(n.reason).slice(0, 120)})` : ''} 요청은 남아 있어 엣지의 다음 설정 pull(기본 5분)이 가져갑니다.`,
  }));
}

/** 연결 시험 결과 → `{ tone, text }`(메인·엣지 공통). */
export function testResultText(r) {
  if (!r) return null;
  const where = r.via === 'edge' ? `엣지 ‘${r.node || '?'}’ 에서` : '메인에서';
  if (r.ok) return { tone: 'ok', text: `성공 — ${r.out || ''}${r.demo ? '' : ` (${where} · ${unitText(numOrNull(r.ms), 'ms')})`}` };
  if (r.via === 'edge' && r.kind && EDGE_CALL_TEXT[r.kind]) return { tone: 'bad', text: `엣지 ‘${r.node || '?'}’ 에 시험을 보내지 못했습니다 — ${edgeCallText(r.kind)}${r.kind === 'http' && r.reason ? ` (${String(r.reason).slice(0, 120)})` : ''}` };
  const fk = r.failKind || r.kind;
  const fix = fk && FAIL_TEXT[fk] ? ` — ${FAIL_TEXT[fk].fix}` : '';
  return { tone: 'bad', text: `${where} 실패: ${r.reason || '실패'}${fix}` };
}

export function runResultText(r) {
  if (!r) return '';
  const parts = [];
  if (r.started?.length) parts.push(`메인에서 ${r.started.length}개 시작`);
  if (r.requested?.length) {
    const ns = Array.isArray(r.nudged) ? r.nudged : [];
    const ok = ns.filter((n) => n.ok === true).length;
    parts.push(ns.length
      ? `엣지에 ${r.requested.length}개 요청 — 바로 전달 ${ok}/${ns.length}곳${ok < ns.length ? '(못 받은 엣지는 다음 설정 pull 에 가져갑니다)' : ''}`
      : `엣지에 ${r.requested.length}개 요청(다음 설정 pull 에 가져갑니다)`);
  }
  if (r.duplicate?.length) parts.push(`이미 요청됨 ${r.duplicate.length}개`);
  if (r.busy?.length) parts.push(`이미 조사 중 ${r.busy.length}개`);
  if (r.issues?.length) parts.push(`장비 문제로 건너뜀 ${r.issues.length}개`);
  if (r.notFound?.length) parts.push(`설정에 없음 ${r.notFound.length}개`);
  if (r.notHere?.length) parts.push(`이 노드 몫이 아님 ${r.notHere.length}개`);
  return parts.length ? `${parts.join(' · ')}. du 는 수 분~수십 분 걸릴 수 있습니다 — 끝나면 이 화면이 갱신됩니다.` : '시작할 대상이 없습니다.';
}

/* ─────────────── 전체 사용자 표 ─────────────── */

export const USER_FILTERS = Object.freeze([
  ['all', '전체'], ['new', '신규(7일)'], ['grow', '증가(7일)'], ['shrink', '감소(7일)'], ['removed', '사라짐(7일)'],
]);
export const PAGE_SIZE = 50;

/** 표 아래 문구 — 표시 범위와 남은 행. */
export function usersFootNote(res, shownCount) {
  if (!res || res.state !== 'ok') return '';
  const total = numOrNull(res.total) || 0;
  const from = (numOrNull(res.offset) || 0) + 1;
  const to = (numOrNull(res.offset) || 0) + (numOrNull(shownCount) || 0);
  // 38회차 R6: 잘린 조사라 신규 · 사라짐을 판정하지 않았으면 '없음' 이 아니라 그 사실을 말한다.
  if (!total) return res.compareLimited && (res.filter === 'new' || res.filter === 'removed') ? '신규 · 사라짐은 판정하지 않았습니다(폴더 상한으로 잘린 조사).' : '조건에 맞는 폴더가 없습니다.';
  const rest = Math.max(0, total - to);
  return `${countText(total)}개 중 ${countText(from)}–${countText(to)}${rest ? ` · 나머지 ${countText(rest)}개는 다음 쪽이나 검색으로 엽니다` : ''}.`;
}

/* ─────────────── 조회 상태(v2.740 감사 D — 훅의 판정을 여기 둔다) ─────────────── */

/**
 * 키 단위 조회 상태(useKeyed). data 는 **그 data 를 받은 키(dataKey)** 와 함께 둔다.
 * ⚠ D-01: 예전에는 실패가 key 만 새 키로 바꾸고 data 를 그대로 둬서, 대상 A 를 보다 B 로 바꿨는데 B 가 실패하면 **A 의 보고서가
 *   B 이름 아래 오류 없이** 보였다. 이제 data 는 dataKey === key 일 때만 돌려준다 — 같은 키를 다시 읽다 실패하면 직전 값은 남는다.
 */
export const KEYED_EMPTY = Object.freeze({ key: null, dataKey: null, data: null, error: null, loading: false });
export const keyedStart = (s) => ({ ...(s || KEYED_EMPTY), loading: true });
export const keyedOk = (s, key, data) => ({ key, dataKey: key, data, error: null, loading: false });
export const keyedFail = (s, key, error) => ({ ...(s || KEYED_EMPTY), key, error, loading: false });
/** 지금 키(key)로 화면이 쓸 값. 다른 키의 상태면 '불러오는 중'. */
export function keyedView(s, key) {
  const st = s || KEYED_EMPTY;
  if (!key) return { key: null, data: null, error: null, loading: false };
  if (st.key !== key) return { key, data: null, error: null, loading: true };
  return { key, data: st.dataKey === key ? st.data : null, error: st.error || null, loading: !!st.loading };
}

/**
 * 다시 물어도 결과가 같은 실패인가 — 403(권한 없음 · 정책 거부)·404(이 서버에 기능 없음 — 구버전). 이 둘이면 자동 폴링·재시도를 멈춘다
 * (v2.621 규칙 '403 은 다시 물어도 같다' · usePolling 의 403 중단과 같은 판단). 사람이 누르는 새로고침은 막지 않는다.
 */
export const pollStopped = (e) => !!e && (e.status === 403 || e.status === 404);

/** 목록 폴링 다음 간격(ms) — 조사 중이면 8초, 아니면 30초. 다시 물어도 같은 실패(403·404)면 null(멈춤). D-05. */
export function listPollDelay(err, busy) {
  if (pollStopped(err)) return null;
  return busy ? 8_000 : 30_000;
}

/** 목록을 새로 읽지 못했을 때 배너(직전 값을 보이는 중). 멈췄으면 그 사실과 이유를 말한다. */
export function listStaleText({ error, failedAt, stopped } = {}, now = Date.now()) {
  if (!error) return '';
  const since = numOrNull(failedAt) != null ? `(${agoText(failedAt, now)}부터)` : '';
  const why = error.status === 403 ? '권한이 없어(403)' : error.status === 404 ? '이 서버에 이 기능이 없어(404 — 구버전일 수 있습니다)' : '';
  const head = `목록을 새로 읽지 못했습니다${since} — 아래는 직전에 받은 값입니다.`;
  const tail = stopped ? ` ${why || '다시 물어도 같은 결과라'} 자동 새로고침을 멈췄습니다. ‘다시 읽기’ 를 누르면 한 번 더 묻습니다.` : '';
  return `${head}${tail} ${String(error?.message || error)}`;
}

/**
 * 머리의 'CSV 내보내기' 버튼 — 대상 화면에서만 보인다(서브메뉴에는 내보낼 대상이 없다). 잠긴 이유를 나눠 말한다. D-10.
 * ⚠ 예전에는 서브메뉴에서도 보이고 '성공한 수집이 있어야 내보낼 수 있습니다' 라고 말해, 수집이 실패한 줄로 읽혔다.
 */
export function csvButtonState({ tid, rep } = {}) {
  if (!tid) return { show: false, disabled: true, title: '' };
  const R = rep?.data && rep.data.state ? rep.data : null;
  if (R && R.state === 'ok') return { show: true, disabled: false, title: '전체 사용자 CSV' };
  if (!R && rep?.error) return { show: true, disabled: true, title: '보고서를 읽지 못해 내보낼 수 없습니다' };
  if (!R) return { show: true, disabled: true, title: '보고서를 불러오는 중입니다' };
  if (R.state === 'db-unavailable') return { show: true, disabled: true, title: '이 노드에서 디렉터리 사용량 DB 를 쓸 수 없어 내보낼 수 없습니다' };
  return { show: true, disabled: true, title: '성공한 수집이 있어야 내보낼 수 있습니다' };
}

/* ─────────────── 설정 폼 ─────────────── */

export const INTERVAL_CHOICES = Object.freeze([6, 12, 24, 48, 168]);
/** 시한(분) 선택지 — v2.739: 기본 120분 · 최대 180분(서버 RANGES.timeoutMin 과 같은 상한 — 테스트가 대조한다). */
export const TIMEOUT_CHOICES = Object.freeze([10, 20, 30, 60, 90, 120, 150, 180]);

export function blankTarget() {
  return {
    id: '', label: '', deviceId: '', host: '', port: '', username: '', auth: 'key', path: '/ifs/data/workspace/users', sizeMode: 'h', intervalHours: 24, timeoutMin: 120, topN: 10, enabled: true, agent: '', datacenterId: '', runVia: 'device', detach: true,
    // v2.738 결과 메일 — 주소는 줄바꿈으로 받는다(쉼표·세미콜론도 서버가 나눈다).
    mailTo: '', mailExcludeCommon: false, mailOnlyOnChange: false, mailOnFailure: false,
    // v2.745 보내는 때 — 기본값은 서버 mailRules.TARGET_MAIL_DEFAULTS 와 같다(조사가 끝날 때마다 · 월 · 08:00 · 새 조사 없으면 생략).
    mailWhen: 'scan', mailDays: [...MAIL_DEFAULT_DAYS], mailTime: MAIL_DEFAULT_TIME, mailSkipIfNoNew: true,
  };
}

/** 서버 설정의 대상 → 폼(숫자는 그대로, 없으면 빈 칸). */
export function formFromTarget(t) {
  const b = blankTarget();
  if (!t) return b;
  const keep = (v) => (v == null ? '' : v);
  return {
    ...b, id: t.id || '', label: t.label || '', deviceId: t.deviceId || '', host: t.host || '', port: keep(t.port), username: t.username || '',
    auth: t.auth === 'device' ? 'device' : 'key', path: t.path || '', sizeMode: t.sizeMode === 'k' ? 'k' : 'h',
    intervalHours: keep(t.intervalHours), timeoutMin: keep(t.timeoutMin), topN: keep(t.topN), enabled: t.enabled !== false,
    agent: t.agent || '', datacenterId: t.datacenterId || '', runVia: t.runVia === 'node' ? 'node' : 'device',
    detach: t.detach !== false, // v2.737 — 옛 저장값(필드 없음)은 켬
    mailTo: Array.isArray(t.mail?.to) ? t.mail.to.join('\n') : '', mailExcludeCommon: t.mail?.excludeCommon === true,
    mailOnlyOnChange: t.mail?.onlyOnChange === true, mailOnFailure: t.mail?.onFailure === true,
    // v2.745 — 서버 targetMailOf 와 같은 보정(옛 저장값은 필드가 없다).
    mailWhen: t.mail?.when === 'schedule' ? 'schedule' : 'scan',
    mailDays: Array.isArray(t.mail?.days) ? mailDaysOf(t.mail.days) : [...MAIL_DEFAULT_DAYS],
    mailTime: isMailTime(t.mail?.time) ? String(t.mail.time).trim() : MAIL_DEFAULT_TIME,
    mailSkipIfNoNew: t.mail?.skipIfNoNew !== false,
  };
}

/**
 * 폼 → 저장 본문의 대상 하나. 숫자 칸의 빈 값은 **보내지 않는다**(서버가 이전 값·기본값을 쓴다 — '빈 칸 = 0' 금지).
 * 등록부 장비를 고르면 주소·엣지·DataCenter 는 등록부가 정하므로 싣지 않는다.
 */
export function targetBody(f) {
  const out = { label: String(f.label || '').trim(), path: String(f.path || '').trim(), sizeMode: f.sizeMode === 'k' ? 'k' : 'h', auth: f.auth === 'device' ? 'device' : 'key', enabled: f.enabled !== false, detach: f.detach !== false };
  if (f.id) out.id = f.id;
  // v2.738 결과 메일 — 주소 판정은 서버가 한다(형식이 틀리면 400 · 칸을 짚는다). 화면은 입력 중 미리 알려 줄 뿐이다.
  out.mail = { to: String(f.mailTo || ''), excludeCommon: f.mailExcludeCommon === true, onlyOnChange: f.mailOnlyOnChange === true, onFailure: f.mailOnFailure === true };
  // v2.745 보내는 때 — since 는 싣지 않는다(서버가 정한다). 요일·시각은 '조사가 끝날 때마다' 여도 싣는다(다시 정기로 바꿀 때 고른 값이 남게).
  out.mail.when = f.mailWhen === 'schedule' ? 'schedule' : 'scan';
  out.mail.days = mailDaysOf(f.mailDays);
  out.mail.time = String(f.mailTime ?? '').trim();
  out.mail.skipIfNoNew = f.mailSkipIfNoNew !== false;
  for (const k of ['port', 'intervalHours', 'timeoutMin', 'topN']) {
    const n = numOrNull(f[k]);
    if (n != null) out[k] = n;
  }
  const user = String(f.username || '').trim();
  if (f.deviceId) {
    out.deviceId = f.deviceId; if (user) out.username = user;
    // v2.736 실행 노드 — 'device'(장비 담당 노드를 따른다) 면 고른 엣지를 싣지 않는다(서버도 저장하지 않는다).
    out.runVia = f.runVia === 'node' ? 'node' : 'device';
    if (out.runVia === 'node') out.agent = f.agent || '';
  } else {
    out.host = String(f.host || '').trim(); out.username = user; out.agent = f.agent || ''; out.datacenterId = f.datacenterId || '';
  }
  return out;
}

/** 실행 노드 Select 의 '장비 담당 노드 따름' 값(엣지 이름과 겹치지 않는 표지). */
export const RUN_FOLLOW = '__device__';
/** 폼 → 실행 노드 Select 값. */
export function runSelectValue(f) { return f?.deviceId && f.runVia !== 'node' ? RUN_FOLLOW : (f?.agent || ''); }
/** 실행 노드 Select 값 → 폼 패치. */
export function runSelectPatch(v) { return v === RUN_FOLLOW ? { runVia: 'device', agent: '' } : { runVia: 'node', agent: v || '' }; }
/** 폼이 실제로 실행될 노드 이름('' = 메인). 장비 담당 노드를 따르면 등록부 값. */
export function formRunNode(f, dev) {
  if (!f) return '';
  if (f.deviceId && f.runVia !== 'node') return dev?.agent || '';
  return f.agent || '';
}
/** 등록부 계정 인증은 장비 담당 노드나 메인에서만(다른 엣지의 스토리지 등록부에는 그 계정이 없다) — 서버 normalizeTarget 과 같은 판정. */
export function deviceAuthIssue(f, dev) {
  if (!f?.deviceId || f.auth !== 'device' || f.runVia !== 'node') return null;
  const a = String(f.agent || '').trim().toLowerCase();
  if (!a || !dev || a === String(dev.agent || '').trim().toLowerCase()) return null;
  const where = dev.agent ? `장비 담당 노드(엣지 ‘${dev.agent}’)나 메인` : '메인';
  return `엣지 ‘${f.agent}’ 의 스토리지 등록부에는 이 장비 계정이 없습니다 — SSH 키 인증으로 바꾸거나 실행 노드를 ${where}으로 두세요.`;
}

/** 폼의 장비 선택지 라벨. */
export function deviceLabel(d, dcName = (id) => id) {
  if (!d) return '';
  const where = d.agent ? `엣지 ${d.agent}` : '메인 수집';
  const dc = d.datacenterId ? ` · ${dcName(d.datacenterId)}` : '';
  return `${d.name || d.host}${dc} · ${where}${d.enabled === false ? ' · 비활성' : ''}`;
}

/** 대상 칩 라벨(법인·장비·경로·노드). */
export function targetChip(t) {
  return {
    corp: t.corp || (t.datacenterId || ''),
    device: t.deviceName || t.host || '—',
    path: t.path || '',
    node: `${nodeText(t.agent)}${t.agentSource === 'override' ? ' · 지정' : ''}`,
    label: t.label || t.deviceName || t.host || t.id,
  };
}

/* ─────────────── 법인별 현황(첫 화면, v2.737) ─────────────── */

const _corpColl = new Intl.Collator('ko', { numeric: true, sensitivity: 'base' });
const STATUS_RANK = { bad: 0, warn: 1, run: 2, muted: 3, ok: 4 };

/**
 * 대상 하나의 디렉터리 크기(바이트) — 서버 `isidu/report.js denomOf` 와 같은 규칙(du 합계 줄 → 폴더 합). 성공한 수집이 없거나 못 읽었으면 null.
 * @param {object} t 목록 응답의 대상(okScan 포함)
 */
export function targetBytesOf(t) {
  const s = t?.okScan;
  const tb = numOrNull(s?.total?.bytes);
  if (tb != null && tb > 0) return tb;
  const sb = numOrNull(s?.sumBytes);
  return sb != null && sb > 0 ? sb : null;
}

/**
 * 법인별 현황(순수) — 대상을 법인으로 묶는다(v2.737, 사용자 요청 "법인의 사용자 용량을 본 후에 초기화면으로 돌아가는 버튼 · 법인별 현황 보는 초기화면").
 *  · 법인 = 대상의 법인(t.corp → datacenterId). 없으면 '법인 미지정' 묶음이고 맨 뒤다.
 *  · 합계(사용자 폴더 수·크기)는 **성공한 수집이 있는 대상만** 더하고 뺀 개수(unmeasured)를 함께 준다 — 부분 합을 전체라 말하지 않는다.
 *  · 법인 순서는 이름 순(숫자 인식), 묶음 안 대상은 크기 큰 순(모르는 것은 뒤). 묶음의 대표 상태는 가장 나쁜 것.
 * @returns {{groups:{corp:string, label:string, items:object[], users:number|null, bytes:number|null, measured:number, unmeasured:number, worst:string}[], totals:{corps:number, targets:number, measured:number, unmeasured:number, users:number|null, bytes:number|null}}}
 */
export function corpOverview(targets, now = Date.now()) {
  const list = Array.isArray(targets) ? targets.filter((t) => t && typeof t === 'object') : [];
  const by = new Map();
  for (const t of list) {
    const corp = String(t.corp || t.datacenterId || '').trim();
    if (!by.has(corp)) by.set(corp, { corp, label: corp || '법인 미지정', items: [], users: 0, bytes: 0, measured: 0, unmeasured: 0, worst: 'ok' });
    const g = by.get(corp);
    const st = targetStatus(t, now);
    const bytes = targetBytesOf(t);
    const users = numOrNull(t.okScan?.count);
    g.items.push({ t, st, bytes, users });
    if (bytes != null) { g.measured++; g.bytes += bytes; g.users += users ?? 0; } else g.unmeasured++;
    if ((STATUS_RANK[st.tone] ?? 3) < (STATUS_RANK[g.worst] ?? 3)) g.worst = st.tone;
  }
  const groups = [...by.values()].map((g) => ({
    ...g,
    users: g.measured ? g.users : null,
    bytes: g.measured ? g.bytes : null,
    items: g.items.sort((a, b) => (b.bytes ?? -1) - (a.bytes ?? -1) || _corpColl.compare(String(a.t.label || a.t.id), String(b.t.label || b.t.id))),
  })).sort((a, b) => (a.corp ? 0 : 1) - (b.corp ? 0 : 1) || _corpColl.compare(a.label, b.label));
  const measured = groups.reduce((s, g) => s + g.measured, 0);
  return {
    groups,
    totals: {
      corps: groups.filter((g) => g.corp).length, targets: list.length, measured, unmeasured: list.length - measured,
      users: measured ? groups.reduce((s, g) => s + (g.users || 0), 0) : null,
      bytes: measured ? groups.reduce((s, g) => s + (g.bytes || 0), 0) : null,
    },
  };
}

/** 첫 화면 머리 문구 — 부분 합이면 그 사실을 말한다. */
export function overviewNote(totals) {
  if (!totals || !totals.targets) return '';
  const head = `법인 ${countText(totals.corps)}곳 · 대상 ${countText(totals.targets)}개`;
  if (!totals.measured) return `${head} — 아직 성공한 수집이 없어 합계를 낼 수 없습니다.`;
  return totals.unmeasured
    ? `${head} — 합계는 성공한 수집이 있는 대상 ${countText(totals.measured)}개 기준입니다(수집 결과가 없는 ${countText(totals.unmeasured)}개는 뺐습니다).`
    : `${head} — 법인이나 대상을 누르면 사용자별 용량을 봅니다.`;
}

/* ─────────────── 자동 재개 결과(v2.737) ─────────────── */

/** 서버 util/scanJournal 의 재개 결과 코드 → 문구. 'resumed'·'covered' 는 정상이라 따로 말하지 않는다(대상 상태가 말한다). */
export const RESUME_OUTCOME_TEXT = Object.freeze({
  resumed: '자동으로 다시 시작했습니다',
  covered: '재개를 기다리는 동안 다른 경로로 다시 시작됐습니다',
  gone: '대상이 이 노드에서 사라져 다시 시작하지 않았습니다',
  skipped: '꺼져 있어 다시 시작하지 않았습니다',
  limit: '자동 재개를 상한(2회)까지 했습니다 — 재시작이 반복되는 원인을 확인하세요',
  expired: '시작한 지 48시간이 넘어 다시 시작하지 않았습니다',
  'gave-up': '다른 조사가 계속 진행 중이라 기다리다 그만뒀습니다',
  'no-resumer': '이 노드에서 다시 시작할 수 없습니다',
  error: '자동 재개 중 오류가 났습니다',
  // v2.741(감사 TIMING-04): 같은 대상의 재개 대기 항목이 상한(4개)을 넘어 가장 오래된 것을 내려놓았다 — 다음 주기·수동 실행은 그대로다.
  superseded: '같은 대상의 재개 대기가 상한을 넘어 오래된 것은 다시 시작하지 않았습니다(다음 주기·수동 실행은 그대로)',
});
const RESUME_QUIET = new Set(['resumed', 'covered']);

/** 마지막 재개 결과 안내(주의할 결과만) — 없으면 ''. */
export function resumeNote(r, now = Date.now()) {
  if (!r || !r.outcome || RESUME_QUIET.has(r.outcome)) return '';
  const head = RESUME_OUTCOME_TEXT[r.outcome] || `자동 재개 결과: ${r.outcome}`;
  return `재시작으로 중단된 조사 — ${head}(${agoText(r.at, now)})${r.note ? ` · ${String(r.note).slice(0, 200)}` : ''}`;
}

/** 수집 방식 문구 — 마지막 성공 수집이 분리 실행이었는지(장비 쪽 기록). */
export const TRIGGER_TEXT = Object.freeze({ schedule: '주기', manual: '수동', central: '메인 요청', resume: '자동 재개' });
export const triggerText = (t) => TRIGGER_TEXT[t] || (t ? String(t) : '—');

// ── v2.738 결과 메일 ─────────────────────────────────────────────────────────
// 판정은 서버(isidu/mailRules.js)가 한다 — 여기는 입력 칸 미리보기(형식 오류·받는 사람 수)만. 서버 규칙과 같은 정규식을 쓰고
// 테스트가 같은 입력으로 대조한다(번들 경계라 두 벌).
export const MAIL_LIST_MAX = 50;
const EMAIL_RE = /^[A-Za-z0-9.!#$%&*+/=?^_{|}~-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,62}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,62}[A-Za-z0-9])?)+$/;
export const isEmail = (s) => typeof s === 'string' && s.length <= 254 && EMAIL_RE.test(s);

/** 입력 칸 → { list, invalid, dupes, over } — 서버 normalizeMailList 와 같은 규칙. */
export function parseMailInput(v) {
  const raw = Array.isArray(v) ? v.flatMap((x) => String(x ?? '').split(/[\s,;]+/)) : String(v ?? '').split(/[\s,;]+/);
  const list = []; const invalid = []; const seen = new Set(); let dupes = 0; let over = 0;
  for (const p0 of raw) {
    const p = p0.trim();
    if (!p) continue;
    if (!isEmail(p)) { if (invalid.length < 20) invalid.push(p.slice(0, 80)); continue; }
    const k = p.toLowerCase();
    if (seen.has(k)) { dupes++; continue; }
    if (list.length >= MAIL_LIST_MAX) { over++; continue; }
    seen.add(k); list.push(p);
  }
  return { list, invalid, dupes, over };
}

/** 받는 사람 미리보기(공통 ∪ 대상별 — 서버 mailRecipients 와 같은 규칙). */
export function recipientPreview(commonText, f) {
  const common = f?.mailExcludeCommon ? [] : parseMailInput(commonText).list;
  const own = parseMailInput(f?.mailTo).list;
  const seen = new Set(); let n = 0; let dupes = 0;
  for (const a of [...common, ...own]) { const k = a.toLowerCase(); if (seen.has(k)) { dupes++; continue; } seen.add(k); n++; }
  return { count: n, fromCommon: common.length, fromTarget: own.length, dupes };
}

export function recipientPreviewText(p) {
  if (!p || !p.count) return '받는 사람이 없습니다 — 이 대상은 결과 메일을 보내지 않습니다.';
  const parts = [`공통 ${p.fromCommon}명`, `이 대상 ${p.fromTarget}명`];
  return `받는 사람 ${p.count}명(${parts.join(' + ')}${p.dupes ? ` — 같은 주소 ${p.dupes}개는 한 번만` : ''})`;
}

/**
 * 편집 창 '결과 메일' 의 안내 한 줄 — 받는 사람 미리보기 + 언제 누가 보내는지.
 * 받는 사람이 0명이면 '보내지 않습니다' 만 말한다(그 뒤에 '…보냅니다' 를 이어 붙이면 한 줄이 서로 반대말을 한다 — v2.745 검토).
 * 정기 발송은 정한 요일·시각에 메인이 그때까지 메인에 들어온 마지막 성공 결과로 보낸다(결과가 들어올 때 보내는 것이 아니다).
 */
export function mailSendHint(p, sched) {
  const who = recipientPreviewText(p);
  if (!p || !p.count) return who;
  return sched
    ? `${who} · 정한 요일·시각에 메인이 보냅니다(엣지 담당 대상도 그때까지 메인에 들어온 마지막 성공 결과로 보냅니다).`
    : `${who} · 조사가 성공할 때마다 보냅니다(메인이 보냅니다 — 엣지 담당 대상도 결과가 메인에 들어오면 보냅니다).`;
}

/** 입력 칸의 형식 오류 안내(없으면 null). */
export function mailInputIssue(text) {
  const n = parseMailInput(text);
  if (n.invalid.length) return `주소 형식이 잘못됐습니다: ${n.invalid.slice(0, 3).join(', ')}${n.invalid.length > 3 ? ` 외 ${n.invalid.length - 3}개` : ''} — 저장하지 않습니다.`;
  if (n.over) return `${MAIL_LIST_MAX}명까지입니다(${n.over}명 초과).`;
  return null;
}

/** 메일 준비 상태(서버 mailReady) → 안내. ok 면 null. */
export function mailReadyText(r) {
  if (!r || r.ok) return null;
  return `메일을 보낼 수 없는 상태입니다 — ${r.reason || '메일 설정을 확인하세요'} 결과는 그대로 쌓이고 메일만 나가지 않습니다.`;
}

export const MAIL_STATE_TEXT = Object.freeze({ sent: '보냄', skipped: '보내지 않음', failed: '보내지 못함' });

/* ── v2.745 결과 메일 '보내는 때'(대상별) ─────────────────────────────────────
 * 판정·회차 계산은 서버(`isidu/mailRules.js normalizeTargetMail`·`digestRules.nextDigestSlots` — 종합 메일과 같은 함수)가 한다.
 * 여기는 입력 중 미리보기와 문구뿐이고, 같은 규칙의 순수 사본이다(번들 경계 — isiduSchedMail2745.test.js 가 서버 함수·종합 메일 화면
 * 사본(isiduDigestText)과 같은 입력으로 대조한다). isiduDigestText 가 이 모듈을 import 하므로 그쪽을 import 하면 순환이다 — 여기 둔다.
 *  · 저장 모양: mail.{ when:'scan'|'schedule', days:[0..6](0 = 일요일), time:'HH:MM'(포탈 시각), skipIfNoNew(기본 켬) } — since 는 서버가 정한다.
 *  · 실패 알림은 보내는 때와 무관하게 조사 직후 나간다(알림이라 미루지 않는다 — 서버 notify.js).
 */
/** 보내는 때 선택지(키 = 서버 TARGET_MAIL_WHEN). */
export const MAIL_WHEN_CHOICES = Object.freeze([['scan', '조사가 끝날 때마다'], ['schedule', '정한 요일·시각에']]);
export const MAIL_DEFAULT_DAYS = Object.freeze([1]);
export const MAIL_DEFAULT_TIME = '08:00';
const MAIL_DAY_LABELS = Object.freeze(['일', '월', '화', '수', '목', '금', '토']);
const MAIL_TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const MAIL_DEF_OFFSET = 540;

/** 요일 목록 정리(0~6 정수 · 중복 제거 · 정렬) — 서버 mailDaysOf 와 같은 규칙. */
export const mailDaysOf = (v) => [...new Set((Array.isArray(v) ? v : []).map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6))].sort((a, b) => a - b);
/** 보내는 시각 'HH:MM'(00:00~23:59, 앞뒤 공백 허용) — 서버 isMailTime 과 같은 규칙. */
export const isMailTime = (v) => (typeof v === 'string' || typeof v === 'number') && MAIL_TIME_RE.test(String(v).trim());

/** 요일 목록 → '평일' / '매일' / '월·목'(서버 digestRules.daysLabel 과 같은 글자). */
export function mailDaysText(days) {
  const d = mailDaysOf(days);
  if (d.length === 7) return '매일';
  if (d.join(',') === '1,2,3,4,5') return '평일';
  if (!d.length) return '요일 없음';
  return d.map((x) => MAIL_DAY_LABELS[x]).join('·');
}
/** 일정 한 줄 — '매주 월·목 08:00' / '평일 08:00'. */
export function mailScheduleText(days, time) {
  const lab = mailDaysText(days);
  return lab === '매일' || lab === '평일' ? `${lab} ${time || '—'}` : `매주 ${lab} ${time || '—'}`;
}

const mailParts = (ms, off) => { const d = new Date(Number(ms) + off * MIN); return { y: d.getUTCFullYear(), mo: d.getUTCMonth(), d: d.getUTCDate(), wd: d.getUTCDay(), h: d.getUTCHours(), mi: d.getUTCMinutes() }; };

/** 다음 회차 n 개(서버 nextDigestSlots 와 같은 계산 — 포탈 시각의 매주 일정). 요일이 없거나 시각이 틀리면 []. */
export function nextMailSlots({ days, time } = {}, now = Date.now(), n = 3, offsetMin = MAIL_DEF_OFFSET) {
  const ds = mailDaysOf(days);
  const m = MAIL_TIME_RE.exec(String(time ?? '').trim());
  if (!ds.length || !m) return [];
  const h = Number(m[1]); const mi = Number(m[2]);
  const out = []; let after = now;
  for (let k = 0; k < n; k++) {
    const b = mailParts(after, offsetMin); let found = null;
    for (let i = 0; i <= 8 && found == null; i++) {
      const day = new Date(Date.UTC(b.y, b.mo, b.d + i));
      if (!ds.includes(day.getUTCDay())) continue;
      const occ = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), h, mi) - offsetMin * MIN;
      if (occ > after) found = occ;
    }
    if (found == null) break;
    out.push(found); after = found;
  }
  return out;
}
/**
 * 포탈 시각의 이름 — 오프셋이 540분(UTC+9)이면 '한국 시각', 아니면 'UTC±h[:mm]'.
 * 서버(PORTAL_TZ_OFFSET_MIN)가 다른 시간대를 쓰는 현장에서 '한국 시각' 이라 적지 않게(v2.745 리뷰 SCHED-04·WEB-2745-02).
 */
export function portalTimeLabel(offsetMin = MAIL_DEF_OFFSET) {
  const off = numOrNull(offsetMin);
  if (off == null || off === MAIL_DEF_OFFSET) return '한국 시각';
  const sign = off < 0 ? '−' : '+';
  const a = Math.abs(off); const h = Math.floor(a / 60); const m = a % 60;
  return `포탈 시각 UTC${sign}${h}${m ? `:${String(m).padStart(2, '0')}` : ''}`;
}
/** epoch ms → '10/22(목) 08:00'(포탈 시각). 못 읽으면 '—'. */
export function mailSlotShort(ms, offsetMin = MAIL_DEF_OFFSET) {
  if (ms == null || ms === '' || !Number.isFinite(Number(ms))) return '—';
  const p = mailParts(ms, offsetMin);
  return `${p.mo + 1}/${p.d}(${MAIL_DAY_LABELS[p.wd]}) ${String(p.h).padStart(2, '0')}:${String(p.mi).padStart(2, '0')}`;
}

/**
 * 입력 중 문제(저장 전에 미리 — 서버가 같은 이유로 400 을 준다). 없으면 null.
 * 요일은 정기 발송일 때만 필요하고, 시각 형식은 서버가 보내는 때와 무관하게 검사하므로 여기도 늘 본다.
 * @returns {{field:'mail.days'|'mail.time', text:string}|null}
 */
export function mailScheduleIssue(f) {
  if (!f) return null;
  if (f.mailWhen === 'schedule' && !mailDaysOf(f.mailDays).length) return { field: 'mail.days', text: '결과 메일을 보낼 요일을 하나 이상 고르세요 — 이대로는 저장할 수 없습니다.' };
  if (!isMailTime(f.mailTime)) return { field: 'mail.time', text: '보내는 시각은 00:00~23:59 형식이어야 합니다 — 이대로는 저장할 수 없습니다.' };
  return null;
}
/** 여러 대상 중 첫 문제(대상 번호·이름과 함께) — 선택하지 않은 대상의 문제도 저장을 막는다. 없으면 null. */
export function firstMailScheduleIssue(forms) {
  const list = Array.isArray(forms) ? forms : [];
  for (let i = 0; i < list.length; i++) {
    const iss = mailScheduleIssue(list[i]);
    if (iss) return { index: i, field: iss.field, text: `대상 ‘${list[i].label || list[i].path || i + 1}’: ${iss.text}` };
  }
  return null;
}
/**
 * 다음 발송 미리보기 — 정기 발송일 때만. { slots, text }.
 * recipients(받는 사람 수 — recipientPreview().count)가 0 이면 회차가 없다: 서버(rows.js)는 받는 사람이 없는 대상의 next 를 [] 로 주고
 * 회차를 판정하지 않는다(notify.js). 발송 시각을 지어내지 않는다. 주지 않으면(undefined) 예전처럼 요일·시각만으로 계산한다.
 */
export function mailWhenPreview(f, now = Date.now(), offsetMin = MAIL_DEF_OFFSET, recipients = undefined) {
  if (!f || f.mailWhen !== 'schedule') return { slots: [], text: '' };
  if (recipients === 0) return { slots: [], text: '다음 발송: — (받는 사람이 없어 보내지 않습니다)' };
  const slots = nextMailSlots({ days: f.mailDays, time: f.mailTime }, now, 3, offsetMin);
  return { slots, text: slots.length ? `다음 발송: ${slots.map((x) => mailSlotShort(x, offsetMin)).join(' · ')} (${portalTimeLabel(offsetMin)})` : '다음 발송: — (요일을 고르세요)' };
}

/**
 * 정기 발송 기록의 code → 문구(서버 mailRules.TARGET_MAIL_CODES 와 1:1 — 테스트가 서버 소스와 대조한다).
 * 숫자(늦게 확인한 허용 시간 등)는 문구에 박지 않는다 — 서버가 정한다.
 */
export const TARGET_MAIL_CODE_TEXT = Object.freeze({
  'no-new': '직전 정기 발송 뒤 새로 끝난 성공 조사가 없습니다(새 조사 없으면 생략)',
  unchanged: '마지막으로 보낸 조사와 상위 폴더·전체 합계가 반올림 범위 안에서 같습니다(변화 없으면 생략)',
  'no-report': '보낼 성공 조사 결과가 아직 없습니다',
  demo: '데모 대상은 실제 메일을 보내지 않습니다',
  'missed-down': '포탈이 꺼져 있던 동안의 회차라 보내지 않았습니다(몰아서 보내지 않습니다)',
  'missed-late': '정한 시각을 한참 지나 확인한 회차라 보내지 않았습니다(몰아서 보내지 않습니다)',
  'missed-clock': '서버 시계가 뒤로 가 보내는 때를 저장한 시각이 지금보다 뒤였던 동안의 회차라 보내지 않았습니다(소급해 보내지 않습니다)',
  'no-recipients': '보낼 때 받는 사람이 없었습니다',
  // 124회차: 메일 기록 파일을 못 읽는 동안의 '지금 상태'(기록이 아니다). 서버 사유가 원인(읽기 오류 원문)을 말하므로 화면은 그것을 먼저 쓴다 — 이 문구는 사유가 없을 때만.
  'state-unreadable': '메일 기록 파일을 읽지 못해 자동 발송을 멈췄습니다(읽기 오류 — 원본은 그대로 있고, 읽히면 이어 갑니다)',
});
const MISSED_CODES = new Set(['missed-down', 'missed-late', 'missed-clock']);

/** 기록 한 건의 사유 문구 — 아는 code 는 화면 문구, 모르는 code 는 서버 사유 그대로(지어내지 않는다). */
function lastReasonText(last) {
  const code = last?.code;
  // 같은 code 'no-report' 라도 실패(결과 DB 를 열지 못함)는 서버 사유가 원인을 말한다 — 화면 문구로 덮지 않는다.
  if (code === 'no-report' && last.state === 'failed') return last.reason || '결과 DB 를 열지 못해 보내지 않았습니다';
  // 못 읽는 동안의 상태는 서버 사유가 원인을 말한다(읽기 오류 원문 · 다시 읽는 간격) — 화면 문구로 덮지 않는다.
  if (code === 'state-unreadable') return last.reason || TARGET_MAIL_CODE_TEXT[code];
  if (code && Object.hasOwn(TARGET_MAIL_CODE_TEXT, code)) {
    const n = numOrNull(last.count);
    return `${TARGET_MAIL_CODE_TEXT[code]}${MISSED_CODES.has(code) && n != null && n > 1 ? ` — 놓친 회차 ${countText(n)}번` : ''}`;
  }
  return last?.reason || '사유 없음';
}

/** 마지막 메일 결과 → { tone, text }(없으면 null). 주소는 서버가 싣지 않는다(개수만). v2.745: 정기 회차 기록은 회차를 함께 말한다. */
export function mailStateText(last, now = Date.now(), offsetMin = MAIL_DEF_OFFSET) {
  if (!last || !last.state) return null;
  const when = agoText(last.at, now) || '';
  const what = last.kind === 'failure' ? '실패 알림' : last.schedule ? `정기 결과 메일${numOrNull(last.slot) != null ? `(${mailSlotShort(last.slot, offsetMin)} 회차)` : ''}` : '결과 메일';
  if (last.state === 'sent') return { tone: 'ok', text: `${what} ${when} 보냄 · ${countText(last.accepted ?? last.to)}명${last.manual ? ' (수동)' : ''}` };
  // 메일 기록을 못 읽는 동안: '방금 보내지 않음' 이 아니라 '자동 발송이 멈춰 있다' 는 지금 상태다 — 회차 · 시각을 붙이지 않고 주의 톤으로 사유만 말한다.
  if (last.state === 'skipped' && last.code === 'state-unreadable') return { tone: 'warn', text: lastReasonText(last) };
  if (last.state === 'skipped' && MISSED_CODES.has(last.code)) return { tone: 'warn', text: `${what} ${when} 놓침 — ${lastReasonText(last)}` };
  if (last.state === 'skipped') return { tone: 'muted', text: `${what} ${when} 보내지 않음 — ${lastReasonText(last)}` };
  return { tone: 'bad', text: `${what} ${when} 보내지 못함 — ${lastReasonText(last)}` };
}

/**
 * 대상 화면의 '결과 메일' 한 줄(메인 목록 응답 — 주소 없이 개수·선택·마지막 결과만). 메일을 고르지 않은 대상은 null(말할 것이 없다).
 * 마지막 결과가 있으면 그것을 붙인다 — 보냈는지·왜 건너뛰었는지를 화면이 말한다.
 * v2.745: 정기 발송이면 '정기 · 월·목 08:00 · 다음 10/22(목) 08:00'(다음 회차는 서버 rows 의 next — 받는 사람이 0명이면 서버가 [] 를 준다).
 */
export function targetMailLine(t, now = Date.now(), offsetMin = MAIL_DEF_OFFSET) {
  const m = t?.mail;
  const last = t?.lastMail ? mailStateText(t.lastMail, now, offsetMin) : null;
  // 메일 기록 파일을 못 읽는 동안(state-unreadable)의 사유는 길다(읽기 오류 원문 · 다시 읽는 간격 · 수동 발송 안내). 표 칸(parts)에는 짧게 적고
  //   전체 사유는 한 줄 문장(text — 대상 상세)과 표 위 안내(mailStateUnreadNote)가 말한다 — Chromium 검증에서 좁은 칸에 12줄로 쌓여 행이 화면 절반을 차지했다.
  const unreadMail = t?.lastMail?.code === 'state-unreadable';
  const lastParts = last ? (unreadMail ? MAIL_UNREAD_PARTS : [`마지막 — ${last.text}`]) : [];
  if (!m || !(m.recipients > 0)) {
    if (!last) return null;
    const head = '받는 사람이 없습니다(지금은 보내지 않습니다)';
    return { tone: last.tone, text: `결과 메일: ${[head, `마지막 — ${last.text}`].join(' · ')}`, parts: [head, ...lastParts] };
  }
  const opts = [`받는 사람 ${countText(m.recipients)}명`];
  const sched = m.when === 'schedule';
  if (sched) {
    const next = Array.isArray(m.next) ? m.next.filter((x) => numOrNull(x) != null) : [];
    opts.push(`정기 · ${mailDaysText(m.days)} ${isMailTime(m.time) ? String(m.time).trim() : '—'}`);
    opts.push(`다음 ${next.length ? mailSlotShort(next[0], offsetMin) : '—'}`);
    if (m.skipIfNoNew !== false) opts.push('새 조사 없으면 생략');
  }
  if (m.onlyOnChange) opts.push('변화 없으면 생략');
  if (m.onFailure) opts.push(sched ? '실패 알림(조사 직후)' : '실패 알림');
  // parts: 표 칸처럼 좁은 자리에서 한 조각씩 줄을 바꿔 그리게(v2.745 — 한 문장을 74px 칸에 넣으면 글자 단위로 쪼개져 행이 13줄이 됐다).
  const parts = [...opts, ...(last ? lastParts : ['아직 보낸 적 없음'])];
  const full = [...opts, last ? `마지막 — ${last.text}` : '아직 보낸 적 없음'];
  return { tone: last ? last.tone : 'muted', text: `결과 메일: ${full.join(' · ')}`, parts };
}

/**
 * 표 칸에 적는 짧은 문구 — 메일 기록 파일을 못 읽는 동안(전체 사유는 표 위 안내 · 대상 상세가 말한다).
 * 두 조각으로 나눈다 — 이 표는 1440px 에서 오른쪽 칸이 가로 스크롤 경계에 걸려 한 줄이 '아직 보낸 적 없음' 보다 길면 글자가 잘려 보였다(Chromium 재확인).
 */
export const MAIL_UNREAD_PARTS = Object.freeze(['자동 발송 멈춤', '메일 기록 읽기 오류']);

/**
 * 대상 목록 위의 안내 한 줄 — 메일 기록 파일을 못 읽어 자동 발송이 멈춘 동안의 서버 사유(파일 단위라 대상마다 같다 — 한 번만 말한다). 없으면 ''.
 * @param {Array<object>} targets 서버 목록의 대상(lastMail 을 본다)
 */
export function mailStateUnreadNote(targets) {
  for (const t of Array.isArray(targets) ? targets : []) {
    const l = t?.lastMail;
    if (l && l.code === 'state-unreadable') return String(l.reason || TARGET_MAIL_CODE_TEXT['state-unreadable']);
  }
  return '';
}
