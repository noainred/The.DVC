/**
 * test/_pwModel.js — PAM 처럼 **실패를 세는** 가짜 서버와, 거기에 점검 · 변경 · 검증 · 재검증을 씨앗이 정한 순서로 돌리는 모형(v3.141 — '시도 기록' 을 다시 세우며 만들었다).
 *
 * 왜: 시도 기록의 결함은 한 걸음이 아니라 **순서**에서 났다(점검 → 다시 점검 → 회신 유실 → 자동 재검증 …). 경우를 하나씩 적은 시험은 지나간 순서만 지킨다. 여기서는 서버가 센 수와 포탈이 센 수를 걸음마다 견준다.
 *   ① 포탈이 센 수 ≥ 서버가 센 수(마지막으로 맞은 뒤 · 시도 창 안)  ② 상한을 얼마나 넘었는가(`over`)  ③ 맞는 값과 길이 있으면 유한한 창 안에 점검이 통과한다
 *   ④ 회차가 바꾼 값은 언제나 포탈(원장 · 이력)에 있다  ⑤ 원장이 '검증됨' 이라는 값은 서버의 값이다(사람이 서버에서 바꾼 계정은 뺀다)
 *   ⑥ 비밀번호를 묻지 않고 열리는 su 로는 root 가 되지 않는다(사용자 결정 2026-12-24 — 묻지 않은 su 는 근거가 아니고 그 세션을 쓰지 않는다 · 옛 엣지의 엔진은 뺀다)
 * 시계는 **인증마다 흐른다**(0.4초) — 흐르지 않으면 같은 서버의 두 줄이 같은 밀리초에 적혀 차례가 늘 목록 차례로 떨어지고, 실제 서버에서 나던 막힘(두 줄로 든 서버가 다음 분기 점검을 통과하지 못함)이 모형에서는 보이지 않는다.
 *
 * 부르는 쪽은 **첫 import** 로 `./_isolateConfig.js` 를 부르고 `const M = await pwModel('꼬리표')` 를 한 번만 한다(모형의 시계가 `Date.now` 를 옮기므로 끝나면 `M.close()`).
 *   `await M.seed(n, 조건)` 은 던지지 않는다 → { bad:[어긋난 것], over:[상한을 넘은 순간], passed, seen }. 정해진 한 장면은 `M.scene(설정, 서버, 값)` 으로 만든다.
 *
 * 서버가 세는 규칙은 실측이다(EL7 · EL9 · Ubuntu 24.04 · Leap 15 의 진짜 sshd · sudo · su): 틀린 값 +1 · 맞는 인증이 끝까지 가면 0 · 두 단계 인증은 값이 맞아도 +1 · 막힌 root 직접 로그인도 +1 ·
 *   점검의 sudo 거부는 2, 변경 · 해시 대조의 sudo 거부는 3 · pam_tally 는 묻기만 해도 +1 · 막힌 su 는 맞는 값도 +1 · 값이 가는 도중 끊긴 sudo 는 0~4.
 */
import { pwBox, CANDS } from './_pwBox.js';

export const MIN = 60_000;
/** 서버는 su 로 넣은 root 와 직접 로그인한 root 를 한 횟수에 센다 — 코드의 것을 빌려 쓰지 않는다(시험이 따로 안다). */
const SU_ROOT = 'su:root'; const sameAcct = (a) => (a === SU_ROOT ? 'root' : a);
/** 씨앗 하나로 되풀이되는 난수(0 ≤ x < 1). */
const rng = (seed) => { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), a | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };

/**
 * 가짜 서버. conf: { tally(묻기만 해도 쌓인다) · sudo:'none'|'own'|'target'(root 의 것을 묻는다)|'nopasswd'|'otp'(무엇을 넣어도 거부) · su:'ok'|'blocked'(맞는 값도 거부)|'trust'(묻지 않는다) ·
 *   silent(su 의 거부를 거부라고 말하지 않는다) · hash(해시를 대조하는 도구가 있다) · rootDirect(root 직접 로그인 허용) · two:Set(두 단계 인증인 계정) · sees(점검이 su 막힘을 읽는다) ·
 *   blind(점검이 sudo 가 묻는 계정을 읽지 못한다) · denyAfter:Set(바꾼 뒤에는 무엇이든 거부하는 계정) · down(닿지 않는다) }
 */
