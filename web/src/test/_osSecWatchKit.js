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
 *     반증 12회차(W12-1 · W12-2): 'run' · 'post' 는 전체 점검(post { full: true } — 선택이 켜져 있으면 싣는다) · 'run1' · 'post1' 은 대상 하나 다시 점검(full 거짓) ·
 *     'run 202 r9 rs'(202 에 retryStopped:true) · 'run 202 r9 rs0'(false) · 'run 0'(답 없음 — 응답을 잃음) · 'run 500'(포탈 오류 — 사유 없는 5xx) · 'run 503x'(사유 없는 503 — 앞단) ·
 *     'run redirect'(앞단이 넘긴 응답 — 같은 주소의 GET 꼴 200 · redirected) · 'pick on' · 'pick off'(사람이 '정지 대상도 다시 시도' 를 고름 · 풂)
 *     표지(계약 C8 보강 · 13회차 메인 결정 ① — 모든 POST): post · run · post1 · run1 은 표지 'kitref0001' … 를 새로 싣고 202 는 마지막 표지를 돌려준다 —
 *     'noref'(202 에 표지 없음) · 'badref'(다른 표지)를 줄에 쓰면 그 꼴. 회차 글자의 '!' · '&' 는 그 마지막 표지(대상 하나 다시 점검의 표지일 수도 있다)
 *   'tick'(지금 걸린 시계) · 'tick old'(늦은 시계) · 'wait 3000'(시각을 흘림)
 *   회차 글자: 'r1:5'(r1 이 5대째) · 'r1:5!'(내 마지막 표지 · retryStopped:true — 내 선택을 실은 회차) · 'r1:5%'(남의 표지 · retryStopped:true) ·
 *     'r1:5&'(내 표지 · retryStopped:false) · 'r1:5@30000'(시작 시각 = T0 + 30초 · 없으면 T0 − 1분) · 응답 끝에 'L<회차 글자>'(마지막 회차 — runner.last · 예 'svc ok - Lr9:100!') ·
 *     'R:<회차 글자>,…'(표지를 실은 최근 회차 목록 — runner.recentRefs · 'R:' 는 빈 목록 · 없으면 옛 응답 꼴 · 예 'svc ok - R:r5!,r4%')
 */
import { initWatch, reduce, timerPlan } from '../views/tools/osSecurityWatch.js';
import { API_401_MESSAGE } from '../views/tools/osSecurityText.js';

export const T0 = Date.UTC(2026, 11, 7, 3, 0, 0);
export const run = (id, done = 5, extra = {}) => ({ id, trigger: 'manual', actor: 'x', started: T0 - 60_000, planned: 100, done, ...extra });
/** 실행 상태 — recentRefs(표지를 실은 최근 회차 목록 — 계약 C8 보강)는 준 때만 싣는다(없으면 옛 응답 꼴). */
const runnerOfBody = (running, starting, last, recentRefs) => ({ running, last, starting, ...(recentRefs !== undefined ? { recentRefs } : {}) });
export const svcBody = (running = null, { starting = false, last = null, recentRefs } = {}) => ({ ok: true, up: true, runner: runnerOfBody(running, starting, last, recentRefs) });
export const baseBody = (running = null, { starting = false, last = null, recentRefs } = {}) => ({ ok: true, detail: true, canWrite: true, runner: runnerOfBody(running, starting, last, recentRefs), overview: { totals: {} } });
export const downBody = (running = null, { starting = false, last = null, recentRefs } = {}) => ({ ok: false, error: 'ossec-unavailable', message: '보안 서비스가 응답하지 않습니다', detail: true, canWrite: true, runner: runnerOfBody(running, starting, last, recentRefs) });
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

/** 남의 표지(다른 화면 · 다른 사람의 POST) — 꼴은 맞다. */
export const FOREIGN_REF = 'foreignref0001';
/**
 * 회차 글자 하나 → 회차 객체('r1:5' · 'r1:5!' 내 표지 + 선택을 실음 · 'r1:5%' 남의 표지 + 선택 · 'r1:5&' 내 표지 · 선택 없음 · 'r1:5@30000' 시작 = T0 + 30초 ·
 * '?:3' id 없는 회차 · 'r1:x' 진행 수가 수가 아님(Number → NaN — 예전 split 꼴 그대로). mine: 내 마지막 표지. 꼴이 틀리면 던진다(시험 글자 실수).
 */
