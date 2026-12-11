/**
 * _osSecWatchKit.js — osSecurityWatch(회차 지켜보기 상태 기계) 시험 도우미. 표 시험 · 속성 시험 · 옛 판정 시험의 옮김(osSecurityState.test.js)이 함께 쓴다.
 *
 * 사건을 글 한 줄로 적는다(시험이 읽히게):
 *   'open' · 'reload' · 'reloadBase'
 *   'svc ok -'(돌지 않음) · 'svc ok r1:5'(r1 이 5대째) · 'svc ok *'(세우는 중) · 'svc ok {}'(runner 없음) · 'svc 500' · 'svc 403' · 'svc 0'(연결 끊김 · 시한) ·
 *     'svc 401'(실제 꼴 — 상태 없는 실패 · api.js 의 401 글 · expiredR · 반증 10회차 W10-2: 예전에는 상태 401 을 지어 넣어 운영에서 오지 않는 가지를 시험했다)
 *   'base ok -' · 'base ok r1:5' · 'base ok *' · 'base 503 -'(보안 서비스 응답 없음 본문) · 'base 503x'(그 밖의 503) · 'base 500' · 'base 403' · 'base 401'(실제 꼴) · 'base 0'
 *   '#7 svc ok -' — 요청 번호를 정해 답한다(늦게 닿은 옛 응답 · 대체된 응답)
 *   'run 202 r9' · 'run 202 -'(runId 없음) · 'run 409 busy r9' · 'run 409 busy null' · 'run 409 busy'(runId 칸 없음 — 어느 서버 판도 보내지 않는 꼴 · 방어 길을 시험) · 'run 409 nt' · 'run 503'
 *     — 화면처럼 post(보냄) 뒤 곧바로 응답. 'post' 만 먼저 하고 한참 뒤 'late 202 r9' 처럼 쓰면 늦게 닿은 응답(W7-1)
 *   'tick'(지금 걸린 시계) · 'tick old'(늦은 시계) · 'wait 3000'(시각을 흘림)
 */
import { initWatch, reduce, timerPlan } from '../views/tools/osSecurityWatch.js';
import { API_401_MESSAGE } from '../views/tools/osSecurityText.js';

export const T0 = Date.UTC(2026, 11, 7, 3, 0, 0);
export const run = (id, done = 5, extra = {}) => ({ id, trigger: 'manual', actor: 'x', started: T0 - 60_000, planned: 100, done, ...extra });
export const svcBody = (running = null, { starting = false, last = null } = {}) => ({ ok: true, up: true, runner: { running, last, starting } });
export const baseBody = (running = null, { starting = false } = {}) => ({ ok: true, detail: true, canWrite: true, runner: { running, last: null, starting }, overview: { totals: {} } });
export const downBody = (running = null, { starting = false } = {}) => ({ ok: false, error: 'ossec-unavailable', message: '보안 서비스가 응답하지 않습니다', detail: true, canWrite: true, runner: { running, last: null, starting } });
export const okR = (j) => ({ ok: true, j });
export function failR(s, j = { ok: false, error: 'x' }) {
  const e = new Error(s ? `HTTP ${s}` : 'fetch failed');
  if (s) { e.status = s; e.body = j; }
  return { ok: false, s: s || undefined, j: s ? j : null, e };
}
/**
 * 실제 401 꼴 — api.js fetchJson 은 401 에 상태 없는 Error(API_401_MESSAGE)를 던지고(세션 끝 처리 뒤), 화면 readJson 은 그것을 { ok: false, s: undefined, j: null, e } 로 감싼다.
 * 그 꼴(상태 없음 · 글)은 osSecurityToolSweep 이 api.js · 화면 원문과 대조한다(W10-2).
 */
export const expiredR = () => ({ ok: false, s: undefined, j: null, e: new Error(API_401_MESSAGE) });

