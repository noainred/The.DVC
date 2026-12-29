/**
 * 서버 관리자 비밀번호 일괄 변경 — 새 회차 · 대상 · VM 폴더 · 원장 · 종합 · AD · 설정 탭의 회귀(v3.141 점검 — 재현 보고의 번호를 그대로 쓴다).
 *   앞쪽은 순수 함수, 뒤쪽은 탭 부품을 작은 실행기(`mount`)로 **실제로 돌린** 시험이다(이 저장소의 웹 시험 환경에는 DOM 이 없다 — 연결은 돼 있는데 동작하지 않는 결함을 소스 대조로는 못 잡는다).
 *   서버 판정과의 대조(폴더 범위 · 설정 합치기 · 상태)는 `server/test/pwrotateHunt3123w.test.js` 가 한다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { serviceDownKind } from '../../../components/serviceDownText.js';
import { HIST_EVENT, LEDGER_PHASE, STALE_HELP, TOKEN_LABEL, folderCounts, parseExtraLines, rowStatus, rulePreview } from './pwText.js';
import { AD_WAIT_MS, REPLACED_NOTE, candNotes, changedCells, createdNote, driftText, dropFacts, droppedText, gapsNote, inFolder, keepMine, keptText, ledgerTotal, noFolderPath, numberList, offsiteStop, requestMark, restoreStop, settingText, settingsPatch, statusTitle } from './pwTabsText.js';

const world = vi.hoisted(() => ({ get: {}, reply: {}, gets: [], sent: [], files: [], status: null, polled: null }));
vi.mock('../../../api.js', async (orig) => {
  const answer = (v, x) => { if (v instanceof Error) throw v; return typeof v === 'function' ? v(x) : (v ?? { ok: true }); };
  const send = (method) => async (path, body = {}, opts) => { world.sent.push({ method, path, body, ...(opts ? { opts } : {}) }); return answer(world.reply[path], body); };
  return {
    ...(await orig()),
    async fetchJson(path, params = {}) { world.gets.push({ path, params }); return answer(world.get[path], params); },
    postJson: send('POST'), putJson: send('PUT'), sendJson: (path, method, body) => send(method)(path, body),
    async downloadFile(...args) { world.files.push(args); },
    usePolling: (...args) => { world.polled = args; return world.status; },   // 도구 틀의 상태 조회(이 파일의 탭들은 쓰지 않는다)
  };
});
const { CSV_DENIED_NOTE, setCurrentUser } = await import('../../../api.js');
const PwTargets = (await import('./PwTargets.jsx')).default;
const PwFolder = (await import('./PwFolder.jsx')).default;
const PwNew = (await import('./PwNew.jsx')).default;
const PwLedger = (await import('./PwLedger.jsx')).default;
const PwSurvey = (await import('./PwSurvey.jsx')).default;
const PwAd = (await import('./PwAd.jsx')).default;
const PwSettings = (await import('./PwSettings.jsx')).default;
const PwRotateTool = (await import('../PwRotateTool.jsx')).default;
const { ConfirmModal, OtpField, StaleNote } = await import('./pwCommon.jsx');

/* ── 실행기(진행 탭 시험 `pwRunText.test.js` 의 것과 같은 꼴 — 훅만 흉내 내고 자식은 react-dom/server 로 그려 글자 · 잠금을 본다. 실제 브라우저 확인은 Chromium 으로 따로 한다) ── */

const HOOKS = React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentDispatcher;
const live = new Set();
function mount(Comp, props) {
  const cells = []; let at = 0; let p = props; let out = null; let dirty = true;
  const cell = (make) => { if (at >= cells.length) cells.push(make()); return cells[at++]; };
  const same = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, k) => Object.is(x, b[k]));
  const D = {
    useState(init) {
      const c = cell(() => { const n = { v: typeof init === 'function' ? init() : init }; n.set = (u) => { const v = typeof u === 'function' ? u(n.v) : u; if (!Object.is(v, n.v)) { n.v = v; dirty = true; } }; return n; });
      return [c.v, c.set];
    },
    useRef: (v) => cell(() => ({ current: v })),
    useMemo(fn, deps) { const c = cell(() => ({})); if (!same(c.deps, deps)) { c.v = fn(); c.deps = deps; } return c.v; },
    useCallback: (fn, deps) => D.useMemo(() => fn, deps),
    useEffect(fn, deps) { const c = cell(() => ({ effect: true })); c.due = !same(c.deps, deps); c.fn = fn; c.deps = deps; },
    useContext: (ctx) => ctx._currentValue,
  };
  D.useLayoutEffect = D.useEffect;
  const flush = () => {
    for (let n = 0; dirty; n += 1) {
      if (n > 60) throw new Error('다시 그리기가 끝나지 않습니다');
      dirty = false; at = 0;
      const prev = HOOKS.current; HOOKS.current = D;
      try { out = Comp(p); } finally { HOOKS.current = prev; }
      for (const c of cells) if (c.effect && c.due) { c.due = false; if (typeof c.off === 'function') c.off(); c.off = c.fn(); }
    }
  };
  const h = {
    get tree() { return out; },
    get html() { return renderToStaticMarkup(out); },
    get text() { return plain(out); },
    props(next = {}) { p = { ...p, ...next }; dirty = true; flush(); return h; },
    async settle() { for (let k = 0; k < 12; k += 1) { await new Promise((r) => { setTimeout(r, 0); }); flush(); } return h; },
    act(fn) { const r = fn(); flush(); return r; },
    unmount() { for (const c of cells) if (typeof c.off === 'function') c.off(); live.delete(h); },
  };
  live.add(h);
  flush();
  return h;
}
const plain = (node) => renderToStaticMarkup(React.createElement(React.Fragment, null, node)).replace(/<[^>]+>/g, '').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
/** 그려진 나무에서 조건에 맞는 요소 전부(부품은 펼치지 않는다). */
function all(node, hit, out = []) {
  if (Array.isArray(node)) { for (const x of node) all(x, hit, out); return out; }
  if (!node || typeof node !== 'object' || !node.props) return out;
  if (hit(node)) out.push(node);
  for (const [k, v] of Object.entries(node.props)) if (k === 'children' || (v && typeof v === 'object' && v.$$typeof)) all(v, hit, out);
  return out;
}
const named = (node, name) => all(node, (e) => typeof e.type === 'function' && e.type.name === name);
const btns = (h, re) => all(h.tree, (e) => e.type === 'button' && re.test(plain(e.props.children)));
const btn = (h, re) => { const a = btns(h, re); if (a.length !== 1) throw new Error(`단추 ${re} — ${a.length}개`); return a[0]; };
const locked = (h, re) => !!btn(h, re).props.disabled;
/** 사람이 누르는 것 — 잠긴 단추는 눌리지 않는다. */
async function press(h, re) { const b = btn(h, re); if (b.props.disabled) throw new Error(`잠긴 단추입니다: ${re}`); h.act(() => b.props.onClick()); await h.settle(); }
const typeOtp = (h, v = '123456', n = 0) => h.act(() => named(h.tree, 'OtpField')[n].props.onChange(v));
const rowsOf = (h) => all(h.tree, (e) => e.type === 'tr' && e.key != null);
/** 결과 한 줄의 글과 색 — 주의(주황)는 탭이 직접 그리고, 성공(초록) · 실패(빨강)는 공용 `ActMsg` 다. n = 문구 자리가 둘인 탭의 몇 번째 */
/** 나타날 때 보이는 자리로 옮기는 줄의 글 — 이미 보이면 움직이지 않게(nearest) 옮기고, 고정된 띠를 비키는 여백이 있어야 한다. 떼어 낼 때(null) 던지지 않는다 */
const broughtUp = (h) => all(h.tree, (e) => typeof e.ref === 'function').map((e) => { const calls = []; e.ref({ scrollIntoView: (o) => calls.push(o) }); e.ref(null); expect(calls).toEqual([{ block: 'nearest' }]); expect(e.props.style.scrollMarginBlock).toBe('110px 70px'); return plain(e); });
const said = (h, n = 0) => { const w = all(h.tree, (e) => e.props.role === 'status')[0]; const m = named(h.tree, 'ActMsg').at(n)?.props.msg; return w ? { text: plain(w.props.children), color: w.props.style.color } : { text: m?.text || '', color: m ? (m.ok ? 'green' : 'red') : '' }; };

beforeEach(() => { world.get = {}; world.reply = {}; for (const k of ['gets', 'sent', 'files']) world[k].length = 0; setCurrentUser({ role: 'admin', permissions: ['tools', 'data.csv'] }); });
afterEach(() => { for (const h of [...live]) h.unmount(); });

/* ── 재료(사설 주소만) ─────────────────────────────────────────────────── */

const REASON = { 'in-other-op': '다른 회차가 잡고 있음', 'no-channel': '통로 없음(전원 꺼짐 · Tools 없음 · 주소 없음 · 계정 등록 없음)', 'exec-none': '실행할 곳을 모름 — 이 법인을 맡은 엣지를 모르거나 등록되지 않은 법인입니다', 'policy-reject': '서버가 새 값을 거절(비밀번호 정책)' };
const STATE = { pending: '대기', running: '진행 중', sent: '변경 보냄', changed: '변경 · 검증됨', 'verify-pending': '검증 대기', check: '확인 필요', reverted: '되돌림', mismatch: '후보 불일치', unreachable: '닿지 못함', failed: '변경 거절', excluded: '제외', skipped: '건너뜀' };
const SET = () => ({
  waves: [5, 25, 100], batchSize: 10, concurrency: 4, twoPerson: true, perAccountTries: 2, perTargetTries: 3, tryWindowMin: 60, winMode: 'change', revert: true, credSync: true,
  window: { enabled: false, start: '22:00', end: '06:00', tz: 'Asia/Seoul', tzByCorp: {} }, reverifyHours: 24, breaker: { consecutive: 3, sameReason: 5, minSample: 10, failPct: 30 },
  complexity: { minLen: 14, upper: true, lower: true, digit: true, special: true }, linuxLogin: ['root', 'admin'], winLogin: ['Administrator'], revealSeconds: 30, winrmPort: 5986,
});
const STATUS = (o = {}) => ({
  ok: true, authEnabled: true, me: 'op1', key: { ok: true }, ops: [], settings: SET(), settingsApprovers: 1, settingsPending: null, weakenText: {}, maxCandidates: 5,
  methods: ['compose', 'single', 'derive', 'random'], singleScopes: ['corp', 'kind', 'all'], labels: { state: STATE, reason: REASON, kind: { 'vm-linux': 'VM Linux', 'vm-windows': 'VM Windows', 'vm-unknown': 'VM(종류 모름)', 'bm-linux': '물리 Linux', 'bm-windows': '물리 Windows', idrac: 'iDRAC', esxi: 'ESXi' }, survey: {}, issue: {}, escalation: {} },
  limits: { batchSize: [1, 10], perAccountTries: [1, 3], perTargetTries: [1, 5], tryWindowMin: [15, 1440], concurrency: [1, 8], revealSeconds: [10, 120], pilotMax: 200, waves: 6, accounts: 6, winrmPort: [1, 65535], minLen: [8, 64], reverifyHours: [0, 168], breaker: { consecutive: [2, 20], sameReason: [2, 50], minSample: [5, 200], failPct: [5, 90] }, pilotSharePct: 10, pilotFloor: 5, tzByCorp: 100 }, ...o,
});
const vm = (n, o = {}) => ({ key: `vm:vc-a:${n}`, corp: 'vc-a', corpName: '서울', kind: 'vm-linux', type: 'vm-linux', name: `srv-${n}`, ip: `10.1.0.${n}`, channel: 'guest', noChannel: '', noChannelText: '', exec: 'local', ad: 'unknown', adDc: false, laps: false, vmFolder: '/Prod', folderPath: '/Prod', alt: 'vc-console', twin: null, marked: false, ledger: null, op: null, last: null, ...o });
const VCS = [{ id: 'vc-a', name: '서울' }, { id: 'vc-b', name: '부산' }];
const TARGETS = '/admin/pwrotate/targets';
const httpErr = (status, reason = '', code = '') => Object.assign(new Error(reason || `/admin/pwrotate/x -> ${status}`), { status, serverReason: reason, body: reason ? { ok: false, reason, ...(code ? { code } : {}) } : null });
const listWith = (rows, o = {}) => { world.get[TARGETS] = { ok: true, kind: 'os', rows, vcenters: VCS, gaps: null, ...o }; world.get['/admin/pwrotate/extra-targets'] = { ok: true, rows: [] }; };

/* ══ 도구 틀 ══ */

describe('도구 틀 — 상태 조회(15초)가 이어서 실패할 때(3차 YE-7)', () => {
  const WHY = '저장소가 바쁩니다'; const said = (h) => named(h.tree, 'StaleNote').map((e) => e.props.error).filter(Boolean).join('|');
  /** 상태 조회의 답을 바꿔 다시 그린다. 실제 훅은 앞 값을 둔 채 오류만 얹고(error), 물음을 바꿔 다시 읽는 동안은 둘 다 비운다(gap). 같은 글로 또 실패하면 다시 그리지 않는다 — 그때는 시간만 흐른다(wait) */
  const poll = (h, o) => { world.status = { data: STATUS(), error: null, loading: false, ...o }; h?.props(); }; const fail = (h, why = WHY) => poll(h, { error: why }); const gap = (h) => poll(h, { data: null, loading: true }); const wait = (h, sec) => h.act(() => vi.advanceTimersByTime(sec * 1000));
  const open = (o) => { poll(null, o); return mount(PwRotateTool, {}); };
  beforeEach(() => { vi.useFakeTimers(); globalThis.window = { location: { hash: '#/tools/pwrotate/ledger' }, history: { replaceState() {} }, addEventListener() {}, removeEventListener() {} }; });
  afterEach(() => { for (const h of [...live]) h.unmount(); vi.useRealTimers(); delete globalThis.window; });   // 거두기가 먼저다(도구 틀이 창의 듣기를 뗀다)

  it('앞 값이 있어도 다음 조회까지 실패하면 무엇이 낡았는지와 까닭을 한 줄로 말한다(재현: 여덟 번 실패해도 아무 말이 없었다) — 다시 읽히면 사라진다', () => {
    const h = open(); expect(said(h)).toBe(''); fail(h); expect(said(h), '한 번은 말하지 않는다').toBe(''); wait(h, 30); expect(said(h)).toContain(WHY); expect(said(h)).toContain('회차 목록'); expect(said(h)).toContain('설정'); expect(named(h.tree, 'PwLedger').length, '탭은 그대로 쓸 수 있다').toBe(1); expect(world.polled[2], '주기가 바뀌면 기다리는 시간도 함께 봐야 한다').toBe(15_000);
    poll(h); expect(said(h)).toBe(''); wait(h, 60); expect(said(h)).toBe(''); fail(h); wait(h, 17); expect(said(h), '나은 뒤의 실패는 처음부터 센다').toBe('');
  });
  it('한 번 삐끗하고 다음 조회에 나으면 말하지 않는다 · 그 뒤의 실패는 처음부터 다시 센다', () => {
    const h = open(); for (let i = 0; i < 4; i += 1) { fail(h); wait(h, 17); expect(said(h), `${i}번째`).toBe(''); poll(h); wait(h, 15); expect(said(h)).toBe(''); }
  });
  it('실패의 글이 매번 달라도 · 동작을 눌러 다시 읽는 중이어도 이어진 실패로 센다 — 줄은 마지막 까닭이고, 다시 읽는 동안 깜빡이지 않는다', () => {
    const h = open(); fail(h, 'A'); wait(h, 15); fail(h, 'B'); wait(h, 10); expect(said(h)).toContain('B'); expect(said(h)).not.toContain('A'); gap(h); expect(said(h), '아직 읽지 못했다').toContain('B'); poll(h, { data: null, error: 'C' }); expect(said(h)).toContain('C'); poll(h); expect(said(h)).toBe('');
    const g = open(); fail(g); wait(g, 8); gap(g); wait(g, 2); poll(g, { data: null, error: WHY }); wait(g, 14); expect(said(g), '첫 실패부터 24초').toBe(''); wait(g, 1); expect(said(g), '다시 읽는다고 처음부터 세지 않는다').toContain(WHY);
  });
  it('처음부터 읽지 못했으면 지금처럼 오류만 보인다 · 접근이 거부돼 조회가 멈춘 때(403)도 낡았다고 말한다', () => {
    const h = open({ data: null, error: WHY }); wait(h, 60); expect(h.tree.props.message).toBe(WHY); expect(said(h)).toBe(''); const g = open(); fail(g, '권한이 없습니다'); wait(g, 60); expect(said(g)).toContain('권한이 없습니다'); expect(said(g), '서버가 밝힌 사유는 원문 그대로').not.toContain('처리하지 못했습니다');
    const n = open(); fail(n, 'Failed to fetch'); wait(n, 30); expect(said(n), '브라우저의 영문 글을 그대로 보이지 않는다').toContain('포탈에 연결하지 못했습니다'); expect(said(n)).not.toContain('Failed'); fail(n, 'signal timed out'); expect(said(n)).toContain('응답이 제한 시간 안에 오지 않았습니다'); fail(n, '/admin/pwrotate/status -> 502'); expect(said(n), '내부 주소가 아니라 상태 번호').toContain('서버가 처리하지 못했습니다(HTTP 502).');
  });
});

describe('인증을 끈 포탈의 OTP 자리(3차 — 실제 포탈에서도 ‘(데모)’ 라고 했다)', () => {
  it('데모라고 단정하지 않는다 — 인증을 끈 실제 포탈도 이 글을 본다', () => {
    const modal = ConfirmModal({ title: 't', onClose() {}, onConfirm() {}, setOtp() {}, authEnabled: false }); for (const node of [OtpField({ value: '', onChange() {}, authEnabled: false }), modal]) { const t = plain(node.props.children); expect(t).toContain('인증이 꺼진 포탈이라 OTP 를 묻지 않습니다'); expect(t).not.toContain('데모'); }
  });
});

describe('갱신 실패 줄(3차 — 진행 · 대상 · 폴더 · 원장 · 종합 · AD 탭이 함께 쓴다)', () => {
  it('브라우저의 영문 글 · 내부 주소를 그대로 보이지 않는다(재현: ‘… Failed to fetch’) — 서버가 밝힌 사유는 원문이고, 이미 옮긴 글은 다시 바꾸지 않는다 · 오류가 없으면 줄도 없다', () => {
    const at = (error) => renderToStaticMarkup(React.createElement(StaleNote, { error })).replace(/<[^>]*>/g, ''); const HEAD = '갱신 실패 — 마지막으로 읽은 값입니다(지금 상태와 다를 수 있습니다). ';
    expect(at('Failed to fetch')).toBe(`${HEAD}포탈에 연결하지 못했습니다(다시 시작하는 중일 수 있습니다).`); expect(at('signal timed out')).toBe(`${HEAD}응답이 제한 시간 안에 오지 않았습니다.`); expect(at('/admin/pwrotate/targets -> 502')).toBe(`${HEAD}서버가 처리하지 못했습니다(HTTP 502).`);
    for (const why of ['권한이 없습니다', '저장소가 바쁩니다', '원장을 계속 읽지 못하고 있습니다 — 포탈에 연결하지 못했습니다(다시 시작하는 중일 수 있습니다).', '설정을 계속 읽지 못하고 있습니다 — 서버가 처리하지 못했습니다(HTTP 502).']) expect(at(why)).toBe(HEAD + why);
    for (const none of ['', null, undefined]) expect(at(none)).toBe('');
  });
});

/* ══ F-1 — 상태 칸 ══ */

describe('F-1 상태 칸의 글', () => {
  const row = (o) => ({ key: 'vm:vc1:a', kind: 'vm-linux', channel: 'guest', ledger: null, op: null, last: null, ...o });
  const last = (o) => ({ opId: 'op-1', campaign: 'c1', state: 'changed', reason: '', partial: false, ...o });
  const led = (o) => ({ phase: 'verified', campaign: 'c0', changedAt: 1, stale: false, ...o });
  const at = (r) => { const s = rowStatus(row(r), { failed: '변경 거절', mismatch: '후보 불일치', excluded: '제외' }); return [s.k, s.label, s.tone, s.reason, s.campaign]; };

  it('닫은 회차의 결과가 원장 단계보다 먼저다 — 원장은 ‘검증됨’ 이어도 이 작전에서 바뀌지 않았으면 초록이 아니다', () => {
    expect(at({ ledger: led(), last: last({ state: 'failed', reason: 'policy-reject', partial: true }) })).toEqual(['partial', '일부만 변경', 'red', 'policy-reject', 'c1']);
    expect(at({ ledger: led(), last: last({ state: 'mismatch' }) })).toEqual(['mismatch', '후보 불일치', 'amber', '', 'c1']);
    expect(at({ ledger: led(), last: last({ state: 'pending' }) })).toEqual(['unchanged', '변경 안 됨', 'amber', '', 'c1']);
    expect(at({ last: last({ state: 'excluded', reason: 'laps' }) })).toEqual(['excluded', '제외', 'gray', 'laps', 'c1']);
  });
  it('건너뜀 · 다른 회차가 잡고 있어 뺀 줄은 그 서버의 결과가 아니다 — 원장이 답이다', () => {
    for (const op of [last({ state: 'skipped' }), last({ state: 'excluded', reason: 'in-other-op' })]) expect(at({ ledger: led(), op })).toEqual(['changed', '변경 · 검증됨', 'green', '', 'c0']);
  });
  it('바꾸는 중인 서버는 원장이 ‘보냄’ 이어도 진행 중이다 · 값이 거부된 서버의 회차는 그 값을 남긴 회차다 · 통로 없음은 회차가 적은 까닭이 아니라 지금의 까닭이다', () => {
    expect(at({ ledger: led({ phase: 'sent' }), op: last({ state: 'running' }) })[0]).toBe('running');
    expect(at({ ledger: led({ stale: true }), last: last({ state: 'mismatch', reason: 'auth-reject' }) })).toEqual(['check', '원장 값 거부됨', 'red', '', 'c0']);
    expect(at({ channel: 'none', noChannel: 'powered-off', last: last({ state: 'excluded', reason: 'tools-off' }) })).toEqual(['nochannel', '통로 없음', 'gray', 'powered-off', 'c1']);
    expect(at({ channel: 'none', noChannel: 'tools-off' })).toEqual(['nochannel', '통로 없음', 'gray', 'tools-off', '']);
  });
  it('포탈이 바꾼 적 없는 값(바꾼 시각 없음)은 ‘변경 · 검증됨’ 이 아니다', () => {
    expect(at({ ledger: led({ changedAt: null }) })[0]).toBe('none');
  });
  it('같은 서버의 다른 등록 · 통로에서 바꾼 것(`staleWhy: elsewhere`)은 ‘거부됨’ 이 아니다 — 칸이 없거나 모르는 까닭이면 지금처럼 거부됨이고, 표지가 없으면 까닭도 보지 않는다', () => {
    expect(at({ ledger: led({ stale: true, staleWhy: 'elsewhere' }) }).slice(0, 3)).toEqual(['check', '다른 등록에서 바뀜', 'amber']); expect(at({ ledger: led({ stale: false, staleWhy: 'elsewhere' }) })[0]).toBe('changed');
    for (const staleWhy of [undefined, '', null, 'x']) expect(at({ ledger: led({ stale: true, staleWhy }) }).slice(0, 3), String(staleWhy)).toEqual(['check', '원장 값 거부됨', 'red']);
    const t = statusTitle({ k: 'check', label: '다른 등록에서 바뀜', reason: '' }, REASON); expect(t).toContain('같은 서버의 다른 등록이나 다른 통로에서'); expect(t).toContain('지금 값은 그쪽 원장에 있습니다'); expect(t).not.toContain('거부');
    expect(t).toContain('이 줄을 새 회차에 넣어 이 계정을 다시 바꾸면 이 표시가 사라집니다'); expect(t, '다른 줄이 바꾼 값은 되돌려 놓아도 재검증이 보내지 않는다').not.toContain('재검증');
  });
  it('이 번호가 전에 가리키던 다른 서버의 값(`staleWhy: other-server`)도 제 이름으로 말한다 — ‘거부됨’ 도 ‘다른 등록에서 바뀜’ 도 아니다', () => {
    expect(at({ ledger: led({ stale: true, staleWhy: 'other-server' }) }).slice(0, 3)).toEqual(['check', '다른 서버의 값', 'amber']); expect(at({ ledger: led({ stale: false, staleWhy: 'other-server' }) })[0]).toBe('changed');
    const t = statusTitle({ k: 'check', label: '다른 서버의 값', reason: '' }, REASON); expect(t).toContain('주소가 바뀐 적이 있어'); expect(t).toContain('포탈은 이 값을 지금 서버에 넣지 않습니다'); expect(t).not.toMatch(/거부|다른 통로/);
  });
  it('같은 서버일 수 있는 다른 등록에서 바뀐 것(`maybe`)은 바뀐 서버로 세되 초록으로 단정하지 않는다 — 더 분명한 사정이 있으면 그것을 말한다', () => {
    const name = '바뀌었을 수 있음'; expect(at({ ledger: led({ maybe: true }) }).slice(0, 3)).toEqual(['changed', name, 'amber']); expect(at({ ledger: led({ maybe: true }), last: { state: 'changed', campaign: 'c', reason: '' } }).slice(0, 3)).toEqual(['changed', name, 'amber']);
    expect(at({ ledger: led({ maybe: true, stale: true }) }).slice(0, 3)).toEqual(['check', '원장 값 거부됨', 'red']); expect(at({ ledger: led({ maybe: true, stale: true, staleWhy: 'elsewhere' }) })[1]).toBe('다른 등록에서 바뀜'); expect(at({ ledger: led({ maybe: true, phase: 'check' }) })[0]).toBe('check');
    expect(at({ ledger: led({ maybe: true }), op: { state: 'pending', campaign: 'c' } })[0]).toBe('queued'); expect(at({ ledger: led({ maybe: true }), last: { state: 'changed', partial: true, campaign: 'c' } })[0]).toBe('partial'); expect(at({ ledger: led({ maybe: true, changedAt: null }) })[0]).toBe('none'); expect(at({ ledger: led({}), last: { state: 'changed', campaign: 'c', reason: '' } })[2]).toBe('green');
    const t = statusTitle({ k: 'changed', label: name, reason: '' }, REASON); expect(t).toContain('같은 서버일 수 있는 다른 등록이나 다른 통로에서'); expect(t).toContain('주소는 같은데 이름 · 포트 · 담당 엣지가 달라 같은 서버인지 알 수 없습니다'); expect(t).toContain('이 값으로 로그인되면 이 표시는 사라집니다'); expect(t).not.toContain('거부');
  });
  it('폴더 합계 — 일부만 변경 · 거절 · 되돌림은 확인 필요, 손대지 않은 서버는 미변경', () => {
    const by = Object.fromEntries(folderCounts({ changed: 2, partial: 3, failed: 1, reverted: 1, unchanged: 4, mismatch: 2, nochannel: 1 }).map((c) => [c.k, c.n]));
    expect(by).toEqual({ changed: 2, check: 5, nochannel: 1, rest: 6 });
  });
  it('배지 도움말은 상태의 뜻 + 사유이고, 사유가 없으면 뜻만 말한다', () => {
    expect(statusTitle({ k: 'partial', label: '일부만 변경', reason: 'policy-reject' }, REASON)).toBe('이 작전에서 계정 일부만 바뀌었습니다 — 나머지 계정은 예전 값일 수 있습니다. 사유: 서버가 새 값을 거절(비밀번호 정책)');
    expect(statusTitle({ k: 'queued', label: '변경 대기', reason: 'policy-reject' }, REASON), '대기 줄에 남은 사유는 지난 시작의 것이다').toBe('지난 시작에서 보내지 않음: 서버가 새 값을 거절(비밀번호 정책)');
    expect(statusTitle({ k: 'unchanged', label: '변경 안 됨', reason: '' }, REASON)).toBe('마지막 회차가 이 서버를 바꾸지 않은 채 닫혔습니다.');
    expect(statusTitle({ k: 'check', label: '원장 값 거부됨', reason: '' }, REASON)).toBe(STALE_HELP);
    expect(statusTitle({ k: 'mismatch', label: '후보 불일치', reason: 'x-new' }, REASON)).toBe('x-new');
    expect(statusTitle(null, REASON)).toBe('');
  });
});