function runOf(t, mine) {
  const m = /^([^:@!%&]+)(?::([^:@!%&]*))?([!%&])?(?:@(-?\d+))?$/.exec(t);
  if (!m) throw new Error(`모르는 회차 글자 — ${t}`);
  const mark = m[3] === '!' ? { retryStopped: true, clientRef: mine } : m[3] === '%' ? { retryStopped: true, clientRef: FOREIGN_REF } : m[3] === '&' ? { retryStopped: false, clientRef: mine } : {};
  return run(m[1] === '?' ? undefined : m[1], m[2] == null ? 5 : Number(m[2]), { ...mark, ...(m[4] != null ? { started: T0 + Number(m[4]) } : {}) });
}
/** 'r1:5' → run('r1', 5) · '-' → null · '*' → 세우는 중 · '?:3' → id 없는 회차(어느 서버 판도 보내지 않는 꼴 — 방어 길). 돌려주는 것: { running, starting }. */
function runToken(t, mine) {
  if (t === '-' || t == null) return { running: null, starting: false };
  if (t === '*') return { running: null, starting: true };
  return { running: runOf(t, mine), starting: false };
}
/** 응답 끝의 'L<회차 글자>' → runner.last(끝난 회차 — finished 를 단다). 없으면 null. */
const lastOf = (w, mine) => (typeof w === 'string' && w.startsWith('L') ? { ...runOf(w.slice(1), mine), finished: T0 } : null);
/** 응답 끝의 'R:<회차 글자>,<회차 글자>…' → runner.recentRefs(표지 · 선택 · id · 시작 — 'R:' 만이면 빈 목록). 없으면 undefined(옛 응답 꼴). */
const refsListOf = (ws, mine) => {
  const w = ws.find((x) => typeof x === 'string' && x.startsWith('R:'));
  if (w == null) return undefined;
  return w.slice(2).split(',').filter(Boolean).map((t) => { const x = runOf(t, mine); return { clientRef: x.clientRef ?? null, retryStopped: x.retryStopped === true, id: x.id ?? null, started: x.started }; });
};
function replyOf(path, words, mine) {
  const [kind, tok, ...rest] = words;
  const last = lastOf(rest.find((x) => typeof x === 'string' && x.startsWith('L')), mine);
  const recentRefs = refsListOf(rest, mine);
  if (kind === 'ok') {
    if (tok === '{}') return okR({ ok: true });
    const { running, starting } = runToken(tok, mine);
    return okR(path === 'svc' ? svcBody(running, { starting, last, recentRefs }) : baseBody(running, { starting, last, recentRefs }));
  }
  if (path === 'base' && kind === '503') { const { running, starting } = runToken(tok, mine); return failR(503, downBody(running, { starting, last, recentRefs })); }
  if (path === 'base' && kind === '503x') return failR(503, { ok: false, error: 'upstream' });
  if (kind === '401') return expiredR();
  return failR(Number(kind));
}

/** 한 화면의 사건 흐름 — 상태 · 시각 · 보낸 요청(sent) · 사건마다의 앞뒤 상태(trace). */
export class Drive {
  constructor() { this.s = initWatch(); this.now = T0; this.sent = []; this.trace = []; this.ref = null; this.postRef = null; this.refN = 0; }
  /** POST 의 새 표지(화면의 pickRef 와 같은 꼴 — 시험이 읽게 차례 번호로 · 모든 POST 에). */
  nextRef() { this.refN += 1; this.ref = `kitref${String(this.refN).padStart(4, '0')}`; return this.ref; }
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
    if (w[0] === 'pick') return this.ev({ type: 'pick', on: w[1] === 'on' });
    // 표지: POST 마다 새로(postRef — 그 POST 의 202 가 돌려줄 값 · 대상 하나 다시 점검도 — 13회차 메인 결정 ①)
    if (w[0] === 'post' || w[0] === 'post1') { this.postRef = this.nextRef(); return this.ev({ type: 'post', full: w[0] === 'post', ref: this.postRef }); }
    if (w[0] === 'run' || w[0] === 'run1' || w[0] === 'late') {
      if (w[0] !== 'late') { this.postRef = this.nextRef(); this.ev({ type: 'post', full: w[0] === 'run', ref: this.postRef }); }
      if (w[1] === 'redirect') return this.ev({ type: 'run', status: 200, data: { ok: true, config: { rev: 1 } }, redirected: true });
      if (w[1] === '503x') return this.ev({ type: 'run', status: 503, data: null });
      const st = Number(w[1]);
      if (st === 202) {
        const rs = w.includes('rs') ? { retryStopped: true } : w.includes('rs0') ? { retryStopped: false } : {};
        const cr = w.includes('noref') || !this.postRef ? {} : { clientRef: w.includes('badref') ? FOREIGN_REF : this.postRef };
        return this.ev({ type: 'run', status: 202, data: w[2] === '-' ? { ok: true, started: true, planned: 1, ...rs, ...cr } : { ok: true, started: true, runId: w[2], planned: 1, ...rs, ...cr } });
      }
      if (st === 409 && w[2] === 'busy') return this.ev({ type: 'run', status: 409, data: w.length < 4 ? { ok: false, error: 'busy', message: '점검이 이미 돌고 있습니다' } : { ok: false, error: 'busy', message: '점검이 이미 돌고 있습니다', runId: w[3] === 'null' ? null : w[3] } });
      if (st === 409) return this.ev({ type: 'run', status: 409, data: { ok: false, error: 'no-targets', message: '점검할 대상이 없습니다', skipped: {} } });
      if (st === 0) return this.ev({ type: 'run', status: 0, data: null });
      if (st >= 500 && st !== 503) return this.ev({ type: 'run', status: st, data: { ok: false, error: 'error', message: '보안 서비스 처리 중 오류' } });
      return this.ev({ type: 'run', status: st, data: { ok: false, error: 'registry-unreadable' } });
    }
    let no;
    if (w[0].startsWith('#')) { no = Number(w[0].slice(1)); w.shift(); }
    const path = w[0];
    if (path !== 'svc' && path !== 'base') throw new Error(`모르는 사건 — ${line}`);
    if (no == null) { const q = this.s[path].q; if (!q) throw new Error(`가는 ${path} 요청이 없는데 응답 — ${line}`); no = q.no; }
    return this.ev({ type: 'reply', path, no, r: replyOf(path, w.slice(1), this.ref) });
  }
  /** 이 사건 뒤에 보낸 요청 경로들(순서대로). */
  outPaths() { return this.s.out.map((o) => o.path); }
  count(path) { return this.sent.filter((o) => o.path === path).length; }
}