/** 'r1:5' → run('r1', 5) · '-' → null · '*' → 세우는 중 · '?:3' → id 없는 회차(어느 서버 판도 보내지 않는 꼴 — 방어 길). 돌려주는 것: { running, starting }. */
function runToken(t) {
  if (t === '-' || t == null) return { running: null, starting: false };
  if (t === '*') return { running: null, starting: true };
  const [id, d] = t.split(':');
  return { running: run(id === '?' ? undefined : id, d == null ? 5 : Number(d)), starting: false };
}
function replyOf(path, words) {
  const [kind, tok] = words;
  if (kind === 'ok') {
    if (tok === '{}') return okR({ ok: true });
    const { running, starting } = runToken(tok);
    return okR(path === 'svc' ? svcBody(running, { starting }) : baseBody(running, { starting }));
  }
  if (path === 'base' && kind === '503') { const { running, starting } = runToken(tok); return failR(503, downBody(running, { starting })); }
  if (path === 'base' && kind === '503x') return failR(503, { ok: false, error: 'upstream' });
  if (kind === '401') return expiredR();
  return failR(Number(kind));
}

/** 한 화면의 사건 흐름 — 상태 · 시각 · 보낸 요청(sent) · 사건마다의 앞뒤 상태(trace). */
export class Drive {
  constructor() { this.s = initWatch(); this.now = T0; this.sent = []; this.trace = []; }
  ev(e) {
    const prev = this.s;
    this.s = reduce(prev, { ...e, now: this.now });
    if (this.s !== prev) for (const o of this.s.out) this.sent.push({ ...o, at: this.now });
    this.trace.push({ e, prev, next: this.s });
    return this.s;
  }
  /** 사건 글 여러 줄을 차례로. 돌려주는 것: 마지막 상태. */
  do(...lines) {
    for (const line of lines.flat(Infinity)) this.step(line);
    return this.s;
  }
  step(line) {
    const w = String(line).trim().split(/\s+/);
    if (w[0] === 'wait') { this.now += Number(w[1]); return this.s; }
    if (w[0] === 'open' || w[0] === 'reload' || w[0] === 'reloadBase') return this.ev({ type: w[0] });
    if (w[0] === 'tick') {
      const p = timerPlan(this.s);
      if (w[1] === 'old') return this.ev({ type: 'tick', key: 'old-key' });
      if (!p) throw new Error(`시계가 없는데 tick — ${line}`);
      return this.ev({ type: 'tick', key: p.key });
    }
    if (w[0] === 'post') return this.ev({ type: 'post' });
    if (w[0] === 'run' || w[0] === 'late') {
      if (w[0] === 'run') this.ev({ type: 'post' });
      const st = Number(w[1]);
      if (st === 202) return this.ev({ type: 'run', status: 202, data: w[2] === '-' ? { ok: true, started: true, planned: 1 } : { ok: true, started: true, runId: w[2], planned: 1 } });
      if (st === 409 && w[2] === 'busy') return this.ev({ type: 'run', status: 409, data: w.length < 4 ? { ok: false, error: 'busy', message: '점검이 이미 돌고 있습니다' } : { ok: false, error: 'busy', message: '점검이 이미 돌고 있습니다', runId: w[3] === 'null' ? null : w[3] } });
      if (st === 409) return this.ev({ type: 'run', status: 409, data: { ok: false, error: 'no-targets', message: '점검할 대상이 없습니다', skipped: {} } });
      return this.ev({ type: 'run', status: st, data: { ok: false, error: 'registry-unreadable' } });
    }
    let no;
    if (w[0].startsWith('#')) { no = Number(w[0].slice(1)); w.shift(); }
    const path = w[0];
    if (path !== 'svc' && path !== 'base') throw new Error(`모르는 사건 — ${line}`);
    if (no == null) { const q = this.s[path].q; if (!q) throw new Error(`가는 ${path} 요청이 없는데 응답 — ${line}`); no = q.no; }
    return this.ev({ type: 'reply', path, no, r: replyOf(path, w.slice(1)) });
  }
  /** 이 사건 뒤에 보낸 요청 경로들(순서대로). */
  outPaths() { return this.s.out.map((o) => o.path); }
  count(path) { return this.sent.filter((o) => o.path === path).length; }
}