describe('F-1 대상 · 폴더 탭(부품을 실제로 돌린다)', () => {
  const led = { phase: 'verified', campaign: '지난 작전', changedAt: 1_760_000_000_000, stale: false };
  const last = (o) => ({ opId: 'op-1', campaign: '9월 침해 대응', state: 'changed', reason: '', partial: false, ...o });
  const rows = [
    vm(1, { ledger: led, last: last({ state: 'failed', reason: 'policy-reject', partial: true }) }), vm(2, { ledger: led, last: last({ state: 'mismatch' }) }),
    vm(3, { ledger: led, last: last({}) }), vm(4, { last: last({ state: 'pending' }) }), vm(5, { channel: 'none', noChannel: 'powered-off', noChannelText: '전원 꺼짐', last: last({ state: 'excluded', reason: 'no-channel' }) }),
  ];
  const cell = (h, key, n) => plain(all(rowsOf(h).find((t) => t.key === key), (e) => e.type === 'td')[n]);

  it('대상 탭 — 닫힌 회차에서 일부만 바뀐 서버 · 불일치 · 손대지 않은 서버를 초록으로 보이지 않고, 까닭을 상태 옆에 적는다', async () => {
    listWith(rows); const h = mount(PwTargets, { status: STATUS(), onNew() {} }); await h.settle();
    const at = all(h.tree, (e) => e.type === 'th').findIndex((e) => plain(e) === '비밀번호 상태');
    expect(rows.map((r) => cell(h, r.key, at))).toEqual(['일부만 변경서버가 새 값을 거절(비밀번호 정책)', '후보 불일치', '변경 · 검증됨', '변경 안 됨', '통로 없음']);
    const td = all(rowsOf(h)[0], (e) => e.type === 'td')[at];
    expect(td.props['data-sort']).toBe('partial');
    expect(named(td, 'Badge')[0].props.title).toContain('나머지 계정은 예전 값일 수 있습니다');
    expect(named(td, 'Badge')[0].props.tone).toBe('red');
  });
  it('폴더 탭 — 회차 칸은 그 결과를 남긴 회차이고, 폴더 합계가 일부만 변경을 확인 필요로 센다 · 끝 안내가 실제 판정과 같다', async () => {
    listWith(rows); const h = mount(PwFolder, { status: STATUS(), onNew() {} }); await h.settle();
    const heads = all(h.tree, (e) => e.type === 'th').map(plain);
    expect(cell(h, 'vm:vc-a:1', heads.indexOf('비밀번호 상태'))).toBe('일부만 변경서버가 새 값을 거절(비밀번호 정책)');
    expect(cell(h, 'vm:vc-a:1', heads.indexOf('회차'))).toBe('9월 침해 대응');
    expect(h.text).toContain('변경됨 1확인 필요 1통로 없음 1미변경 2');
    expect(h.text).toContain('마지막으로 닫은 회차의 결과'); expect(h.text).not.toContain('없으면 원장의 마지막 기록입니다');
  });
});

/* ══ 폴더 탭 — 새로고침 사이에 보던 것이 없어질 때 ══ */

describe('폴더 탭 — 보던 폴더 · 법인이 목록에서 없어질 때', () => {
  const at = (n, path, o = {}) => vm(n, { folderPath: path, vmFolder: path, ...o }); const busan = (n, path) => at(n, path, { key: `vm:vc-b:${n}`, corp: 'vc-b', corpName: '부산' });
  const MK = /^이 폴더로 회차 만들기$/; const AGAIN = /^새로고침$/; const head = (h) => plain(all(h.tree, (e) => e.props['data-pw-folder-detail'] !== undefined)[0]); const sel = (h, path) => h.act(() => named(h.tree, 'Node')[0].props.onSel(path));
  const box = (h) => all(h.tree, (e) => typeof e.props.onChange === 'function' && e.props.value !== undefined)[0]; const chosen = (h) => /<option[^>]*selected=""[^>]*>([^<]*)/.exec(h.html)?.[1];
  const open = async () => { const made = []; const h = mount(PwFolder, { status: STATUS(), onNew: (x) => made.push(x) }); await h.settle(); return { h, made }; };

  it('고른 폴더가 없어지면 최상위의 수를 그 폴더의 것으로 보이지 않고, 말없이 넓힌 범위로 회차를 만들게 하지 않는다 — 돌아오면 고른 것이 그대로다', async () => {
    listWith([at(1, '/Dev'), vm(2), vm(3)]); const { h, made } = await open(); sel(h, '/Dev'); expect(head(h)).toContain('/Dev 하위 포함 VM 1대');
    listWith([at(1, '/옮긴폴더'), vm(2), vm(3)]); await press(h, AGAIN); expect(head(h)).not.toContain('VM 3대'); expect(rowsOf(h).length).toBe(0); expect(head(h)).toContain('고른 폴더가 지금 목록에 없습니다'); expect(head(h)).toContain('/Dev'); expect(locked(h, MK)).toBe(true); expect(btn(h, MK).props.title).toContain('다시 고르세요');
    listWith([at(1, '/Dev'), vm(2), vm(3)]); await press(h, AGAIN); expect(head(h)).toContain('/Dev 하위 포함 VM 1대'); await press(h, MK); expect(made).toEqual([{ kind: 'os', folder: { vcenterId: 'vc-a', path: '/Dev' }, label: '' }]);
    listWith([at(1, '/옮긴폴더'), vm(2), vm(3)]); await press(h, AGAIN); sel(h, ''); expect(head(h)).toContain('(최상위) 하위 포함 VM 3대'); expect(locked(h, MK)).toBe(false); expect(head(h)).not.toContain('지금 목록에 없습니다');
  });
  it('고른 법인의 VM 이 목록에서 빠지면 법인 칸이 다른 법인을 고른 것처럼 보이지 않는다', async () => {
    listWith([vm(1), busan(9, '/Prod')]); const { h } = await open(); h.act(() => box(h).props.onChange({ target: { value: 'vc-a' } })); expect(chosen(h)).toBe('서울 — VM 1대');
    listWith([busan(9, '/Prod')]); await press(h, AGAIN); expect(chosen(h)).toBe('서울 — 지금 목록에 없음'); expect(locked(h, MK)).toBe(true); expect(btn(h, MK).props.title).toContain('지금 목록에 없는 법인');
    // 받지 못한 것을 0대라고 하지 않는다 — 까닭은 서버가 준 것(gaps)이 있을 때만 말한다
    expect(h.text).not.toMatch(/ 0대|\)0대/); expect(head(h)).toContain('고른 법인의 VM 이 지금 목록에 없습니다'); expect(head(h)).not.toContain('닿지 못함');
    listWith([busan(9, '/Prod')], { gaps: { corps: [{ id: 'vc-a', name: '서울', why: 'unreachable' }, { id: 'vc-c', name: '대전', why: 'disabled' }], physical: { known: 9, missing: 9 } } }); await press(h, AGAIN); expect(head(h)).toContain('서울: 닿지 못함'); expect(head(h)).not.toContain('대전'); expect(head(h)).not.toContain('물리');
    h.act(() => box(h).props.onChange({ target: { value: 'vc-b' } })); expect(chosen(h)).toBe('부산 — VM 1대'); expect(head(h)).toContain('VM 1대'); expect(head(h)).not.toContain('지금 목록에 없습니다');
  });
  it('법인을 고르지 않고 보던 때도 같다 — 새로고침에서 첫 법인이 빠져도 다른 법인의 같은 이름 폴더로 말없이 넘어가지 않는다', async () => {
    listWith([vm(1), vm(2), busan(9, '/Prod')]); const { h } = await open(); expect(chosen(h)).toBe('부산 — VM 1대'); sel(h, '/Prod'); expect(head(h)).toContain('/Prod 하위 포함 VM 1대');
    listWith([vm(1), vm(2)]); await press(h, AGAIN); expect(chosen(h)).toBe('부산 — 지금 목록에 없음'); expect(head(h)).not.toContain('VM 2대'); expect(locked(h, MK)).toBe(true);
    listWith([vm(1), vm(2), busan(9, '/Prod')]); await press(h, AGAIN); expect(chosen(h)).toBe('부산 — VM 1대'); expect(head(h)).toContain('/Prod 하위 포함 VM 1대');
  });
  it('받은 VM 이 아직 없을 때도 다시 읽을 수 있다(포탈이 막 켜진 직후 — 다른 탭을 다녀와야 했다) · 다시 읽기가 실패하면 그렇게 말한다', async () => {
    listWith([]); const { h } = await open(); expect(h.text).toContain('vCenter 에서 받은 VM 이 없습니다'); world.get[TARGETS] = new Error('HTTP 503'); await press(h, AGAIN); expect(named(h.tree, 'StaleNote')[0].props.error).toBe('HTTP 503'); listWith([vm(1)]); await press(h, AGAIN); expect(h.text).toContain('srv-1'); expect(named(h.tree, 'StaleNote')[0].props.error).toBe('');
  });
});

/* ══ 대상 목록에 넣지 못한 것 ══ */

describe('목록에 넣지 못한 것(gaps)', () => {
  const corps = [{ id: 'v1', name: 'Z 법인', why: 'disabled' }, { id: 'v2', name: 'Y 법인', why: 'unreachable' }];
  it('빠진 법인의 이름과 까닭 · 이어지지 않은 물리 서버 수를 말하고, 목록에 없는 서버는 들어가지 않는다고 적는다', () => {
    const g = gapsNote({ corps, physical: { known: 1800, missing: 230, sample: ['db-01', 'db-02', 'db-03', 'db-04'] }, edgeIdrac: null }, 'os');
    expect(g.warn).toBe(true);
    expect(g.text).toBe('이 목록에 없는 것 — VM 자료가 없는 법인 2곳(Z 법인: 수집 끔 · Y 법인: 닿지 못함) · 서버 분석이 아는 물리 서버 1,800대 가운데 230대(서버 등록부 · 추가 서버와 이름 · 주소가 이어지지 않음 — 예: db-01, db-02, db-03). 목록에 없는 서버는 회차에 들어가지 않습니다.');
  });
  it('못 읽은 것은 0 이 아니라 ‘확인하지 못했습니다’ — 일부만 읽어 0 인 것도 같다', () => {
    expect(gapsNote({ corps: [], physical: null, edgeIdrac: null }, 'os')).toEqual({ text: '등록되지 않은 물리 서버가 더 있는지는 확인하지 못했습니다.', warn: false });
    expect(gapsNote({ corps: [], physical: { known: 10, missing: 0, sample: [], partial: true }, edgeIdrac: null }, 'os').text).toContain('확인하지 못했습니다');
    expect(gapsNote({ corps: [], physical: null, edgeIdrac: null }, 'idrac').text).toBe('법인 엣지만 아는 iDRAC 이 더 있는지는 확인하지 못했습니다.');
    expect(gapsNote({ corps: [], physical: null, edgeIdrac: { count: 35, partial: true } }, 'idrac').text).toContain('iDRAC 35대 이상');
    expect(gapsNote({ corps: [], physical: null, edgeIdrac: { count: 0, partial: true } }, 'idrac')?.text).toBe('법인 엣지만 아는 iDRAC 이 더 있는지는 확인하지 못했습니다.');
  });
  it('빠진 것이 없으면 아무 말도 하지 않는다 · 옛 서버(gaps 없음)에서도 깨지지 않는다 · 그 종류와 무관한 모름은 말하지 않는다', () => {
    expect(gapsNote({ corps: [], physical: { known: 5, missing: 0, sample: [] }, edgeIdrac: null }, 'os')).toBe(null);
    expect(gapsNote({ corps: [], physical: null, edgeIdrac: { count: 0 } }, 'idrac')).toBe(null);
    expect(gapsNote({ corps: [], physical: null, edgeIdrac: null }, 'esxi')).toBe(null);
    for (const g of [undefined, null, 'x']) expect(gapsNote(g, 'os')).toBe(null);
  });
  it('오래된 자료의 법인은 목록에 들어 있다 — ‘없는 것’ 에 섞지 않는다 · 많으면 다섯 곳까지만 이름을 적는다', () => {
    const g = gapsNote({ corps: [...Array.from({ length: 7 }, (_, i) => ({ id: `s${i}`, name: `S${i}`, why: 'stale' }))], physical: { known: 0, missing: 0, sample: [] } }, 'os');
    expect(g.text).toBe('지금 자료가 아닌 법인 7곳(S0 · S1 · S2 · S3 · S4 외 2곳) — 목록은 마지막으로 받은 자료입니다.');
    expect(g.warn).toBe(true);
  });
});

/* ══ F-32 — 폴더 범위 ══ */

describe('F-32 폴더 범위', () => {
  const r = (o) => ({ corp: 'v1', kind: 'vm-linux', folderPath: '/Prod/Web', ...o });
  it('최상위는 그 vCenter 의 VM 전부(폴더를 모르는 VM 포함)이고, 하위 폴더는 길이 이어지는 VM 만이다', () => {
    const top = { vcenterId: 'v1', path: '' }; const prod = { vcenterId: 'v1', path: '/Prod' };
    expect([r({}), r({ folderPath: null }), r({ folderPath: '/' }), r({ corp: 'v2' }), r({ kind: 'bm-linux', folderPath: null })].map((x) => inFolder(x, top))).toEqual([true, true, true, false, false]);
    expect([r({}), r({ folderPath: '/Prod' }), r({ folderPath: '/Prod2' }), r({ folderPath: null })].map((x) => inFolder(x, prod))).toEqual([true, true, false, false]);
    expect(inFolder(r({}), null)).toBe(true);
  });
  it('D-10 위치를 모르는 VM 은 그 법인의 것만 센다 — 최상위에 있는 VM 은 위치를 아는 것이고, 물리 서버에는 폴더가 없다', () => {
    const rows = [r({}), r({ folderPath: null }), r({ folderPath: undefined, kind: 'vm-unknown' }), r({ folderPath: '' }), r({ folderPath: '/' }), r({ corp: 'v2', folderPath: null }), r({ kind: 'bm-linux', folderPath: null })];
    expect(noFolderPath(rows, 'v1')).toBe(2); expect(noFolderPath(rows, 'v2')).toBe(1); expect(noFolderPath(rows, 'v3')).toBe(0); expect(noFolderPath(null, 'v1')).toBe(0);
    for (const x of rows.filter((v) => v.corp === 'v1' && v.kind !== 'bm-linux' && typeof v.folderPath !== 'string')) expect(inFolder(x, { vcenterId: 'v1', path: '/Prod' }), '센 것은 하위 폴더의 범위에 들지 않는다').toBe(false);
  });
});

/* ══ F-7 · C17 — 만들기 결과 ══ */

describe('F-7 회차를 만든 결과 한 줄', () => {
  it('바꿀 수 있는 수와 빠진 까닭을 많은 순으로 말한다', () => {
    expect(createdNote({ targets: 201, usable: 180, excluded: { 'no-channel': 1, 'in-other-op': 20 }, skipped: 0, missingKeys: 0, candidates: 2 }, REASON)).toEqual({ ok: true, text: '회차를 만들었습니다 — 대상 201대 가운데 바꿀 수 있는 서버 180대 · 제외 21대(다른 회차가 잡고 있음 20 · 통로 없음 1).' });
    expect(createdNote({ targets: 10, usable: 4, excluded: { 'exec-none': 1 }, skipped: 5, missingKeys: 3 }, REASON).text).toBe('회차를 만들었습니다 — 대상 10대 가운데 바꿀 수 있는 서버 4대 · 제외 1대(실행할 곳을 모름 1) · 같은 작전에서 이미 끝나 건너뜀 5대 · 고른 서버 가운데 3대는 지금 목록에 없어 넣지 못함.');
  });
  it('한 대도 바꿀 수 없으면 그 사실이 먼저이고 성공 색이 아니다', () => {
    expect(createdNote({ targets: 21, usable: 0, excluded: { 'in-other-op': 21 }, skipped: 0 }, REASON)).toEqual({ ok: false, text: '바꿀 수 있는 서버가 한 대도 없습니다 — 회차는 만들어졌습니다. 대상 21대 · 제외 21대(다른 회차가 잡고 있음 21).' });
  });
  it('같은 요청이 두 번 가서 처음 회차를 돌려받으면 그렇게 말한다', () => {
    expect(createdNote({ targets: 3, usable: 3, excluded: {}, skipped: 0, reused: true }, REASON)).toEqual({ ok: true, text: '앞서 누른 만들기가 서버에 닿아 있었습니다 — 회차를 또 만들지 않았습니다. 대상 3대 가운데 바꿀 수 있는 서버 3대.' });
    // 화면이 그 회차로 옮겨 가지 않는 때(다른 탭 · 새로 연 폼)에도 같은 글이 보인다 — ‘엽니다’ 라고 하지 않고, 한 대도 못 바꿀 때 ‘회차는 만들어졌습니다’ 를 덧붙이지 않는다
    const none = createdNote({ targets: 3, usable: 0, excluded: { 'in-other-op': 3 }, reused: true }, REASON); expect(none.ok).toBe(false); expect(none.text).toBe('앞서 누른 만들기가 서버에 닿아 있었습니다 — 회차를 또 만들지 않았습니다. 바꿀 수 있는 서버가 한 대도 없습니다. 대상 3대 · 제외 3대(다른 회차가 잡고 있음 3).');
  });
  it('D-10 폴더로 좁힌 회차에서 위치를 몰라 넣지 못한 VM 수를 말한다 — 없거나 아직 주지 않는 서버면 말하지 않는다', () => {
    expect(createdNote({ targets: 3, usable: 3, excluded: {}, skipped: 0, missingKeys: 0, folderUnknown: 1200 }, REASON)).toEqual({ ok: true, text: '회차를 만들었습니다 — 대상 3대 가운데 바꿀 수 있는 서버 3대. 폴더 위치를 모르는 VM 1,200대는 넣지 못했습니다.' });
    expect(createdNote({ targets: 3, usable: 0, excluded: { 'no-channel': 3 }, folderUnknown: 2 }, REASON).text).toBe('바꿀 수 있는 서버가 한 대도 없습니다 — 회차는 만들어졌습니다. 대상 3대 · 제외 3대(통로 없음 3). 폴더 위치를 모르는 VM 2대는 넣지 못했습니다.');
    for (const v of [0, undefined, null, -1, '2', 1.5]) expect(createdNote({ targets: 3, usable: 3, folderUnknown: v }, REASON).text, String(v)).not.toContain('폴더 위치');
  });
  it('서버가 아직 주지 않는 칸은 말하지 않는다(0 이라고 하지 않는다)', () => {
    expect(createdNote({ id: 'op-1', targets: 12, candidates: 1 }, REASON)).toEqual({ ok: true, text: '회차를 만들었습니다 — 대상 12대.' });
    expect(createdNote({ id: 'op-1', targets: 12, usable: 12, missingKeys: ['vm:a', 'vm:b'] }, undefined).text).toContain('2대는 지금 목록에 없어');
  });
});

/* ══ F-28 · F-23 ══ */

describe('F-28 후보 안내', () => {
  it('앞뒤 공백과 같은 값을 번호로만 말한다 — 값은 문구에 없다', () => {
    const notes = candNotes(['Abc#1', ' Secret#2', 'Abc#1', '', 'x y']);
    expect(notes).toEqual(['후보 2번의 앞뒤에 공백이 있습니다 — 비밀번호에 정말 공백이 있을 때만 그대로 두세요(틀린 값도 시도 한 번으로 셉니다).', '후보 1번과 3번이 같습니다 — 한 번만 넣습니다.']);
    expect(notes.join('')).not.toMatch(/Secret|Abc/);
    expect(candNotes(['a', 'a', 'b', 'a'])).toEqual(['후보 1번 · 2번 · 4번이 같습니다 — 한 번만 넣습니다.']);
    expect(candNotes(['', '', 'a b'])).toEqual([]);
  });
});

describe('F-23 만들기 요청의 표지', () => {
  it('같은 내용이면 그대로, 내용이 바뀌면 새로 만든다', () => {
    const a = requestMark(null, 'x'); expect(a.id).toMatch(/^[0-9a-f]{32}$/);
    expect(requestMark(a, 'x')).toBe(a);
    const b = requestMark(a, 'y'); expect(b.id).not.toBe(a.id); expect(requestMark(null, 'x').id).not.toBe(a.id);
  });
});

/* ══ F-22 ══ */

describe('F-22 원장의 전체', () => {
  it('단계 카드에 없는 ‘변경 기록 없음’ 줄과 잘린 줄 수를 말한다 — 이 단계는 현재 값이 있을 수도 있다(이 기능이 바꾼 적이 없을 뿐)', () => {
    expect(LEDGER_PHASE.none).toBe('변경 기록 없음'); expect(rowStatus(vm(1, { ledger: { phase: 'none', stale: false } }), STATE).label).toBe(LEDGER_PHASE.none);
    expect(folderCounts({ none: 2 }).map((c) => c.label)).toEqual([LEDGER_PHASE.none]);
    const rows = [{ phase: 'verified' }, { phase: 'none' }, { phase: '' }, { phase: 'planned' }];
    expect(ledgerTotal(rows)).toEqual({ all: 4, meta: '변경 기록 없음 2줄 포함', note: '' });
    expect(ledgerTotal(rows, 4)).toEqual({ all: 4, meta: '변경 기록 없음 2줄 포함', note: '' });
    const cut = ledgerTotal([{ phase: 'verified' }], 25_000);
    expect(cut.all).toBe(25_000); expect(cut.meta).toBe('읽은 것은 1줄'); expect(cut.note).toContain('25,000줄 가운데 앞 1줄만');
    expect(ledgerTotal([])).toEqual({ all: 0, meta: '', note: '' });
  });
});

/* ══ F-6 — 설정은 내가 바꾼 칸만 ══ */

describe('F-6 설정 저장', () => {
  const S = () => ({ twoPerson: true, waves: [5, 25, 100], perAccountTries: 2, window: { enabled: false, start: '22:00', end: '06:00', tz: 'Asia/Seoul', tzByCorp: { v1: 'Europe/Warsaw' } }, breaker: { consecutive: 5, sameReason: 5, minSample: 20, failPct: 20 }, complexity: { minLen: 14, upper: true }, linuxLogin: ['root', 'admin'] });
  it('바꾼 칸만 싣는다 — 묶음은 안쪽 칸만', () => {
    const d = S(); d.perAccountTries = 1; d.window.start = '21:00'; d.breaker.failPct = 10; d.linuxLogin = ['root'];
    expect(settingsPatch(S(), d)).toEqual({ perAccountTries: 1, window: { start: '21:00' }, breaker: { failPct: 10 }, linuxLogin: ['root'] });
    expect(settingsPatch(S(), S())).toEqual({});
  });
  it('빈 칸 · 글자 그대로의 값도 바꾼 칸이다(서버가 거절하게 보낸다) — 5 와 ‘5’ 도 다르다', () => {
    const d = S(); d.perAccountTries = ''; d.waves = [5, '25%', 100];
    expect(settingsPatch(S(), d)).toEqual({ perAccountTries: '', waves: [5, '25%', 100] });
    const t = S(); t.perAccountTries = '2'; t.linuxLogin = ['root,admin']; expect(changedCells(S(), t)).toEqual(['perAccountTries', 'linuxLogin']);
  });
  it('법인별 시간대는 통째로 가지만, 다른 사람이 그 사이 넣은 법인은 지우지 않는다', () => {
    const d = S(); d.window.tzByCorp = { v2: 'America/New_York' };   // v1 을 지우고 v2 를 넣었다
    const now = S(); now.window.tzByCorp = { v1: 'Europe/Warsaw', v3: 'Asia/Tokyo' };   // 그 사이 다른 사람이 v3 을 넣었다
    expect(settingsPatch(S(), d, now)).toEqual({ window: { tzByCorp: { v3: 'Asia/Tokyo', v2: 'America/New_York' } } });
    expect(settingsPatch(S(), d)).toEqual({ window: { tzByCorp: { v2: 'America/New_York' } } });
    const order = S(); order.window.tzByCorp = { b: 'Asia/Tokyo', a: 'Asia/Seoul' }; const order2 = S(); order2.window.tzByCorp = { a: 'Asia/Seoul', b: 'Asia/Tokyo' };
    expect(changedCells(order, order2)).toEqual([]);
  });
  it('서버 값이 달라졌으면 몇 칸인지 · 내가 고친 칸과 겹치는지 말한다', () => {
    const now = S(); now.perAccountTries = 1; now.window.enabled = true; const d = S(); d.perAccountTries = 3; d.twoPerson = false;
    const names = { perAccountTries: '계정당 시도 상한', 'window.enabled': '허용 시간 창 사용' };
    expect(driftText(S(), d, now, names)).toBe('다른 사람이 그 사이 2칸을 바꿨습니다(계정당 시도 상한 · 허용 시간 창 사용). 저장하면 내가 고친 칸만 보내고 나머지는 지금 서버 값을 그대로 둡니다. 겹친 칸(계정당 시도 상한)은 내가 넣은 값이 됩니다.');
    expect(driftText(S(), d, S(), names)).toBe('');
  });
  it('단계 비율 칸의 글자는 버리지 않는다', () => {
    expect(numberList('5, 25  100')).toEqual([5, 25, 100]); expect(numberList('5, 이십, 100')).toEqual([5, '이십', 100]); expect(numberList('')).toEqual([]);
  });
});

/* ══ F-26 — 추가 서버 붙여넣기 · 규칙 미리보기 ══ */