class Pam {
  constructor(conf, acc) { Object.assign(this, { conf, acc, f: {}, log: [], changed: 0, cut: () => '', rand: () => 1, onFail: () => {}, tick: () => {} }); this.deny = new Set(); }
  fail(a, n = 1, why = '') { if (this.acc[a] == null) return; for (let i = 0; i < n; i += 1) { (this.f[a] ||= []).push({ at: Date.now(), why }); this.onFail(a, why); } }
  ok(a) { this.f[a] = []; }
  /** 마지막으로 맞은 뒤 쌓인 실패(from 뒤의 것만). */
  count(a, from = 0) { return (this.f[a] || []).filter((x) => x.at >= from).length; }
  /** 0 ~ n 가운데 하나 — 값이 가는 도중 끊긴 명령에 서버가 센 수. */
  some(n) { return Math.min(n, Math.floor(this.rand() * (n + 1))); }
  note(what, a, pw) { this.tick(); const i = CANDS.indexOf(pw); this.log.push(`${what} ${a}/${i < 0 ? '새 값' : i + 1}`); }

  /** 원격 로그인 — 'ok' | 'reject' | 'two'(값은 맞았지만 두 번째 인증이 남았다). */
  login(a, pw) {
    this.note('login', a, pw);
    if (this.acc[a] !== pw || (a === 'root' && !this.conf.rootDirect) || this.deny.has(a)) { this.fail(a, 1, 'login'); return 'reject'; }
    if (this.conf.two?.has(a)) { this.fail(a, 1, 'two-step'); return 'two'; }
    this.ok(a); return 'ok';
  }
  /** sudo 에 값을 넣는다 — 통과하면 true. n = 거부될 때 쌓이는 수. */
  sudo(user, pw, n, why) {
    const asked = this.conf.sudo === 'target' ? 'root' : user;
    if (this.conf.sudo === 'nopasswd') return true;
    if (this.conf.sudo === 'otp' || this.acc[asked] !== pw) { this.fail(asked, n, why); return false; }
    this.ok(asked); return this.conf.sudo !== 'none';
  }
  /** su — 'ok' | 'pw-unasked'(묻지 않고 통과) | 'reject' | 'error'(거부라고 말하지 않는 서버). pw null = 묻지 않는 줄 알고 넣지 않았다(물으면 빈 답이 거부된다). */
  su(a, pw, why = 'su') {
    this.note('su', a, pw);
    if (this.conf.su === 'trust') return 'pw-unasked';
    if (this.conf.su === 'blocked' || pw === null || this.acc[a] !== pw || this.deny.has(a)) { this.fail(a, 1, why); return this.conf.silent ? 'error' : 'reject'; }
    this.ok(a); return 'ok';
  }
  /** 승격을 거친 명령 — 승격을 지나면 true. */
  raise(user, p, why) {
    if (user === 'root') return true;
    if (p.escalation === 'sudo-nopasswd') return this.conf.sudo === 'nopasswd';
    if (p.escalation === 'sudo') return this.sudo(user, p.loginPw, 3, `${why}-sudo`);
    if (p.escalation !== 'su') return false;
    const w = this.su('root', p.rootPw, `${why}-su`); if (w === 'pw-unasked' && !why.startsWith('old')) this.byTrust = why;   // 서버는 통과시킨다 — 쓰지 않는 것은 엔진의 몫이다(⑥)
    return w === 'ok' || w === 'pw-unasked';
  }
  set(a, value) { this.note('change', a, value); this.acc[a] = value; this.changed += 1; if (this.conf.denyAfter?.has(a)) this.deny.add(a); }
}