describe('F-26 추가 서버 붙여넣기', () => {
  it('셋째 칸이 숫자면 포트다 · 종류는 아는 낱말만 읽는다 · 빈 줄은 건너뛰되 실제 줄 번호를 남긴다', () => {
    const r = parseExtraLines('10.10.1.21, db-01, linux\n\n10.10.1.22\n10.10.1.23, db-03, 2222\n10.10.1.24, db-04, 리눅스, 2200\n10.10.1.25, win-05, 윈도우\n10.10.1.26, win-06, WIN, 5986\n10.10.1.27, db-07, 2201, Linux', 'vc-a');
    expect(r.errors).toEqual([]); expect(r.over).toBe(0); expect(r.lines).toEqual([1, 3, 4, 5, 6, 7, 8]);
    expect(r.servers.map((x) => [x.host, x.name, x.kind, x.port, x.corp])).toEqual([
      ['10.10.1.21', 'db-01', 'bm-linux', 22, 'vc-a'], ['10.10.1.22', '10.10.1.22', 'bm-linux', 22, 'vc-a'], ['10.10.1.23', 'db-03', 'bm-linux', 2222, 'vc-a'], ['10.10.1.24', 'db-04', 'bm-linux', 2200, 'vc-a'],
      ['10.10.1.25', 'win-05', 'bm-windows', '', 'vc-a'], ['10.10.1.26', 'win-06', 'bm-windows', '', 'vc-a'], ['10.10.1.27', 'db-07', 'bm-linux', 2201, 'vc-a'],
    ]);
  });
  it('모르는 종류(‘Darwin’ 은 Windows 가 아니다) · 숫자가 아닌 포트 · 칸이 더 많은 줄은 짐작하지 않고 까닭과 함께 되돌린다', () => {
    const r = parseExtraLines('10.10.1.1, mac-01, Darwin\n10.10.1.2, a, linux, abc\n10.10.1.3, b, linux, 0\n10.10.1.4, c, linux, 22, 메모\n10.10.1.5, d, solaris\n, 이름만\n10.10.1.6, ok', '');
    expect(r.servers.map((x) => x.host)).toEqual(['10.10.1.6']);
    expect(r.errors.map((e) => e.line)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(r.errors[0].why).toContain('Darwin'); expect(r.errors[0].why).toContain('linux · windows'); expect(r.errors[1].why).toContain('포트 ‘abc’'); expect(r.errors[2].why).toContain('포트 ‘0’'); expect(r.errors[5].why).toContain('주소');
  });
  it('상한을 넘으면 앞 5,000대만 말없이 보내지 않고 넘은 수를 돌려준다', () => {
    const r = parseExtraLines(Array.from({ length: 5003 }, (_, i) => `10.${20 + Math.floor(i / 60000)}.${Math.floor(i / 250)}.${(i % 250) + 1}`).join('\n'));
    expect(r.over).toBe(3); expect(r.servers.length).toBe(5003);
  });
  it('화면 — 되돌린 줄이 있거나 상한을 넘으면 아무것도 보내지 않는다(OTP 도 쓰지 않는다) · 서버가 거절한 번호는 실제 줄 번호로 바꿔 보인다', async () => {
    listWith([vm(1)]); const h = mount(PwTargets, { status: STATUS(), onNew() {} }); await h.settle(); typeOtp(h);
    const type = (v) => h.act(() => all(h.tree, (e) => e.type === 'textarea')[0].props.onChange({ target: { value: v } }));
    type('10.10.1.1, a\n10.10.1.2, b, Darwin'); await press(h, /^넣기$/);
    expect(world.sent).toEqual([]); expect(h.text).toContain('2번째 줄'); expect(h.text).toContain('넣지 않았습니다');
    expect(named(h.tree, 'OtpField')[0].props.value).toBe('123456');
    type(Array.from({ length: 5002 }, (_, i) => `10.30.${Math.floor(i / 250)}.${(i % 250) + 1}`).join('\n')); await press(h, /^넣기$/);
    expect(world.sent).toEqual([]); expect(h.text).toContain('2줄이 넘습니다');
    world.reply['/admin/pwrotate/extra-targets'] = Object.assign(new Error('2번째 줄: 1번째 줄과 같은 주소입니다'), { body: { ok: false, reason: '2번째 줄: 1번째 줄과 같은 주소입니다' } });
    type('\n10.10.1.1, a\n\n10.10.1.1, b'); await press(h, /^넣기$/);
    expect(world.sent.length).toBe(1); expect(h.text).toContain('4번째 줄: 2번째 줄과 같은 주소입니다');
  });
  it('화면 — 넣기의 답을 기다리는 사이 이어 적은 줄은 지우지 않는다 · 보낸 글 그대로면 지금처럼 비운다', async () => {
    listWith([vm(1)]); const h = mount(PwTargets, { status: STATUS({ authEnabled: false }), onNew() {} }); await h.settle(); const box = () => all(h.tree, (e) => e.type === 'textarea')[0].props; const type = (v) => h.act(() => box().onChange({ target: { value: v } })); let done;
    const slow = async (more) => { world.reply['/admin/pwrotate/extra-targets'] = () => new Promise((r) => { done = r; }); type('10.10.1.1, a'); h.act(() => btn(h, /^넣기$/).props.onClick()); if (more) type(more); done({ ok: true, added: 1 }); await h.settle(); return box().value; };
    expect(await slow('10.10.1.1, a\n10.10.1.2, b')).toBe('10.10.1.1, a\n10.10.1.2, b'); expect(named(h.tree, 'ActMsg').at(-1).props.msg.text).toBe('1대를 넣었습니다.'); expect(await slow('')).toBe('');
  });
});

describe('F-26 규칙 미리보기', () => {
  const one = (t) => rulePreview({ tokens: [t] });
  it('글자 수가 0 · 빈 칸 · 범위 밖이면 이름 전체를 보이지 않고 ? 다 — 이름이 그 길이보다 짧아도 같다(서버는 새 값 만들기를 멈춘다)', () => {
    for (const n of [0, '', null, NaN, 17, -3]) expect(one({ type: 'host', from: 'tail', n, case: 'keep' }), `host ${n}`).toBe('?');
    for (const n of [0, '', 7]) expect(one({ type: 'ip', n }), `ip ${n}`).toBe('?');
    expect(one({ type: 'host', from: 'tail', n: 14, case: 'keep' })).toBe('?');
    expect(one({ type: 'fixed', text: '' })).toBe('?');
    expect(one({ type: 'host', from: 'tail', n: 4, case: 'upper' })).toBe('0142'); expect(one({ type: 'host', from: 'head', n: 3, case: 'upper' })).toBe('WEB'); expect(one({ type: 'ip', n: 3 })).toBe('142');
  });
});

/* ══ F-16 · F-18 · 넣지 못한 것 — 대상 탭 ══ */

describe('대상 탭의 종류 지정 · OTP', () => {
  const rows = [vm(1), vm(2, { kind: 'vm-unknown', type: 'vm-unknown' }), vm(3, { marked: 'linux' })];
  it('표 아래쪽 줄에서 누른 종류 지정이 거절되면 까닭을 보이는 자리로 옮긴다(실측: 7,000px 위에 있어 아무 일도 없는 것처럼 보였다) — 되면 그 줄이 바뀌어 보이므로 옮기지 않는다', async () => {
    listWith(rows); const h = mount(PwTargets, { status: STATUS(), onNew() {} }); await h.settle(); const go1 = async (r) => { typeOtp(h); world.reply['/admin/pwrotate/marks'] = r; await press(h, /^Linux$/); await h.settle(); }; expect(broughtUp(h)).toEqual([]);
    await go1(httpErr(409, '회차가 도는 중이라 바꾸지 못했습니다')); expect(broughtUp(h)).toEqual(['회차가 도는 중이라 바꾸지 못했습니다']); await go1({ ok: true }); expect(broughtUp(h)).toEqual([]); expect(h.text).toContain('종류를 지정했습니다.');
  });
  it('추가 서버의 결과는 넣기 · 삭제 모두 보이는 자리로 옮긴다(실측: 60대의 맨 아래 줄에서 삭제하면 2,100px 위) — 지운 결과에는 ‘원장에 남은 기록’ 같은 할 일이 들어 있다', async () => {
    listWith(rows); world.get['/admin/pwrotate/extra-targets'] = { ok: true, rows: [{ id: 'x1', name: 'p1', host: '10.10.1.1', port: 22, kind: 'bm-linux', corp: '' }] }; const h = mount(PwTargets, { status: STATUS(), onNew() {} }); await h.settle(); const X = '/admin/pwrotate/extra-targets'; const del = async (r) => { typeOtp(h); world.reply[`${X}/x1`] = r; await press(h, /^삭제$/); await h.settle(); return broughtUp(h); };
    expect(broughtUp(h)).toEqual([]); expect(await del(httpErr(409, '회차가 쓰는 중입니다'))).toEqual(['회차가 쓰는 중입니다']); const [text, ...more] = await del({ ok: true, ledger: 2 }); expect(more).toEqual([]); expect(text).toContain('원장'); typeOtp(h); h.act(() => all(h.tree, (e) => e.type === 'textarea')[0].props.onChange({ target: { value: '10.1.1.1, a, Darwin' } })); await press(h, /^넣기$/); expect(broughtUp(h)[0]).toContain('1번째 줄');
  });
  it('F-16 종류를 지정할 줄이 있으면 표 위에도 OTP 칸이 있고 아래 상자와 같은 값이다 — 결과 문구는 누른 자리에 보인다', async () => {
    listWith(rows); const h = mount(PwTargets, { status: STATUS(), onNew() {} }); await h.settle();
    const f = named(h.tree, 'OtpField'); expect(f.length).toBe(2);
    typeOtp(h, '654321', 0); expect(named(h.tree, 'OtpField').map((e) => e.props.value)).toEqual(['654321', '654321']);
    world.reply['/admin/pwrotate/marks'] = { ok: true }; await press(h, /^Windows$/);
    expect(world.sent).toEqual([{ method: 'POST', path: '/admin/pwrotate/marks', body: { otp: '654321', key: 'vm:vc-a:2', kind: 'windows' } }]);
    const msgs = () => named(h.tree, 'ActMsg').map((e) => e.props.msg?.text || '');
    expect(msgs()).toEqual(['종류를 지정했습니다.', '']);
    typeOtp(h, '111111', 1); world.reply['/admin/pwrotate/extra-targets'] = { ok: true, added: 1 };
    h.act(() => all(h.tree, (e) => e.type === 'textarea')[0].props.onChange({ target: { value: '10.10.1.9' } })); await press(h, /^넣기$/);
    expect(msgs()).toEqual(['', '1대를 넣었습니다.']);
  });
  it('F-16 지정할 줄이 없으면 표 위에 OTP 칸을 더하지 않는다', async () => {
    listWith([vm(1)]); const h = mount(PwTargets, { status: STATUS(), onNew() {} }); await h.settle(); expect(named(h.tree, 'OtpField').length).toBe(1);
    const m = async (o, st) => { listWith([vm(1, o)]); const x = mount(PwTargets, { status: STATUS(st), onNew() {} }); await x.settle(); return named(x.tree, 'OtpField').length; };
    expect(await m({ marked: 'linux' }), '사람이 지정해 둔 줄뿐이어도 풀려면 OTP 가 있어야 한다').toBe(2); expect(await m({ marked: 'linux' }, { authEnabled: false }), '인증이 꺼진 데모는 묻지 않는다').toBe(1);
  });
  it('F-18 OTP 6자리를 넣기 전에는 지정 · 풀기 · 넣기 · 삭제가 잠기고 까닭이 적힌다 · 인증이 꺼진 데모는 잠그지 않는다', async () => {
    listWith(rows); world.get['/admin/pwrotate/extra-targets'] = { ok: true, rows: [{ id: 'x1', name: 'p1', host: '10.10.1.1', port: 22, kind: 'bm-linux', corp: '' }] };
    const h = mount(PwTargets, { status: STATUS(), onNew() {} }); await h.settle();
    h.act(() => all(h.tree, (e) => e.type === 'textarea')[0].props.onChange({ target: { value: '10.10.1.9' } }));
    const L = [/^지정 풀기$/, /^Linux$/, /^Windows$/, /^넣기$/, /^삭제$/];
    for (const re of L) { expect(locked(h, re), String(re)).toBe(true); expect(btn(h, re).props.title, String(re)).toContain('OTP 6자리'); }
    typeOtp(h, '12345'); for (const re of L) expect(locked(h, re), String(re)).toBe(true);
    typeOtp(h); for (const re of L) expect(locked(h, re), String(re)).toBe(false);
    const d = mount(PwTargets, { status: STATUS({ authEnabled: false }), onNew() {} }); await d.settle(); expect(locked(d, /^Linux$/)).toBe(false);
  });
  it('목록에 넣지 못한 것을 한 줄로 알린다', async () => {
    listWith(rows, { gaps: { corps: [{ id: 'vc-z', name: 'Z 법인', why: 'disabled' }], physical: { known: 3, missing: 0, sample: [] }, edgeIdrac: null } });
    const h = mount(PwTargets, { status: STATUS(), onNew() {} }); await h.settle();
    expect(h.text).toContain('자료가 없는 법인 1곳(Z 법인: 수집 끔)'); expect(h.text).toContain('목록에 없는 서버는 회차에 들어가지 않습니다');
  });
  const picks = (h) => all(h.tree, (e) => e.type === 'input' && e.props.type === 'checkbox').map((e) => !!e.props.checked);
  const reads = () => world.gets.filter((x) => x.path === TARGETS).map((x) => x.params.kind);
  it('E-3 켜진 종류를 다시 눌러도 표와 고른 서버가 그대로다(다시 읽지 않는데 표만 비워 ‘읽는 중’ 에서 멈췄다)', async () => {
    listWith(rows); const h = mount(PwTargets, { status: STATUS(), onNew() {} }); await h.settle(); h.act(() => all(h.tree, (e) => e.type === 'input' && e.props.type === 'checkbox')[1].props.onChange());
    await press(h, /^서버 OS 계정/); expect(h.text).not.toContain('읽는 중'); expect(picks(h)).toEqual([false, true, false]); expect(reads()).toEqual(['os']);
    await press(h, /^ESXi 호스트 root$/); expect(reads()).toEqual(['os', 'esxi']); expect(picks(h)).toEqual([false, false, false]);
  });
  it('E-3 · E-4 읽는 중 · 읽지 못함에서도 종류를 바꿀 수 있다 — 앞 종류의 오류가 남지 않는다', async () => {
    listWith(rows); let hold; world.get[TARGETS] = (p) => (p.kind === 'idrac' ? Promise.reject(new Error('등록부를 읽지 못했습니다')) : p.kind === 'esxi' ? new Promise((r) => { hold = r; }) : { ok: true, rows, vcenters: VCS });
    const h = mount(PwTargets, { status: STATUS(), onNew() {} }); await h.settle(); await press(h, /^iDRAC 관리 계정$/); expect(named(h.tree, 'ReadFail')[0].props.message).toBe('등록부를 읽지 못했습니다'); expect(named(h.tree, 'StaleNote').length, '이 종류는 읽은 적이 없다').toBe(0);
    await press(h, /^ESXi 호스트 root$/); expect(named(h.tree, 'ReadFail').length).toBe(0); expect(h.text).toContain('대상 목록을 읽는 중'); await press(h, /^서버 OS 계정/); expect(h.text).toContain('srv-1'); hold({ ok: true, rows: [vm(9)], vcenters: VCS }); await h.settle(); expect(h.text).not.toContain('srv-9');
  });
  it('접속처가 바뀌어 새 기록으로 시작한 서버(moved)는 대상 · 폴더 탭의 상태 칸이 무엇을 할지 말한다 — 그 칸이 없으면 지금 그대로다', async () => {
    const T = '접속처(주소 · vCenter · iDRAC 서비스 태그)가 바뀌어 앞 비밀번호를 쓰지 않습니다 — 같은 서버이면 원장에서 확인해 기존 비밀번호 후보로 넣으세요'; listWith([vm(1, { moved: true }), vm(2), vm(3, { moved: false }), vm(4, { moved: true, channel: 'none', noChannelText: '전원 꺼짐' })]);
    for (const Comp of [PwTargets, PwFolder]) { const h = mount(Comp, { status: STATUS(), onNew() {} }); await h.settle(); expect(rowsOf(h).map((r) => all(r, (e) => e.type === 'td' && e.props['data-sort'] != null && plain(e).includes(T)).length), Comp.name).toEqual([1, 0, 0, 1]); }
  });
  it('변경을 기다리는 서버에 남은 사유는 대상 · 폴더 탭에서도 지난 일로 말한다(배지의 도움말까지) — 기다리지 않는 서버의 사유는 그대로다', async () => {
    const op = (o) => ({ id: 'o1', name: '9월 침해 대응', reason: 'policy-reject', ...o }); const said = '서버가 새 값을 거절(비밀번호 정책)'; const past = `지난 시작에서 보내지 않음: ${said}`;
    for (const Comp of [PwTargets, PwFolder]) {
      listWith([vm(1, { op: op({ state: 'pending' }) }), vm(2, { op: op({ state: 'failed' }) })]); const h = mount(Comp, { status: STATUS(), onNew() {} }); await h.settle();
      const td = rowsOf(h).map((r) => all(r, (e) => e.type === 'td' && named(e, 'Badge').length > 0 && plain(e).includes(said))[0]); expect(td.map((e) => e?.props['data-sort'])).toEqual(['queued', 'failed']);
      expect(td.map((e) => [plain(e).endsWith(past), named(e, 'Badge')[0].props.title]), Comp.name).toEqual([[true, past], [false, said]]);
    }
  });
  it('E-1 추가 대상을 지우면 원장 기록이 남는다는 사실을 말한다 — 기록이 없거나 그 칸을 주지 않는 판이면 말하지 않는다', async () => {
    const del = async (reply) => {
      listWith(rows); world.get['/admin/pwrotate/extra-targets'] = { ok: true, rows: [{ id: 'x1', name: 'p1', host: '10.10.1.1', port: 22, kind: 'bm-linux', corp: '' }] }; world.reply['/admin/pwrotate/extra-targets/x1'] = reply;
      const h = mount(PwTargets, { status: STATUS(), onNew() {} }); await h.settle(); typeOtp(h); await press(h, /^삭제$/); return named(h.tree, 'ActMsg').at(-1).props.msg.text;
    };
    const t = await del({ ok: true, removed: 1, name: 'p1', ledger: 2 }); expect(t).toContain('삭제했습니다'); expect(t).toContain('원장 기록 2줄은 남습니다'); expect(t, '다시 넣으면 이어진다고 하지 않는다(3차 — 원장 이어받기를 걷어 냈다)').not.toMatch(/다시 넣|이어/); for (const x of [{ ok: true, removed: 1, ledger: 0 }, { ok: true, removed: 1 }, { ok: true, ledger: null }]) expect(await del(x)).toBe('삭제했습니다.');
  });
  it('E-20 고른 것이 없을 때 · 서버 목록을 적기 전에도 왜 잠겼는지 말한다', async () => {
    listWith(rows); const h = mount(PwTargets, { status: STATUS(), onNew() {} }); await h.settle(); expect(locked(h, /대로 회차 만들기$/)).toBe(true); expect(btn(h, /대로 회차 만들기$/).props.title).toContain('먼저 고르세요'); expect(locked(h, /^고르기 비우기$/)).toBe(true); expect(btn(h, /^고르기 비우기$/).props.title).toBe('고른 서버가 없습니다'); typeOtp(h); expect(btn(h, /^넣기$/).props.title).toContain('서버 목록');
    h.act(() => all(h.tree, (e) => e.type === 'input' && e.props.type === 'checkbox')[0].props.onChange()); expect(locked(h, /대로 회차 만들기$/)).toBe(false); expect(btn(h, /대로 회차 만들기$/).props.title).toBeFalsy();
  });
});

/* ══ E-4 — 첫 읽기 실패 뒤 다시 읽을 길 ══ */

describe('E-4 첫 읽기가 실패하면 오류와 ‘다시 읽기’ 가 함께 있다', () => {
  const okAll = () => { listWith([vm(1)]); world.get['/admin/pwrotate/ledger'] = { ok: true, rows: [], total: 0 }; world.get['/admin/pwrotate/survey'] = { ok: true, rows: [] }; world.get['/admin/pwrotate/ad'] = { ok: true, links: [] }; };
  const TABS = [['대상', PwTargets, TARGETS, 'srv-1'], ['새 회차', PwNew, TARGETS, 'srv-1'], ['폴더', PwFolder, TARGETS, 'srv-1'], ['원장', PwLedger, '/admin/pwrotate/ledger', '사본 만들기'], ['종합', PwSurvey, '/admin/pwrotate/survey', '아직 조사한 서버가 없습니다'], ['AD', PwAd, '/admin/pwrotate/ad', '부산']];
  it.each(TABS)('%s 탭 — 누르면 오류가 걷히고 ‘읽는 중’ 이 보이며, 읽히면 화면이 열린다 · 스스로 다시 읽지 않는다', async (_n, Tab, path, shown) => {
    okAll(); const good = world.get[path]; const n = () => world.gets.filter((x) => x.path === path).length; world.get[path] = new Error('HTTP 503');
    const h = mount(Tab, { status: STATUS(), onNew() {}, go() {}, onCreated() {}, onClearPreset() {} }); await h.settle(); const f = named(h.tree, 'ReadFail'); expect(f.length).toBe(1); expect(f[0].props.message).toBe('HTTP 503'); expect(h.text).not.toContain('마지막으로 읽은 값'); expect(n()).toBe(1);
    let done; world.get[path] = () => new Promise((r) => { done = r; }); h.act(() => f[0].props.onRetry()); expect(named(h.tree, 'ReadFail').length, '눌린 것이 보인다').toBe(0); expect(h.text).toContain('읽는 중'); await h.settle(); expect(n()).toBe(2); done(good); await h.settle(); expect(h.text).toContain(shown);
  });
  it('대상 탭 — 넣으려고 적어 둔 서버 목록이 있으면 종류를 바꾸다 연결이 끊겨도 페이지를 새로 고치는 안내 카드를 부르지 않는다 · 적은 것이 없으면 그 카드 그대로', async () => {
    const at = async (text) => { okAll(); const h = mount(PwTargets, { status: STATUS(), onNew() {} }); await h.settle(); const box = () => all(h.tree, (e) => e.type === 'textarea')[0]; h.act(() => box().props.onChange({ target: { value: text } })); world.get[TARGETS] = new TypeError('Failed to fetch'); await press(h, /^ESXi 호스트 root$/); return { h, box, m: named(h.tree, 'ReadFail')[0].props.message }; };
    const { h, box, m } = await at('10.10.1.9, 백업서버'); expect(serviceDownKind(m), m).toBe(null); expect(m).toContain('적어 둔 값은 그대로 있습니다'); listWith([vm(1)]); h.act(() => named(h.tree, 'ReadFail')[0].props.onRetry()); await h.settle(); await press(h, /^서버 OS 계정/); expect(box().props.value).toBe('10.10.1.9, 백업서버');
    expect(serviceDownKind((await at(' ')).m)).toBe('network');
  });
  it('E-20 통로 있는 VM 이 없는 폴더에서 ‘이 폴더로 회차 만들기’ 가 잠긴 까닭을 말한다', async () => {
    const at = async (o) => { listWith([vm(1, o)]); const h = mount(PwFolder, { status: STATUS(), onNew() {} }); await h.settle(); return btn(h, /^이 폴더로 회차 만들기$/).props; };
    const no = await at({ channel: 'none', noChannelText: '전원이 꺼져 있습니다' }); expect(no.disabled).toBe(true); expect(no.title).toContain('바꿀 통로가 있는 VM 이 없습니다'); const yes = await at(); expect(yes.disabled).toBe(false); expect(yes.title).toContain('하위 포함');
  });
  it('이미 읽은 표가 있으면 새로고침이 실패해도 표를 지우지 않는다(그때는 ‘갱신 실패’ 한 줄)', async () => {
    okAll(); const h = mount(PwTargets, { status: STATUS(), onNew() {} }); await h.settle(); world.get[TARGETS] = new Error('HTTP 503'); await press(h, /^새로고침$/); expect(named(h.tree, 'ReadFail').length).toBe(0); expect(named(h.tree, 'StaleNote')[0].props.error).toBe('HTTP 503'); expect(h.text).toContain('srv-1');
  });
});

/* ══ 로그인 정보 종합 · AD 연결 · 원장 탭 ══ */

describe('F-27 로그인 정보 종합 탭', () => {
  it('조사한 서버가 아직 없을 때도 다시 읽을 수 있다 — 다른 곳에서 사전 점검이 끝나면 이 자리에서 채워진다', async () => {
    const S = '/admin/pwrotate/survey'; world.get[S] = { ok: true, rows: [] }; const h = mount(PwSurvey, { status: STATUS(), go() {} }); await h.settle(); expect(h.text).toContain('아직 조사한 서버가 없습니다'); world.get[S] = new Error('HTTP 503'); await press(h, /^새로고침$/); expect(named(h.tree, 'StaleNote')[0].props.error).toBe('HTTP 503');
    world.get[S] = { ok: true, rows: [{ key: 'k1', name: 'srv-1', ip: '10.1.0.1', corp: 'vc-a', corpName: '서울', kind: 'vm-linux', cls: 'root-direct', clsLabel: 'root 로 바로', account: 'root', ts: 1 }] }; await press(h, /^새로고침$/); expect(h.text).toContain('srv-1'); expect(h.text).not.toContain('아직 조사한 서버가 없습니다');
  });
  const rows = [{ key: 'vm:vc-a:1', name: 'srv-1', ip: '10.1.0.1', corpName: '서울', kind: 'vm-linux', family: 'linux', cls: 'root-direct', clsLabel: 'root 직접', account: 'root', change: ['root'], skipped: [], ts: 1_760_000_000_000 }];
  it('내려받을 이름을 화면이 정하지 않는다 — 서버가 준 이름(날짜가 든 것)이 남는다 · 표 설명은 실제로 채우는 것(사전 점검 · 변경할 때의 확인)을 말한다', async () => {
    world.get['/admin/pwrotate/survey'] = { ok: true, rows };
    const h = mount(PwSurvey, { status: STATUS({ labels: { ...STATUS().labels, survey: { 'root-direct': 'root 직접' } } }), go() {} }); await h.settle();
    await press(h, /^CSV 내보내기/); expect(world.files).toEqual([['/admin/pwrotate/survey/export']]);
    expect(h.text).not.toContain('마지막 사전 점검 결과입니다'); expect(h.text).toContain('사전 점검'); expect(h.text).toContain('변경할 때'); expect(h.text).toContain('조사 시각');
  });
  it('CSV 권한이 꺼진 관리자에게는 내보내기 단추를 잠그고 까닭을 말한다(H-8)', async () => {
    world.get['/admin/pwrotate/survey'] = { ok: true, rows }; const see = async (u) => { setCurrentUser(u); const h = mount(PwSurvey, { status: STATUS(), go() {} }); await h.settle(); const b = btn(h, /^CSV 내보내기/); return [!!b.props.disabled, b.props.title]; };
    expect(await see({ role: 'admin', permissions: ['tools'] })).toEqual([true, CSV_DENIED_NOTE]);
    for (const u of [{ role: 'admin', permissions: ['tools', 'data.csv'] }, { role: 'admin', superAdmin: true, permissions: ['tools'] }]) expect(await see(u)).toEqual([false, undefined]);
  });
  it('고른 구분이 새로고침에서 비어도 그 카드가 0 으로 남아 무엇으로 걸렀는지 보이고, 빈 표는 조건 때문이라고 말한다', async () => {
    const S = '/admin/pwrotate/survey'; const st = STATUS({ labels: { ...STATUS().labels, survey: { 'root-direct': 'root 직접', 'no-login': '로그인 실패' } } }); const bad = { ...rows[0], key: 'vm:vc-a:2', name: 'srv-2', cls: 'no-login', clsLabel: '로그인 실패' };
    const cards = (h) => named(h.tree, 'Kpi').map((k) => `${k.props.label} ${k.props.value}${k.props.on ? ' 켜짐' : ''}`); const hit = (h, n) => h.act(() => named(h.tree, 'Kpi')[n].props.onClick());
    world.get[S] = { ok: true, rows: [...rows, bad] }; const h = mount(PwSurvey, { status: st, go() {} }); await h.settle(); hit(h, 2); expect(cards(h)).toEqual(['조사한 서버 2', 'root 직접 1', '로그인 실패 1 켜짐']); expect(rowsOf(h).length).toBe(1); expect(h.text).not.toContain('조건에 맞는');
    world.get[S] = { ok: true, rows }; await press(h, /^새로고침$/); expect(cards(h)).toEqual(['조사한 서버 1', 'root 직접 1', '로그인 실패 0 켜짐']); expect(rowsOf(h).length).toBe(0); expect(h.text).toContain('조건에 맞는 서버가 없습니다');
    hit(h, 2); expect(cards(h)).toEqual(['조사한 서버 1 켜짐', 'root 직접 1']); expect(rowsOf(h).length).toBe(1);
  });
});

describe('AD 연결 탭', () => {
  const link = (o) => ({ corp: 'vc-a', url: 'ldaps://10.1.0.5:636', baseDn: 'DC=a', bindDn: 'r@a', domain: 'a', hasPassword: true, lastAt: 1_760_000_000_000, lastOk: true, complete: true, lastReason: '', count: 12, ...o });
  const open = async (l, o) => { world.get['/admin/pwrotate/ad'] = { ok: true, links: l }; world.get[TARGETS] = { ok: true, rows: [], vcenters: VCS }; const h = mount(PwAd, { status: STATUS(o) }); await h.settle(); return h; };
  it('‘목록 읽기’ 는 기본 시한보다 오래 기다린다 — 엣지가 읽는 동안 화면이 먼저 포기하지 않는다', async () => {
    const h = await open([link()], { authEnabled: false }); world.reply['/admin/pwrotate/ad/vc-a/sync'] = { ok: true, count: 5, complete: true }; world.sent.length = 0; await press(h, /^목록 읽기$/);
    expect(world.sent.map((x) => [x.path, x.opts])).toEqual([['/admin/pwrotate/ad/vc-a/sync', { timeoutMs: AD_WAIT_MS }]]); expect(AD_WAIT_MS).toBeGreaterThan(180_000);
  });
  it('‘일부만 읽음’ 이면 까닭을 함께 보인다 — 끝까지 읽었으면 까닭이 없다', async () => {
    const why = '하위 도메인 참조가 2개 있습니다(그 도메인의 컴퓨터는 읽지 않았습니다) — 이 목록에 없는 서버는 가입 여부를 모름으로 둡니다';
    expect((await open([link({ complete: false, lastReason: why })])).text).toContain(`일부만 읽음${why}`);
    const ok = await open([link({ lastReason: '예전 사유' })]); expect(ok.text).toContain('읽음'); expect(ok.text).not.toContain('일부만'); expect(ok.text).not.toContain('예전 사유');
    expect((await open([link({ lastOk: false, complete: false, lastReason: '연결하지 못했습니다' })])).text).toContain('연결하지 못했습니다');
  });
  it('까닭은 칸 안에서 줄을 바꾼다 — 표 칸은 본디 한 줄이라 그대로 두면 옆 ‘컴퓨터’ 칸의 수를 덮는다', async () => {
    for (const o of [{ complete: false, lastReason: '가'.repeat(80) }, { lastOk: false, complete: false, lastReason: '가'.repeat(80) }]) {
      const h = await open([link(o)]); const td = all(rowsOf(h)[0], (e) => e.type === 'td' && plain(e.props.children).includes('가'.repeat(80)));
      expect(td.map((e) => e.props.style?.whiteSpace)).toEqual(['normal']); expect(td[0].props.style.minWidth).toBeGreaterThan(0);
    }
  });
  it('창을 연 채 뒤의 다른 법인을 열면 창을 새로 만든다 — 앞 법인에 적던 주소 · 비밀번호가 뒤 법인의 칸에 남지 않고, 앞 법인의 컴퓨터 목록이 뒤 법인의 이름 아래 보이지 않는다', async () => {
    const h = await open([link(), link({ corp: 'vc-b' })]); const key = (re, n, name) => { h.act(() => btns(h, re)[n].props.onClick()); return named(h.tree, name)[0].key; };
    for (const [re, name] of [[/^수정$/, 'EditModal'], [/^목록 보기$/, 'ComputersModal']]) { const [a, b] = [key(re, 0, name), key(re, 1, name)]; expect(!!a && !!b, name).toBe(true); expect(a, name).not.toBe(b); expect(key(re, 0, name), name).toBe(a); }
  });
  it('저장의 답이 늦게 와도 그 사이 새로 연 창을 닫지 않는다(적던 것이 사라진다 — 다른 법인이든 같은 법인이든) · 그 창이 그대로 열려 있으면 지금처럼 닫는다', async () => {
    const h = await open([link(), link({ corp: 'vc-b' })], { authEnabled: false }); const edit = (n) => h.act(() => btns(h, /^수정$/)[n].props.onClick()); const now = () => named(h.tree, 'EditModal')[0]?.props.vc.id; let done; world.reply['/admin/pwrotate/ad/vc-a'] = () => new Promise((r) => { done = r; });
    const save = async () => { edit(0); const M = named(h.tree, 'EditModal')[0]; const m = mount(M.type, M.props); m.act(() => btn(m, /^저장$/).props.onClick()); await m.settle(); return { M, m }; };
    for (const [n, id] of [[1, 'vc-b'], [0, 'vc-a']]) { const { M, m } = await save(); h.act(() => M.props.onClose()); m.unmount(); expect(now()).toBe(undefined); edit(n); done({ ok: true }); await m.settle(); await h.settle(); expect(now(), id).toBe(id); }
    const again = await save(); done({ ok: true }); await again.m.settle(); await h.settle(); expect(now()).toBe(undefined);
  });
  it('메인 ⑨ 와 같은 꼴 — 끝까지 읽지 못한 읽기 · 저장돼 있던 비밀번호를 버린 저장은 성공 색이 아니다', async () => {
    const h = await open([link()], { authEnabled: false }); const P = '/admin/pwrotate/ad/vc-a'; const sync = async (r) => { world.reply[`${P}/sync`] = r; await press(h, /^목록 읽기$/); return said(h); };
    const part = await sync({ ok: true, count: 5, complete: false }); expect(part.color).toBe('var(--amber)'); expect(part.text).toBe('서울: 컴퓨터 5대를 읽었습니다 — 끝까지 읽지 못해 가입 여부를 단정하지 않습니다.');
    expect(await sync({ ok: true, count: 5, complete: true })).toEqual({ text: '서울: 컴퓨터 5대를 읽었습니다.', color: 'green' }); expect(await sync(httpErr(502, '연결하지 못했습니다'))).toEqual({ text: '연결하지 못했습니다', color: 'red' });
    const edit = async (r) => { await press(h, /^수정$/); const M = named(h.tree, 'EditModal')[0]; const m = mount(M.type, M.props); world.reply[P] = r; await press(m, /^저장$/); return said(m); };
    const drop = await edit({ ok: true, droppedPassword: true }); expect(drop.color).toBe('var(--amber)'); expect(drop.text).toContain('다시 넣어 저장하세요'); expect((await edit(httpErr(400, '주소가 아닙니다'))).color).toBe('red');
  });
  it('표 아래쪽 법인에서 누른 읽기 · 삭제가 거절되거나 일부만 읽히면 까닭을 보이는 자리로 옮긴다(실측: 법인 20곳의 맨 아래 줄에서 300px 위) — 된 것은 그 줄이 바뀌어 보이므로 옮기지 않는다 · 저장 창의 결과도 같다', async () => {
    const h = await open([link()], { authEnabled: false }); const P = '/admin/pwrotate/ad/vc-a'; const go1 = async (path, re, r) => { world.reply[path] = r; await press(h, re); return broughtUp(h); }; expect(broughtUp(h)).toEqual([]);
    expect(await go1(`${P}/sync`, /^목록 읽기$/, httpErr(403, 'OTP 코드가 맞지 않습니다'))).toEqual(['OTP 코드가 맞지 않습니다']); expect(await go1(`${P}/sync`, /^목록 읽기$/, { ok: true, count: 5, complete: true })).toEqual([]); expect(h.text).toContain('컴퓨터 5대를 읽었습니다.');
    const part = await go1(`${P}/sync`, /^목록 읽기$/, { ok: true, count: 5, complete: false }); expect(part.length).toBe(1); expect(part[0]).toContain('끝까지 읽지 못해'); expect(await go1(P, /^삭제$/, httpErr(409, '지우지 못했습니다'))).toEqual(['지우지 못했습니다']); expect(await go1(P, /^삭제$/, { ok: true })).toEqual([]);
    await press(h, /^수정$/); const M = named(h.tree, 'EditModal')[0]; const m = mount(M.type, M.props); expect(broughtUp(m)).toEqual([]); world.reply[P] = httpErr(400, '주소가 아닙니다'); await press(m, /^저장$/); expect(broughtUp(m)).toEqual(['주소가 아닙니다']);
  });
  it('F-18 OTP 6자리를 넣기 전에는 목록 읽기 · 삭제 · 저장이 잠기고 까닭이 적힌다', async () => {
    const h = await open([link()]);
    for (const re of [/^목록 읽기$/, /^삭제$/]) { expect(locked(h, re), String(re)).toBe(true); expect(btn(h, re).props.title).toContain('OTP 6자리'); }
    typeOtp(h); for (const re of [/^목록 읽기$/, /^삭제$/]) expect(locked(h, re), String(re)).toBe(false);
    await press(h, /^수정$/); const M = named(h.tree, 'EditModal')[0]; const m = mount(M.type, M.props);
    expect(locked(m, /^저장$/)).toBe(true); expect(btn(m, /^저장$/).props.title).toContain('OTP 6자리'); typeOtp(m); expect(locked(m, /^저장$/)).toBe(false);
    const none = await open([link({ hasPassword: false })]); typeOtp(none); expect(locked(none, /^목록 읽기$/)).toBe(true);
    const demo = await open([link()], { authEnabled: false }); expect(locked(demo, /^삭제$/)).toBe(false);
  });
});

describe('원장 탭', () => {
  const row = (n, o = {}) => ({ key: `vm:vc-a:${n}`, account: 'root', name: `srv-${n}`, ip: `10.1.0.${n}`, corp: 'vc-a', corpName: '서울', kind: 'vm-linux', type: 'vm-linux', hasCurrent: true, hasPrevious: false, hasPlan: false, phase: 'verified', campaign: 'c', changedAt: 1, verifiedAt: 1, stale: false, ...o });
  const open = async (r, o) => { world.get['/admin/pwrotate/ledger'] = { ok: true, ...r }; const h = mount(PwLedger, { status: STATUS(o) }); await h.settle(); return h; };
  const card = (h, label) => named(h.tree, 'Kpi').find((k) => k.props.label.startsWith(label)).props;
  it('F-22 카드의 합이 전체와 맞는다 — ‘변경 기록 없음’ 줄은 전체 카드의 풀이에 나온다', async () => {
    const h = await open({ rows: [row(1), row(2, { phase: 'planned' }), row(3, { phase: 'none', hasCurrent: false }), row(4, { stale: true })] });
    expect(card(h, '전체').value).toBe('4'); expect(card(h, '전체').meta).toBe('변경 기록 없음 1줄 포함'); expect(plain(rowsOf(h)[2])).toContain('변경 기록 없음');
    const n = ['검증됨', '변경 예정', '보냄', '확인 필요'].reduce((m, k) => m + Number(card(h, k).value), 0); expect(n + 1).toBe(4);
    expect(h.text).not.toContain('줄만 읽었습니다');
  });
  it('조건에 맞는 줄이 없으면 그렇게 말한다 — 정말 빈 원장(‘아직 기록이 없습니다’)과 구별한다', async () => {
    const h = await open({ rows: [row(1)] }); expect(h.text).not.toContain('조건에 맞는'); h.act(() => card(h, '확인 필요').onClick()); expect(rowsOf(h).length).toBe(0); expect(h.text).toContain('조건에 맞는 기록이 없습니다'); expect(h.text).not.toContain('아직 기록이 없습니다');
    const none = await open({ rows: [] }); expect(none.text).toContain('아직 기록이 없습니다'); expect(none.text).not.toContain('조건에 맞는');
  });
  it('F-22 원장이 상한에서 잘렸으면 전체 수와 잘렸다는 사실을 말한다(받은 줄 수를 전체라고 하지 않는다)', async () => {
    const h = await open({ rows: [row(1), row(2)], total: 24000, truncated: true });
    expect(card(h, '전체').value).toBe('24,000'); expect(h.text).toContain('24,000줄 가운데 앞 2줄만 읽었습니다'); expect(h.text).toContain('나머지 23,998줄은 이 표와 위의 단계별 수에 없습니다');
  });
  it('F-18 OTP 6자리를 넣기 전에는 값 열기 · 다시 계산 · 사본 만들기가 잠긴다 — 복원 시험은 OTP 를 받지 않는다', async () => {
    const h = await open({ rows: [row(1)] }); const pw = () => named(h.tree, 'SecretInput');
    h.act(() => pw()[0].props.onChange('Long-passphrase-1!')); h.act(() => pw()[1].props.onChange('Long-passphrase-1!'));
    expect(locked(h, /^사본 만들기/)).toBe(true); expect(btn(h, /^사본 만들기/).props.title).toContain('OTP 6자리'); typeOtp(h); expect(locked(h, /^사본 만들기/)).toBe(false);
    world.get['/admin/pwrotate/ledger/history'] = { ok: true, rows: [] }; await press(h, /^열기 · 이력$/);
    const M = named(h.tree, 'RevealModal')[0]; const m = mount(M.type, M.props); await m.settle();
    m.act(() => named(m.tree, 'SecretInput')[0].props.onChange('seed-words')); for (const re of [/^현재 값 열기$/, /^다시 계산$/]) { expect(locked(m, re), String(re)).toBe(true); expect(btn(m, re).props.title).toContain('OTP 6자리'); }
    typeOtp(m); for (const re of [/^현재 값 열기$/, /^다시 계산$/]) expect(locked(m, re), String(re)).toBe(false);
  });

  /* 열람 창 — 버린 · 밀려난 값(B-5 · E-15) */
  const HIST = '/admin/pwrotate/ledger/history'; const REVEAL = '/admin/pwrotate/ledger/reveal'; const TAB = /^버린 · 밀려난 값$/; const OPEN = /^버린 · 밀려난 값 열기$/;
  const window = async (hist, r = row(1), o = {}) => {
    world.get[HIST] = hist; const h = await open({ rows: [r] }, { ops: [{ id: 'op-1', campaign: '1차' }], ...o }); await press(h, /^열기 · 이력$/);
    const M = named(h.tree, 'RevealModal')[0]; const m = mount(M.type, M.props); await m.settle(); return m;
  };
  const drop = (id, o = {}) => ({ id, ts: 1_760_000_000_000 + id * 60_000, opId: 'op-1', event: 'closed', sent: false, laterVerified: false, ...o });
  const radios = (m) => all(m.tree, (e) => e.type === 'input' && e.props.type === 'radio');
  const shown = (m) => all(m.tree, (e) => e.props.style?.userSelect === 'all').map((e) => plain(e.props.children)).join('|');
  const pickNo = (m, i) => m.act(() => radios(m)[i].props.onChange());

  it('B-5 버린 값이 둘 이상이면 목록에서 고른 하나를 번호로 연다 — 고르기 전에는 잠겨 있고 까닭이 적힌다 · 목록에 값은 없다', async () => {
    const m = await window({ ok: true, rows: [], dropped: [drop(9), drop(4, { event: 'manual-unchanged', sent: true, opId: 'op-old', laterVerified: true }), drop(3, { event: 'known', sent: null, opId: '' })] });
    expect(radios(m).length, '다른 칸을 보는 동안에는 목록을 보이지 않는다').toBe(0); await press(m, TAB); expect(radios(m).map((x) => !!x.props.checked)).toEqual([false, false, false]);
    const list = all(m.tree, (e) => e.props['data-pw-dropped'] != null).map((e) => plain(e)).join('');
    for (const x of ['1차', '회차를 닫으며 버린 예정 값', '서버로 보낸 적이 없음', 'op-old', '사람이 미변경으로 정리하며', '서버로 보낸 적이 있음', '그 뒤 이 계정에서 다른 값이 확인됨', '점검에서 통했던 값']) expect(list, x).toContain(x);
    typeOtp(m); expect(locked(m, OPEN)).toBe(true); expect(btn(m, OPEN).props.title).toContain('고르세요');
    pickNo(m, 1); expect(locked(m, OPEN)).toBe(false); world.reply[REVEAL] = { ok: true, value: 'Real#Value1', hideAfterSec: 30, histId: 4, event: 'manual-unchanged', ts: 1, opId: 'op-old', sent: true, laterVerified: true, others: 2, othersSent: 1 };
    await press(m, OPEN); expect(world.sent.map((x) => x.body)).toEqual([{ otp: '123456', key: 'vm:vc-a:1', account: 'root', which: 'dropped', histId: 4 }]);
    expect(shown(m)).toBe('Real#Value1'); expect(m.text).toContain('사람이 미변경으로 정리하며 버린 예정 값 · 서버로 보낸 적이 있음'); expect(radios(m).map((x) => !!x.props.checked)).toEqual([false, true, false]);
    pickNo(m, 0); expect(shown(m), '다른 값을 고르면 열어 둔 값은 가린다').toBe(''); expect(btn(m, OPEN).props.title).toContain('OTP 6자리');
  });
  it('B-5 하나뿐이면 목록 없이 지금처럼 연다 — 그 번호로 · 다른 칸을 열 때는 번호를 싣지 않는다(서버가 거절한다)', async () => {
    const m = await window({ ok: true, rows: [], dropped: [drop(7)] }); typeOtp(m); await press(m, /^현재 값 열기$/); expect(world.sent[0].body).toEqual({ otp: '123456', key: 'vm:vc-a:1', account: 'root', which: 'cur' });
    world.reply[REVEAL] = httpErr(409, '원장에 현재 값이 없습니다'); typeOtp(m); await press(m, /^현재 값 열기$/); expect(world.gets.filter((x) => x.path === HIST).length, '버린 값이 아니면 이력을 다시 읽지 않는다').toBe(1); world.sent.pop(); delete world.reply[REVEAL];
    await press(m, TAB); expect(radios(m).length).toBe(0); typeOtp(m); await press(m, OPEN); expect(world.sent[1].body).toEqual({ otp: '123456', key: 'vm:vc-a:1', account: 'root', which: 'dropped', histId: 7 });
  });
  it('E-15 버린 기록이 이력 100줄 밖으로 밀려도 열 수 있다 — 잠금은 서버가 따로 준 목록으로 가린다', async () => {
    const rows = Array.from({ length: 100 }, (_, i) => ({ id: 1000 + i, ts: 2, opId: '', event: 'viewed-cur', hasValue: false, by: 'op1' }));
    const m = await window({ ok: true, rows, dropped: [drop(7)] }); expect(locked(m, TAB)).toBe(false);
    expect(locked(await window({ ok: true, rows: [{ id: 1, ts: 1, opId: '', event: 'closed', hasValue: false, by: '' }], dropped: [] }), TAB), '값 없이 이름만 남은 옛 이력은 열 것이 없다').toBe(true);
  });
  it('이력을 읽는 중 · 읽지 못함 · 정말 없음을 구별한다 — 모르는 것을 ‘값이 없습니다’ 라고 하지 않는다', async () => {
    const never = await window(() => new Promise(() => {})); expect(locked(never, TAB)).toBe(true); expect(btn(never, TAB).props.title).toContain('읽는 중');
    const bad = await window(new Error('이력을 읽지 못했습니다')); expect(locked(bad, TAB)).toBe(true); expect(btn(bad, TAB).props.title).toContain('알 수 없습니다'); expect(btn(bad, TAB).props.title).not.toContain('값이 없습니다');
    const none = await window({ ok: true, rows: [] }); expect(locked(none, TAB), '목록을 주지 않는 판에서도 깨지지 않는다').toBe(true); expect(btn(none, TAB).props.title).toContain('없습니다');
  });
  it('B-5 응답을 기다리는 사이 다른 값을 고르면 늦게 온 값을 그리지 않는다(다른 줄의 값으로 옮겨 적지 않게)', async () => {
    const m = await window({ ok: true, rows: [], dropped: [drop(9), drop(4)] }); await press(m, TAB); let done; world.reply[REVEAL] = () => new Promise((r) => { done = r; });
    pickNo(m, 0); typeOtp(m); m.act(() => btn(m, OPEN).props.onClick()); await m.settle(); pickNo(m, 1); done({ ok: true, value: 'Late#1', histId: 9, event: 'closed', others: 1 }); await m.settle(); expect(shown(m)).toBe('');
    pickNo(m, 0); typeOtp(m); m.act(() => btn(m, OPEN).props.onClick()); await m.settle(); done({ ok: true, value: 'Now#1', histId: 9, event: 'closed', others: 1 }); await m.settle(); expect(shown(m)).toBe('Now#1');
  });
  it('B-5 창을 연 뒤 버린 값이 늘었거나 고른 번호가 없어졌으면 이력을 다시 읽는다 — 목록이 하나에서 둘이 돼도 연 값은 그대로 보인다', async () => {
    const reads = () => world.gets.filter((x) => x.path === HIST).length; const m = await window({ ok: true, rows: [], dropped: [drop(4)] }); expect(reads()).toBe(1); await press(m, TAB); typeOtp(m);
    world.get[HIST] = { ok: true, rows: [], dropped: [drop(9), drop(4)] }; world.reply[REVEAL] = { ok: true, value: 'V#4', histId: 4, event: 'closed', ts: 1, sent: false, others: 1, othersSent: 0 };
    await press(m, OPEN); expect(reads()).toBe(2); expect(shown(m)).toBe('V#4'); expect(radios(m).map((x) => !!x.props.checked)).toEqual([false, true]);
    typeOtp(m); await press(m, OPEN); expect(reads(), '늘지 않았으면 다시 읽지 않는다').toBe(2);
    world.reply[REVEAL] = Object.assign(new Error('그 번호의 버린 예정 값이 없습니다 — 이력을 다시 읽으세요'), { status: 409, body: { ok: false, reason: '그 번호의 버린 예정 값이 없습니다 — 이력을 다시 읽으세요' } }); world.get[HIST] = { ok: true, rows: [], dropped: [drop(9)] };
    typeOtp(m); await press(m, OPEN); expect(reads()).toBe(3); expect(shown(m)).toBe(''); expect(radios(m).length).toBe(0); expect(m.text).toContain('그 번호의 버린 예정 값이 없습니다');
  });
  it('B-5 목록이 상한에서 잘렸으면(서버가 전체 수를 따로 준다) 몇 개가 빠졌는지 말한다 — 그 차이만으로 이력을 다시 읽지는 않는다', async () => {
    const reads = () => world.gets.filter((x) => x.path === HIST).length; const three = [drop(9), drop(8), drop(7)]; const m = await window({ ok: true, rows: [], dropped: three, droppedTotal: 1250 }); expect(m.text).not.toContain('이 목록에 없습니다'); await press(m, TAB);
    expect(m.text).toContain('1,250개 있습니다'); expect(m.text).toContain('이보다 오래된 값 1,247개는 이 목록에 없습니다'); expect(m.text, '사본에는 전부가 아니라 서버에 걸려 있을 수 있는 값만 실린다').toContain('서버에 아직 걸려 있을 수 있는 값은 ‘포탈 밖 사본’ 에 들어갑니다');
    const at = async (others) => { world.reply[REVEAL] = { ok: true, value: 'V', histId: 9, event: 'closed', others }; pickNo(m, 0); typeOtp(m); await press(m, OPEN); return reads(); }; expect(await at(1249)).toBe(1); expect(await at(1250), '그 사이 하나 늘었다').toBe(2);
    for (const x of [undefined, null, 3, 2, 'x']) { const n = await window({ ok: true, rows: [], dropped: three, droppedTotal: x }); await press(n, TAB); expect(n.text, String(x)).toContain('3개 있습니다'); expect(n.text, String(x)).not.toContain('이 목록에 없습니다'); }
  });
  it('B-5 연결이 끊겨 답을 받지 못했거나 다시 읽기만 실패했으면 읽어 둔 목록과 고른 것은 그대로다', async () => {
    const reads = () => world.gets.filter((x) => x.path === HIST).length; const m = await window({ ok: true, rows: [{ id: 5, ts: 1, opId: '', event: 'planned', hasValue: false, by: 'op1' }], dropped: [drop(9), drop(4)] }); await press(m, TAB); pickNo(m, 1);
    world.reply[REVEAL] = new TypeError('Failed to fetch'); typeOtp(m); await press(m, OPEN); expect(reads()).toBe(1); expect(radios(m).map((x) => !!x.props.checked)).toEqual([false, true]);
    world.reply[REVEAL] = Object.assign(new Error('값을 열지 못했습니다'), { status: 409, body: { ok: false, reason: '값을 열지 못했습니다' } }); world.get[HIST] = new Error('HTTP 503'); typeOtp(m); await press(m, OPEN);
    expect(reads()).toBe(2); expect(radios(m).map((x) => !!x.props.checked)).toEqual([false, true]); expect(m.text).not.toContain('HTTP 503'); expect(rowsOf(m).length).toBe(1);
  });
  it('창을 연 채 뒤의 다른 줄을 열면(공용 창은 초점을 가두지 않아 키보드로 닿는다) 창을 새로 만든다 — 앞 서버의 값 · 이력이 뒤 서버의 이름 아래 남지 않는다', async () => {
    world.get[HIST] = { ok: true, rows: [], dropped: [] }; const h = await open({ rows: [row(1), row(1, { account: 'admin' }), row(2)] }); const key = (n) => { h.act(() => btns(h, /^열기 · 이력$/)[n].props.onClick()); return named(h.tree, 'RevealModal')[0].key; };
    const keys = [key(0), key(1), key(2)]; expect(keys.every(Boolean)).toBe(true); expect(new Set(keys).size, '서버 · 계정마다 다른 창이다').toBe(3); expect(key(0), '같은 줄이면 같은 창이다').toBe(keys[0]);
  });
  it('E-20 값이 없는 칸 · 씨앗을 넣지 않은 재계산도 왜 잠겼는지 말한다', async () => {
    const m = await window({ ok: true, rows: [], dropped: [] }, row(1, { hasCurrent: false, phase: 'none' })); typeOtp(m); expect(locked(m, /^현재 값 열기$/)).toBe(true); expect(btn(m, /^현재 값 열기$/).props.title).toContain('값이 없습니다');
    expect(locked(m, /^다시 계산$/)).toBe(true); expect(btn(m, /^다시 계산$/).props.title).toContain('씨앗');
  });

  it('다른 등록 · 통로에서 바뀐 값은 목록에서도 ‘거부됨’ 이라고 하지 않는다(세는 곳은 그대로 확인 필요)', async () => {
    const h = await open({ rows: [row(1), row(2, { stale: true, staleWhy: 'elsewhere' }), row(3, { stale: true }), row(4, { stale: true, staleWhy: 'other-server' })] }); const tag = (re) => all(h.tree, (e) => e.type === 'span' && re.test(String(e.props.title || ''))).map((e) => plain(e).trim());
    expect(tag(/같은 서버의 다른 등록/)).toEqual(['다른 등록에서 바뀜']); expect(tag(/이 서버의 비밀번호와 맞지 않았습니다/)).toEqual(['원장 값 거부됨']); expect(tag(/주소가 바뀐 적이 있어/)).toEqual(['다른 서버의 값']); expect(named(h.tree, 'Badge').filter((b) => /바뀜|거부됨|다른 서버/.test(plain(b))).map((b) => b.props.tone)).toEqual(['amber', 'red', 'amber']);
    // 옛 값이라고 단정할 수 없는 것(maybe) — 배지는 하나뿐이고, 표지가 있으면 표지의 말이다
    const m = await open({ rows: [row(1, { maybe: true }), row(2, { maybe: true, stale: true }), row(3)] }); const badges = named(m.tree, 'Badge').filter((b) => /바뀌었을|거부됨/.test(plain(b))); expect(badges.map((b) => [plain(b), b.props.tone])).toEqual([['바뀌었을 수 있음', 'amber'], ['원장 값 거부됨', 'red']]);
  });

  /* 씨앗 재계산 — 어느 회차의 어떤 값인가(3차 YE-6). 회차는 서버가 고른다 */
  const REDERIVE = '/admin/pwrotate/ledger/rederive'; const OP = { id: 'op-b', title: '2차', campaign: '침해 대응', createdAt: 1_760_000_000_000 }; const from = (m) => all(m.tree, (e) => e.props['data-pw-seed-from'] != null).map((e) => ({ text: plain(e), color: e.props.style.color }));
  const again = async (m, o) => { world.reply[REDERIVE] = { ok: true, value: 'Seed#Value1', seedChecked: true, hideAfterSec: 30, ...o }; m.act(() => named(m.tree, 'SecretInput')[0].props.onChange('seed-words')); typeOtp(m); await press(m, /^다시 계산$/); };
  it('YE-6 다시 계산한 값 옆에 어느 회차에서 만든 값인지와 지금 무엇인지를 말한다(재현: ‘현재 값’ 칸 아래에서 아직 보내지 않은 예정 값을 지금 값으로 알았다) — 지금 값이 아닐 수 있으면 주의 색이다', async () => {
    const m = await window({ ok: true, rows: [] }); await again(m, { op: OP, which: 'plan' }); expect(shown(m)).toBe('Seed#Value1'); expect(m.text).toContain('씨앗으로 다시 계산한 값');
    let f = from(m); expect(f.length).toBe(1); for (const x of ['회차 ‘침해 대응 · 2차’', '에서 만든 값', '아직 확인되지 않은 예정 값', '지금 서버의 값이 아닐 수 있습니다']) expect(f[0].text, x).toContain(x); expect(f[0].text).toMatch(/2025-10-09|10\. 9\.|10-09/); expect(f[0].color).toBe('var(--amber)');
    await again(m, { op: { ...OP, title: '' }, which: 'cur' }); f = from(m); expect(f[0].text).toContain('회차 ‘침해 대응’'); expect(f[0].text).toContain('지금 확인된 값'); expect(f[0].text).not.toContain('아닐 수 있습니다'); expect(f[0].color).not.toBe('var(--amber)');
    await again(m, { op: OP, which: 'old' }); f = from(m); expect(f[0].text, '화면이 만나는 old 는 다른 값으로 로그인돼 현재 값이 밀려난 것이다 — 회차가 바꾼 것이 아니다').toContain('그 뒤 원장의 현재 값이 다른 값으로 바뀌었습니다'); expect(f[0].text).not.toContain('다른 회차'); expect(f[0].text).toContain('지금 서버의 값이 아닐 수 있습니다'); expect(f[0].color).toBe('var(--amber)');
    // 취소했거나 ‘미변경’ 으로 정리한 회차 — 서버에 들어간 적이 확인되지 않은 값에 ‘그 뒤 바뀌었다’ 고 하지 않는다(4E-2)
    await again(m, { op: OP, which: 'never' }); f = from(m); expect(f[0].text).toContain('그 회차에서 서버에 들어간 것이 확인되지 않은 값입니다'); expect(f[0].text).toContain('지금 서버의 값이 아닐 수 있습니다'); expect(f[0].text).not.toMatch(/바뀌었습니다|지금 확인된 값/); expect(f[0].color).toBe('var(--amber)');
  });
  it('YE-6 그 칸을 주지 않는 판에서는 지금 그대로다 · 모르는 값을 지어내지 않는다 · 씨앗을 대조하지 못했다는 말은 그대로 남는다', async () => {
    const m = await window({ ok: true, rows: [] }); await again(m, { material: { opId: 'op-1' } }); expect(from(m)).toEqual([]); expect(m.text).toContain('씨앗으로 다시 계산한 값'); for (const which of ['constructor', 'x', null, 3]) { await again(m, { op: OP, which }); expect(from(m)[0].text, String(which)).toMatch(/에서 만든 값$/); expect(from(m)[0].color).not.toBe('var(--amber)'); }
    await again(m, { which: 'plan' }); expect(from(m)[0].text).toBe('아직 확인되지 않은 예정 값 — 지금 서버의 값이 아닐 수 있습니다'); await again(m, { op: OP, which: 'cur', seedChecked: false }); expect(m.text).toContain('대조하지 못했습니다'); expect(from(m)[0].text).toContain('지금 확인된 값');
    await again(m, { op: { id: 'op-x', title: '', campaign: '' }, which: 'cur' }); expect(from(m)[0].text, '이름도 시각도 없으면 번호로').toBe('회차 ‘op-x’에서 만든 값 · 지금 확인된 값'); await again(m, { op: 'x' }); expect(from(m)).toEqual([]);
  });
  it('YE-6 확인된 것만 ‘지금 확인된 값’ 이라고 한다 — 원장의 현재 값이 서버에서 거부된 줄 · 씨앗을 대조하지 못한 답', async () => {
    const m = await window({ ok: true, rows: [] }, { ...row(1), stale: true }); await again(m, { op: OP, which: 'cur' }); let f = from(m); expect(f[0].text).toContain('거부'); expect(f[0].text).toContain('지금 서버의 값이 아닐 수 있습니다'); expect(f[0].text).not.toContain('지금 확인된 값'); expect(f[0].color).toBe('var(--amber)');
    await again(m, { op: OP, which: 'plan' }); f = from(m); expect(f[0].text, '예정 값의 말은 그대로').toContain('아직 확인되지 않은 예정 값'); expect(f[0].text).not.toContain('거부');
    const e = await window({ ok: true, rows: [] }, { ...row(1), stale: true, staleWhy: 'elsewhere' }); await again(e, { op: OP, which: 'cur' }); f = from(e); expect(f[0].text).toContain('같은 서버의 다른 등록 · 통로에서 다른 비밀번호가 확인됐습니다'); expect(f[0].text).not.toMatch(/거부|지금 확인된 값/); expect(f[0].color).toBe('var(--amber)');
    const y = await window({ ok: true, rows: [] }, { ...row(1), maybe: true }); await again(y, { op: OP, which: 'cur' }); f = from(y); expect(f[0].text).toContain('같은 서버일 수 있는 다른 등록 · 통로에서 바뀌었습니다'); expect(f[0].text).toContain('지금 서버의 값이 아닐 수 있습니다'); expect(f[0].text).not.toContain('지금 확인된 값'); expect(f[0].color).toBe('var(--amber)');
    await again(y, { op: OP, which: 'cur', phase: 'verified', stale: false }); f = from(y); expect(f[0].text, '응답이 사정을 실었으면 그것이 지금이다').toContain('지금 확인된 값');
    const o = await window({ ok: true, rows: [] }, { ...row(1), stale: true, staleWhy: 'other-server' }); await again(o, { op: OP, which: 'cur' }); f = from(o); expect(f[0].text).toContain('이 번호가 전에 가리키던 다른 서버의 값으로 보입니다'); expect(f[0].text).not.toMatch(/거부|지금 확인된 값|통로/); expect(f[0].color).toBe('var(--amber)');
    const n = await window({ ok: true, rows: [] }); await again(n, { op: OP, which: 'cur', seedChecked: false }); expect(from(n)[0].text).toMatch(/^씨앗이 맞다면 회차 /); await again(n, { op: OP, which: 'cur' }); expect(from(n)[0].text).toMatch(/^회차 /);
  });
  it('ZE-1 재계산 요청에 보고 있던 칸을 싣는다(같은 씨앗을 두 회차에 넣었을 때 서버가 어느 회차부터 볼지) · 거절은 서버의 말 그대로 보인다', async () => {
    const m = await window({ ok: true, rows: [] }, row(1, { hasPrevious: true, hasPlan: true })); const sent = () => world.sent.filter((x) => x.path === REDERIVE).at(-1).body; await again(m, { op: OP, which: 'cur' }); expect(sent()).toEqual({ otp: expect.any(String), key: row(1).key, account: row(1).account, seed: 'seed-words', which: 'cur' });
    for (const [tab, which] of [[/^변경 예정 값$/, 'plan'], [/^이전 값$/, 'prev'], [/^현재 값$/, 'cur']]) { await press(m, tab); await again(m, { op: OP, which: 'cur' }); expect(sent().which, which).toBe(which); }
    expect(m.text).toContain('이 서버의 새 값을 만든 회차 가운데 그 씨앗을 넣었던 것을 찾아 계산합니다 — 맞는 회차가 없으면 값을 내지 않습니다'); const said = '이 서버 · 계정의 새 값을 만든 회차(‘가’ · ‘나’)에 넣었던 씨앗과 다릅니다 — 값을 계산하지 않았습니다'; world.reply[REDERIVE] = httpErr(400, said); m.act(() => named(m.tree, 'SecretInput')[0].props.onChange('wrong')); typeOtp(m); await press(m, /^다시 계산$/); expect(m.text).toContain(said); expect(shown(m)).toBe('');
  });
  it('ZE-1 씨앗을 대조하지 못했는데 뒤 회차의 예정 값이 남아 있으면, 그 회차의 씨앗이었을 때 갈 길을 말한다', async () => {
    const GO = '뒤 회차의 씨앗을 넣었다면 위에서 ‘변경 예정 값’ 을 고른 뒤 다시 계산하세요'; const line = async (r, o) => { const m = await window({ ok: true, rows: [] }, row(1, r)); await again(m, { op: OP, ...o }); return from(m)[0]; };
    let f = await line({ hasPlan: true }, { which: 'cur', seedChecked: false }); expect(f.text).toMatch(/^씨앗이 맞다면 회차 /); expect(f.text).toContain(`지금 확인된 값. ${GO}`); expect(f.color).toBe('var(--amber)');
    for (const [r, o] of [[{ hasPlan: false }, { which: 'cur', seedChecked: false }], [{ hasPlan: true }, { which: 'plan', seedChecked: false }], [{ hasPlan: true }, { which: 'cur', seedChecked: true }]]) { f = await line(r, o); expect(f.text, JSON.stringify([r, o])).not.toContain('뒤 회차의 씨앗'); }
  });
  it('ZE-4 현재 값을 열었는데 지금 서버의 값이 아닐 수 있으면 값 위에 그 까닭을 말한다 — 판정은 열람 응답의 것 · 다른 칸을 열거나 사정이 없으면 말하지 않는다', async () => {
    const NOW = '지금 서버의 값이 아닐 수 있습니다'; const m = await window({ ok: true, rows: [] }, row(1, { hasPrevious: true })); const see = async (o, tab = /^현재 값 열기$/) => { world.reply[REVEAL] = { ok: true, value: 'Cur#1', hideAfterSec: 30, ...o }; typeOtp(m); await press(m, tab); expect(shown(m)).toBe('Cur#1'); return from(m); };
    for (const [o, text] of [[{ phase: 'verified', stale: true }, `이 서버에서 거부됐습니다 — ${NOW}`], [{ phase: 'verified', stale: true, staleWhy: 'elsewhere' }, `그 뒤 같은 서버의 다른 등록 · 통로에서 다른 비밀번호가 확인됐습니다 — ${NOW}`], [{ phase: 'verified', stale: true, staleWhy: 'other-server' }, `이 번호가 전에 가리키던 다른 서버의 값으로 보입니다 — ${NOW}`],
      [{ phase: 'verified', stale: false, maybe: true }, `그 뒤 같은 서버일 수 있는 다른 등록 · 통로에서 바뀌었습니다(같은 서버인지는 모릅니다) — ${NOW}`], [{ phase: 'check', stale: false, maybe: true }, `그 뒤 새 값을 보냈으나 서버에 들어갔는지 아직 모릅니다 — ${NOW}`],
      [{ phase: 'check', stale: false }, `그 뒤 새 값을 보냈으나 서버에 들어갔는지 아직 모릅니다 — ${NOW}`], [{ phase: 'sent', stale: false }, `그 뒤 새 값을 보냈으나 서버에 들어갔는지 아직 모릅니다 — ${NOW}`]]) expect(await see(o)).toEqual([{ text, color: 'var(--amber)' }]);
    for (const o of [{ phase: 'verified', stale: false }, { phase: 'planned', stale: false }, {}]) expect(await see(o), JSON.stringify(o)).toEqual([]);
    await see({ phase: 'verified', stale: true }); expect(from(m).length).toBe(1); await press(m, /^이전 값$/); expect(await see({ stale: true }, /^이전 값 열기$/), '이전 값에는 붙이지 않는다').toEqual([]);
    // 창을 연 때의 줄이 낡았어도 열람 응답이 이긴다(그 사이 거부됐거나, 거꾸로 다시 통했다)
    const old = await window({ ok: true, rows: [] }, row(1, { stale: true })); world.reply[REVEAL] = { ok: true, value: 'Cur#1', phase: 'verified', stale: false }; typeOtp(old); await press(old, /^현재 값 열기$/); expect(from(old)).toEqual([]);
  });
  it('ZE-4 재계산한 값이 원장의 현재 값인데 그 뒤 보낸 새 값의 결과를 모르면 ‘지금 확인된 값’ 이라고 하지 않는다 — 응답의 사정이 줄의 것보다 먼저다', async () => {
    const line = async (r, o) => { const m = await window({ ok: true, rows: [] }, row(1, r)); await again(m, { op: OP, which: 'cur', ...o }); return from(m)[0]; };
    for (const phase of ['check', 'sent']) { const f = await line({}, { phase, stale: false }); expect(f.text).toContain('원장의 현재 값이지만 그 뒤 새 값을 보냈으나 서버에 들어갔는지 아직 모릅니다'); expect(f.text).not.toContain('지금 확인된 값'); expect(f.color).toBe('var(--amber)'); }
    expect((await line({ stale: true }, { phase: 'verified', stale: false })).text).toContain('지금 확인된 값'); expect((await line({ stale: false }, { phase: 'verified', stale: true })).text).toContain('거부'); expect((await line({ phase: 'check' }, {})).text, '응답이 싣지 않으면 줄의 것').toContain('아직 모릅니다');
  });
  it('YE-6 다시 계산한 뒤 다른 값을 열면 앞의 회차 말이 남지 않는다 · 거절되면 값도 그 말도 없다', async () => {
    const m = await window({ ok: true, rows: [] }); await again(m, { op: OP, which: 'old' }); expect(from(m).length).toBe(1); world.reply[REVEAL] = { ok: true, value: 'Cur#1', hideAfterSec: 30 }; typeOtp(m); await press(m, /^현재 값 열기$/); expect(shown(m)).toBe('Cur#1'); expect(from(m)).toEqual([]);
    await again(m, { op: OP, which: 'old' }); world.reply[REDERIVE] = httpErr(400, '이 회차에 넣었던 씨앗과 다릅니다'); m.act(() => named(m.tree, 'SecretInput')[0].props.onChange('wrong')); typeOtp(m); await press(m, /^다시 계산$/); expect(shown(m)).toBe(''); expect(from(m)).toEqual([]);
  });

  /* 사본 — 잠긴 까닭 · 파일 고르기 */
  const picker = (h) => all(h.tree, (e) => e.type === 'input' && e.props.type === 'file')[0]; const choose = (h, f) => { const t = { files: f ? [f] : [], value: f ? 'C:\\fakepath' : '' }; h.act(() => { picker(h).props.onChange({ target: t }); }); return t; };
  const later = (name) => { let ok; let no; const p = new Promise((a, b) => { ok = a; no = b; }); return { f: { name, text: () => p }, ok, no }; };
  it('E-20 사본 만들기 · 복원 시험이 잠긴 까닭을 단추에 적는다', async () => {
    const h = await open({ rows: [row(1)] }); const pw = () => named(h.tree, 'SecretInput'); const MAKE = /^사본 만들기/; const TEST = /^복원 시험$/; typeOtp(h);
    expect(btn(h, MAKE).props.title).toContain('암호 문구를 먼저'); h.act(() => pw()[0].props.onChange('short')); expect(btn(h, MAKE).props.title).toContain('16자 이상'); h.act(() => pw()[0].props.onChange('Long-passphrase-1!')); expect(btn(h, MAKE).props.title).toContain('한 번 더');
    h.act(() => pw()[1].props.onChange('Long-passphrase-2!')); expect(locked(h, MAKE)).toBe(true); expect(btn(h, MAKE).props.title).toContain('다릅니다'); h.act(() => pw()[1].props.onChange('Long-passphrase-1!')); expect(locked(h, MAKE)).toBe(false); expect(btn(h, MAKE).props.title).toBeFalsy();
    expect(locked(h, TEST)).toBe(true); expect(btn(h, TEST).props.title).toContain('파일을 먼저'); choose(h, { name: 'a.json', text: async () => '' }); await h.settle(); expect(btn(h, TEST).props.title).toContain('비어 있습니다');
    choose(h, { name: 'a.json', text: async () => '{}' }); await h.settle(); expect(btn(h, TEST).props.title).toContain('암호 문구'); h.act(() => pw()[2].props.onChange('x')); expect(locked(h, TEST)).toBe(false);
  });
  it('메인 ⑨ 와 같은 꼴 — 열지 못한 값이 있는 사본은 성공 색이 아니다(그 값은 사본에 없다)', async () => {
    const h = await open({ rows: [row(1)] }, { authEnabled: false }); for (const i of [0, 1]) h.act(() => named(h.tree, 'SecretInput')[i].props.onChange('Long-passphrase-1!')); const make = async (r) => { world.reply['/admin/pwrotate/ledger/offsite'] = r; await press(h, /^사본 만들기/); return said(h, -1); };
    const part = await make({ ok: true, count: 3, unreadable: 2 }); expect(part.color).toBe('var(--amber)'); expect(part.text).toContain('열지 못한 값 2개'); expect(part.text).toContain('사본에 들어 있지 않습니다');
    const whole = await make({ ok: true, count: 3, unreadable: 0 }); expect(whole.color).toBe('green'); expect(whole.text).not.toContain('열지 못한'); expect((await make(httpErr(503, '키를 열 수 없습니다'))).color).toBe('red');
    const test = async (r) => { choose(h, { name: 'a.json', text: async () => '{}' }); await h.settle(); h.act(() => named(h.tree, 'SecretInput')[2].props.onChange('phrase')); world.reply['/admin/pwrotate/ledger/offsite-test'] = r; await press(h, /^복원 시험$/); return said(h, -1); };
    const lack = await test({ ok: true, count: 3, withCurrent: 1, exportedAt: 1, unreadable: 2 }); expect(lack.color).toBe('var(--amber)'); expect(lack.text).toContain('복원 시험 통과 — a.json · 3줄'); expect(lack.text).toContain('열지 못한 값 2개는 들어 있지 않습니다');
    for (const x of [{ unreadable: 0 }, {}]) { const ok = await test({ ok: true, count: 3, withCurrent: 3, exportedAt: 1, ...x }); expect(ok.color).toBe('green'); expect(ok.text).not.toContain('열지 못한'); } expect((await test(httpErr(400, '문구가 다릅니다'))).color).toBe('red'); expect(named(h.tree, 'SecretInput')[2].props.value, '문구는 결과와 무관하게 비운다').toBe('');
  });
  it('사본 · 복원 시험의 결과 줄은 나타날 때 보이는 자리로 옮긴다(400px 에서 아래 고정 띠에 가려졌다) — 성공 · 주의 · 실패 모두 · 결과가 없으면 자리를 차지하지 않는다', async () => {
    const h = await open({ rows: [row(1)] }, { authEnabled: false }); expect(broughtUp(h)).toEqual([]);
    for (const [r, text] of [[{ ok: true, count: 3, unreadable: 0 }, '사본을 만들었습니다'], [{ ok: true, count: 3, unreadable: 2 }, '열지 못한 값 2개'], [httpErr(503, '키를 열 수 없습니다'), '키를 열 수 없습니다']]) {
      for (const i of [0, 1]) h.act(() => named(h.tree, 'SecretInput')[i].props.onChange('Long-passphrase-1!')); world.reply['/admin/pwrotate/ledger/offsite'] = r; await press(h, /^사본 만들기/);
      const now = broughtUp(h); expect(now.length, text).toBe(1); expect(now[0]).toContain(text);
    }
  });
  it('의심 — 파일을 빨리 바꿔도 이름과 내용이 어긋나지 않는다(늦게 읽힌 앞 파일은 버린다) · 통과 문구가 어느 파일인지 말한다', async () => {
    const h = await open({ rows: [row(1)] }); const big = later('big.json'); const small = later('small.json'); const TEST = /^복원 시험$/; h.act(() => named(h.tree, 'SecretInput')[2].props.onChange('phrase'));
    choose(h, big.f); expect(h.text).toContain('big.json · 읽는 중'); expect(locked(h, TEST)).toBe(true); choose(h, small.f); small.ok('SMALL'); await h.settle(); big.ok('BIG-BIG'); await h.settle();
    expect(h.text).toContain('small.json · 5자'); expect(h.text).not.toContain('big.json'); world.reply['/admin/pwrotate/ledger/offsite-test'] = { ok: true, count: 3, withCurrent: 2, exportedAt: 1 }; await press(h, TEST);
    expect(world.sent[0].body).toEqual({ text: 'SMALL', passphrase: 'phrase' }); expect(named(h.tree, 'ActMsg').at(-1).props.msg.text).toContain('small.json');
  });
  it('파일을 읽지 못하면 그렇게 말하고 앞 파일의 내용으로 시험하지 않는다 — 고르기를 지우면 비운다', async () => {
    const h = await open({ rows: [row(1)] }); const TEST = /^복원 시험$/; h.act(() => named(h.tree, 'SecretInput')[2].props.onChange('phrase')); choose(h, { name: 'a.json', text: async () => '{}' }); await h.settle(); expect(locked(h, TEST)).toBe(false);
    const bad = later('b.json'); const t = choose(h, bad.f); expect(h.text, '새 이름에 앞 파일의 내용을 붙이지 않는다').toContain('b.json · 읽는 중'); expect(locked(h, TEST)).toBe(true); expect(btn(h, TEST).props.title).toContain('읽는 중'); bad.no(new Error('NotReadableError')); await h.settle(); expect(h.text).toContain('b.json · 파일을 읽지 못했습니다'); expect(locked(h, TEST)).toBe(true); expect(btn(h, TEST).props.title).toContain('읽지 못했습니다'); expect(t.value, '같은 파일을 다시 골라도 고른 것으로 알게').toBe('');
    choose(h, { name: 'c.json', text: async () => '{}' }); await h.settle(); expect(locked(h, TEST)).toBe(false); choose(h, null); await h.settle(); expect(h.text).not.toContain('c.json'); expect(locked(h, TEST)).toBe(true);
  });
});

/* ══ 새 회차 탭 ══ */

describe('새 회차 탭', () => {
  const OPS = '/admin/pwrotate/ops';
  const rows = [vm(1), vm(2, { folderPath: '/Prod/Web' }), vm(3, { folderPath: null, vmFolder: '' }), vm(4, { key: 'vm:vc-b:4', corp: 'vc-b', corpName: '부산' }), vm(5, { key: 'x:5', kind: 'bm-linux', type: 'bm-linux', folderPath: null, vmFolder: '' })];
  const open = async (p = {}, { list = {}, ...st } = {}) => { listWith(rows, list); const made = []; const h = mount(PwNew, { status: STATUS(st), preset: null, onClearPreset() {}, onCreated: (...a) => made.push(a), ...p }); await h.settle(); return { h, made }; };
  const input = (h, hit) => all(h.tree, (e) => e.type === 'input' && hit(e.props))[0];
  const put = (h, hit, v) => h.act(() => input(h, hit).props.onChange({ target: { value: v } }));
  const name = (h, v = '12월 침해 대응') => put(h, (p) => String(p.placeholder || '').startsWith('예: 2026'), v);
  const cand = (h, i, v) => h.act(() => named(h.tree, 'SecretInput')[i].props.onChange(v));
  const MAKE = /^회차 만들기/;

  it('넣는 값의 규칙을 실제대로 말한다 — 거부된 뒤 다시 넣지 않는 것은 맞은 적 없는 후보뿐이다(맞았던 값은 시도 창마다 한 번 더 넣는다)', async () => {
    const { h } = await open(); expect(h.text).toContain('한 번도 맞은 적 없는 후보는 거부되면 그 서버에 다시 넣지 않습니다(맞았던 값은 시도 창이 지난 뒤의 점검에 다시 넣습니다)'); expect(h.text).not.toContain('한 번 거부된 값은');
  });
  it('F-7 만든 결과(바꿀 수 있는 수 · 제외 까닭)를 진행 탭으로 넘긴다 — 한 대도 못 바꾸는 회차를 정상처럼 말하지 않는다', async () => {
    const { h, made } = await open(); name(h); cand(h, 0, 'Old#1'); typeOtp(h);
    world.reply[OPS] = { ok: true, id: 'op-9', targets: 5, usable: 3, excluded: { 'in-other-op': 1, 'no-channel': 1 }, skipped: 0, missingKeys: 0, candidates: 1 };
    await press(h, MAKE); expect(made.length).toBe(1); expect(made[0][0]).toBe('op-9'); expect(made[0][1].ok).toBe(true);
    expect(made[0][1].text).toContain('대상 5대 가운데 바꿀 수 있는 서버 3대'); expect(made[0][1].text).toContain('다른 회차가 잡고 있음 1');
    name(h, '또 만들기'); cand(h, 0, 'Old#1'); typeOtp(h); world.reply[OPS] = { ok: true, id: 'op-10', targets: 5, usable: 0, excluded: { 'in-other-op': 5 }, candidates: 1 };
    await press(h, MAKE); expect(made[1][1].ok).toBe(false); expect(made[1][1].text).toContain('한 대도 없습니다'); expect(named(h.tree, 'ActMsg')[0].props.msg.ok).toBe(false);
  });
  it('F-23 응답만 끊긴 뒤 같은 내용으로 다시 누르면 같은 요청 표지를 보낸다(두 번째 회차가 생기지 않는다) · 내용이 바뀌거나 성공하면 새 표지', async () => {
    const { h, made } = await open(); name(h); cand(h, 0, 'Old#1'); const id = (i) => world.sent[i].body.requestId;
    world.reply[OPS] = new TypeError('Failed to fetch'); typeOtp(h, '111111'); await press(h, MAKE); typeOtp(h, '222222'); await press(h, MAKE);
    expect(id(0)).toMatch(/^[0-9a-f]{32}$/); expect(id(1)).toBe(id(0)); expect(world.sent.map((x) => x.body.otp)).toEqual(['111111', '222222']); expect(made).toEqual([]);
    cand(h, 0, 'Old#2'); typeOtp(h); await press(h, MAKE); expect(id(2)).not.toBe(id(0));
    world.reply[OPS] = { ok: true, id: 'op-1', targets: 5, candidates: 1 }; typeOtp(h); await press(h, MAKE); expect(id(3)).toBe(id(2)); expect(made.length).toBe(1);
    cand(h, 0, 'Old#2'); typeOtp(h); await press(h, MAKE); expect(id(4)).not.toBe(id(3));
  });
  it('앞서 그 요청으로 만든 회차가 이미 닫혔다는 거절(request-used)이면 요청 표지를 버린다 — 다시 누르면 새 요청이다 · 적은 것은 그대로고 OTP 만 빈다 · 다른 까닭의 거절에서는 표지를 지킨다', async () => {
    const { h, made } = await open(); name(h); cand(h, 0, 'Old#1'); const id = (i) => world.sent[i].body.requestId; const go = async (e) => { world.reply[OPS] = e; typeOtp(h); await press(h, MAKE); };
    await go(httpErr(409, '앞서 이 요청으로 만든 회차가 이미 닫혔거나 취소됐습니다 — 회차를 만들지 않았습니다. 다시 만들기를 누르세요', 'request-used')); expect(h.text).toContain('다시 만들기를 누르세요'); expect(made).toEqual([]);
    expect(input(h, (p) => String(p.placeholder || '').startsWith('예: 2026')).props.value).toBe('12월 침해 대응'); expect(named(h.tree, 'SecretInput')[0].props.value).toBe('Old#1'); expect(locked(h, MAKE)).toBe(true); expect(btn(h, MAKE).props.title).toContain('OTP 6자리');
    await go(httpErr(409, '다른 회차가 만드는 중입니다', 'busy')); expect(id(1), '버리지 않으면 몇 번을 눌러도 같은 거절이다').not.toBe(id(0)); await go({ ok: true, id: 'op-3', targets: 5, candidates: 1 }); expect(id(2), '만들어졌는지 모르는 요청의 표지는 버리지 않는다').toBe(id(1)); expect(made.length).toBe(1);
  });
  it('F-18 OTP 6자리를 넣기 전에는 만들기가 잠기고 까닭이 적힌다', async () => {
    const { h } = await open(); name(h); cand(h, 0, 'Old#1'); expect(locked(h, MAKE)).toBe(true); expect(btn(h, MAKE).props.title).toContain('OTP 6자리'); typeOtp(h); expect(locked(h, MAKE)).toBe(false);
    const demo = await open({}, { authEnabled: false }); name(demo.h); expect(locked(demo.h, MAKE)).toBe(false);
  });
  it('E-20 OTP 를 넣은 뒤에도 만들기가 잠겨 있으면 남은 까닭을 단추에도 적는다(‘OTP 를 넣으세요’ 를 보고 넣은 사람에게 아무 말이 없었다)', async () => {
    const { h } = await open(); expect(locked(h, MAKE)).toBe(true); expect(btn(h, MAKE).props.title).toContain('작전 이름을 2자 이상'); typeOtp(h); expect(locked(h, MAKE)).toBe(true); expect(btn(h, MAKE).props.title).toContain('작전 이름을 2자 이상');
    name(h); expect(locked(h, MAKE)).toBe(false); expect(btn(h, MAKE).props.title).toBeFalsy();
  });
  it('설정 파일을 읽지 못하는 동안에는 만들기를 잠그고 까닭을 적는다 — 맨 위 상자는 회차를 만들지 않는다고 하는데 단추는 열려 있어, OTP 를 쓴 뒤에야 거절됐다', async () => {
    const at = async (st) => { const { h } = await open({}, st); name(h); cand(h, 0, 'Old#1'); typeOtp(h); return [locked(h, MAKE), btn(h, MAKE).props.title || '']; };
    for (const kind of ['corrupt', 'read-error']) expect(await at({ settingsError: { kind, reason: '설정 파일을 읽지 못했습니다' } })).toEqual([true, '설정 파일을 읽지 못했습니다(맨 위 안내)']);
    for (const settingsError of [null, undefined]) expect(await at({ settingsError })).toEqual([false, '']);
  });
  it('H15 · F-19 장비 계정 칸은 비어 있고(비우면 장비마다 등록부의 계정) 적은 그대로 보낸다 — ESXi · iDRAC 의 안내가 다르다', async () => {
    const { h } = await open(); await press(h, /^iDRAC 관리 계정$/); const dev = () => all(h.tree, (e) => e.type === 'label' && plain(e).startsWith('바꿀 계정')).flatMap((l) => all(l, (e) => e.type === 'input'))[0];
    expect(dev().props.value).toBe(''); expect(h.text).toContain('비워 두면 장비마다 등록부에 저장된 계정을 바꿉니다. 적으면 모든 장비에서 그 계정을 바꿉니다.');
    name(h); typeOtp(h); world.reply[OPS] = { ok: true, id: 'op-1', targets: 5, candidates: 0 }; await press(h, MAKE); expect(world.sent[0].body.accounts.device).toBe('');
    h.act(() => dev().props.onChange({ target: { value: ' svcadmin ' } })); typeOtp(h); await press(h, MAKE); expect(world.sent[1].body.accounts.device).toBe('svcadmin');
    await press(h, /^ESXi 호스트 root$/); expect(h.text).toContain('비워 두면 root'); expect(h.text).not.toContain('검증에만 씁니다'); expect(h.text).toContain('이 후보로 로그인하지 않습니다'); expect(h.text).not.toContain('등록부에 저장된 계정');
  });
  it('F-25 후보 없이도 만들 수 있고, 그러면 무엇이 되는지 말한다', async () => {
    const { h } = await open(); name(h); typeOtp(h); expect(locked(h, MAKE)).toBe(false); expect(h.text).toContain('후보 없이 만들면 원장에 현재 값이 있는 서버만 들어갈 수 있습니다');
    cand(h, 0, 'Old#1'); expect(h.text).not.toContain('후보 없이 만들면');
  });
  it('F-28 후보의 앞뒤 공백 · 같은 값을 번호로만 알린다 — 값은 화면 글에 없고, 빈 칸을 빼지 않고 보내 서버가 말하는 번호가 화면 번호와 같다', async () => {
    const { h } = await open(); name(h); for (let i = 0; i < 3; i += 1) await press(h, /^후보 더하기$/);
    cand(h, 1, 'Zz-secret '); cand(h, 2, 'Qq-same'); cand(h, 3, 'Qq-same');
    expect(h.text).toContain('후보 2번의 앞뒤에 공백이 있습니다'); expect(h.text).toContain('후보 3번과 4번이 같습니다'); expect(h.text).not.toMatch(/Zz-secret|Qq-same/);
    typeOtp(h); world.reply[OPS] = { ok: true, id: 'op-1', targets: 5, candidates: 2 }; await press(h, MAKE); expect(world.sent[0].body.candidates).toEqual(['', 'Zz-secret ', 'Qq-same', 'Qq-same']);
  });
  it('다른 탭에서 내려온 채 넘어와도 무엇으로 좁혔는지가 보이는 자리로 옮긴다(400px 에서 머리띠 뒤에 가려졌다) — 처음 그릴 때 한 번만: 적는 동안 화면을 끌고 가지 않는다', async () => {
    const { h } = await open({ preset: { kind: 'os', folder: { vcenterId: 'vc-a', path: '/Prod' }, label: '' } }); const bar = () => all(h.tree, (e) => typeof e.ref === 'function')[0].ref; const first = bar();
    expect(broughtUp(h).length).toBe(1); expect(broughtUp(h)[0]).toContain('범위를 좁혔습니다'); name(h); typeOtp(h); expect(bar(), '그릴 때마다 달라지면 글자를 적을 때마다 끌고 간다').toBe(first);
  });
  it('만들기의 거절도 보이는 자리로 옮긴다 — 넘어온 범위가 없으면 배너가 없으니 옮길 것도 없다', async () => {
    const { h } = await open(); expect(broughtUp(h)).toEqual([]); name(h); typeOtp(h); world.reply[OPS] = httpErr(400, '작전 이름이 너무 깁니다'); await press(h, MAKE); expect(broughtUp(h)).toEqual(['작전 이름이 너무 깁니다']);
  });
  it('F-32 폴더 최상위로 만들면 배너가 ‘폴더 전체(최상위)’ 와 법인 이름을 말하고, 폴더를 모르는 VM 도 센다(서버가 회차에 넣는 것과 같게)', async () => {
    const top = await open({ preset: { kind: 'os', folder: { vcenterId: 'vc-a', path: '' }, label: '' } }); expect(top.h.text).toContain('서울의 폴더 전체(최상위)로'); expect(top.h.text).toContain('② 범위 — 3대');
    const sub = await open({ preset: { kind: 'os', folder: { vcenterId: 'vc-a', path: '/Prod' }, label: '' } }); expect(sub.h.text).toContain('/Prod'); expect(sub.h.text).toContain('② 범위 — 2대'); expect(sub.h.text).not.toContain('최상위');
  });
  it('F-36 좁은 칸은 전역 최소 너비(220px)를 푼다 · 2인 승인을 끄면 단계 문장이 끊기지 않는다', async () => {
    const { h } = await open(); const narrow = (x) => all(x.tree, (e) => e.type === 'input' && Number.isFinite(e.props.style?.width));
    expect(narrow(h).length).toBeGreaterThanOrEqual(5); for (const e of narrow(h)) expect(e.props.style.minWidth, e.props['aria-label'] || e.props.placeholder).toBe(0);
    expect(h.text).toContain('5% → 25% → 100% 순서이고, 마지막(전체) 단계는 다른 설정 소유자의 승인이 필요합니다.');
    const off = await open({}, { settings: { ...SET(), twoPerson: false } }); expect(off.h.text).toContain('5% → 25% → 100% 순서입니다.'); expect(off.h.text).not.toContain('순서이고');
  });
  it('B5 · C22 조합 방식의 위험과 고정 문구가 저장된다는 사실을 말한다', async () => {
    const { h } = await open(); expect(h.text).toContain('한 대의 값이 새면'); expect(h.text).toContain('전 서버의 값을 만들 수 있습니다'); expect(h.text).toContain('씨앗 파생이나 무작위');
    expect(h.text).toContain('고정 문구는 저장되고 화면에 보입니다');
  });
  it('규칙 미리보기의 ‘?’ 를 풀어 말한다 — 이름이 그 글자 수보다 짧은 서버는 값을 만들지 못한다 · 고정 문구에 넣은 물음표는 그 뜻이 아니다', async () => {
    const { h } = await open(); const n = (v) => put(h, (p) => p['aria-label'] === '글자 수', v); const SAY = '값을 만들지 못하는 조각입니다';
    expect(h.text).toContain('0142#●●●●-142'); expect(h.text).not.toContain(SAY);
    n('16'); expect(h.text).toContain('?#●●●●-142'); expect(h.text).toContain(SAY);
    n('4'); put(h, (p) => p['aria-label'] === '고정 문구', '?'); expect(h.text).toContain('0142?●●●●-142'); expect(h.text).not.toContain(SAY);
    n(''); expect(h.text, '글자 수가 비었으면 그 까닭은 만들기 단추 아래가 말한다').not.toContain(SAY); expect(h.text).toContain('서버 이름 조각의 글자 수는 1~16');
  });
  it('F-26 규칙의 글자 수 칸을 비우면 0 으로 바꾸지 않고 비어 있는 채로 두며, 고칠 때까지 만들지 않는다', async () => {
    const { h } = await open(); name(h); typeOtp(h); put(h, (p) => p['aria-label'] === '글자 수', ''); expect(input(h, (p) => p['aria-label'] === '글자 수').props.value).toBe('');
    expect(locked(h, MAKE)).toBe(true); expect(h.text).toContain('서버 이름 조각의 글자 수는 1~16'); put(h, (p) => p['aria-label'] === '글자 수', '4'); expect(locked(h, MAKE)).toBe(false);
  });
  it('목록에 넣지 못한 것을 ② 범위에서 한 줄로 알린다', async () => {
    const { h } = await open({}, { list: { gaps: { corps: [{ id: 'vc-z', name: 'Z 법인', why: 'unreachable' }], physical: { known: 10, missing: 2, sample: ['bm-1', 'bm-2'] }, edgeIdrac: null } } });
    expect(h.text).toContain('자료가 없는 법인 1곳(Z 법인: 닿지 못함)'); expect(h.text).toContain('물리 서버 10대 가운데 2대');
  });
  it('폴더로 좁힌 회차에는 그 법인에 해당하는 것만 알린다 — 다른 법인 · 물리 서버가 빠졌다는 말은 이 회차와 무관하다', async () => {
    const list = { gaps: { corps: [{ id: 'vc-z', name: 'Z 법인', why: 'unreachable' }, { id: 'vc-a', name: '서울', why: 'stale' }], physical: { known: 10, missing: 2, sample: [] }, edgeIdrac: null } }; const preset = { kind: 'os', folder: { vcenterId: 'vc-a', path: '/Prod' }, label: '' };
    const { h } = await open({ preset }, { list }); expect(h.text).toContain('지금 자료가 아닌 법인 1곳(서울)'); expect(h.text).not.toContain('Z 법인'); expect(h.text).not.toContain('물리 서버 10대'); expect(h.text).not.toContain('확인하지 못했습니다');
    const none = await open({ preset }, { list: { gaps: { corps: [list.gaps.corps[0]], physical: null, edgeIdrac: null } } }); expect(none.h.text).not.toContain('이 목록에 없는 것'); expect(none.h.text).not.toContain('확인하지 못했습니다');
  });

  /* 2차(E-3 · E-4 · E-11 · D-10) */
  const PICK = (h) => input(h, (p) => p.type === 'checkbox' && !p['aria-label']).props; const pickMode = (h, on) => h.act(() => PICK(h).onChange({ target: { checked: on } }));
  const row = (h, i) => all(h.tree, (e) => e.type === 'input' && e.props.type === 'checkbox' && String(e.props['aria-label'] || '').endsWith('선택'))[i].props;
  const banner = (h) => plain(all(h.tree, (e) => e.props.className === 'card')[0]);
  const PRE = { kind: 'os', keys: ['vm:vc-a:1', 'vm:vc-a:2'], label: '' };

  it('E-4 목록을 읽지 못해도 적은 값은 남고, 다시 읽으면 고른 서버까지 그대로다', async () => {
    listWith(rows); const good = world.get[TARGETS]; world.get[TARGETS] = new Error('HTTP 503'); const h = mount(PwNew, { status: STATUS(), preset: PRE, onClearPreset() {}, onCreated() {} }); await h.settle();
    name(h); cand(h, 0, 'Old#1'); world.get[TARGETS] = good; h.act(() => named(h.tree, 'ReadFail')[0].props.onRetry()); await h.settle();
    expect(input(h, (p) => String(p.placeholder || '').startsWith('예: 2026')).value ?? input(h, (p) => String(p.placeholder || '').startsWith('예: 2026')).props.value).toBe('12월 침해 대응'); expect(named(h.tree, 'SecretInput')[0].props.value).toBe('Old#1'); expect(h.text).toContain('② 범위 — 2대'); typeOtp(h); expect(locked(h, MAKE)).toBe(false);
  });
  it('E-4 목록을 읽지 못했거나 읽는 중이면 범위를 0대라고 하지 않고, 만들기가 잠긴 까닭도 그렇게 말한다', async () => {
    listWith(rows); world.get[TARGETS] = new Error('HTTP 503'); const h = mount(PwNew, { status: STATUS(), preset: PRE, onClearPreset() {}, onCreated() {} }); await h.settle(); name(h); typeOtp(h); expect(h.text).toContain('② 범위'); expect(h.text).not.toMatch(/0대/); expect(h.text).not.toContain('범위에 서버가 없습니다'); expect(h.text).toContain('대상 목록을 읽지 못했습니다'); expect(locked(h, MAKE)).toBe(true);
    world.get[TARGETS] = () => new Promise(() => {}); h.act(() => named(h.tree, 'ReadFail')[0].props.onRetry()); await h.settle(); expect(h.text).not.toMatch(/0대/); expect(h.text).toContain('대상 목록을 읽는 중입니다'); expect(locked(h, MAKE)).toBe(true);
    const none = await open(); none.h.act(() => named(none.h.tree, 'DeviceFacetBar')[0].props.onQuery('없는이름')); expect(none.h.text, '읽었는데 없으면 0대다').toContain('② 범위 — 0대'); expect(none.h.text).toContain('범위에 서버가 없습니다');
  });
  it('E-4 연결이 끊기거나 서버가 5xx 를 주어도 적은 값이 남는다 — 스스로 페이지를 새로 고치는 안내 카드를 부르지 않는다 · 권한 안내와 서버가 밝힌 사유는 원문 그대로', async () => {
    const at = async (e) => { listWith(rows); world.get[TARGETS] = e; const h = mount(PwNew, { status: STATUS(), preset: PRE, onClearPreset() {}, onCreated() {} }); await h.settle(); return named(h.tree, 'ReadFail')[0].props.message; };
    for (const e of [new TypeError('Failed to fetch'), new Error('signal timed out'), httpErr(502), httpErr(503, '처리가 밀려 있습니다'), httpErr(500, '처리하지 못했습니다(서버 로그 확인).')]) { const m = await at(e); expect(serviceDownKind(m), m).toBe(null); expect(m).toContain('대상 목록을 읽지 못했습니다'); expect(m).toContain('적어 둔 값은 그대로 있습니다'); if (e.serverReason) expect(m).toContain(e.serverReason); }
    expect(await at(httpErr(502))).toContain('HTTP 502'); expect(await at(new TypeError('Failed to fetch'))).toContain('연결하지 못했습니다'); expect(await at(new Error('signal timed out'))).toContain('제한 시간');
    expect(await at(httpErr(403, '설정 소유자만 쓸 수 있습니다'))).toBe('설정 소유자만 쓸 수 있습니다'); expect(await at(httpErr(503, '서버 등록부를 읽지 못했습니다', 'registryUnreadable'))).toBe('서버 등록부를 읽지 못했습니다');
  });
  it('E-3 켜진 종류를 다시 눌러도 고른 서버가 사라지지 않는다', async () => {
    const { h } = await open({ preset: PRE }); await press(h, /^서버 OS 계정/); expect(h.text).toContain('② 범위 — 2대'); expect(world.gets.filter((x) => x.path === TARGETS).length).toBe(1);
  });
  it('E-11 가져온 서버의 배너가 지금 범위와 맞다 — 직접 고르기를 끄면 좁혀져 있지 않다고 하고, 고르기를 바꾸면 지금 수를 말한다', async () => {
    const { h } = await open({ preset: PRE }); expect(banner(h)).toContain('다른 화면에서 고른 서버 2대를 가져왔습니다'); expect(banner(h)).not.toMatch(/지금/);
    pickMode(h, false); expect(h.text).toContain('② 범위 — 5대'); expect(banner(h)).toContain('좁혀져 있지 않습니다'); pickMode(h, true); expect(banner(h)).not.toContain('좁혀져 있지 않습니다');
    h.act(() => row(h, 0).onChange()); expect(h.text).toContain('② 범위 — 1대'); expect(banner(h)).toContain('지금은 1대'); h.act(() => row(h, 2).onChange()); expect(banner(h), '수가 같아도 다른 서버다').toContain('고르기를 바꿔'); h.act(() => row(h, 0).onChange()); expect(banner(h), '가져온 것에 더 골라도').toContain('지금은 3대'); h.act(() => row(h, 2).onChange()); expect(banner(h)).not.toMatch(/지금/);
  });
  it('E-11 앞 50대만 보일 때 — 직접 고르기에서는 고른 서버만 들어간다고 한다', async () => {
    const many = Array.from({ length: 60 }, (_, i) => vm(i + 1)); listWith(many); const h = mount(PwNew, { status: STATUS(), preset: PRE, onClearPreset() {}, onCreated() {} }); await h.settle();
    expect(h.text).toContain('60대 가운데 앞 50대만 보입니다'); expect(h.text).not.toContain('전부 들어갑니다'); expect(h.text).toContain('범위에는 고른 2대만 들어갑니다'); pickMode(h, false); expect(h.text).toContain('범위에는 전부 들어갑니다');
  });
  it('고른 서버 가운데 지금 목록에 없는 것은 회차에 들어가지 않는다는 사실을 말한다(고른 수와 범위의 수가 다르다)', async () => {
    const { h } = await open({ preset: { ...PRE, keys: ['vm:vc-a:1', 'vm:vc-a:2', 'vm:vc-a:gone'] } }); expect(h.text).toContain('② 범위 — 2대'); expect(h.text).toContain('고른 3대 가운데 1대는'); pickMode(h, false); h.act(() => named(h.tree, 'DeviceFacetBar')[0].props.onQuery('srv-1')); expect(h.text).toContain('② 범위 — 1대'); expect(h.text, '고른 서버로 좁힌 상태가 아니면 고른 수를 말하지 않는다').not.toMatch(/고른 \d대 가운데/);
    const ok = await open({ preset: PRE }); expect(ok.h.text).not.toContain('고른 2대 가운데'); listWith(rows); world.get[TARGETS] = new Error('HTTP 503'); const bad = mount(PwNew, { status: STATUS(), preset: PRE, onClearPreset() {}, onCreated() {} }); await bad.settle(); expect(bad.text, '읽지 못했을 때 없는 서버라고 하지 않는다').not.toContain('고른 2대 가운데');
  });
  it('D-10 폴더로 좁히면 위치를 모르는 VM 이 몇 대 빠지는지 만들기 전에 말한다 — 폴더 전체(최상위)에는 들어가므로 말하지 않는다', async () => {
    const at = async (path) => { const { h } = await open({ preset: { kind: 'os', folder: { vcenterId: 'vc-a', path }, label: '' } }); return banner(h); };
    expect(await at('/Prod')).toContain('폴더 위치를 모르는 VM 1대는'); expect(await at('')).not.toContain('1대'); listWith(rows.filter((r) => r.folderPath != null)); const h = mount(PwNew, { status: STATUS(), preset: { kind: 'os', folder: { vcenterId: 'vc-a', path: '/Prod' }, label: '' }, onClearPreset() {}, onCreated() {} }); await h.settle(); expect(banner(h)).not.toContain('모르는 VM');
  });
  it('D-10 만든 뒤의 알림에도 넣지 못한 수가 남는다', async () => {
    const { h, made } = await open({ preset: { kind: 'os', folder: { vcenterId: 'vc-a', path: '/Prod' }, label: '' } }); name(h); cand(h, 0, 'Old#1'); typeOtp(h); world.reply[OPS] = { ok: true, id: 'op-9', targets: 2, usable: 2, excluded: {}, candidates: 1, folderUnknown: 1 }; await press(h, MAKE); expect(made[0][1].text).toContain('폴더 위치를 모르는 VM 1대는 넣지 못했습니다');
  });
  it('E-20 잠긴 ‘+ 조각’ 단추도 까닭을 말한다 — 비밀 문구는 하나 · 조각은 여덟까지(기본 규칙에서 처음부터 잠겨 있다)', async () => {
    const { h } = await open(); const add = (k) => btn(h, new RegExp(`^\\+ ${TOKEN_LABEL[k]}$`));
    expect([add('secret').props.disabled, add('secret').props.title]).toEqual([true, '회차 비밀 문구 조각은 하나만 둡니다']); expect([add('fixed').props.disabled, add('fixed').props.title]).toEqual([false, undefined]);
    for (let i = 0; i < 20 && !add('fixed').props.disabled; i += 1) await press(h, new RegExp(`^\\+ ${TOKEN_LABEL.fixed}$`));
    expect(btns(h, /^빼기$/).length).toBe(8); for (const k of ['host', 'ip', 'fixed', 'secret']) expect([add(k).props.disabled, add(k).props.title], k).toEqual([true, '조각은 8개까지 둘 수 있습니다']);
  });
  it('E-20 가져온 범위 때문에 잠긴 종류 단추는 그 까닭을 말한다', async () => {
    const { h } = await open({ preset: PRE }); expect(locked(h, /^ESXi 호스트 root$/)).toBe(true); expect(btn(h, /^ESXi 호스트 root$/).props.title).toContain('범위 한정 풀기'); expect(btn(h, /^서버 OS 계정/).props.title).toBeFalsy(); const free = await open(); expect(btn(free.h, /^ESXi 호스트 root$/).props.title).toBeFalsy();
  });
});

/* ══ 설정 탭 ══ */

describe('설정 탭', () => {
  const PUT = '/admin/pwrotate/settings';
  const open = async (o = {}) => { world.get[TARGETS] = { ok: true, rows: [], vcenters: VCS }; const h = mount(PwSettings, { status: STATUS(o) }); await h.settle(); return h; };
  const num = (h, label) => named(h.tree, 'N').find((e) => e.props.label === label).props;
  const chk = (h, label) => named(h.tree, 'C').find((e) => plain(e.props.label) === label).props;
  const drift = (h) => (h.text.match(/다른 사람이 그 사이 [^.]*\./) || [''])[0];
  const WAVES = (h) => all(h.tree, (e) => e.type === 'input' && e.props.placeholder === '5, 25, 100')[0].props;
  const pend = (o = {}) => ({ digest: 'd1', requestedBy: 'op2', requestedAt: 1, expiresAt: 2, weak: [{ code: 'tries-up', text: '시도 상한을 올립니다' }], changes: [], ...o });

  it('시도 상한의 안내 — 다시 넣지 않는 것은 맞은 적 없는 후보뿐이고, root 는 직접 로그인과 su 를 더해 센다', async () => {
    const h = await open(); expect(h.text).toContain('한 번도 맞은 적 없는 후보는 거부되면 그 서버 · 계정에 다시 넣지 않고(맞았던 값은 세는 시간 창이 지난 뒤의 점검에 다시 넣습니다)'); expect(h.text).toContain('root 는 직접 로그인 시도와 su 시도를 더해 셉니다'); expect(h.text).not.toMatch(/한 번 거부된 값은|두 배까지|따로 셉니다/);
  });
  it('저장 · 승인 · 취소의 결과 한 줄은 보이는 자리로 옮긴다 — 승인 · 취소 단추는 결과 줄보다 위의 상자에 있다', async () => {
    const h = await open({ authEnabled: false, settingsPending: pend() }); expect(broughtUp(h)).toEqual([]); await press(h, /^설정 저장$/); expect(broughtUp(h).length).toBe(1); expect(broughtUp(h)[0]).toContain('바꾼 칸이 없습니다');
    world.reply[`${PUT}/approve`] = httpErr(409, '요청이 바뀌었습니다'); await press(h, /^승인/); expect(broughtUp(h)).toEqual(['요청이 바뀌었습니다']);
  });
  /* 설정 파일이 손상된 뒤 — 서버는 기본값을 주며 ‘설정 탭에서 값을 확인하고 저장하면 풀립니다’ 라고 한다(status.settingsError.kind = 'corrupt') */
  const LOST = { settingsError: { kind: 'corrupt', reason: '설정 파일이 손상돼 읽지 못했습니다 — 설정 탭에서 값을 확인하고 저장하면 풀립니다' }, authEnabled: false }; const SAVE = /^설정 저장$/;
  it('손상된 설정 — 바꾼 칸이 없어도 화면에 보이는 값 전부를 보낸다(재현: ‘바꾼 칸이 없습니다’ 로 끝나 안내대로 해도 잠금이 풀리지 않았다) · 한 칸만 바꿔도 나머지는 화면의 값이다 · 글자 칸은 읽은 뜻으로', async () => {
    const h = await open(LOST); world.reply[PUT] = { ok: true, applied: true, settings: SET() }; await press(h, SAVE); expect(world.sent.map((x) => x.body)).toEqual([{ otp: '', settings: SET() }]); expect(said(h).color).toBe('green');
    h.act(() => num(h, '묶음 크기').onChange(3)); h.act(() => WAVES(h).onChange({ target: { value: '10, 100' } })); await press(h, SAVE); expect(world.sent[1].body.settings).toEqual({ ...SET(), batchSize: 3, waves: [10, 100] });
  });
  it('손상된 설정 — 무엇이 보이고 무엇을 보내는지 한 줄로 말한다 · 서버의 기본값을 다른 사람이 바꾼 값이라고 하지 않는다 · ‘바꾼 칸만 저장합니다’ 도 그때는 없다', async () => {
    const h = await open(LOST); expect(h.text).toContain('저장돼 있던 값이 아니라 기본값입니다'); expect(h.text).toContain('화면에 보이는 값 전부를 보냅니다'); expect(h.text).not.toContain('바꾼 칸만 저장합니다'); expect(h.text).toContain('범위를 벗어난 값이나 빈 칸이 있으면 저장하지 않고');
    const seen = { ...SET(), batchSize: 3, perAccountTries: 1 }; const b = await open({ settings: seen, authEnabled: false }); expect(b.text).toContain('바꾼 칸만 저장합니다'); expect(b.text).not.toContain('보이는 값 전부'); b.props({ status: STATUS(LOST) });
    expect(drift(b)).toBe(''); expect(b.text).toContain('손상되기 전에 읽은 값이 남아 있습니다(다른 탭으로 옮기면 사라집니다)'); expect(b.text).not.toContain('아니라 기본값입니다'); expect(num(b, '묶음 크기').value).toBe(3); world.sent.length = 0; world.reply[PUT] = { ok: true, applied: true, settings: seen }; await press(b, SAVE); expect(world.sent[0].body.settings, '손상되기 전의 값이 되살아난다').toEqual(seen);
    b.props({ status: STATUS({ settings: seen, authEnabled: false }) }); expect(b.text).toContain('바꾼 칸만 저장합니다'); expect(drift(b)).toBe(''); await press(b, SAVE); expect(world.sent.length, '풀린 뒤에는 다시 바꾼 칸만 보낸다').toBe(1); expect(said(b).text).toContain('바꾼 칸이 없습니다');
  });
  it('손상된 설정 — 승인을 기다리게 되어도 화면의 값을 기본값으로 바꾸지 않는다(다시 누르면 기본값의 요청으로 덮어쓴다) · 취소할 것이 없었을 때도 같다', async () => {
    const seen = { ...SET(), batchSize: 3 }; const h = await open({ settings: seen, authEnabled: false }); h.props({ status: STATUS(LOST) }); const lost = pend({ requestedBy: 'op1', weak: [{ code: 'base-lost', text: '저장돼 있던 설정이 손상돼 무엇이 약해지는지 견줄 수 없습니다 — 모든 칸을 확인하세요' }] });
    world.reply[PUT] = { ok: true, applied: false, needApproval: true, settings: SET(), pending: lost }; await press(h, SAVE); expect(said(h).text).toContain('승인을 기다립니다'); expect(num(h, '묶음 크기').value).toBe(3); expect(h.text).toContain('기본값과 다른 칸이 없는 요청입니다 — 승인하면 모든 칸이 기본값으로 적용됩니다'); expect(h.text).not.toContain('여기에 적히지 않은 칸은');
    const listed = await open({ ...LOST, settingsPending: { ...lost, changes: [{ key: 'batchSize', before: '10', after: '3' }] } }); expect(listed.text).toContain('왼쪽 값은 저장돼 있던 값이 아니라 기본값입니다 — 여기에 적히지 않은 칸은 기본값으로 적용됩니다'); expect(listed.text).not.toContain('다른 칸이 없는 요청');
    await press(h, SAVE); expect(world.sent.map((x) => x.body.settings)).toEqual([seen, seen]); world.reply[`${PUT}/approval-cancel`] = { ok: true, cancelled: false }; await press(h, /^요청 취소$/); h.props({ status: STATUS(LOST) }); expect(num(h, '묶음 크기').value, '손상된 동안의 기본값은 받아들이지 않는다').toBe(3);
    h.props({ status: STATUS({ settings: { ...seen, perAccountTries: 1 }, authEnabled: false }) }); expect(num(h, '계정당 시도').value, '다시 읽히면 그때 받아들인다').toBe(1); const plainPend = await open({ settingsPending: pend() }); expect(plainPend.text).not.toContain('기본값으로 적용됩니다');
  });
  it('읽기 오류(권한 · 디스크)는 저장을 잠근 채로 둔다 — 원본이 그대로 있어 덮어쓰면 안 된다', async () => {
    const h = await open({ settingsError: { kind: 'read-error', reason: '설정 파일을 읽지 못했습니다(EACCES)' }, authEnabled: false }); expect(locked(h, SAVE)).toBe(true); expect(btn(h, SAVE).props.title).toContain('읽지 못한 상태'); expect(h.text).not.toContain('보이는 값 전부'); expect(locked(await open(LOST), SAVE)).toBe(false);
  });
  /* 내가 낸 승인 요청의 끝 — 요청한 화면을 열어 둔 채 다른 소유자가 승인 · 취소한다 */
  const ASK = { ...SET(), twoPerson: false }; const asked = (o = {}) => pend({ digest: 'mine', requestedBy: 'op1', settings: ASK, ...o }); const NOAUTH = { authEnabled: false };
  const ask = async () => { const h = await open(NOAUTH); h.act(() => chk(h, '전체 단계는 2인 승인').onChange(false)); world.reply[PUT] = { ok: true, applied: false, needApproval: true, settings: SET(), pending: asked() }; await press(h, SAVE); return h; };
  it('내가 낸 요청이 승인되면 ‘승인을 기다립니다(위 요청)’ 를 남겨 두지 않고, 요청한 값을 ‘다른 사람이 바꿨다’ 고도 하지 않는다(재현) — 화면은 지금 설정이 되고 적어 둔 칸은 남는다', async () => {
    const h = await ask(); h.props({ status: STATUS(NOAUTH) }); expect(said(h).text, '요청이 상태에 아직 보이지 않을 때 — 없어진 것이 아니다').toContain('승인을 기다립니다(위 요청)'); expect(h.text).toContain('승인을 기다리는 설정 변경');
    h.props({ status: STATUS({ ...NOAUTH, settingsPending: asked() }) }); expect(said(h).text).toContain('승인을 기다립니다(위 요청)'); h.act(() => num(h, '묶음 크기').onChange(3));
    h.props({ status: STATUS({ ...NOAUTH, settings: { ...ASK, concurrency: 2 } }) }); expect(h.text).not.toContain('승인을 기다리는 설정 변경'); expect(h.text).not.toContain('승인을 기다립니다(위 요청)');
    expect(said(h)).toEqual({ text: '기다리던 요청이 적용됐습니다 — 요청한 값이 지금 설정에 들어 있습니다. 적어 두고 저장하지 않은 칸(묶음 크기)은 그대로 두었습니다 — 아직 저장되지 않았습니다.', color: 'green' });
    expect(chk(h, '전체 단계는 2인 승인').checked).toBe(false); expect(num(h, '동시 실행').value).toBe(2); expect(num(h, '묶음 크기').value).toBe(3); expect(drift(h)).toBe('');
    h.props({ status: STATUS({ ...NOAUTH, settings: { ...ASK, concurrency: 4 } }) }); expect(drift(h), '그 뒤의 변화는 예전처럼 알린다').toContain('동시 실행'); expect(said(h).text, '한 번만 말한다').toContain('기다리던 요청이 적용됐습니다');
  });
  it('내가 낸 요청이 적용되지 않은 채 없어지면(취소 · 만료 · 무효) 적용됐다고 하지 않는다 — 지금 설정이 요청한 값과 다르다는 사실만 말한다', async () => {
    for (const settings of [SET(), { ...SET(), batchSize: 3 }]) {
      const h = await ask(); h.props({ status: STATUS({ ...NOAUTH, settingsPending: asked() }) }); h.props({ status: STATUS({ ...NOAUTH, settings }) });
      expect(said(h).text).toContain('기다리던 요청이 이제 없고, 지금 설정은 요청한 값과 다릅니다'); expect(said(h).text).not.toContain('적용됐습니다'); expect(said(h).color).toBe('var(--amber)'); expect(num(h, '묶음 크기').value).toBe(settings.batchSize); expect(chk(h, '전체 단계는 2인 승인').checked).toBe(true); expect(drift(h)).toBe('');
    }
    const other = await ask(); other.props({ status: STATUS({ ...NOAUTH, settingsPending: asked() }) }); other.props({ status: STATUS({ ...NOAUTH, settingsPending: pend({ digest: 'd9' }) }) }); expect(said(other).text, '다른 사람의 요청으로 바뀌었다').toContain('기다리던 요청이 이제 없고'); expect(other.text).toContain('승인을 기다리는 설정 변경');
  });
  it('내가 취소했거나 내 저장이 요청을 무효로 했으면 그 결과 글이 그대로 남는다(없어졌다는 말로 덮지 않는다)', async () => {
    const h = await ask(); h.props({ status: STATUS({ ...NOAUTH, settingsPending: asked() }) }); world.reply[`${PUT}/approval-cancel`] = { ok: true, cancelled: true }; await press(h, /^요청 취소$/); h.props({ status: STATUS(NOAUTH) }); expect(said(h).text).toBe('요청을 취소했습니다.');
    const g = await ask(); g.props({ status: STATUS({ ...NOAUTH, settingsPending: asked() }) }); g.act(() => num(g, '묶음 크기').onChange(3)); const saved = { ...SET(), batchSize: 3 }; world.reply[PUT] = { ok: true, applied: true, settings: saved, droppedPending: { requestedBy: 'op1', requestedAt: 1 } }; await press(g, SAVE); g.props({ status: STATUS({ ...NOAUTH, settings: saved }) });
    expect(said(g).text).toContain('저장했습니다'); expect(said(g).text).toContain('무효가 됐습니다'); expect(said(g).text).not.toContain('기다리던 요청');
    const f = await ask(); f.props({ status: STATUS({ ...NOAUTH, settingsPending: asked() }) }); world.reply[`${PUT}/approval-cancel`] = httpErr(403, 'OTP 가 맞지 않습니다'); await press(f, /^요청 취소$/); expect(said(f).text).toBe('OTP 가 맞지 않습니다'); f.props({ status: STATUS({ ...NOAUTH, settings: ASK }) }); expect(said(f).text, '취소하지 못했으면 요청은 살아 있었다').toContain('기다리던 요청이 적용됐습니다');
    const d = await ask(); d.props({ status: STATUS({ ...NOAUTH, settingsPending: asked() }) }); let fail; world.reply[`${PUT}/approval-cancel`] = () => new Promise((_, no) => { fail = no; }); d.act(() => btn(d, /^요청 취소$/).props.onClick()); await d.settle(); d.props({ status: STATUS({ ...NOAUTH, settings: ASK }) }); fail(httpErr(403, 'OTP 가 맞지 않습니다')); await d.settle();
    expect(said(d).text, '누른 동작의 답을 기다리는 사이에 승인됐다 — 실패의 글이 그 사실을 덮지 않는다').toContain('기다리던 요청이 적용됐습니다'); expect(chk(d, '전체 단계는 2인 승인').checked).toBe(false);
  });
  /* 같은 사람의 요청은 서버가 하나로 합친다(3차 YE-4 — 예전에는 뒤의 요청이 앞의 것을 말없이 덮었다). merged = 앞 요청에서 온 칸 이름 · 합친 요청은 표지(digest)가 새것이다 */
  const BOTH = { ...ASK, perAccountTries: 3 }; const both = (o = {}) => pend({ digest: 'both', requestedBy: 'op1', settings: BOTH, ...o });
  it('YE-4 앞서 낸 요청과 합쳐졌으면 어느 칸이 거기서 왔는지와 승인자가 다시 봐야 한다는 것을 말한다 — 모르는 칸 이름은 그대로 · 많으면 줄인다 · 그 칸이 없으면 지금 그대로다', async () => {
    const say = async (merged, applied = false) => { const h = await ask(); h.act(() => num(h, '계정당 시도').onChange(3)); world.reply[PUT] = { ok: true, applied, settings: applied ? BOTH : SET(), ...(applied ? {} : { needApproval: true, pending: both() }), ...(merged === undefined ? {} : { merged }) }; await press(h, SAVE); return said(h); }; const HEAD = '보호를 약하게 하는 변경이라 저장하지 않았습니다 — 다른 설정 소유자의 승인을 기다립니다(위 요청).';
    expect(await say(['twoPerson'])).toEqual({ text: `${HEAD} 앞서 낸 요청(전체 단계 2인 승인)과 한 요청으로 합쳤습니다 — 승인할 사람이 다시 확인해야 합니다.`, color: 'var(--amber)' });
    expect((await say(['breaker.failPct', 'window.tzByCorp.vc-a', 'window.tzByCorp.vc-z', '새 칸'])).text).toContain('앞서 낸 요청(차단기 · 실패율(%) · 법인 시간대 · 서울 · 법인 시간대 · vc-z · 새 칸)과');
    expect((await say(['waves', 'batchSize', 'concurrency', 'winMode', 'revert', 'credSync', 'winrmPort', 'linuxLogin'])).text).toContain('포탈 저장 계정 갱신 외 2칸)과');
    for (const none of [undefined, [], null, 'twoPerson', [null, 3, '']]) expect((await say(none)).text, String(none)).toBe(HEAD); expect((await say(['twoPerson'], true)).text, '적용된 저장에는 붙이지 않는다').not.toContain('합쳤습니다');
  });
  it('Z-D9 합치지 못하고 새 요청이 앞의 것을 대신했으면 그 사실과 할 일을 말한다 — 적용된 저장의 ‘무효’ 문구와 섞지 않는다', async () => {
    const dropped = { droppedPending: { requestedBy: 'op1', requestedAt: 1 } }; const h = await ask(); h.act(() => num(h, '계정당 시도').onChange(3)); world.reply[PUT] = { ok: true, applied: false, needApproval: true, settings: SET(), pending: both(), ...dropped }; await press(h, SAVE);
    expect(said(h)).toEqual({ text: `보호를 약하게 하는 변경이라 저장하지 않았습니다 — 다른 설정 소유자의 승인을 기다립니다(위 요청). ${REPLACED_NOTE}`, color: 'var(--amber)' });
    expect(REPLACED_NOTE).toContain('이 요청이 대신합니다'); expect(REPLACED_NOTE).not.toMatch(/[`*]/); h.props({ status: STATUS({ ...NOAUTH, settings: BOTH, settingsPending: null }) }); expect(said(h).text, '아직 보인 적 없는 요청 — 없어진 것이 아니다').toContain('승인을 기다립니다(위 요청)');
    const g = await ask(); g.act(() => num(g, '묶음 크기').onChange(3)); world.reply[PUT] = { ok: true, applied: true, settings: { ...SET(), batchSize: 3 }, ...dropped }; await press(g, SAVE); expect(said(g).text).toContain('대기 중이던 op1 의 승인 요청은 무효가 됐습니다'); expect(said(g).text).not.toContain(REPLACED_NOTE);
  });
  it('YE-4 합쳐진 요청도 끝까지 따라간다 — 승인되면 두 요청의 칸이 모두 적용됐을 때만 적용됐다고 한다', async () => {
    const start = async () => { const h = await ask(); h.props({ status: STATUS({ ...NOAUTH, settingsPending: asked() }) }); h.act(() => num(h, '계정당 시도').onChange(3)); world.reply[PUT] = { ok: true, applied: false, needApproval: true, settings: SET(), pending: both(), merged: ['twoPerson'] }; await press(h, SAVE); return h; };
    const h = await start(); h.props({ status: STATUS({ ...NOAUTH, settingsPending: asked() }) }); expect(said(h).text, '합치기 전에 떠난 상태가 늦게 왔다').toContain('한 요청으로 합쳤습니다'); h.props({ status: STATUS({ ...NOAUTH, settingsPending: both() }) }); expect(said(h).text).toContain('한 요청으로 합쳤습니다'); h.props({ status: STATUS({ ...NOAUTH, settings: BOTH }) }); expect(said(h).text).toContain('기다리던 요청이 적용됐습니다'); expect(drift(h)).toBe('');
    const g = await start(); g.props({ status: STATUS({ ...NOAUTH, settingsPending: both() }) }); g.props({ status: STATUS({ ...NOAUTH, settings: ASK }) }); expect(said(g).text, '하나만 들어 있다').toContain('기다리던 요청이 이제 없고');
  });
  it('YE-4 같은 사람의 다른 창이 낸 요청과 합쳐져 표지만 바뀌었으면 ‘이제 없다’ 고 하지 않는다 — 요청한 값이 거기 그대로 있으면 아직 기다리는 중이다', async () => {
    const wait = '승인을 기다립니다(위 요청)'; const bare = await ask(); for (let i = 0; i < 2; i += 1) { bare.props({ status: STATUS({ ...NOAUTH, settingsPending: asked({ settings: undefined }) }) }); expect(said(bare).text, '설정이 실려 오지 않아도 표지가 같으면 그 요청이다').toContain(wait); } bare.props({ status: STATUS({ ...NOAUTH, settings: ASK }) }); expect(said(bare).text).toContain('기다리던 요청이 적용됐습니다');
    const h = await ask(); h.props({ status: STATUS({ ...NOAUTH, me: 'op1', settingsPending: asked() }) }); h.props({ status: STATUS({ ...NOAUTH, me: 'op1', settingsPending: both() }) }); expect(said(h).text).toContain(wait); expect(h.text).toContain('승인을 기다리는 설정 변경');
    h.props({ status: STATUS({ ...NOAUTH, me: 'op1', settings: BOTH }) }); expect(said(h).text).toContain('기다리던 요청이 적용됐습니다'); expect(drift(h), '내가 다른 창에서 낸 칸까지 받아들인다').toBe('');
    const early = await ask(); early.props({ status: STATUS({ ...NOAUTH, settingsPending: both() }) }); expect(said(early).text, '합쳐진 것이 먼저 보여도 내 요청이다').toContain(wait); early.props({ status: STATUS({ ...NOAUTH, settings: BOTH }) }); expect(said(early).text).toContain('기다리던 요청이 적용됐습니다');
    for (const [name, next] of [['내 값이 빠졌다', both({ settings: { ...SET(), perAccountTries: 3 } })], ['다른 사람의 요청이다', both({ requestedBy: 'op2' })], ['설정이 실려 오지 않았다', both({ settings: undefined })]]) { const g = await ask(); g.props({ status: STATUS({ ...NOAUTH, settingsPending: asked() }) }); g.props({ status: STATUS({ ...NOAUTH, settingsPending: next }) }); expect(said(g).text, name).toContain('기다리던 요청이 이제 없고'); }
  });
  it('YE-4 법인별 시간대는 내가 바꾼 법인만 본다 — 다른 창이 낸 다른 법인의 줄이 합쳐져도 기다리는 중이고 승인되면 적용된 것이다(재현 — 지도를 한 칸으로 견줬다) · 내 줄이 빠졌거나 다른 값이면 아니다 · 지운 줄도 같다', async () => {
    const at = (tzByCorp) => ({ ...SET(), window: { ...SET().window, tzByCorp } }); const req = (digest, m) => pend({ digest, requestedBy: 'op1', settings: at(m) }); const A = { 'vc-a': 'Asia/Tokyo' }; const B = { 'vc-b': 'Europe/London' };
    const start = async (mine, now = {}) => { const h = await open({ ...NOAUTH, settings: at(now) }); h.act(() => named(h.tree, 'TzByCorp')[0].props.onChange(mine)); world.reply[PUT] = { ok: true, applied: false, needApproval: true, settings: at(now), pending: req('mine', mine) }; await press(h, SAVE); h.props({ status: STATUS({ ...NOAUTH, settings: at(now), settingsPending: req('mine', mine) }) }); return h; };
    const after = async (mine, now, joined, applied) => { const h = await start(mine, now); h.props({ status: STATUS({ ...NOAUTH, settings: at(now), settingsPending: req('both', joined) }) }); const wait = said(h).text; h.props({ status: STATUS({ ...NOAUTH, settings: at(applied) }) }); const ok = /적용됐습니다/.test(said(h).text); if (ok) expect(drift(h), '내가 요청한 값을 남이 바꿨다고 하지 않는다').toBe(''); return [/승인을 기다립니다\(위 요청\)/.test(wait), ok]; };
    expect(await after(A, {}, { ...A, ...B }, { ...A, ...B }), '다른 법인의 줄이 합쳐졌다').toEqual([true, true]); expect(await after(B, { ...A, ...B }, {}, {}), '서로 다른 줄을 지웠다').toEqual([true, true]);
    expect(await after(A, {}, B, B), '내 줄이 빠졌다').toEqual([false, false]); expect(await after(A, {}, { 'vc-a': 'Asia/Seoul', ...B }, A), '내 법인에 다른 값').toEqual([false, false]); expect(await after(B, { ...A, ...B }, { ...A, ...B }, B), '지운 줄이 되살아났다').toEqual([false, false]);
  });
  it('YE-4 승인할 사람이 보던 요청이 합쳐져 달라지면 그 상자가 다시 보라고 한다 — 처음 본 요청 · 새로 올라온 요청 · 요청한 사람에게는 말하지 않는다', async () => {
    const T = '이 화면을 연 뒤 요청이 달라졌습니다'; const by1 = (digest) => pend({ digest, requestedBy: 'op1' }); const to = (h, p, me = 'op2') => h.props({ status: STATUS({ ...NOAUTH, me, settingsPending: p }) }); const h = await open({ ...NOAUTH, me: 'op2', settingsPending: by1('one') }); expect(h.text).toContain('승인을 기다리는 설정 변경'); expect(h.text, '처음 본 요청').not.toContain(T);
    to(h, by1('one')); expect(h.text, '같은 요청을 다시 읽었다').not.toContain(T); to(h, by1('two')); expect(h.text).toContain(T); to(h, by1('two')); expect(h.text, '다시 읽어도 남는다').toContain(T); to(h, null); expect(h.text).not.toContain(T); to(h, by1('three')); expect(h.text, '없다가 새로 올라왔다').not.toContain(T);
    const mine = await open({ ...NOAUTH, me: 'op1', settingsPending: by1('one') }); to(mine, by1('two'), 'op1'); expect(mine.text).toContain('승인을 기다리는 설정 변경'); expect(mine.text).not.toContain(T);
  });
  it('대기 요청에 설정이 실려 오지 않으면 끝났는지 · 적용됐는지를 지어내지 않는다', async () => {
    const h = await open(NOAUTH); h.act(() => chk(h, '전체 단계는 2인 승인').onChange(false)); const bare = pend({ requestedBy: 'op1' }); world.reply[PUT] = { ok: true, applied: false, needApproval: true, settings: SET(), pending: bare }; await press(h, SAVE); h.props({ status: STATUS({ ...NOAUTH, settingsPending: bare }) }); h.props({ status: STATUS({ ...NOAUTH, settings: ASK }) }); expect(said(h).text).not.toContain('기다리던 요청');
  });
  it('손상된 설정을 되살리는 요청 — 승인되면 적용됐다고 하고 화면은 그 값이다 · 아직 손상된 채 요청만 없어졌으면 손상되기 전의 값을 기본값으로 바꾸지 않는다', async () => {
    const seen = { ...SET(), batchSize: 3 }; const lostPend = asked({ settings: seen, weak: [{ code: 'base-lost', text: '손상' }] });
    const start = async () => { const h = await open({ settings: seen, ...NOAUTH }); h.props({ status: STATUS(LOST) }); world.reply[PUT] = { ok: true, applied: false, needApproval: true, settings: SET(), pending: lostPend }; await press(h, SAVE); h.props({ status: STATUS({ ...LOST, settingsPending: lostPend }) }); return h; };
    const h = await start(); h.props({ status: STATUS({ ...NOAUTH, settings: seen }) }); expect(said(h)).toEqual({ text: '기다리던 요청이 적용됐습니다 — 요청한 값이 지금 설정에 들어 있습니다.', color: 'green' }); expect(num(h, '묶음 크기').value).toBe(3); expect(drift(h)).toBe('');
    const g = await start(); g.props({ status: STATUS(LOST) }); expect(said(g).text).toContain('기다리던 요청이 이제 없고, 설정은 아직 손상된 채입니다'); expect(said(g).text).not.toContain('적용됐습니다'); expect(num(g, '묶음 크기').value).toBe(3); await press(g, SAVE); expect(world.sent.at(-1).body.settings).toEqual(seen);
    const same = await open(LOST); const none = asked({ settings: SET(), weak: [{ code: 'base-lost', text: '손상' }] }); world.reply[PUT] = { ok: true, applied: false, needApproval: true, settings: SET(), pending: none }; await press(same, SAVE); same.props({ status: STATUS({ ...LOST, settingsPending: none }) }); same.props({ status: STATUS(LOST) }); expect(said(same).text, '기본값 그대로의 요청이 없어졌고 아직 손상된 채다 — 값이 같아 보여도 적용된 것이 아니다').not.toContain('적용됐습니다');
  });
  it('F-6 화면을 연 사이 다른 사람이 저장한 칸은 보내지 않는다(되돌리지 않는다) · 그 사실을 한 줄로 말한다', async () => {
    const h = await open(); expect(drift(h)).toBe('');
    h.act(() => num(h, '계정당 시도').onChange(1)); h.props({ status: STATUS({ settings: { ...SET(), perTargetTries: 1, window: { ...SET().window, enabled: true } } }) });
    expect(drift(h)).toBe('다른 사람이 그 사이 2칸을 바꿨습니다(서버당 시도 상한 · 허용 시간 창 사용).');
    typeOtp(h); world.reply[PUT] = { ok: true, applied: true, settings: { ...SET(), perAccountTries: 1, perTargetTries: 1, window: { ...SET().window, enabled: true } } }; await press(h, /^설정 저장$/);
    expect(world.sent).toEqual([{ method: 'PUT', path: PUT, body: { otp: '123456', settings: { perAccountTries: 1 } } }]);
    expect(num(h, '서버당 시도').value).toBe(1); expect(chk(h, '정한 시간에만 변경을 보낸다').checked).toBe(true);
  });
  it('F-6 바꾼 칸이 없으면 보내지 않는다 — OTP 를 쓰지 않는다', async () => {
    const h = await open(); typeOtp(h); await press(h, /^설정 저장$/); expect(world.sent).toEqual([]); expect(h.text).toContain('바꾼 칸이 없습니다'); expect(named(h.tree, 'OtpField')[0].props.value).toBe('123456');
  });
  it('F-6 내가 저장한 직후 · 저장 전에 떠난 상태 응답이 늦게 와도 ‘다른 사람이 바꿨다’ 고 하지 않는다 — 정말 달라지면 말한다', async () => {
    const h = await open(); h.act(() => num(h, '계정당 시도').onChange(1)); typeOtp(h); const mine = { ...SET(), perAccountTries: 1 };
    world.reply[PUT] = { ok: true, applied: true, settings: mine }; await press(h, /^설정 저장$/); expect(drift(h)).toBe('');
    h.props({ status: STATUS() }); expect(drift(h), '저장 전에 떠난 응답(새 객체 · 옛 값)').toBe('');
    h.props({ status: STATUS({ settings: { ...mine, concurrency: 2 } }) }); expect(drift(h)).toBe('다른 사람이 그 사이 1칸을 바꿨습니다(동시 실행).');
    vi.useFakeTimers({ now: Date.now() + 10 * 60_000, toFake: ['Date'] }); try { h.props({ status: STATUS() }); expect(drift(h), '한참 뒤에도 옛 값이면 정말 되돌린 것이다').toBe('다른 사람이 그 사이 1칸을 바꿨습니다(계정당 시도 상한).'); } finally { vi.useRealTimers(); }
  });
  it('F-6 상태 폴링이 끊겨 저장 전의 응답을 계속 들고 있어도(얼마나 지났든) 남이 바꿨다고 하지 않는다', async () => {
    const h = await open(); h.act(() => num(h, '계정당 시도').onChange(1)); typeOtp(h); world.reply[PUT] = { ok: true, applied: true, settings: { ...SET(), perAccountTries: 1 } }; await press(h, /^설정 저장$/);
    vi.useFakeTimers({ now: Date.now() + 60 * 60_000, toFake: ['Date'] }); try { typeOtp(h); expect(drift(h)).toBe(''); } finally { vi.useRealTimers(); }
  });
  it('승인 대기로 남은 저장 — 화면은 지금 서버 값으로 돌아가고 요청 상자가 뜬다(남이 바꿨다고 하지 않는다)', async () => {
    const h = await open(); h.act(() => num(h, '계정당 시도').onChange(3)); typeOtp(h); world.reply[PUT] = { ok: true, applied: false, needApproval: true, settings: SET(), pending: pend({ requestedBy: 'op1' }) }; await press(h, /^설정 저장$/);
    expect(num(h, '계정당 시도').value).toBe(SET().perAccountTries); expect(h.text).toContain('승인을 기다리는 설정 변경'); expect(h.text).toContain('저장하지 않았습니다'); expect(drift(h)).toBe('');
    expect(h.text.indexOf('승인을 기다리는 설정 변경')).toBeLessThan(h.text.indexOf('저장하지 않았습니다')); expect(h.text).toContain('승인을 기다립니다(위 요청)');   // 요청 상자는 저장 칸보다 위에 있다 — 예전 문구는 ‘아래 요청’ 이었다
  });
  it('단계 비율의 숫자가 아닌 조각을 말없이 버리지 않는다(서버가 몇 번째 값인지 말하며 거절한다)', async () => {
    const h = await open(); h.act(() => WAVES(h).onChange({ target: { value: '5, 25%, 100' } })); typeOtp(h); world.reply[PUT] = Object.assign(new Error('단계 비율의 2번째 값을 쓸 수 없습니다'), { body: { ok: false } });
    await press(h, /^설정 저장$/); expect(world.sent[0].body.settings).toEqual({ waves: [5, '25%', 100] }); expect(h.text).toContain('2번째 값을 쓸 수 없습니다'); expect(WAVES(h).value).toBe('5, 25%, 100');
  });
  it('C3 저장 결과 문구 — 엄격하게 바꾼 보호 설정은 이미 만든 회차에도 적용된다(예전 문구는 ‘만들 때의 설정으로 계속 돕니다’ 였다) · Windows 이름은 쉼표로만 나눈다', async () => {
    const h = await open(); const win = () => all(h.tree, (e) => e.type === 'label' && /Windows/.test(plain(e))).flatMap((l) => all(l, (e) => e.type === 'input' && e.props.value === 'Administrator'))[0];
    h.act(() => win().props.onChange({ target: { value: 'svc admin, Administrator' } })); typeOtp(h); world.reply[PUT] = { ok: true, applied: true, settings: { ...SET(), winLogin: ['svc admin', 'Administrator'] } }; await press(h, /^설정 저장$/);
    expect(world.sent[0].body.settings).toEqual({ winLogin: ['svc admin', 'Administrator'] });
    const said = named(h.tree, 'ActMsg').map((e) => e.props.msg?.text || '').join(''); expect(said).toContain('더 엄격하게 바꾼 것만 이미 만든 회차에도 곧바로 적용'); expect(said).not.toContain('만들 때의 설정으로 계속');
    expect(said).toContain('나머지 회차 설정은 새로 만드는 회차부터');   // 회차와 무관한 칸(열람한 값 가리기)은 곧바로 쓰인다 — ‘나머지는’ 이라고 하면 그 칸에 대해 틀린 말이 된다
  });
  it('보호 칸의 안내 — 되돌리기 · Windows 변경 방식 · 자동 재검증도 더 엄격하게 바꾼 것은 이미 만든 회차에 적용된다(서버 guardSettings) · 예약된 재검증을 옮긴다고 하지 않는다', async () => {
    const h = await open(); const note = named(h.tree, 'Note').map((e) => plain(e.props.children)).find((x) => x.includes('이미 만든 회차')); const [live, own] = note.split('단계 비율');
    for (const k of ['2인 승인', '허용 시간 창', '차단기', '시도 상한', '시도 창', '되돌리기', 'Windows 변경 방식', '자동 재검증']) { expect(live, k).toContain(k); expect(own, k).not.toContain(k); }
    expect(live).toContain('이미 예약된 재검증 시각은 옮기지 않습니다'); expect(own).toContain('묶음 크기 · 새 값 기준은 회차를 만들 때의 값입니다');
  });
  it('F-18 OTP 6자리를 넣기 전에는 저장 · 승인 · 요청 취소가 모두 잠긴다(셋 다 본인 OTP 를 받는다)', async () => {
    const h = await open({ settingsPending: pend() }); const L = [/^설정 저장$/, /^승인하고 적용$/, /^요청 취소$/];
    for (const re of L) { expect(locked(h, re), String(re)).toBe(true); expect(btn(h, re).props.title, String(re)).toContain('OTP 6자리'); }
    typeOtp(h); for (const re of L) expect(locked(h, re), String(re)).toBe(false);
    const mine = await open({ settingsPending: pend({ requestedBy: 'op1' }) }); typeOtp(mine); expect(locked(mine, /^승인하고 적용$/)).toBe(true); expect(btn(mine, /^승인하고 적용$/).props.title).toContain('요청한 사람은 승인할 수 없습니다');
  });
  it('실제로 바뀐 것이 없는 저장 뒤에도 다른 사람의 승인 요청이 화면에서 사라지지 않는다 · 저장이 요청을 무효로 했으면 그렇게 말한다', async () => {
    const h = await open({ settingsPending: pend() }); h.act(() => num(h, '계정당 시도').onChange(1)); h.props({ status: STATUS({ settingsPending: pend(), settings: { ...SET(), perAccountTries: 1 } }) });
    typeOtp(h); world.reply[PUT] = { ok: true, applied: true, settings: { ...SET(), perAccountTries: 1 } }; await press(h, /^설정 저장$/); expect(h.text).toContain('승인을 기다리는 설정 변경');
    h.act(() => num(h, '동시 실행').onChange(2)); typeOtp(h); world.reply[PUT] = { ok: true, applied: true, settings: { ...SET(), perAccountTries: 1, concurrency: 2 }, droppedPending: { requestedBy: 'op2', requestedAt: 1 } };
    await press(h, /^설정 저장$/); expect(h.text).not.toContain('승인을 기다리는 설정 변경'); expect(h.text).toContain('op2 의 승인 요청은 무효가 됐습니다');
    // 서버가 무효 표지를 싣지 않는 판이어도 — 설정이 달라졌으면 그 요청은 이미 무효다(서버 규칙)
    const g = await open({ settingsPending: pend() }); g.act(() => num(g, '동시 실행').onChange(2)); typeOtp(g); world.reply[PUT] = { ok: true, applied: true, settings: { ...SET(), concurrency: 2 } }; await press(g, /^설정 저장$/); expect(g.text).not.toContain('승인을 기다리는 설정 변경');
  });
  it('F-13 허용 시간 창 — 창 밖에서 ‘기다립니다’ 라고 하지 않는다(그 서버에는 보내지 않고, 사람이 다시 시작해야 이어진다)', async () => {
    const h = await open({ settings: { ...SET(), window: { ...SET().window, enabled: true, start: '00:00', end: '00:01', tz: 'Asia/Seoul', tzByCorp: { 'vc-a': 'Asia/Seoul' } } } });
    expect(h.text).not.toContain('기다립니다(사전'); expect(h.text).not.toContain('기다림'); expect(h.text).toContain('자동으로 이어지지 않습니다'); expect(h.text).toContain('다시 시작');
  });
  it('B7 저장 계정 갱신 — 바꾸는 곳과 바꾸지 않는 곳을 함께 적는다', async () => {
    const hint = plain(chk(await open(), '포탈에 저장된 수집 계정 값도 함께 갱신').hint);
    for (const x of ['GPU 게스트', '서버 등록부', 'iDRAC 등록부', '공통 계정', '바꾸지 않는 곳', '물리 GPU 서버', '연속 모니터링', '에이전트 배포 대상', '통합 계정 관리', '중계 토폴로지']) expect(hint, x).toContain(x);
    expect(hint).not.toContain('수집이 인증 실패로 멈추지 않게');
  });
  it('F-36 숫자 칸 · 단계 칸이 전역 최소 너비(220px)를 푼다 · 범위 밖 값을 ‘맞춰 저장한다’ 고 하지 않는다', async () => {
    const h = await open(); const nums = h.html.match(/<input[^>]*type="number"[^>]*>/g); expect(nums.length).toBeGreaterThan(8); for (const x of nums) expect(x).toContain('min-width:0');
    expect(WAVES(h).style.minWidth).toBe(0); expect(h.text).not.toContain('맞춰 저장합니다'); expect(h.text).toContain('저장하지 않고 어느 칸인지');
  });

  /* 2차(E-12 · E-19 · 메인 ⑧ · ⑨) */
  const APPROVE = '/admin/pwrotate/settings/approve'; const CANCEL = '/admin/pwrotate/settings/approval-cancel';
  /** 결과 문구와 색 — 주의(주황)는 이 탭이 따로 그린다. */
  const login = (h) => all(h.tree, (e) => e.type === 'label' && plain(e).startsWith('Linux(')).flatMap((l) => all(l, (e) => e.type === 'input'))[0].props;
  const reread = () => { const f = () => { f.n += 1; }; f.n = 0; return f; };

  it('메인 ⑨ 저장하지 않은 저장(승인 대기 · 바꾼 칸 없음)은 성공 색이 아니다', async () => {
    const h = await open(); typeOtp(h); await press(h, /^설정 저장$/); expect(said(h)).toEqual({ text: '바꾼 칸이 없습니다 — 저장하지 않았습니다.', color: 'var(--amber)' });
    h.act(() => num(h, '계정당 시도').onChange(3)); world.reply[PUT] = { ok: true, applied: false, needApproval: true, settings: SET(), pending: pend({ requestedBy: 'op1' }) }; await press(h, /^설정 저장$/); expect(said(h).color).toBe('var(--amber)'); expect(said(h).text).toContain('저장하지 않았습니다');
    h.act(() => num(h, '계정당 시도').onChange(1)); typeOtp(h); world.reply[PUT] = { ok: true, applied: true, settings: { ...SET(), perAccountTries: 1 } }; await press(h, /^설정 저장$/); expect(said(h).color).toBe('green'); expect(said(h).text).toContain('저장했습니다');
    h.act(() => num(h, '계정당 시도').onChange(2)); typeOtp(h); world.reply[PUT] = Object.assign(new Error('OTP 가 맞지 않습니다'), { body: { ok: false } }); await press(h, /^설정 저장$/); expect(said(h)).toEqual({ text: 'OTP 가 맞지 않습니다', color: 'red' });
  });
  it('메인 ⑧ 승인 상자의 참 · 거짓은 ‘켬’ · ‘끔’ 으로 보인다', async () => {
    const h = await open({ settingsPending: pend({ changes: [{ key: 'twoPerson', before: 'true', after: 'false' }, { key: 'window.enabled', before: 'false', after: 'true' }, { key: 'winMode', before: 'change', after: 'reset' }, { key: 'perAccountTries', before: '2', after: '3' }] }) });
    for (const x of ['전체 단계 2인 승인: 켬 → 끔', '허용 시간 창 사용: 끔 → 켬', 'Windows 변경 방식: 변경 → 재설정', '계정당 시도 상한: 2 → 3']) expect(h.text, x).toContain(x);
    expect(h.text).not.toMatch(/true|false/);
  });
  it('E-12 이미 없어진 요청을 취소하면 ‘취소했습니다’ 라고 하지 않고, 상태를 다시 읽어 지금 설정을 보인다 — 적어 둔 칸은 남긴다', async () => {
    const again = reread(); const h = await open({ settingsPending: pend() }); h.props({ reread: again }); h.act(() => num(h, '서버당 시도').onChange(1)); typeOtp(h); world.reply[CANCEL] = { ok: true, cancelled: false }; await press(h, /^요청 취소$/);
    expect(said(h).text).not.toContain('취소했습니다'); expect(said(h).text).toContain('취소할 요청이 없'); expect(said(h).color).toBe('var(--amber)'); expect(h.text).not.toContain('승인을 기다리는 설정 변경'); expect(again.n).toBe(1);
    h.props({ status: STATUS({ settings: { ...SET(), perAccountTries: 3 } }) }); expect(num(h, '계정당 시도').value, '그 사이 승인돼 적용된 값').toBe(3); expect(num(h, '서버당 시도').value).toBe(1); expect(drift(h)).toBe('');
    expect(said(h).text).toContain('취소할 요청이 없'); expect(said(h).text).toContain('적어 두고 저장하지 않은 칸(서버당 시도 상한)');
    h.props({ status: STATUS({ settings: { ...SET(), perAccountTries: 1 } }) }); expect(num(h, '계정당 시도').value, '한 번만 — 그 뒤의 변화는 예전처럼 한 줄로 알린다').toBe(3); expect(drift(h)).toContain('계정당 시도 상한');
  });
  it('E-12 정말 취소했으면 그대로 말한다', async () => {
    const again = reread(); const h = await open({ settingsPending: pend() }); h.props({ reread: again }); typeOtp(h); world.reply[CANCEL] = { ok: true, cancelled: true }; await press(h, /^요청 취소$/); expect(said(h)).toEqual({ text: '요청을 취소했습니다.', color: 'green' }); expect(h.text).not.toContain('승인을 기다리는 설정 변경'); expect(again.n).toBe(1);
    expect(world.sent.at(-1).body, '화면이 보고 있던 요청의 번호를 함께 보낸다 — 그 사이 다른 요청이 올라왔는지 서버가 가릴 수 있게').toEqual({ otp: '123456', digest: 'd1' });
    const old = await open({ settingsPending: pend() }); typeOtp(old); world.reply[CANCEL] = { ok: true }; await press(old, /^요청 취소$/); expect(said(old).text, '그 칸을 주지 않는 판 — 있던 대로').toBe('요청을 취소했습니다.');
  });
  it('E-12 그 사이 다른 요청이 올라왔으면 취소하지 않았다고 말하고, 다시 읽어 그 요청을 보인다', async () => {
    const again = reread(); const h = await open({ settingsPending: pend() }); h.props({ reread: again }); typeOtp(h); world.reply[CANCEL] = { ok: true, cancelled: false, changed: true }; await press(h, /^요청 취소$/);
    expect(said(h)).toEqual({ text: '화면에서 본 요청이 그 사이 달라졌습니다 — 지금 걸려 있는 요청은 취소하지 않았습니다. 지금 설정과 요청을 다시 읽습니다.', color: 'var(--amber)' }); expect(again.n).toBe(1); expect(h.text, '끝난 요청을 그대로 두지 않는다').not.toContain('승인을 기다리는 설정 변경');
    h.props({ status: STATUS({ settingsPending: { ...pend(), digest: 'd2' } }) }); expect(h.text).toContain('승인을 기다리는 설정 변경'); typeOtp(h); world.reply[CANCEL] = { ok: true, cancelled: true }; await press(h, /^요청 취소$/); expect(world.sent.at(-1).body.digest).toBe('d2'); expect(said(h).text).toBe('요청을 취소했습니다.');
  });
  it('E-12 취소 뒤 상태가 오기 전에 저장하면, 저장 전에 떠난 상태가 저장한 값을 덮지 않는다', async () => {
    const h = await open({ settingsPending: pend(), authEnabled: false }); world.reply[CANCEL] = { ok: true, cancelled: false }; await press(h, /^요청 취소$/);
    h.act(() => num(h, '계정당 시도').onChange(1)); world.reply[PUT] = { ok: true, applied: true, settings: { ...SET(), perAccountTries: 1 } }; await press(h, /^설정 저장$/); h.props({ status: STATUS({ authEnabled: false }) }); expect(num(h, '계정당 시도').value).toBe(1); expect(drift(h)).toBe('');
  });
  it('E-19 남의 요청을 승인해도 적어 두고 저장하지 않은 칸은 남는다 — 글자 칸은 적던 글자 그대로 · 남겼으면 그렇게 말한다', async () => {
    const h = await open({ settingsPending: pend() }); h.act(() => num(h, '묶음 크기').onChange(9)); h.act(() => WAVES(h).onChange({ target: { value: '10,  50, 1' } })); h.act(() => login(h).onChange({ target: { value: 'root,ope' } })); typeOtp(h);
    world.reply[APPROVE] = { ok: true, applied: true, settings: { ...SET(), perAccountTries: 3, winLogin: ['Admin2'] } }; await press(h, /^승인하고 적용$/);
    expect(num(h, '계정당 시도').value).toBe(3); expect(num(h, '묶음 크기').value).toBe(9); expect(WAVES(h).value).toBe('10,  50, 1'); expect(login(h).value).toBe('root,ope'); expect(h.text).not.toContain('승인을 기다리는 설정 변경');
    expect(said(h).text).toBe('승인했습니다 — 설정을 적용했습니다. 적어 두고 저장하지 않은 칸(단계별 누적 비율(%) · 묶음 크기 · Linux 로그인 계정)은 그대로 두었습니다 — 아직 저장되지 않았습니다.');
    typeOtp(h); world.reply[PUT] = { ok: true, applied: true, settings: { ...SET(), perAccountTries: 3, batchSize: 9 } }; await press(h, /^설정 저장$/); expect(Object.keys(world.sent.at(-1).body.settings).sort(), '남은 칸만 보낸다').toEqual(['batchSize', 'linuxLogin', 'waves']);
  });
  it('E-19 적어 둔 것이 없으면 승인한 값이 그대로 보이고, 남겼다고 하지 않는다', async () => {
    const h = await open({ settingsPending: pend() }); typeOtp(h); world.reply[APPROVE] = { ok: true, applied: true, settings: { ...SET(), waves: [50, 100], linuxLogin: ['ops'] } }; await press(h, /^승인하고 적용$/); expect(WAVES(h).value).toBe('50, 100'); expect(login(h).value).toBe('ops'); expect(said(h).text).toBe('승인했습니다 — 설정을 적용했습니다.');
  });
  it('E-19 저장의 답을 기다리는 사이 고친 칸은 남고, 보낸 칸은 서버의 답을 따른다(적용 · 승인 대기 둘 다)', async () => {
    for (const applied of [true, false]) {
      const h = await open(); let done; world.reply[PUT] = () => new Promise((r) => { done = r; }); h.act(() => num(h, '계정당 시도').onChange(3)); typeOtp(h); h.act(() => btn(h, /^설정 저장$/).props.onClick()); await h.settle();
      h.act(() => num(h, '동시 실행').onChange(1)); done({ ok: true, applied, settings: applied ? { ...SET(), perAccountTries: 3 } : SET(), pending: applied ? undefined : pend({ requestedBy: 'op1' }) }); await h.settle();
      expect(num(h, '계정당 시도').value, String(applied)).toBe(applied ? 3 : 2); expect(num(h, '동시 실행').value).toBe(1); expect(said(h).text).toContain('적어 두고 저장하지 않은 칸(동시 실행)'); expect(said(h).text).toContain(applied ? '저장했습니다' : '저장하지 않았습니다'); expect(said(h).color).toBe(applied ? 'green' : 'var(--amber)');
    }
  });
  it('E-19 저장을 누르고 이어 적던 글자는 답이 와도 밀려나지 않는다(‘root,’ 가 ‘root’ 가 되면 다음 이름이 앞 이름에 붙는다) · 뜻이 달라진 칸은 서버 값으로 쓴다', async () => {
    const h = await open(); let done; world.reply[PUT] = () => new Promise((r) => { done = r; }); const type = (value) => h.act(() => login(h).onChange({ target: { value } })); type('root'); typeOtp(h); h.act(() => btn(h, /^설정 저장$/).props.onClick()); await h.settle(); type('root, ');
    done({ ok: true, applied: true, settings: { ...SET(), linuxLogin: ['root'], winLogin: ['Admin2'] } }); await h.settle(); expect(login(h).value).toBe('root, '); expect(said(h).text).not.toContain('적어 두고'); expect(h.html).toContain('value="Admin2"');
    type('root, root'); typeOtp(h); world.reply[PUT] = { ok: true, applied: true, settings: { ...SET(), linuxLogin: ['root'], winLogin: ['Admin2'] } }; await press(h, /^설정 저장$/); expect(login(h).value, '서버가 정리한 값').toBe('root');
  });
  it('저장 · 승인 뒤에는 상태를 바로 다시 읽는다 — 새 회차 탭이 옛 기본값으로 열리지 않게(없으면 부르지 않는다)', async () => {
    const again = reread(); const h = await open({ settingsPending: pend() }); h.props({ reread: again }); typeOtp(h); world.reply[APPROVE] = { ok: true, applied: true, settings: SET() }; await press(h, /^승인하고 적용$/); expect(again.n).toBe(1);
    h.act(() => num(h, '동시 실행').onChange(1)); typeOtp(h); world.reply[PUT] = { ok: true, applied: true, settings: { ...SET(), concurrency: 1 } }; await press(h, /^설정 저장$/); expect(again.n).toBe(2);
    const g = await open(); g.props({ reread: again }); typeOtp(g); await press(g, /^설정 저장$/); expect(again.n, '보내지 않았으면 읽지 않는다').toBe(2);
  });
  it('E-4 법인 목록을 처음에 읽지 못하면 ‘마지막으로 읽은 값’ 이라 하지 않고 다시 읽을 수 있다 — 적어 둔 칸은 남는다', async () => {
    const tz = (h) => { const e = named(h.tree, 'TzByCorp')[0]; const m = mount(e.type, e.props); return m; };
    const h = await open(); world.get[TARGETS] = new Error('HTTP 503'); const b = mount(PwSettings, { status: STATUS() }); await b.settle(); b.act(() => num(b, '동시 실행').onChange(1)); const f = named(tz(b).tree, 'ReadFail')[0]; expect(f.props.message).toContain('법인 목록을 읽지 못했습니다'); expect(tz(b).text).not.toContain('마지막으로 읽은 값');
    world.get[TARGETS] = { ok: true, rows: [], vcenters: VCS }; b.act(() => f.props.onRetry()); await b.settle(); expect(named(tz(b).tree, 'ReadFail').length).toBe(0); expect(tz(b).text).toContain('부산'); expect(num(b, '동시 실행').value).toBe(1); expect(named(tz(h).tree, 'ReadFail').length).toBe(0);
    for (const e of [new TypeError('Failed to fetch'), httpErr(502), httpErr(403, '설정 소유자만 쓸 수 있습니다')]) { world.get[TARGETS] = e; const c = mount(PwSettings, { status: STATUS() }); await c.settle(); const m = named(tz(c).tree, 'ReadFail')[0].props.message; expect(serviceDownKind(m), `적어 둔 칸이 사라지는 새로고침 카드를 부르지 않는다 — ${m}`).toBe(null); expect(m).toContain('법인 목록을 읽지 못했습니다'); expect(m.includes('적어 둔 값은 그대로 있습니다')).toBe(e.status !== 403); expect(m).not.toMatch(/ {2}/); }
  });
  it('E-20 시간대 ‘추가’ 가 잠긴 까닭을 말한다', async () => {
    const h = await open(); const e = named(h.tree, 'TzByCorp')[0]; const m = mount(e.type, e.props); expect(locked(m, /^추가$/)).toBe(true); expect(btn(m, /^추가$/).props.title).toContain('법인을');
    m.act(() => all(m.tree, (x) => x.props.value === '' && typeof x.props.onChange === 'function' && x.props.disabled === false && x.type !== 'input')[0].props.onChange({ target: { value: 'vc-a' } })); expect(btn(m, /^추가$/).props.title).toContain('시간대');
    m.act(() => all(m.tree, (x) => x.type === 'input' && x.props.value === '')[0].props.onChange({ target: { value: 'Asia/Tokyo' } })); expect(locked(m, /^추가$/)).toBe(false); expect(btn(m, /^추가$/).props.title).toBeFalsy();
  });
});

describe('버린 · 밀려난 값의 문구(v3.141)', () => {
  const at = (ts) => `시각${ts}`;
  it('언제 · 왜 버렸는지 · 서버로 보낸 적이 있는지 · 몇 개가 더 있는지 — 값은 싣지 않는다', () => {
    expect(droppedText({ ts: 7, event: 'manual-unchanged', sent: true, others: 0, value: 'SECRET' }, at)).toBe('버린 · 밀려난 값(시각7 · 사람이 미변경으로 정리하며 버린 예정 값 · 서버로 보낸 적이 있음)');
    expect(droppedText({ ts: 7, event: 'closed', sent: false, laterVerified: true, others: 2, othersSent: 1, value: 'SECRET' }, at)).toBe('버린 · 밀려난 값(시각7 · 회차를 닫으며 버린 예정 값 · 서버로 보낸 적이 없음 · 그 뒤 이 계정에서 다른 값이 확인됨). 이 계정에 버린 · 밀려난 값이 2개 더 있습니다(그 가운데 서버로 나갔거나 서버에 있었을 수 있는 것 1개)');
    expect(droppedText({ ts: 7, event: 'closed', sent: false, others: 3, othersSent: 0 }, at)).toBe('버린 · 밀려난 값(시각7 · 회차를 닫으며 버린 예정 값 · 서버로 보낸 적이 없음). 이 계정에 버린 · 밀려난 값이 3개 더 있습니다');
  });
  it('E-7 · B-8 보냈는지 모르면(null · 칸 없음) 모른다고 한다 — ‘보낸 적이 없음’ 은 서버가 그렇게 답했을 때만', () => {
    for (const sent of [null, undefined]) { const t = droppedText({ ts: 7, event: 'closed', sent }, at); expect(t).toContain('보냈는지 기록이 없음'); expect(t).not.toContain('보낸 적이'); }
    expect(droppedText({ ts: 7, event: 'closed', sent: false }, at)).toContain('서버로 보낸 적이 없음');
  });
  it('점검에서 통한 값 · 밀려난 현재 값은 까닭만 말한다 — 새 값으로 보낸 것이 아니라 서버에 있던 값이다(서버는 이 둘에 늘 sent: true 를 준다)', () => {
    for (const sent of [true, null, false]) expect(dropFacts({ event: 'known', sent }), String(sent)).toBe('점검에서 통했던 값(원장의 현재 값과 달랐음)');
    expect(dropFacts({ event: 'cur-replaced', sent: false, laterVerified: true })).toBe('로그인으로 확인된 다른 값에 밀려난 앞서의 현재 값 · 그 뒤 이 계정에서 다른 값이 확인됨');
    expect(dropFacts({ event: 'cur-replaced', sent: true })).toBe('로그인으로 확인된 다른 값에 밀려난 앞서의 현재 값');
    for (const e of ['manual-unchanged', 'reverted', 'unchanged', 'closed']) expect(dropFacts({ event: e, sent: true }), e).toContain('버린 예정 값');
    const seen = ['manual-unchanged', 'reverted', 'unchanged', 'closed', 'known', 'cur-replaced'].map((e) => dropFacts({ event: e, sent: true })); expect(new Set(seen).size).toBe(6);
  });
  it('‘미변경’ 으로 버린 값에 없던 확정을 붙이지 않는다 — 고르지 않게 된 계정 · 다른 회차가 자리를 넘겨받은 값도 서버가 같은 이름으로 남긴다', () => {
    expect(dropFacts({ event: 'unchanged', sent: false })).toBe('서버를 바꾸지 않은 것으로 보고 버린 예정 값 · 서버로 보낸 적이 없음');
    expect(dropFacts({ event: 'unchanged', sent: true })).not.toContain('확정');
  });
  it('모르는 사건 · 시각이 없는 옛 기록 · 빈 답에도 까닭을 지어내지 않는다', () => {
    expect(dropFacts({ event: 'some-new-event', sent: null })).toBe('기타 기록 · 보냈는지 기록이 없음');
    expect(droppedText({ sent: true }, at)).toBe('버린 · 밀려난 값(서버로 보낸 적이 있음)'); expect(droppedText({}, at)).toBe('버린 · 밀려난 값(보냈는지 기록이 없음)');
  });
  it('이력의 이름 — 점검에서 통한 값 기록이 ‘기타 기록’ 이 아니고, 밀려난 값을 ‘열람하지 못한다’ 고 하지 않는다', () => {
    expect(HIST_EVENT.known).toBe('점검에서 통한 값 기록(원장의 현재 값은 그대로)'); expect(HIST_EVENT['cur-replaced']).toContain('버린 · 밀려난 값'); expect(HIST_EVENT['cur-replaced']).not.toContain('못함');
    expect(HIST_EVENT['viewed-dropped']).toBe('버린 · 밀려난 값 열람'); expect(HIST_EVENT['viewed-dropped-failed']).toBe('버린 · 밀려난 값 열람 실패');
    // 보낸 뒤 바뀌지 않은 것을 확인한 기록 — '보내지 않음' 도 '예정 값을 버림' 도 아니다(예정 값은 남아 있다)
    expect(HIST_EVENT['cur-elsewhere']).toBe('같은 서버의 다른 등록 · 통로에서 다른 비밀번호가 확인됨'); expect(HIST_EVENT['cur-other-server']).toContain('다른 서버의 것으로 보임'); expect(Object.hasOwn(HIST_EVENT, 'key-moved'), '원장 옮기기는 걷어 냈다').toBe(false); expect(HIST_EVENT['not-changed']).toBe('보냈지만 바뀌지 않은 것을 확인함(예정 값은 그대로)'); expect(new Set(Object.values(HIST_EVENT)).size, '두 사건이 같은 글이면 무엇이 있었는지 가려지지 않는다').toBe(Object.keys(HIST_EVENT).length);
  });
});

describe('설정 — 내가 고친 칸 남기기 · 승인 상자의 글', () => {
  const S = () => ({ twoPerson: true, waves: [5, 25, 100], perAccountTries: 2, perTargetTries: 3, winMode: 'change', window: { enabled: false, start: '22:00', end: '06:00', tz: 'Asia/Seoul', tzByCorp: { v1: 'Europe/Warsaw' } }, breaker: { consecutive: 5 }, complexity: { minLen: 14, upper: true }, linuxLogin: ['root', 'admin'] });
  it('E-19 서버의 새 값을 받아들이되 견줄 값과 달라진 칸(내가 고친 칸)은 남긴다 · 새 값과 같아진 칸은 남긴 것으로 세지 않는다', () => {
    const next = S(); next.perAccountTries = 1; next.window.enabled = true; next.breaker.consecutive = 4; const mine = S(); mine.perTargetTries = 1; mine.window.start = '21:00'; mine.breaker.consecutive = 4;
    const r = keepMine(next, S(), mine); const want = S(); Object.assign(want, { perAccountTries: 1, perTargetTries: 1, breaker: { consecutive: 4 } }); want.window.enabled = true; want.window.start = '21:00';
    expect(r.settings).toEqual(want); expect(r.kept).toEqual(['perTargetTries', 'window.start']);
    expect(keepMine(next, S(), S())).toEqual({ settings: next, kept: [] });
    expect(next.perTargetTries, '받은 값을 고치지 않는다').toBe(3); expect(next.window.start).toBe('22:00');
  });
  it('E-19 저장하며 보낸 칸은 남기지 않는다 — 견줄 값이 보낸 값이면 그 뒤에 더 고친 칸만 내 것이다', () => {
    const sent = S(); sent.perAccountTries = 3; const now = S(); now.perAccountTries = 3; now.perTargetTries = 5; const next = S(); next.perAccountTries = 3;
    expect(keepMine(next, sent, now).kept).toEqual(['perTargetTries']); expect(keepMine(S(), sent, now).settings.perAccountTries, '승인 대기로 남아 저장되지 않은 칸은 서버 값으로 돌아간다').toBe(2);
  });
  it('E-19 법인별 시간대는 내가 고친 법인만 새 지도에 얹는다', () => {
    const mine = S(); mine.window.tzByCorp = { v1: 'Europe/Warsaw', v2: 'America/New_York' }; const next = S(); next.window.tzByCorp = { v1: 'Asia/Tokyo', v3: 'Asia/Seoul' };
    const r = keepMine(next, S(), mine); expect(r.settings.window.tzByCorp).toEqual({ v1: 'Asia/Tokyo', v3: 'Asia/Seoul', v2: 'America/New_York' }); expect(r.kept).toEqual(['window.tzByCorp']);
  });
  it('E-19 남긴 칸을 이름으로 말하고, 없으면 아무 말도 하지 않는다', () => {
    expect(keptText([])).toBe(''); expect(keptText(['perTargetTries', 'x'], { perTargetTries: '서버당 시도 상한' })).toBe('적어 두고 저장하지 않은 칸(서버당 시도 상한 · x)은 그대로 두었습니다 — 아직 저장되지 않았습니다.');
    expect(keptText(Array.from({ length: 8 }, (_, i) => `k${i}`))).toContain('k5 외 2칸');
  });
  it('메인 ⑧ 참 · 거짓 칸은 ‘켬’ · ‘끔’, Windows 방식은 화면의 이름으로 — 다른 칸에 적힌 글자는 그대로', () => {
    for (const k of ['twoPerson', 'revert', 'credSync', 'window.enabled', 'complexity.upper', 'complexity.lower', 'complexity.digit', 'complexity.special']) expect([settingText(k, 'true'), settingText(k, 'false'), settingText(k, '(없음)')], k).toEqual(['켬', '끔', '(없음)']);
    expect(settingText('linuxLogin', 'true')).toBe('true'); expect(settingText('perAccountTries', '2')).toBe('2'); expect(settingText('winMode', 'change')).toBe('변경'); expect(settingText('winMode', 'reset')).toBe('재설정'); expect(settingText('window.tzByCorp.v1', '(없음)')).toBe('(없음)');
  });
});

describe('원장 — 잠긴 단추의 까닭(E-20)', () => {
  const P = 'Long-passphrase-1!';
  it('사본 만들기 — 빠진 것을 하나씩 말하고, 다 갖추면 빈 글이다', () => {
    expect(offsiteStop('', '')).toContain('암호 문구를 먼저'); expect(offsiteStop('short', 'short')).toContain('16자'); expect(offsiteStop('x'.repeat(15), 'x'.repeat(15))).toContain('16자'); expect(offsiteStop('x'.repeat(16), 'x'.repeat(16))).toBe(''); expect(offsiteStop(P, '')).toContain('다시'); expect(offsiteStop(P, 'Long-passphrase-2!')).toContain('다릅니다'); expect(offsiteStop(P, P)).toBe('');
  });
  it('복원 시험 — 파일 없음 · 읽는 중 · 빈 파일 · 읽기 실패 · 문구 없음', () => {
    expect(restoreStop(null, P)).toContain('파일을 먼저'); expect(restoreStop({ name: 'a', text: null }, P)).toContain('읽는 중'); expect(restoreStop({ name: 'a', text: '' }, P)).toContain('비어 있습니다');
    expect(restoreStop({ name: 'a', text: null, issue: '파일을 읽지 못했습니다' }, P)).toBe('파일을 읽지 못했습니다'); expect(restoreStop({ name: 'a', text: '{}' }, '')).toContain('암호 문구'); expect(restoreStop({ name: 'a', text: '{}' }, P)).toBe('');
  });
});