/** 새 엔진이 보는 통로 — 답의 낱말은 linux.js 의 것(`낱말:수`). 끊김(`s.cut()` — 'none' 나가기 전 · 'mid' 값이 가는 도중 · 'late' 서버가 다 한 뒤)은 서버가 한 일과 받은 답을 어긋나게 한다. */
function newChannel(srvOf) {
  const lost = () => { throw new Error('답이 오지 않았습니다(시험)'); };
  const halt = () => { throw Object.assign(new Error('끊긴 접속(시험)'), { notStarted: true }); };
  const session = (s, user) => {
    let dead = false; const ask = () => (s.conf.tally ? 1 : 0); const target = () => s.conf.sudo === 'target';
    /** 한 명령: run = 서버가 하는 일과 답 · mid = 값이 가는 도중 끊겼을 때 서버에 남는 것 · gone = 나가지 않았을 때의 답 · cut = 답이 끊겼을 때의 답. */
    const step = async (run, mid, gone, cut) => { const c = dead ? 'none' : s.cut(); if (!c) return run(); if (!dead) s.log.push('끊김'); dead = true; if (c === 'late') run(); else if (c === 'mid') mid(); return c === 'none' ? gone() : cut(); };
    const midSudo = () => { if (target()) s.fail('root', s.some(ask()), 'cut-sudo'); else s.fail(user, s.some(3 + ask()), 'cut-sudo'); };
    const midRaise = (p) => { if (p.escalation === 'sudo') s.fail(target() ? 'root' : user, s.some(3), 'cut-raise'); else if (p.escalation === 'su' && s.conf.su !== 'trust') s.fail('root', s.some(1), 'cut-raise'); };
    const su = (a, pw) => step(() => s.su(a, pw), () => { if (s.conf.su !== 'trust') s.fail(a, s.some(1), 'cut-su'); }, () => 'unsent', () => 'cut');
    return {
      persistent: true, family: 'linux',
      probe: (accts) => step(() => ({ uid: user === 'root' ? 0 : 1000, user, escalation: user === 'root' ? 'root' : s.conf.sudo === 'nopasswd' ? 'sudo-nopasswd' : 'none', sudoLog: s.conf.sudo === 'nopasswd' ? false : null,
        sudoAsk: user === 'root' || s.conf.tally || s.conf.blind ? null : target() ? 'root' : user, askCost: s.conf.tally === true, su: s.conf.su === 'blocked' && s.conf.sees ? 'no' : 'ok',
        accounts: Object.fromEntries(accts.map((a) => [a, s.acc[a] == null ? 'missing' : 'local'])), uses: {}, shells: {} }), () => {}, halt, lost),
      trySudo: (pw) => step(() => {
        s.note('sudo', user, pw);
        if (target()) { s.fail('root', ask(), 'ask'); return `other:${ask()}`; }
        return s.sudo(user, pw, 2 + ask(), 'sudo') ? 'ok' : s.conf.sudo === 'none' ? 'not-allowed' : `reject:${2 + ask()}`;
      }, midSudo, () => 'unsent', () => 'cut'),
      trySu: su, trySuDropped: su,
      verifyHash: (p) => step(() => {
        s.note('hash', p.account, p.value);
        if (!s.raise(user, p, 'hash')) return p.escalation === 'sudo' ? 'unknown:3' : p.escalation === 'su' ? 'unknown:1' : 'unknown';
        return !s.conf.hash ? 'unknown' : s.acc[p.account] === p.value ? 'ok' : 'reject';
      }, () => midRaise(p), () => 'unknown', lost),
      change: (p) => step(() => { if (!s.raise(user, p, 'change')) return { ok: false, code: 'auth-reject' }; s.set(p.account, p.newValue); return { ok: true, hashChanged: true }; }, () => midRaise(p), halt, lost),
      rekey() {}, async close() {},
    };
  };
  const enter = async (t, a, pw, keep) => {
    const s = srvOf(t); const c = s.conf.down ? 'none' : s.cut(); if (c === 'none') return { login: 'unreachable', sent: false };
    const w = s.login(a, pw); if (c) { s.log.push('끊김'); return { login: 'timeout', sent: true }; }
    return w === 'two' ? { login: 'more-auth', accepted: true, code: 'more-auth', sent: true } : { login: w, sent: true, ...(w === 'ok' && keep ? { session: session(s, a) } : {}) };
  };
  return { errorKinds: {}, open: (t, a, pw) => enter(t, a, pw, true), validate: (t, a, pw) => enter(t, a, pw, false) };
}

/**
 * **옛 판본 엣지의 엔진**(v3.122 의 걸음을 옮긴 것 · 리눅스만): 누구의 비밀번호를 묻는지 보지 않고 로그인 값을 sudo 에 먼저 넣고, 답이 분명한 시도만 싣고, sudo · 새 값의 확인 · 검증에서 넣은 것은 알려 주지 않는다.
 * 긴 훑기에서 그 판의 진짜 엔진과 같은 씨앗으로 맞춰 보았다(결과 · 서버가 센 수가 같다).
 */
function oldEngine(mode, t, s) {
  const out = (state, reason = '', more = {}) => ({ key: t.key, state, reason, attempts, ms: 1, ...more }); const attempts = [];
  const login = (a, pw) => (s.conf.down ? 'unreachable' : { ok: 'ok', reject: 'reject', two: 'reject' }[s.login(a, pw)]);
  const su = (a, pw) => { const w = s.su(a, pw); return w === 'pw-unasked' ? 'ok' : w; };   // 옛 엔진은 묻지 않은 것을 가리지 못했다
  if (mode === 'verify') {
    const accounts = []; let via = '';
    for (const v of t.verify) {
      let w = 'error';
      if (v.direct || !t.via) { const same = v.direct && t.via?.account === v.account && t.via.value === v.value; w = same ? (via ||= login(v.account, v.value)) : login(v.account, v.value); }
      else if (t.viaRejected !== true) { via ||= login(t.via.account, t.via.value); w = via === 'ok' ? su(v.account, v.value) : via === 'reject' ? 'error' : via; }
      accounts.push({ account: v.account, login: w, state: w === 'ok' ? 'changed' : w === 'reject' ? 'check' : 'verify-pending' });
      if (w === 'unreachable') break;
    }
    const states = accounts.map((a) => a.state);
    return { key: t.key, state: states.includes('check') ? 'check' : states.includes('verify-pending') || accounts.length < t.verify.length ? 'verify-pending' : 'changed', accounts, ...(via === 'ok' || via === 'reject' ? { via: { account: t.via.account, login: via } } : {}), ms: 1 };
  }
  let me = null;
  for (const tr of t.tries) {
    const w = login(tr.account, tr.value); if (w === 'unreachable') return out('unreachable', 'network', { survey: { login: w } });
    attempts.push({ account: tr.account, fp: tr.fp, result: w }); if (w === 'ok') { me = tr; break; }
  }
  if (!me) return out('mismatch', t.budgetHit ? 'budget' : 'auth-reject', { survey: { login: 'reject' } });
  const user = me.account; let loginPw = me.value; let rootPw = ''; let rootFp = '';
  let escalation = user === 'root' ? 'root' : s.conf.sudo === 'nopasswd' ? 'sudo-nopasswd' : 'none';
  if (escalation === 'none') { s.note('sudo', user, loginPw); if (s.sudo(user, loginPw, s.conf.tally ? 3 : 2, 'old-sudo')) escalation = 'sudo'; }
  if (escalation === 'none') for (const rt of t.rootTries || []) {
    const w = su('root', rt.value); if (w === 'error') break;
    attempts.push({ account: SU_ROOT, fp: rt.fp, result: w }); if (w === 'ok') { escalation = 'su'; rootPw = rt.value; rootFp = rt.fp; break; }
  }
  const uniq = (l) => [...new Set(l)]; const want = t.want || {}; const has = (a) => s.acc[a] != null; const extra = want.extra || [];
  const wanted = uniq([...(want.root ? ['root'] : []), ...(want.login !== false ? [user] : []), ...extra]); const accounts = wanted.filter(has);
  const survey = { login: 'ok', family: 'linux', account: user, fp: me.fp, escalation, isAdmin: null, isDc: null, isLocal: Object.fromEntries(uniq(['root', user, ...extra]).map((a) => [a, has(a) ? 'local' : 'missing'])), uses: {}, builtinAdmin: '', domain: null,
    cls: escalation === 'root' ? 'root-direct' : escalation === 'none' ? 'no-escalation' : user === 'admin' ? 'admin-escalate' : 'custom-escalate', ...(rootFp ? { rootFp } : {}), accounts, skippedAccounts: wanted.filter((a) => !has(a)).map((account) => ({ account, why: 'account-missing' })) };
  const exclude = escalation === 'none' ? 'no-escalation' : accounts.length ? '' : 'account-missing';
  if (mode === 'precheck' || exclude) return out(exclude ? 'excluded' : 'pending', exclude, { survey });
  const todo = accounts.filter((a) => !(t.done || []).includes(a)); const order = [...todo.filter((a) => a !== user), ...todo.filter((a) => a === user)];
  if (!order.length || order.some((a) => !t.plan?.[a])) return out('failed', 'plan-missing', { survey });
  const res = [];
  for (const account of order) {
    const self = account === user; const value = t.plan[account]; const before = self ? loginPw : account === 'root' ? rootPw : ''; const oldFp = self ? me.fp : account === 'root' && rootFp ? rootFp : null;
    const change = (v) => { const up = s.raise(user, { escalation, loginPw, rootPw }, 'old-change'); if (up) s.set(account, v); return up; };
    if (!change(value)) { res.push({ account, state: 'failed', reason: s.conf.silent && escalation === 'su' ? 'change-error' : 'auth-reject', oldFp }); break; }
    const w = self ? login(account, value) : su(account, value); let state = w === 'ok' ? 'changed' : w === 'reject' ? 'check' : 'verify-pending'; let reason = w === 'ok' ? '' : w === 'reject' ? 'verify-reject' : 'network';
    if (w === 'ok') { if (self) loginPw = value; if (account === 'root' && rootPw) rootPw = value; }
    if (state === 'check') { if (!before) reason = 'old-unknown'; else if (change(before)) state = 'reverted'; }
    res.push({ account, state, reason, oldFp }); if (state !== 'changed') break;
  }
  const touched = res.map((r) => r.state); const rest = order.filter((a) => !res.some((r) => r.account === a)); for (const account of rest) res.push({ account, state: 'pending', reason: '', oldFp: null });
  const state = ['reverted', 'check', 'sent', 'verify-pending', 'failed', 'changed'].find((x) => touched.includes(x));
  return out(state, state === 'changed' ? '' : res.find((r) => r.state === state)?.reason || '', { survey, accounts: res });
}

/** @param {{oldRun?:(batch:{mode:string, targets:object[]}, srvOf:(t:object)=>Pam)=>Promise<object[]>}} [o] oldRun = 옛 엣지를 그 판의 진짜 엔진으로 돌린다(긴 훑기에서만 — 저장소에는 옛 판이 없다) */
export async function pwModel(tag, { oldRun = async (batch, srvOf) => batch.targets.map((t) => oldEngine(batch.mode, t, srvOf(t))) } = {}) {
  const B = await pwBox(tag); const { O, R, X, E, L, St, db } = B; const Rec = await import('../src/pwrotate/records.js'); const { openStrict } = await import('../src/pwrotate/vault.js');
  const real = Date.now; let off = 0; Date.now = () => real() + off;
  const servers = new Map(); const srvOf = (t) => servers.get(t.host); const channel = newChannel(srvOf); let seq = 0;

  /** 처음부터 — 설정을 두고 가짜 서버 한 대를 만든다. exec = 'edge:<이름>' 이면 엣지가 맡는다. */
  async function scene(set, conf, acc, { exec = 'local' } = {}) {
    await B.reset(set); X._setChannelsForTest(() => ({ ssh: channel, guest: channel, winrm: channel, idrac: channel })); servers.clear(); db.run('DELETE FROM survey');
    seq += 1; const t = B.lin(`model-${seq}`, { exec }); const s = new Pam(conf, { ...acc }); s.tick = () => { off += 400; }; servers.set(t.ip, s); return { t, s };
  }
  /** 엣지 노릇 — 실행(`run.done`)이 끝날 때까지 묶음을 가져가 돌린다. lose() 가 참이면 회신하지 않고 회신 시한을 곧바로 지나게 한다. */
  async function edge(run, { old = false, lose = () => false } = {}) {
    let over = false; run.done.finally(() => { over = true; }).catch(() => {});
    let late = null; const keep = globalThis.setTimeout; const catching = (fn) => { globalThis.setTimeout = (cb, ...a) => { late = cb; return keep(cb, ...a); }; try { return fn(); } finally { globalThis.setTimeout = keep; } };   // 회신 시한은 승인할 때 걸린다
    while (!over) {
      const job = catching(() => E.takeEdgeJobs('edge-m', { startAck: true, tls: true, enc: true })[0]); if (!job) { await new Promise((r) => { setImmediate(r); }); continue; }
      if (job.needStart && !catching(() => E.startEdgeJob(job.id, 'edge-m')).go) continue;
      const batch = { mode: job.kind, targets: job.args.targets.map((t) => ({ ...t, ...(job.secretArgs?.targets?.[t.key] || {}) })) };
      const results = old ? await oldRun(batch, srvOf) : await X.runBatch(batch, { concurrency: 1 });
      if (lose()) late(); else E.completeEdgeJob(job.id, 'edge-m', { ok: true, results });
    }
    await run.done;
  }
  /** 포탈이 센 수(계정마다 — root 는 su 까지) — 후보를 고를 때 쓰는 그 함수로(같은 서버의 다른 기록에서 난 것까지). */
  const counted = async (t, windowMs = 60 * MIN) => { const st = await L.attemptState(t.key, { windowMs, family: 'linux', twinKeys: Rec.nearOf(db, t.key, t.twin ? Rec.hintOf(t.key, t.name, t) : null) }); const m = {}; for (const x of [st.rejectsByAccount, st.holdsByAccount]) for (const [a, c] of x) m[sameAcct(a)] = (m[sameAcct(a)] || 0) + c; return m; };

  /**
   * 씨앗 하나 — 서버 · 설정 · 순서를 씨앗이 정한다.
   * @param {number} n @param {{steps?:number, edge?:'no'|'new'|'old'|'mix', cut?:number, lose?:number, drift?:number, twin?:boolean, peer?:number, retry?:number, extra?:number, limits?:number, conf?:object, set?:object, trace?:(...a)=>void}} [o]
   *   cut · lose · drift = 답이 끊김 · 회신 유실 · 서버 쪽이 바뀜의 확률 · twin = 같은 서버가 두 기록(VM 과 등록부)으로 회차에 든다 · peer = 등록 줄을 지우고 다시 등록함(새 번호)의 확률(이때 첫 줄은 등록부의 줄이다) ·
   *   retry · limits = 다시 대기로 · 도중에 시도 상한을 바꿈의 확률 · extra = 추가로 바꾸는 계정(svc)이 있는 서버의 비율
   * @returns {Promise<{bad:string[], over:object[], passed:number|null, way:boolean, seen:object}>} passed = 끝에서 통과까지 걸린 시도 창의 수(길이 없으면 null) · seen = 서버에 넣은 것의 수
   */
  async function seed(n, { steps = 22, edge: how = 'no', cut = 0, lose = 0, drift = 0, twin = false, peer = 0, retry = 0, extra = 0, limits = 0, conf: fixed = {}, set: fixedSet = {}, trace = () => {} } = {}) {
    const rand = rng(n); const one = (l) => l[Math.floor(rand() * l.length)]; const hit = (p) => rand() < p; const oldToo = how === 'old' || how === 'mix';
    const bad = []; const over = []; const seen = {}; const past = []; let cur = ''; let quiet = false; let old = false; let op = null;
    const set = { perAccountTries: one([1, 2, 2, 3]), perTargetTries: one([2, 3, 3, 5]), tryWindowMin: 60, reverifyHours: 24, ...fixedSet };
    const suHow = () => { const k = one(['ok', 'ok', 'ok', 'blocked', 'trust']); return k === 'trust' && oldToo ? 'ok' : k; };   // 알고 남긴 것: 옛 엔진은 묻지 않고 열린 su 도 '맞음' 이라고 답한다 — 그 답만으로는 root 의 횟수가 0 이 됐는지 알 수 없다
    const conf = { tally: hit(0.5), sudo: one(['none', 'none', 'own', 'target', 'target', 'nopasswd', 'otp']), su: suHow(), silent: hit(0.3), hash: hit(0.7), rootDirect: hit(0.3), two: new Set(hit(0.12) ? ['admin'] : []), sees: hit(0.5), blind: hit(0.3), denyAfter: new Set(hit(0.12) ? [one(['root', 'admin'])] : []), ...fixed };
    const { t, s } = await scene(set, conf, { root: one(CANDS.slice(0, 4)), admin: one(CANDS.slice(0, 3)), ...(hit(0.4) ? { ops: one(CANDS) } : {}), ...(extra && hit(extra) ? { svc: one([...CANDS, 'Svc-Own-0009!']) } : {}) }, { exec: how === 'no' ? 'local' : 'edge:edge-m' });
    const bmOf = (k) => ({ ...t, key: `bm:${t.moref}${k ? `-${k}` : ''}`, reg: `bm:${t.moref}${k ? `-${k}` : ''}`, kind: 'bm-linux', channel: 'ssh', moref: '', seat: { host: t.ip, spot: `p\n${t.ip}\n22` }, was: [], twin: null });
    const link = (a, b) => { a.twin = { key: b.key, name: b.name, hostName: '' }; b.twin = { key: a.key, name: a.name, hostName: '' }; };
    let regs = 0; const rows = peer ? [bmOf(0)] : [t]; if (twin) { rows.push(peer ? t : bmOf(0)); link(rows[0], rows[1]); }
    const all = [...rows]; const hands = new Set([...CANDS, ...Object.values(s.acc)]); const byHand = new Set();   // all = 지금까지 이 서버를 가리킨 줄 전부 · hands = 회차가 만들지 않은 값
    const from = () => Date.now() - set.tryWindowMin * MIN; const preOf = (r) => (op && B.row(op, r.key) ? B.pre(op, r) : ['', '']); const stOf = (r) => (op && B.row(op, r.key) ? B.st(op, r) : ['', '']); const state = () => stOf(rows[0])[0];
    s.rand = rand; s.cut = () => (!quiet && !old && hit(cut) ? one(['late', 'mid', 'none']) : '');
    s.onFail = (a, why) => { const c = s.count(a, from()); if (c > set.perAccountTries) over.push({ who: a === 'root' ? 'root' : 'login', by: c - set.perAccountTries, cap: set.perAccountTries, chain: s.f[a].slice(-c).map((x) => x.why).join('+'), step: cur }); void why; };
    const known = async (a) => { const out = new Set(); for (const r of all) for (const x of [...db.all('SELECT cur, plan, prev FROM ledger WHERE key = ? AND account = ?', r.key, a).flatMap((l) => [l.cur, l.plan, l.prev]), ...db.all('SELECT value FROM ledger_hist WHERE key = ? AND account = ?', r.key, a).map((h) => h.value)]) if (x) out.add(openStrict(x).value); return out; };
    const safe = async () => {
      for (const a of Object.keys(s.acc)) if (!hands.has(s.acc[a]) && !(await known(a)).has(s.acc[a])) bad.push(`④ ${cur} 뒤 ${a}: 서버의 값이 포탈 어디에도 없다`);
      // 다른 줄로 보낸 변경의 결과를 아직 모르는 계정은 뺀다 — 그 줄이 '결과 모름' 이라고 말하고 있고, 확인되면 이 줄에 표지가 붙는다
      const open = new Set(all.flatMap((r) => db.all("SELECT account FROM ledger WHERE key = ? AND plan IS NOT NULL AND phase != 'planned'", r.key).map((l) => l.account)));
      for (const r of all) for (const l of db.all("SELECT account, cur FROM ledger WHERE key = ? AND phase = 'verified' AND plan IS NULL AND cur IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ledger_stale x WHERE x.key = ledger.key AND x.account = ledger.account)", r.key)) if (!open.has(l.account) && !byHand.has(l.account) && s.acc[l.account] !== openStrict(l.cur).value) bad.push(`⑤ ${cur} 뒤 ${r.key} ${l.account}: 원장이 ‘검증됨’ 이라는 값이 서버의 값이 아니다`);
    };
    const check = async () => { await safe(); if (s.byTrust) { bad.push(`⑥ ${cur} 뒤: 묻지 않는 su 로 root 가 됐다(${s.byTrust})`); s.byTrust = ''; } for (const r of rows) { if (peer && !(op && B.row(op, r.key))) continue; const m = await counted(r); for (const a of Object.keys(s.acc)) { const c = s.count(a, from()); if (c > (m[a] || 0)) bad.push(`① ${cur} 뒤 ${r.key} ${a}: 서버 ${c} > 포탈 ${m[a] || 0} (${s.f[a].map((x) => x.why).join('+')})`); } } };
    const act = async (what, fn) => {
      cur = `${past.length}번째 ${what}`; past.push(what); s.log = []; let err = null;
      try { const r = await fn(); if (r?.done) { if (how === 'no') await r.done; else await edge(r, { old, lose: () => !quiet && lose > 0 && hit(lose) }); } }
      catch (e) { err = e; if (!(Number(e?.status) >= 400)) bad.push(`던짐 ${cur}: ${String(e?.stack || e).slice(0, 300)}`); }   // 할 것이 없다는 거절(400대)은 괜찮다
      for (const l of s.log) { const w = l.split(' ')[0]; seen[w] = (seen[w] || 0) + 1; }
      trace(cur, old ? '(옛)' : '', err?.message || '', s.log.join(' · '), op ? rows.map((r) => `${preOf(r).join('/')} ${stOf(r).join('/')}`) : '', JSON.stringify(Object.fromEntries(Object.keys(s.acc).map((a) => [a, s.count(a, from())]))));
      await check();
    };
    const open = (name, o) => act('회차', async () => { op = (await B.mk(`${name} ${n}-${seq}-${past.length}`, rows, o)).id; });
    const wave = async () => { if (!rows.some((r) => preOf(r)[0] === 'pending')) return; await act('새 값', () => B.plan(op)); await act('단계', () => R.startWave(op, { by: 'alice', ackAttention: true })); };
    const shut = async () => { await act('닫기', () => R.closeOp(op)); if ((await O.opRow(op))?.status !== 'open') op = null; };
    const auto = () => act('자동', async () => { const cfg = (await O.opRow(op))?.cfg; if (!cfg?.reverifyAt || cfg.reverifiedAt) return null; if (cfg.reverifyAt > Date.now()) off += cfg.reverifyAt - Date.now() + MIN; return R.startVerify(op, { re: true, auto: true }); });
    const mutate = () => act('서버가 바뀜', async () => {
      const k = one(['root', 'sudo', 'su', 'two', 'rootDirect', 'down', 'lock']); const a = one(['root', 'admin']);
      if (k === 'root') { s.acc.root = one([...CANDS, 'By-Hand-0001!']); hands.add(s.acc.root); byHand.add('root'); } else if (k === 'sudo') conf.sudo = one(['none', 'own', 'target', 'otp']); else if (k === 'su') conf.su = suHow();
      else if (k === 'two') conf.two = conf.two.size ? new Set() : new Set(['admin']); else if (k === 'down') conf.down = !conf.down; else if (k === 'lock') { if (s.deny.has(a)) s.deny.delete(a); else s.deny.add(a); }   // 다른 곳의 실패로 잠겼다 풀린 계정 — 맞는 값도 거부된다
      else conf.rootDirect = !conf.rootDirect;
    });
    trace(n, JSON.stringify({ ...conf, two: [...conf.two], denyAfter: [...conf.denyAfter] }), JSON.stringify(set), Object.entries(s.acc).map(([a, v]) => `${a}=${CANDS.indexOf(v) + 1}`).join(' '));

    for (let i = 0; i < steps; i += 1) {
      old = how === 'old' || (how === 'mix' && hit(0.5)); if (hit(drift)) await mutate();
      if (!op) { await open('모형', { candidates: [...CANDS].sort(() => rand() - 0.5).slice(0, 2 + Math.floor(rand() * 4)), accounts: { linuxLogin: one([['root', 'admin'], ['admin'], ['admin', 'root'], ['root', 'ops', 'admin']]), root: true, loginSelf: hit(0.7), ...(s.acc.svc != null ? { extra: ['svc'] } : {}) } }); continue; }
      if (retry && hit(retry)) { await act('다시 대기로', () => R.retryTargets(op, rows.map((r) => r.key))); continue; }
      if (limits && hit(limits)) { await act('상한 바꿈', async () => { Object.assign(set, { perAccountTries: one([1, 2, 3]), perTargetTries: one([2, 3, 5]) }); await St.saveSettings({ ...St.loadSettings(), ...set }); }); continue; }
      if (peer && hit(peer)) { await act('다시 등록', async () => { regs += 1; const nw = bmOf(regs); if (rows.length > 1) link(nw, rows[1]); rows[0] = nw; all.push(nw); }); if (hit(0.7) && B.row(op, all.at(-2).key)) await shut(); continue; }   // 대개는 앞 줄로 돌던 회차를 닫고 새로 만든다
      const k = rand();
      if (state() === 'pending' && preOf(rows[0])[0] === 'pending' && hit(0.5)) await wave();
      else if (state() === 'changed' && hit(0.3)) await shut();
      else if (k < 0.34) await act('점검', () => R.startPrecheck(op, hit(0.3) ? { all: true } : {}));
      else if (k < 0.56) await wave();
      else if (k < 0.68) await act('검증', () => R.startVerify(op));
      else if (k < 0.74) await act('재검증', () => R.startVerify(op, { re: true }));
      else if (k < 0.80) await auto();
      else if (k < 0.84) await shut();
      else { off += Math.floor((5 + rand() * 65) * MIN); await check(); }
    }

    // ③ 이제부터는 끊기지 않고 바뀌지 않는다. 결론이 나지 않은 회차는 사람이 하는 대로 정리한다 — 검증해 보고, 그래도 모르면 '바뀌지 않음' 으로
    quiet = true; old = how === 'old'; conf.down = false; let passed = null; if (op) await shut();
    const held = (key) => db.all('SELECT DISTINCT plan_op AS o FROM ledger WHERE key = ? AND plan IS NOT NULL', key).map((r) => r.o);
    for (const { key } of all) for (const o of held(key)) { op = o; off += 61 * MIN; await act('검증', () => R.startVerify(op)); if (held(key).includes(op)) {
      for (const l of db.all('SELECT account, plan FROM ledger WHERE key = ? AND plan_op = ? AND plan IS NOT NULL', key, op)) if (openStrict(l.plan).value === s.acc[l.account]) byHand.add(l.account);   // 실은 새 값이 들어가 있는데 사람이 '바뀌지 않음' 이라고 한다 — 그 뒤 원장이 앞 값을 지금 값이라 하는 것은 사람의 말대로다(⑤ 를 보지 않는다)
      await act('미변경 정리', () => R.resolveUnchanged(op, key));
    } }
    off += 61 * MIN; s.deny.clear(); conf.denyAfter = new Set();
    await open('끝', { candidates: CANDS, accounts: { linuxLogin: ['admin'], root: true, loginSelf: true, ...(s.acc.svc != null ? { extra: ['svc'] } : {}) } });
    /** 그 기록으로 길이 있는가 — 넣어 볼 수 있는 값은 후보이거나 원장이 아는 값이고, 예전에 거부된 적이 없는 것이다(그때는 틀린 값이었어도 한 번 거부된 조합은 다시 넣지 않는 것이 규칙이다). */
    const open3 = [];
    for (const r of rows) {
      const st = await L.attemptState(r.key, { windowMs: 60 * MIN, family: 'linux' });
      const peers = Rec.peersOf(db, r.key);
      const usable = async (a, as = a) => { const v = s.acc[a]; const id = `${as}\n${await L.fingerprint(v)}`; return (CANDS.includes(v) || (await L.currentValue(r.key, a)).value === v || (peers.length > 0 && (await L.peerValue(r.key, a, 'linux', peers)) === v)) && (!st.rejected.has(id) || st.okBefore.has(id)); };
      if (!conf.two.has('admin') && await usable('admin') && (['own', 'nopasswd'].includes(conf.sudo) || (conf.su === 'ok' && await usable('root', SU_ROOT)))) open3.push(r);   // 묻지 않는 su('trust')는 길이 아니다(⑥)
    }
    const way = open3.length > 0;
    // 사람이 하는 대로 — 고르지 않고 창마다 [사전 점검] 을 다시 누른다. 같은 서버의 두 줄은 시도 상한을 나눠 쓰므로 차례(실행기가 정한다)가 틀리면 한 줄이 영영 밀린다
    const max = 16; let w = 0; for (; w < max && open3.some((r) => preOf(r)[0] !== 'pending'); w += 1) { off += 61 * MIN; await act('점검', () => R.startPrecheck(op, {})); }
    for (const r of open3) if (preOf(r)[0] !== 'pending') bad.push(`③ ${r.key} 시도 창 ${max}개 안에 통과하지 못함: ${preOf(r).join('/')}`);
    if (way) passed = w;
    await R.closeOp(op).catch(() => {});
    return { bad, over, passed, way, seen: { ...seen, changed: s.changed } };
  }
  return { ...B, scene, edge, counted, seed, wait: (ms) => { off += ms; }, close() { Date.now = real; X._setChannelsForTest(null); } };
}
