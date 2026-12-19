/**
 * v3.78 OS 보안 점검 — 디버깅 5회차 R 묶음(반증 4회차: 중간 R4-A · 낮음 R4-B · R4-C · R4-L3 · R4-L5~L8) 회귀.
 *
 *  R4-A '근거 없음' vCenter 정지 — 문턱 3(6회차: 5회차의 문턱 5 · 의심 vCenter 문 1 · 수동 식힘 면제를 되돌림 — 반증 R5-A · R5-B) · 사유 · 회차 노트를
 *       사실대로(30분 뒤 지금 점검) · 회복 경로(30분 뒤 수동 한 번 — N13)를 기본 크기에서 고정 · R5-A 장면(계정 문이 1에 굳지 않음) · R5-B 장면(거부 수 3 · 이은 수동 0).
 *  R4-B 그 vCenter 에서 통하면 세대와 무관하게 그 vCenter 의 근거 없음 기록을 지움.
 *  R4-C 확인할 세션이 닫혔으면 다시 로그인해 확인(vCenter 인증 정지면 로그인하지 않음 · 다시 로그인한 세션은 로그아웃).
 *  R4-L3 멈춘 회차는 확인 호출을 보내지 않음 · R4-L6 올리기 단계의 넓은 'authentication' 글은 계정 거부가 아님 ·
 *  R4-L7 살아남은 변이(M8 · M11 · M12 · N1 · N3) 고정.
 */
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';

process.env.AUTH_ENABLED = 'true';
const { config } = await import('../src/config.js');
const SVC = await import('../src/ossec/service/main.js');
const RUN = await import('../src/ossec/runner.js');
const CLI = await import('../src/ossec/client.js');
const OSSEC_MODE = await import('../src/ossec/mode.js');
const ACCT = await import('../src/ossec/acctGate.js');
const GOPS = await import('../src/gpu/guestops.js');
const { FAILURE_TEXT } = await import('../src/ossec/service/handlers.js');
const { gpuAuthGuard, guestAccountStopDev, isGpuAuthError } = await import('../src/gpu/sshCollect.js');
const { vcAuthGuard } = await import('../src/vcenter/restClient.js');
const { resolveVmCreds } = await import('../src/gpu/settings.js');

const CHILD = () => ({ mode: 'child', reason: 'demo' });
OSSEC_MODE._setOssecModeForTest(CHILD);
const svc = await SVC.startService({ configDir: config.configDir, dbFile: path.join(config.configDir, 'ossec.db'), log: { log() {}, warn() {} } });
test.after(async () => { RUN._setRunnerDepsForTest(null); OSSEC_MODE._setOssecModeForTest(null); await svc.close().catch(() => {}); });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const T = 60_000;
const waitIdle = async () => { for (let i = 0; i < 12000 && RUN.runnerStatus().running; i++) await sleep(10); };
let iuSeq = 50000;
const IU = () => { iuSeq += 1; return `4200${String(iuSeq).padStart(4, '0')}-0000-0000-0000-${String(iuSeq).padStart(12, '0')}`; };
const vmOf = (vcId, name) => ({ id: `${vcId}:${name}`, vcenterId: vcId, name, guestOS: 'Rocky Linux', powerState: 'POWERED_ON', toolsStatus: 'RUNNING', template: false, host: 'h', instanceUuid: IU() });
const okOut = (nonce) => [`OSSEC1 H nonce=${nonce} pid=1 os=linux uid=0 v=1`, 'OSSEC1 V L-AC-01 count 0', 'OSSEC1 V L-AC-01 names ', 'OSSEC1 V L-AC-04 names root', 'OSSEC1 END'].join('\n');
const nonceOf = (text) => /N=([0-9a-f]{16})/.exec(text)?.[1];
const authE = () => Object.assign(new Error('게스트 로그인 실패: InvalidGuestLogin'), { authFailed: true, guestAuth: true });
const q = (view, params) => CLI.ossecCall('query', { view, scope: { vcenters: null }, detail: true, params });
const setCfg = async ({ conc = 4, enabled = false } = {}) => { const c = await CLI.ossecCall('config', { op: 'get' }); await CLI.ossecCall('config', { op: 'set', actor: 'a', req: { op: 'schedule', rev: c.rev, enabled, schedule: c.schedule, concurrency: conc, targetTimeoutSec: 60 } }); };
const quietly = async (fn) => { const ow = console.warn; const ol = console.log; console.warn = () => {}; console.log = () => {}; try { return await fn(); } finally { console.warn = ow; console.log = ol; } };
// 10회차 C4(사용자 결정 '정지 VM 은 기본 건너뜀'): 수동 전체 회차의 기본은 VM 정지 대상을 건너뛴다(실패 코드 vm-stopped). 이 묶음의 시험은 그 전에 쓴 것으로
//   '수동은 정지 대상도 맨 뒤에 시도' 를 전제로 대상 수 · 식힘 노트를 센다 — 그 길은 이제 retryStopped: true(화면의 '정지 대상도 다시 시도')라 그것을 기본으로 넘긴다.
//   기본(건너뜀) 길은 ossecDbg10R 이 고정한다.
const runOnce = (o = {}) => quietly(async () => { const r = await RUN.startRun({ actor: 't', trigger: 'manual', retryStopped: true, ...o }); if (r.ok) { await r.done; await waitIdle(); } return r; });
const lastNote = async () => { const runs = (await q('runs', {})).runs || []; return String(runs.sort((a, b) => b.started - a.started)[0]?.note || ''); };

/**
 * 세션을 흉내 내는 vCenter 클라이언트 — 진짜 VimSoapClient 의 계약(로그아웃은 맡은 뒷일을 기다림 · 로그아웃 뒤 호출은 실패)만.
 * 진짜 클라이언트의 뒷일 기다리기는 ossecDbg4R R3-A 시험이 HTTP 흉내 서버로 고정한다.
 */
const vcStat = { logins: {}, logouts: {}, logoutCalls: {}, tries: {}, fail: new Map() };
const resetVc = () => { vcStat.logins = {}; vcStat.logouts = {}; vcStat.logoutCalls = {}; vcStat.tries = {}; vcStat.fail.clear(); };
class FakeVc {
  constructor(vc) { this.vc = vc; this.held = new Set(); this.alive = false; }
  async login() {
    // 8회차: 차례를 시험이 정한다 — waitFor 가 참이 될 때까지(10초 안) 로그인을 미룬다(계정 문 밖에서 기다리므로 다른 vCenter 를 막지 않음).
    //   2026-12-19(CI 흔들림 디버깅 · 반증): 로그인 지연 시간(loginMs)으로 차례를 정하던 틀은 지웠다 — 바쁜 CI 에서 차례가 뒤집히면 시험이 깨지기만 하는 게
    //   아니라 회귀를 놓치고 통과했다(R4-L3: 확인 호출 차단을 없애는 변이가 대상 지연 150ms 에서 통과). 차례는 waitFor(그 회차의 사실)로만 정한다.
    if (typeof this.vc.waitFor === 'function') for (let i = 0; i < 1000 && !this.vc.waitFor(); i++) await sleep(10);
    vcStat.tries[this.vc.id] = (vcStat.tries[this.vc.id] || 0) + 1;
    const f = vcStat.fail.get(this.vc.id);
    if (f === 'auth') throw Object.assign(new Error('Cannot complete login due to an incorrect user name or password.'), { authFailed: true });
    if (f === '503') throw new Error('HTTP 503 Service Unavailable');
    this.alive = true; vcStat.logins[this.vc.id] = (vcStat.logins[this.vc.id] || 0) + 1;
  }
  holdLogout(p) { const h = Promise.resolve(p).then(() => {}, () => {}); this.held.add(h); h.then(() => this.held.delete(h)); return p; }
  async logout() { vcStat.logoutCalls[this.vc.id] = (vcStat.logoutCalls[this.vc.id] || 0) + 1; await Promise.allSettled([...this.held]); if (this.alive) vcStat.logouts[this.vc.id] = (vcStat.logouts[this.vc.id] || 0) + 1; this.alive = false; }
}
/**
 * vCenter 여럿 · 계정 하나 또는 vCenter 마다 — bad(이름) 거부 · 그 밖 통과. 섞기는 이름순(random 0.999999).
 * st.rejBy · st.okBy(vCenter 마다) · st.checks(확인 호출) · st.checkDead(로그아웃한 세션으로 간 확인).
 */
function harness({ tag, vcs, bad = new Set(), same = true, okMs = 10, badMs = 2, validateMs = 0, onCall = null }) {
  const VCS = vcs.map(([id, n, o]) => ({ id: `${tag}${id}`, host: 'x', n, ...(o || {}) }));
  const vms = []; for (const v of VCS) for (let i = 0; i < v.n; i++) vms.push(vmOf(v.id, `${v.id}-${String(i).padStart(3, '0')}`));
  const st = { rejBy: {}, okBy: {}, calls: 0, checks: 0, checkDead: 0, rej: 0, active: 0, peakAfter: 0, marked: false, order: [] };
  const vcOfName = (nm) => nm.slice(0, nm.lastIndexOf('-'));
  const nameOf = (m) => String(m).split(':').pop();
  const deps = {
    isMockMode: () => false, resolveVmCreds, gpuGuestSettingsLoadError: () => null, random: () => 0.999999, VimSoapClient: FakeVc,
    loadVcenterConfig: () => ({ vcenters: VCS }), getSnapshot: () => ({ vcenters: VCS.map((v) => ({ id: v.id, status: 'ok' })), hosts: [], vms }),
    loadGpuGuestSettings: () => ({ vcenters: Object.fromEntries(VCS.map((v, i) => [v.id, { username: same ? `scan-${tag}` : `scan-${tag}${i}`, password: 'pw' }])) }),
    async validateGuestCreds(c, m) {
      st.checks += 1;
      if (validateMs) await sleep(validateMs);
      if (!c.alive) { st.checkDead += 1; throw new Error('The session is not authenticated.'); }   // 로그아웃한 세션 — 판정 못 함
      if (bad.has(nameOf(m))) { st.rej += 1; throw authE(); }
      return true;
    },
    async runGuestScript(c, m, cr, text) {
      const nm = nameOf(m); const vc = vcOfName(nm); st.calls += 1; st.order.push(nm);
      if (onCall) await onCall(nm, st);
      st.active += 1; if (st.marked) st.peakAfter = Math.max(st.peakAfter, st.active);
      try {
        if (bad.has(nm)) { await sleep(badMs); st.rej += 1; st.rejBy[vc] = (st.rejBy[vc] || 0) + 1; throw authE(); }
        await sleep(okMs);
      } finally { st.active -= 1; }
      st.okBy[vc] = (st.okBy[vc] || 0) + 1;
      return { ok: true, ended: true, exitCode: 0, stdout: okOut(nonceOf(text)), stderr: '' };
    },
  };
  const creds = (vcId) => deps.loadGpuGuestSettings().vcenters[vcId];
  const recOf = (vcId) => gpuAuthGuard.peekAuthStop(guestAccountStopDev(vcId, creds(vcId)));
  const goodIn = (vcId) => vms.filter((v) => v.vcenterId === vcId && !bad.has(v.name)).length;
  const reset = () => { st.rejBy = {}; st.okBy = {}; st.calls = 0; st.checks = 0; st.checkDead = 0; st.rej = 0; st.peakAfter = 0; st.marked = false; st.order = []; };
  return { VCS, vms, st, deps, recOf, goodIn, reset, id: (k) => `${tag}${k}` };
}
const names = (vcId, idx) => idx.map((i) => `${vcId}-${String(i).padStart(3, '0')}`);

/* ═════════ 6회차 — 문턱 3 · 잠금 상한 · R5-A · R5-B ═════════ */
test('6회차 되돌림 — 상태 기계: 어딘가 통한 키도 그 vCenter 연속 3에서 그 vCenter 만 멈춤(문턱 5 없음) · 멈춘 뒤 문은 다음 통함에서 다시 넓어짐(의심 vCenter 로 굳지 않음)', () => {
  const b = ACCT.createAcctBook({ concurrency: 4 });
  const g = b.of('r6');
  const s0 = b.begin(g, 'A', {}); b.succeed(g, 'A', s0, { vcId: 'A', moref: 'a', creds: {} }); b.end(g, 'A');
  let last = null;
  for (let i = 0; i < 3; i++) { b.begin(g, 'B', {}); last = b.reject(g, 'B', 'x'); if (i < 2) b.end(g, 'B'); }
  assert.deepEqual(last.vcStop, ['B'], '셋째 거부에서 B 만 멈춤');
  assert.equal(last.confirm, true, '계정 연속 3 — 확인도');
  b.confirmed(g, 'ok'); b.end(g, 'B');
  assert.equal(b.blocked(g, 'B'), 'vc-stopped'); assert.equal(b.blocked(g, 'A'), null);
  // 확인이 통하면 문은 곧바로 동시 수로(5회차의 '의심 vCenter 동안 1' 이 없음)
  return Promise.all([0, 1, 2, 3].map(() => b.acquire(g))).then((rel) => { assert.equal(g.active, 4, `문 ${g.active}`); rel.forEach((r) => r()); });
});

test('R5-A 장면 — 같은 계정 · 큰 vCenter 셋(정상) + 거부 VM 3대뿐인 작은 vCenter → 작은 vCenter 가 멈춘 뒤에도 동시 수가 1에 굳지 않음 · 정상 전부', { timeout: 60_000 }, async () => {
  await setCfg({ conc: 4, enabled: true });
  gpuAuthGuard._resetForTest();
  const tag = 'r5a-';
  const h = harness({ tag, vcs: [['S', 3], ['B1', 40], ['B2', 40], ['B3', 40]], bad: new Set(names(`${tag}S`, [0, 1, 2])), okMs: 15 });
  // 차례(2026-12-19 — 예전 로그인 지연 30ms): 큰 vCenter 셋은 작은 vCenter 의 거부 셋이 다 난 뒤에 로그인 — 큰 쪽의 일이 모두 '멈춘 뒤' 로 잰다
  for (const v of h.VCS.slice(1)) v.waitFor = () => h.st.rej >= 3;
  h.deps.runGuestScript = ((orig) => async (c, m, ...a) => { if (h.st.rej >= 3) h.st.marked = true; return orig(c, m, ...a); })(h.deps.runGuestScript);
  RUN._setRunnerDepsForTest(h.deps);
  await runOnce({ trigger: 'schedule' });
  assert.equal(h.st.rejBy[h.id('S')], 3);
  for (const k of ['B1', 'B2', 'B3']) assert.equal(h.st.okBy[h.id(k)], 40);
  assert.ok(h.st.peakAfter >= 3, `작은 vCenter 가 멈춘 뒤 동시 수 최대 ${h.st.peakAfter}(굳으면 1)`);
  await setCfg({ conc: 4, enabled: false });
});

test('R5-B 장면 — 같은 계정을 vCenter 하나가 통째로 거부: 주기 3 · 바로 이은 수동 세 번 0 · 0 · 0(30분 식힘 · 노트에 몇 분 뒤) · 40분 뒤 수동 3', { timeout: 60_000 }, async () => {
  await setCfg({ conc: 1, enabled: true });
  gpuAuthGuard._resetForTest();
  const tag = 'r5b-';
  const h = harness({ tag, vcs: [['A', 6], ['B', 8]], bad: new Set(names(`${tag}B`, [...Array(8).keys()])) });
  RUN._setRunnerDepsForTest(h.deps);
  const B = h.id('B');
  // 차례(2026-12-19 — 예전 로그인 지연 100ms): B 는 그 회차에 A 의 여섯이 다 통한 뒤에 로그인(계정은 A 에서 통함 → B 만 근거 없음 정지). 회차마다 h.reset 이 센다.
  h.VCS[1].waitFor = () => (h.st.okBy[h.id('A')] || 0) >= 6;
  const base = Date.now();
  await runOnce({ trigger: 'schedule', now: () => base });
  assert.equal(h.st.rejBy[B], 3, `주기 ${h.st.rejBy[B]}`);
  const rec = h.recOf(B);
  assert.ok(ACCT.isVcOnlyStop(rec)); assert.match(rec.reason, /3회/);
  assert.match(await lastNote(), /vCenter 1곳.*점검을 멈춤 — 계정이 맞으면 30분 뒤/);
  // R5-L2: 근거 없음 정지는 수동도 30분 식힌다 — 사유 글이 '지금 점검 한 번으로' 를 바로 약속하지 않는다
  for (const code of ['vc-nobasis', 'acct-unconfirmed']) { assert.match(FAILURE_TEXT[code], /멈춘 지 30분 뒤/); assert.doesNotMatch(FAILURE_TEXT[code], /계정을 고친 뒤/); }
  for (const [i, restart] of [[1, false], [2, true], [3, false]]) {
    if (restart) RUN._setRunnerDepsForTest(h.deps);   // 재시작 흉내 — 디스크 기록만으로
    h.reset(); await runOnce({ now: () => base + i * T });
    assert.equal(h.st.rejBy[B] || 0, 0, `${i}분 뒤 수동 — B 거부 0`);
    assert.equal(h.st.okBy[h.id('A')], 6, 'A 는 돈다');
    assert.match(await lastNote(), /멈춘 지 30분이 안 된 vCenter 의 대상 8개를 건너뜀 — 약 \d+분 뒤부터 다시 시도/);
  }
  h.reset(); await runOnce({ now: () => base + 40 * T });
  assert.equal(h.st.rejBy[B], 3, '40분 뒤 수동 — 다시 3');
  await setCfg({ conc: 4, enabled: false });
});

test('R5-B 장면(규모) — 같은 계정 · vCenter 8곳 중 3곳이 통째로 거부: 곳마다 거부 ≤ max(3, 동시 수) · 이은 수동 0', { timeout: 60_000 }, async () => {
  for (const conc of [1, 4]) {
    await setCfg({ conc, enabled: true });
    gpuAuthGuard._resetForTest();
    const tag = `r5bs${conc}-`;
    const vcs = ['G1', 'G2', 'G3', 'G4', 'G5', 'X1', 'X2', 'X3'].map((k) => [k, 6]);
    const bad = new Set(['X1', 'X2', 'X3'].flatMap((k) => names(`${tag}${k}`, [0, 1, 2, 3, 4, 5])));
    const h = harness({ tag, vcs, bad });
    // 차례(2026-12-19 — 예전 로그인 지연 60ms): 거부하는 셋은 그 회차에 정상 다섯이 다 통한 뒤에 로그인(계정은 통함 → 곳마다 근거 없음 정지).
    //   vCenter 끼리 동시 4 — 정상 다섯이 앞 차례라 기다리는 X 가 G 의 자리를 막지 않는다.
    const G = ['G1', 'G2', 'G3', 'G4', 'G5'].map((k) => h.id(k));
    for (const v of h.VCS.slice(5)) v.waitFor = () => G.every((g) => (h.st.okBy[g] || 0) >= 6);
    RUN._setRunnerDepsForTest(h.deps);
    const base = Date.now();
    await runOnce({ trigger: 'schedule', now: () => base });
    for (const k of ['X1', 'X2', 'X3']) assert.ok((h.st.rejBy[h.id(k)] || 0) <= Math.max(3, conc), `동시 ${conc} · ${k} 거부 ${h.st.rejBy[h.id(k)]}`);
    for (const k of ['G1', 'G2', 'G3', 'G4', 'G5']) assert.equal(h.st.okBy[h.id(k)], 6);
    h.reset(); await runOnce({ now: () => base + 2 * T });
    assert.equal(h.st.rej, 0, `동시 ${conc}: 이은 수동 거부 0`);
  }
  await setCfg({ conc: 4, enabled: false });
});

test('잠금 상한 표(4회차 그대로) — 전부 틀린 같은 계정: vCenter 1 → 3 · 여럿 → 4 · 수동 열 번 잇달아 첫 회차 뒤 0', { timeout: 60_000 }, async () => {
  await setCfg({ conc: 4, enabled: true });
  for (const n of [1, 4]) {
    gpuAuthGuard._resetForTest();
    const tag = `r6all${n}-`;
    const vcs = Array.from({ length: n }, (_, i) => [`V${i}`, 5]);
    const h = harness({ tag, vcs, bad: new Set(vcs.flatMap(([k]) => names(`${tag}${k}`, [0, 1, 2, 3, 4]))) });
    RUN._setRunnerDepsForTest(h.deps);
    const base = Date.now();
    const per = [];
    for (let i = 0; i < 10; i++) { h.reset(); await runOnce({ now: () => base + i * T }); per.push(h.st.rej); }
    assert.deepEqual(per, [n === 1 ? 3 : 4, 0, 0, 0, 0, 0, 0, 0, 0, 0], `vCenter ${n}: ${per.join(',')}`);
  }
  await setCfg({ conc: 4, enabled: false });
});

// 10회차(사용자 결정 '다음 주기에 한 번 다시'): 근거 없음 기록이 있는 vCenter 를 주기 회차가 건너뛰는 것은 멈춘 지 30분 안까지다 — 그 뒤 첫 주기 회차는 한 번 다시 시도한다
//   (ossecDbg10R 이 고정). 그래서 '다음 주기 건너뜀' 을 31분 뒤가 아니라 10분 뒤 주기로 본다(사유 · 노트 단언은 그대로).
test('R4-A 문턱 3(vCenter 마다 다른 계정) · 30분 안 주기는 사유 vc-nobasis 로 건너뜀 · 30분 안 수동은 식힘(R14) · 노트에 몇 분 뒤(R5-L2) · 30분 뒤 수동 한 번이 풀고 · 그 뒤 주기 전부(N13 회복 경로)', { timeout: 60_000 }, async () => {
  await setCfg({ conc: 1, enabled: true });
  gpuAuthGuard._resetForTest();
  const tag = 'r4rec-';
  const h = harness({ tag, same: false, vcs: [['A', 5], ['B', 10]], bad: new Set(names(`${tag}B`, [0, 1, 2])) });
  RUN._setRunnerDepsForTest(h.deps);
  const B = h.id('B');
  const base = Date.now();
  await runOnce({ trigger: 'schedule', now: () => base });
  assert.equal(h.st.rejBy[B], 3, '어디서도 안 통함 — 3에서 멈춤');
  assert.equal(h.st.checks, 0);
  assert.ok(ACCT.isVcOnlyStop(h.recOf(B)));
  // 다음 주기(30분 안) — B 를 건너뛰고 사유는 vc-nobasis(그 vCenter 의 VM 정지 셋은 auth-stopped — 그 VM 이 거부한 것은 사실)
  h.reset(); await runOnce({ trigger: 'schedule', now: () => base + 10 * T });
  assert.equal(h.st.okBy[B] || 0, 0); assert.equal(h.st.okBy[h.id('A')], 5);
  const rows = (await q('targets', { q: B, limit: 500 })).rows;
  assert.equal(rows.filter((r) => r.reason === FAILURE_TEXT['vc-nobasis']).length, 7);
  assert.match(await lastNote(), /근거 없음.*건너뛴 대상 7개\(멈춘 지 30분 뒤 지금 점검으로/);
  // 1분 뒤 수동 — 이 계정은 어디서도 통한 적이 없다: 30분 식힘(점검 R14 — 재시작 뒤 수동을 잇달아 눌러도 3번씩 더 두드리지 않게)
  RUN._setRunnerDepsForTest(h.deps);   // 재시작 흉내(메모리 비움) — 디스크 기록으로 이어진다
  h.reset(); await runOnce({ now: () => base + 1 * T });
  assert.equal((h.st.okBy[B] || 0) + (h.st.rejBy[B] || 0), 0, '30분 안 수동 — B 시도 0(A 는 다른 계정이라 돈다)');
  assert.match(await lastNote(), /멈춘 지 30분이 안 된 vCenter 의 대상 10개를 건너뜀 — 약 \d+분 뒤부터 다시 시도/, 'R5-L2: 말없이 건너뛰지 않음');
  assert.equal(h.st.okBy[h.id('A')], 5);
  // 32분 뒤 수동 — VM 정지 셋은 맨 뒤 · 정상 VM 이 먼저 통해 근거 없음 기록이 지워진다(R4-B)
  h.reset(); await runOnce({ now: () => base + 32 * T });
  assert.equal(h.st.okBy[B], 7, `수동 한 번에 B 정상 7대(${JSON.stringify(h.st.okBy)})`);
  assert.equal(h.recOf(B), null, '수동이 통해 근거 없음 기록이 지워짐');
  h.reset(); await runOnce({ trigger: 'schedule', now: () => base + 62 * T });
  assert.equal(h.st.okBy[B], 7, '그 뒤 주기 B 정상 전부');
  assert.equal(h.st.rejBy[B] || 0, 0, '거부 VM 셋은 VM 정지로 건너뜀');
  await setCfg({ conc: 4, enabled: false });
});

test('R4-B 같은 계정 — 멈춘 vCenter 의 정상 VM 1대가 통하는 사이 다른 vCenter 거부로 세대가 바뀌어도 그 vCenter 의 근거 없음 기록은 지워진다', { timeout: 60_000 }, async () => {
  await setCfg({ conc: 2, enabled: true });
  gpuAuthGuard._resetForTest(); resetVc();
  const tag = 'r4b-';
  /*
   * 8회차 R7-L2: 차례를 시험이 정한다(예전에는 S 의 정상 VM 과 C 의 다음 대상이 계정 문에 들어가는 차례에 기대 4줄 병렬에서 2~4% 실패 — S 의 셋째 거부가
   * 정리될 때 정상 VM 이 아직 문 밖이면 S 가 다시 근거 없음으로 멈춤). 이제 S 는 정상 VM 하나뿐(S 에 거부가 없어 회차 안에서 멈출 길이 없음):
   *   C-000(정상 · 60ms)이 먼저 홀로(첫 성공 전 문 1) → S 는 C-000 이 시작한 뒤에 로그인하고 C-000 은 S 가 로그인한 뒤에야 60ms 를 돈다 → S 가 문 앞에 섬 →
   *   C-000 이 통해 문이 2로 열리면 S-000(300ms)이 먼저 들어가고 C-001(거부 · 5ms)이 뒤따라 들어가 S-000 이 도는 동안 거부(세대가 바뀜) → S-000 통함은
   *   계정 단위 '통함' 이 아님(R4-B 갈래).
   *   2026-12-19: 예전에는 S 의 로그인 지연 30ms 로 차례를 맞췄다(C-000 의 60ms 안에 S 가 문 앞에 서야 함 — 여유 30ms). 이제 S 의 로그인은 C-000 시작 뒤 ·
   *   C-000 의 60ms 는 S 의 로그인 뒤부터라 여유가 60ms 다. 로그인에서 문 앞까지는 계정 문 관찰 훅이 없어 여전히 시간에 기댄다 — 뒤집히면 차례 단언이 깨진다(헛통과는 아님 — 반증 실측).
   *   S-000 은 C 의 거부가 난 뒤에야 통한다(예전 고정 240ms — 반증: 첫 회차의 C-001 이 S-000 의 300ms 보다 늦으면 S-000 통함이 같은 세대가 돼 원본이든
   *   '세대가 바뀐 통함은 근거 없음 기록을 지우지 않는' 변이든 기록이 지워졌다 — 차례 단언도 그대로 맞아 헛통과).
   */
  const h = harness({ tag, vcs: [['C', 2], ['S', 1]], bad: new Set(names(`${tag}C`, [1])), okMs: 60, badMs: 5,
    onCall: async (nm) => {
      if (nm === `${tag}S-000`) for (let i = 0; i < 1000 && !(h.st.rejBy[h.id('C')] >= 1); i++) await sleep(5);
      if (nm === `${tag}C-000`) for (let i = 0; i < 1000 && !(vcStat.tries[h.id('S')] >= 1); i++) await sleep(5);
    } });
  RUN._setRunnerDepsForTest(h.deps);
  const S = h.id('S');
  h.VCS[1].waitFor = () => h.st.order.includes(`${tag}C-000`);
  const cr = h.deps.loadGpuGuestSettings().vcenters[S];
  const ad = guestAccountStopDev(S, cr);
  gpuAuthGuard.markAuthStopped(ad.id, ad, `${ACCT.VC_ONLY_REASON} 3회 — 시험(지난 회차)`);
  const base = Date.now();
  await runOnce({ now: () => base + 40 * T });
  assert.equal(h.st.okBy[S], 1, 'S 의 정상 1대가 통함');
  assert.equal(h.st.rejBy[h.id('C')], 1, '그 사이 C 의 거부(세대가 바뀜)');
  assert.deepEqual(h.st.order, [`${tag}C-000`, `${tag}S-000`, `${tag}C-001`], `차례 ${h.st.order.join(',')}`);
  assert.equal(h.recOf(S), null, 'S 의 근거 없음 기록이 지워짐(세대와 무관)');
  // 계정 단위 기록(근거 없음이 아님)은 세대 규칙대로 남는다 — 대조
  gpuAuthGuard._resetForTest();
  gpuAuthGuard.markAuthStopped(ad.id, ad, '게스트 계정 거부 연속 3회 · 이 회차에 통했던 VM 으로 확인해도 거부 — 시험');
  h.reset(); await runOnce({ now: () => base + 80 * T });
  assert.equal(h.st.okBy[S], 1);
  assert.ok(h.recOf(S), '확인된 끊김 기록은 세대가 바뀐 성공으로 지우지 않는다');
  await setCfg({ conc: 4, enabled: false });
});

test('R4-A 차례가 섞인 같은 계정(동시 1 — A 의 통함이 사이사이) — 계정 연속 수는 1이어도 B 연속 3에서 B 만 멈춤(거부 3) · A 는 전부 · 확인 없음(계정은 통하는 중)', { timeout: 60_000 }, async () => {
  await setCfg({ conc: 1, enabled: true });
  gpuAuthGuard._resetForTest();
  const tag = 'r4ai-';
  const h = harness({ tag, vcs: [['A', 12], ['B', 10]], bad: new Set(names(`${tag}B`, [0, 1, 2])) });
  RUN._setRunnerDepsForTest(h.deps);
  await runOnce({ trigger: 'schedule' });
  const B = h.id('B');
  assert.equal(h.st.rejBy[B], 3);
  assert.equal(h.st.okBy[B] || 0, 0, 'B 멈춤(문턱 3)');
  assert.equal(h.st.okBy[h.id('A')], 12);
  assert.ok(ACCT.isVcOnlyStop(h.recOf(B)));
  await setCfg({ conc: 4, enabled: false });
});

test('R4-L8 수동 회차에서 회차 안에 멈춘 vCenter 의 남은 대상 사유도 vc-nobasis(식힘이 아니라 이 회차의 정지)', { timeout: 60_000 }, async () => {
  await setCfg({ conc: 1 });
  gpuAuthGuard._resetForTest();
  const tag = 'r4l8m-';
  const h = harness({ tag, same: false, vcs: [['A', 3], ['B', 8]], bad: new Set(names(`${tag}B`, [0, 1, 2])) });
  RUN._setRunnerDepsForTest(h.deps);
  await runOnce();
  const B = h.id('B');
  assert.equal(h.st.rejBy[B], 3);
  const rows = (await q('targets', { q: B, limit: 500 })).rows;
  assert.equal(rows.filter((r) => r.reason === FAILURE_TEXT['vc-nobasis']).length, 5, JSON.stringify(rows.map((r) => r.reason)).slice(0, 300));
  await setCfg({ conc: 4 });
});

test('R4-L6 확인 단계 — vCenter 쪽 거부(InvalidLogin · authFailed 만 · 게스트 표지 없음)는 계정 거부가 아니다 → 판정 못 함(그 회차만 끊음 · 확인된 끊김 아님)', { timeout: 60_000 }, async () => {
  await setCfg({ conc: 1, enabled: true });
  gpuAuthGuard._resetForTest();
  const tag = 'r4l6v-';
  const h = harness({ tag, vcs: [['A', 6]], bad: new Set(names(`${tag}A`, [2, 3, 4])) });
  h.deps.validateGuestCreds = async () => { h.st.checks += 1; throw Object.assign(new Error('SOAP 500: Cannot complete login due to an incorrect user name or password.'), { authFailed: true, fault: 'InvalidLogin' }); };
  RUN._setRunnerDepsForTest(h.deps);
  await runOnce({ trigger: 'schedule' });
  assert.equal(h.st.checks, 2, '두 후보 모두 판정 못 함');
  const note = await lastNote();
  assert.match(note, /확인하지 못함 1/);
  assert.doesNotMatch(note, /확인해도 거부/);
  await setCfg({ conc: 4, enabled: false });
});

/* ═════════ R4-C 세션이 닫힌 뒤의 확인 — 다시 로그인 ═════════ */
/**
 * R4-C 틀 — A1~A4(정상 2대씩)가 먼저 끝나 세션이 닫힌 뒤 E 가 시작(첫 셋 거부 → E 는 문턱 3 으로 멈추고 계정 연속 3 → 확인) · F(정상 · 로그인이 늦음)는
 * 확인 결과에 달림: 통하면 F 전부 · 판정 못 하면 그 회차가 끊겨 F 는 breaker. at — E 의 첫 대상에서 A1~A4 에 할 일(정지 · 위임 · 로그인 실패).
 */
function relogHarness(tag, at = null) {
  // 8회차: 차례를 결정적으로(예전에는 로그인 지연에 기대 — A 가 아직 돌 때 E 의 거부가 끼면 계정 연속 수가 0 으로 돌아가 확인 없이 E 만 근거 없음으로 멈춰
  // 4줄 병렬에서 드물게 실패): E 는 A1~A4 가 모두 로그아웃한 뒤 · F 는 그 회차의 E 가 끝난(로그아웃 — 거부 셋과 확인 뒤) 뒤에 로그인
  const h = harness({ tag, vcs: [['A1', 2], ['A2', 2], ['A3', 2], ['A4', 2], ['E', 6], ['F', 5]], bad: new Set(names(`${tag}E`, [0, 1, 2])) });
  const E = h.VCS.find((v) => v.id === `${tag}E`); const Fv = h.VCS.find((v) => v.id === `${tag}F`);
  E.waitFor = () => h.VCS.slice(0, 4).every((v) => (vcStat.logouts[v.id] || 0) >= 1);
  Fv.waitFor = () => (vcStat.logouts[E.id] || 0) > (vcStat.logins[Fv.id] || 0);
  const reg = h.deps.loadVcenterConfig;
  let flip = null;
  h.deps.loadVcenterConfig = () => (flip ? { vcenters: reg().vcenters.map((v) => (v.id.startsWith(`${tag}A`) ? { ...v, ...flip } : v)) } : reg());
  h.deps.runGuestScript = ((orig) => async (c, m, ...a) => { if (at && String(m).includes(`${tag}E-000`)) { const r = at(h); if (r) flip = r; } return orig(c, m, ...a); })(h.deps.runGuestScript);
  return h;
}
const aIds = (h) => h.VCS.slice(0, 4).map((v) => v.id);
const extraLogins = (h) => aIds(h).reduce((n, id) => n + Math.max(0, (vcStat.tries[id] || 0) - 1), 0);

test('R4-C — 앞 vCenter 들의 세션이 닫힌 뒤 계정 연속 3 → 다시 로그인해 확인 · 회차가 끊기지 않음(F 전부) · 다시 로그인한 세션은 로그아웃 · 다시 로그인 ≤ 상한', { timeout: 60_000 }, async () => {
  await setCfg({ conc: 1, enabled: true });
  gpuAuthGuard._resetForTest(); resetVc();
  const h = relogHarness('r4c-');
  RUN._setRunnerDepsForTest(h.deps);
  await runOnce({ trigger: 'schedule' });
  assert.equal(h.st.rejBy[h.id('E')], 3, 'E 는 문턱 3에서 멈춤');
  assert.equal(h.st.okBy[h.id('F')], 5, `F 정상 5대 — 회차가 끊기지 않음(${JSON.stringify(h.st.okBy)})`);
  assert.ok(h.st.checks >= 1 && h.st.checkDead === 0, `확인 ${h.st.checks} · 닫힌 세션으로 간 확인 ${h.st.checkDead}`);
  const n = extraLogins(h);
  assert.ok(n >= 1 && n <= RUN.CONFIRM_RELOGIN_MAX, `다시 로그인 ${n}`);
  for (const id of Object.keys(vcStat.logins)) assert.equal(vcStat.logouts[id], vcStat.logins[id], `${id} 로그인 ${vcStat.logins[id]} · 로그아웃 ${vcStat.logouts[id]}`);
  assert.doesNotMatch(await lastNote(), /회차를 끊음/);
  await setCfg({ conc: 4, enabled: false });
});

test('R4-C 다시 로그인의 규칙(R5-L4) — vCenter 인증 정지 · 위임/끔/점검중이면 로그인하지 않음 · 로그인 거부는 vCenter 인증 정지로 남김(일시 오류는 안 남김) · 실패가 이어져도 확인 한 번에 상한까지만 → 판정 못 함 · 그 회차만 끊음', { timeout: 60_000 }, async () => {
  await setCfg({ conc: 1, enabled: true });
  const cases = [
    ['vCenter 인증 정지', (h) => { for (const v of h.VCS.slice(0, 4)) vcAuthGuard.markAuthStopped(v.id, v, '시험 — vCenter 인증 실패'); return null; }, 0],
    ['점검중', () => ({ maintenance: true }), 0],
    ['끔', () => ({ enabled: false }), 0],
    ['위임', () => ({ collectMode: 'site' }), 0],
    ['로그인 거부', (h) => { for (const id of aIds(h)) vcStat.fail.set(id, 'auth'); return null; }, RUN.CONFIRM_RELOGIN_MAX],
    ['일시 오류(503)', (h) => { for (const id of aIds(h)) vcStat.fail.set(id, '503'); return null; }, RUN.CONFIRM_RELOGIN_MAX],
  ];
  for (const [name, at, maxExtra] of cases) {
    gpuAuthGuard._resetForTest(); resetVc();
    const tag = `r4cr${cases.findIndex((c) => c[0] === name)}-`;
    const h = relogHarness(tag, at);
    RUN._setRunnerDepsForTest(h.deps);
    try {
      await runOnce({ trigger: 'schedule' });
      const n = extraLogins(h);
      if (maxExtra === 0) assert.equal(n, 0, `${name}: 다시 로그인 시도 0`);
      else assert.ok(n >= 1 && n <= maxExtra, `${name}: 다시 로그인 시도 ${n} ≤ ${maxExtra}`);
      assert.equal(h.st.checks, 0, `${name}: 확인 호출 0`);
      assert.equal(h.st.okBy[h.id('F')] || 0, 0, `${name}: 판정 못 함 — 그 회차만 끊김(F breaker)`);
      assert.match(await lastNote(), /확인하지 못함 1/);
      const stopped = aIds(h).filter((id) => vcAuthGuard.peekAuthStop(h.VCS.find((v) => v.id === id)));
      if (name === '로그인 거부') assert.ok(stopped.length >= 1, '로그인 거부는 vCenter 인증 정지로 남김');
      if (name === '일시 오류(503)') assert.equal(stopped.length, 0, '일시 오류는 남기지 않음');
    } finally { for (const v of h.VCS) vcAuthGuard.clearAuthStop?.(v.id); }
  }
  await setCfg({ conc: 4, enabled: false });
});

// 10회차(사용자 결정 '다음 주기에 한 번 다시'): 판정 못 함 기록도 멈춘 지 30분 뒤 첫 주기 회차가 한 번 다시 시도한다 — 예전 기대(31분 뒤 주기가 '확인하지 못함' 으로
//   건너뜀)는 그 결정으로 바뀌었다. 이제 31분 뒤 주기는 E 를 다시 돌고(거부 VM 셋은 VM 정지로 건너뜀 · 나머지 셋이 통해 기록이 지워짐), '확인하지 못함' 사유는
//   다시 시도를 쓴 기록(표지)에서 보인다(ossecDbg10R 의 '갈래별 건너뜀 사유').
test('R5-L3 — 판정 못 함(일시 오류)으로 남은 기록은 계정 단위 꼴(기록 갈래 unconfirmed · 근거 없음 아님) · 31분 뒤 주기가 한 번 다시 시도해 통하면 기록이 지워짐', { timeout: 60_000 }, async () => {
  await setCfg({ conc: 1, enabled: true });
  gpuAuthGuard._resetForTest(); resetVc();
  const tag = 'r5l3-';
  const h = relogHarness(tag, (hh) => { for (const id of aIds(hh)) vcStat.fail.set(id, '503'); return null; });
  RUN._setRunnerDepsForTest(h.deps);
  const base = Date.now();
  await runOnce({ trigger: 'schedule', now: () => base });
  const E = h.id('E');
  assert.ok(ACCT.isUnconfirmedStop(h.recOf(E)), `E 기록 ${h.recOf(E)?.reason}`);
  assert.equal(ACCT.isVcOnlyStop(h.recOf(E)), false);
  resetVc();
  h.reset(); await runOnce({ trigger: 'schedule', now: () => base + 31 * T });
  const rows = (await q('targets', { q: E, limit: 500 })).rows;
  assert.equal(rows.filter((r) => r.reason === FAILURE_TEXT['acct-unconfirmed']).length, 0, JSON.stringify(rows.map((r) => r.reason)).slice(0, 300));
  assert.equal(h.st.okBy[E], 3, '한 번 다시 — E 의 거부 VM 셋은 VM 정지로 건너뛰고 나머지 셋이 통함');
  assert.equal(h.st.rejBy[E] || 0, 0, '다시 시도에서 추가 거부 0(거부 VM 은 VM 정지)');
  assert.equal(h.recOf(E), null, '통해서 기록이 지워짐');
  assert.match(await lastNote(), /멈춰 있던 vCenter 1곳을 한 번 다시 시도/);
  assert.equal(h.st.okBy[h.id('F')], 5, '이은 주기 — F 는 돈다');
  await setCfg({ conc: 4, enabled: false });
});

/* ═════════ R4-L7 N1 · N3 — 확인과 로그아웃의 순서 ═════════ */
test('N1 — 확인(B 의 일꾼)이 A 의 세션으로 가는 사이 A 가 끝나 로그아웃해도 확인은 로그아웃 전에 간다(세션에 맡김 — holdLogout) · A 에 다시 로그인하지 않음 · 회차가 끊기지 않음', { timeout: 60_000 }, async () => {
  await setCfg({ conc: 1, enabled: true });
  gpuAuthGuard._resetForTest(); resetVc();
  const tag = 'r4n1-';
  // A: 정상 1대 + 계정 문을 거치지 않고 끝나는 대상(VMware Tools 꺼짐) 여럿 — 확인이 계정 문을 쥐고 있어도 A 는 그사이 끝나 로그아웃한다.
  // B: 로그인이 늦고 첫 셋 거부 → 셋째 거부에서 A 의 통했던 VM 으로 확인(0.4초) · C: 더 늦게 시작(정상) — 확인 결과에 달림
  const h = harness({ tag, vcs: [['A', 1], ['B', 6], ['C', 4]], bad: new Set(names(`${tag}B`, [0, 1, 2])), validateMs: 400 });
  const tools = Array.from({ length: 120 }, (_, i) => ({ ...vmOf(h.id('A'), `${h.id('A')}-t${String(i).padStart(3, '0')}`), toolsStatus: 'NOT_RUNNING' }));
  h.vms.push(...tools);
  /*
   * 차례(2026-12-19 — 예전 로그인 지연 B 40ms · C 300ms):
   *   B 는 A 의 정상 1대가 통한 뒤에 로그인(확인 후보가 생긴 뒤) · C 는 확인이 끝난 뒤에 로그인(C 의 통함이 B 의 연속 거부를 끊지 않게).
   *   확인은 A 가 로그아웃을 부를 때까지 기다린 뒤 판정한다 — 'A 가 확인 도중에 끝난다' 를 시간이 아니라 차례로. 예전에는 A 가 확인(0.4초)보다 늦게 끝나면
   *   holdLogout 을 빼는 변이가 통과했다(헛통과). 남은 시간 의존: B 의 셋째 거부가 A 의 도구 꺼짐 120개보다 먼저여야 한다(뒤집히면 A 에 다시 로그인 → 단언이 깨짐).
   */
  const A = h.id('A');
  let checkDone = false;
  h.VCS[1].waitFor = () => (h.st.okBy[A] || 0) >= 1;
  h.VCS[2].waitFor = () => checkDone;
  const validate0 = h.deps.validateGuestCreds;
  h.deps.validateGuestCreds = async (c, m, ...a) => {
    for (let i = 0; i < 1000 && !(vcStat.logoutCalls[A] >= 1); i++) await sleep(10);
    try { return await validate0(c, m, ...a); } finally { checkDone = true; }
  };
  RUN._setRunnerDepsForTest(h.deps);
  await runOnce({ trigger: 'schedule' });
  assert.ok(h.st.checks >= 1);
  assert.equal(h.st.checkDead, 0, '로그아웃한 세션으로 간 확인 0');
  assert.equal(h.st.okBy[h.id('C')], 4, 'C 정상 4대 — 회차가 끊기지 않음');
  assert.equal(vcStat.logins[h.id('A')], 1, 'A 에 다시 로그인하지 않음(살아 있는 세션으로 확인)');
  await setCfg({ conc: 4, enabled: false });
});

/* ═════════ R4-L3 멈춘 회차 · M8 · M11 · M12 ═════════ */
test('R4-L3 — 회차가 멈춘(길이 바뀐) 뒤에는 확인 호출을 보내지 않는다', { timeout: 60_000 }, async () => {
  await setCfg({ conc: 1, enabled: true });
  gpuAuthGuard._resetForTest(); resetVc();
  const tag = 'r4l3-';
  const h = harness({ tag, vcs: [['A', 3], ['B', 6]], bad: new Set(names(`${tag}B`, [0, 1, 2])),
    onCall: async (nm) => { if (nm === `${tag}B-002`) OSSEC_MODE._setOssecModeForTest(() => ({ mode: 'off', reason: 'off' })); } });
  // 차례(2026-12-19 — 예전 로그인 지연 100ms): B 는 A 가 끝난(로그아웃) 뒤에 로그인 — B 의 거부 셋이 잇달아 계정 연속 3 → 확인을 보낼 자리.
  //   예전에는 A 가 늦으면(대상 지연 150ms) A 의 통함이 B 의 거부 사이에 끼어 계정 연속이 끊겼고, 확인할 자리 자체가 없어 '확인 0' 이 저절로 맞았다 —
  //   멈춘 회차의 확인 차단(runner canCall)을 없애는 변이가 통과했다(반증 실측).
  h.VCS[1].waitFor = () => (vcStat.logouts[h.id('A')] || 0) >= 1;
  RUN._setRunnerDepsForTest(h.deps);
  try { await runOnce({ trigger: 'schedule' }); } finally { OSSEC_MODE._setOssecModeForTest(CHILD); }
  assert.equal(h.st.rejBy[h.id('B')], 3, '셋째 거부까지는 갔다(그 대상은 길이 바뀌기 전에 시작)');
  assert.equal(h.st.checks, 0, '멈춘 뒤 확인 호출 0');
  await setCfg({ conc: 4, enabled: false });
});

test('M8 · M11 · M12 상태 기계 — 확인이 통하면 연속 수가 0(다음 거부 하나에 다시 확인하지 않음) · 확인 후보는 vCenter 마다 최근 것부터 여러 대', () => {
  const b = ACCT.createAcctBook({ concurrency: 4 });
  const g = b.of('m');
  for (const m of ['vm1', 'vm2', 'vm3', 'vm4']) { const s = b.begin(g, 'A', {}); b.succeed(g, 'A', s, { vcId: 'A', moref: m, creds: {} }); b.end(g, 'A'); }
  const s = b.begin(g, 'C', {}); b.succeed(g, 'C', s, { vcId: 'C', moref: 'c1', creds: {} }); b.end(g, 'C');
  assert.deepEqual(b.candidates(g, 'A').map((x) => x.moref), ['vm4', 'vm3'], 'M11 · M12: 같은 vCenter 의 최근 두 대');
  for (let i = 0; i < 3; i++) { b.begin(g, 'A', {}); const a = b.reject(g, 'A', 'x'); if (i < 2) { assert.equal(a.confirm, false); b.end(g, 'A'); } else assert.equal(a.confirm, true); }
  b.confirmed(g, 'ok'); b.end(g, 'A');
  b.begin(g, 'A', {}); const after = b.reject(g, 'A', 'x');
  assert.equal(after.confirm, false, 'M8: 확인이 통한 뒤 거부 하나로 다시 확인하지 않는다');
  // 세션이 닫힌 vCenter 는 살아 있는 것 뒤에(R4-C — 닫힌 쪽은 다시 로그인해야 하므로)
  assert.deepEqual(b.candidates(g, 'A', (id) => id === 'C').map((x) => x.moref), ['c1', 'vm4']);
});

/* ═════════ R4-L6 올리기 단계의 넓은 글 ═════════ */
test('R4-L6 — 올리기 단계의 fault 글에 authentication 낱말이 있어도(타입 · 그 문장 없음) 계정 거부가 아니다 · 그 문장 · 타입이면 거부', async () => {
  const mk = (fault) => ({
    vc: { host: '127.0.0.1' }, sc: { guestOperationsManager: 'gom' },
    retrieveObjectProps: async () => [{ props: { processManager: 'pm', fileManager: 'fm', authManager: 'am' } }],
    callRaw: async (xml) => {
      const name = /^<(\w+)/.exec(xml)[1];
      if (name === 'MakeDirectoryInGuest') return '';
      if (name === 'InitiateFileTransferToGuest') throw fault;
      return '';
    },
  });
  for (const [msg, extra, want] of [
    ['SOAP 500: Guest authentication component is out of date.', {}, false],
    ['SOAP 500: Failed to authenticate to host esx01.', {}, false],
    ['SOAP 500: Failed to authenticate with the guest operating system using the supplied credentials.', {}, true],
    ['SOAP 500: x', { fault: 'InvalidGuestLogin' }, true],
  ]) {
    const e = await quietly(() => GOPS.runGuestScript(mk(Object.assign(new Error(msg), extra)), 'vm-1', { username: 'u', password: 'p' }, 'echo x\n', { timeoutMs: 2000, pollMs: 50 })).then(() => null, (x) => x);
    assert.ok(e, msg);
    assert.equal(isGpuAuthError(e), want, `${msg} → ${e.message}`);
  }
});

test('A10 — 근거 없음 · 확인하지 못함 판정은 못 읽음 정지(attempts 0 · unread)를 그 꼴로 보지 않는다', () => {
  const vc = { reason: `${ACCT.VC_ONLY_REASON} 3회 — x`, attempts: 2 };
  assert.equal(ACCT.isVcOnlyStop(vc), true);
  assert.equal(ACCT.isVcOnlyStop({ ...vc, attempts: 0 }), false);
  assert.equal(ACCT.isVcOnlyStop({ ...vc, unread: true }), false);
  const un = { reason: `${ACCT.UNCONFIRMED_REASON} — x`, attempts: 1 };
  assert.equal(ACCT.isUnconfirmedStop(un), true);
  assert.equal(ACCT.isUnconfirmedStop({ ...un, unread: true }), false);
  assert.equal(ACCT.isVcOnlyStop(un), false); assert.equal(ACCT.isUnconfirmedStop(vc), false);
});

/* ═════════ 7회차 R6-L1 · R6-L3 — 식힘 노트(계정 식힘 · '약 M분 뒤' 의 값) ═════════ */
test('R6-L1 — 계정 식힘(판정 못 함 뒤 30분) 안의 수동 회차도 노트를 남긴다: 건너뛴 대상 수 · 약 29분 뒤(1분 뒤 수동 · 분 단위)', { timeout: 60_000 }, async () => {
  await setCfg({ conc: 1, enabled: true });
  gpuAuthGuard._resetForTest(); resetVc();
  const tag = 'r6l1-';
  const h = relogHarness(tag, (hh) => { for (const id of aIds(hh)) vcStat.fail.set(id, '503'); return null; });
  RUN._setRunnerDepsForTest(h.deps);
  const base = Date.now();
  await runOnce({ trigger: 'schedule', now: () => base });
  assert.match(await lastNote(), /확인하지 못함 1/);
  resetVc();
  h.reset(); await runOnce({ now: () => base + 1 * T });
  assert.equal(h.st.calls, 0, '계정 식힘 — 시도 0');
  const note = await lastNote();
  const n = h.vms.length;
  // 디스크 기록의 시각은 실제 시계(시험의 base 보다 몇 ms 늦음)라 올림하면 30 이 될 수 있다 — 29 또는 30(분 단위 · 초로 세면 1,7xx)
  assert.match(note, new RegExp(`같은 게스트 계정의 거부로 식히는 중 — 대상 ${n}개를 건너뜀 · 약 (29|30)분 뒤부터 다시 시도`), note);
  // 재시작 뒤(메모리 비움 — 디스크의 계정 단위 기록만)에도 식히고 노트를 남긴다
  RUN._setRunnerDepsForTest(h.deps);
  h.reset(); await runOnce({ now: () => base + 2 * T });
  assert.equal(h.st.calls, 0, '재시작 뒤 — 시도 0');
  assert.match(await lastNote(), /같은 게스트 계정의 거부로 식히는 중 — 대상 \d+개를 건너뜀 · 약 (28|29)분 뒤부터 다시 시도/, await lastNote());
  // P1: 식힘 안의 주기 회차는 계정 식힘 건너뜀을 노트에 세지 않는다(통하던 A1~A4 는 기록 없이 계정 식힘만으로 건너뜀 — 이 갈래를 지나는 장면)
  h.reset(); await runOnce({ trigger: 'schedule', now: () => base + 3 * T });
  assert.equal(h.st.calls, 0, '주기 — 시도 0');
  assert.doesNotMatch(await lastNote(), /식히는 중/, await lastNote());
  await setCfg({ conc: 4, enabled: false });
});

test('R6-L3 — \'약 M분 뒤\' 는 건너뛴 것 가운데 가장 늦게 풀리는 것 기준 · 분 단위(B 는 0분 · C 는 10분에 멈춤 → 20분에 누르면 약 20분 뒤)', { timeout: 60_000 }, async () => {
  await setCfg({ conc: 1, enabled: true });
  gpuAuthGuard._resetForTest(); resetVc();
  const tag = 'r6l3m-';
  const badB = names(`${tag}B`, [0, 1, 2]); const badC = names(`${tag}C`, [0, 1, 2]);
  const bad = new Set(badB);
  const h = harness({ tag, same: false, vcs: [['B', 10], ['C', 10]], bad });
  RUN._setRunnerDepsForTest(h.deps);
  const base = Date.now();
  await runOnce({ trigger: 'schedule', now: () => base });   // B 멈춤(0분) · C 는 통함
  assert.ok(ACCT.isVcOnlyStop(h.recOf(h.id('B'))));
  for (const nm of badC) bad.add(nm);
  RUN._setRunnerDepsForTest(h.deps);   // 새 계정 장부(C 는 이 회차에서 첫 셋이 거부)
  h.reset(); await runOnce({ now: () => base + 10 * T });   // 수동 — B 는 식힘으로 건너뜀 · C 멈춤(10분)
  assert.equal(h.st.rejBy[h.id('C')], 3);
  h.reset(); await runOnce({ now: () => base + 20 * T });
  assert.equal(h.st.calls, 0);
  assert.match(await lastNote(), /멈춘 지 30분이 안 된 vCenter 의 대상 20개를 건너뜀 — 약 20분 뒤부터 다시 시도/, await lastNote());
  await setCfg({ conc: 4, enabled: false });
});

test('R6-L3 — 계정 식힘 노트의 \'약 M분 뒤\' 도 가장 늦게 풀리는 계정 기준(X 는 0분 · Y 는 10분에 끊김 → 20분에 누르면 약 20분)', { timeout: 60_000 }, async () => {
  await setCfg({ conc: 1, enabled: true });
  gpuAuthGuard._resetForTest(); resetVc();
  const tag = 'r6l3a-';
  const VCS = ['X1', 'X2', 'Y1', 'Y2'].map((k) => ({ id: `${tag}${k}`, host: 'x' }));
  const vms = []; for (const v of VCS) for (let i = 0; i < 4; i++) vms.push(vmOf(v.id, `${v.id}-${i}`));
  let yBad = false; let calls = 0;
  const acctOf = (id) => (id.includes('X') ? `scan-${tag}x` : `scan-${tag}y`);
  RUN._setRunnerDepsForTest({
    isMockMode: () => false, resolveVmCreds, gpuGuestSettingsLoadError: () => null, random: () => 0.999999, VimSoapClient: FakeVc,
    loadVcenterConfig: () => ({ vcenters: VCS }), getSnapshot: () => ({ vcenters: VCS.map((v) => ({ id: v.id, status: 'ok' })), hosts: [], vms }),
    loadGpuGuestSettings: () => ({ vcenters: Object.fromEntries(VCS.map((v) => [v.id, { username: acctOf(v.id), password: 'pw' }])) }),
    // 12회차: 확인 호출도 같은 규칙(yBad 면 Y 계정은 어디서나 거부) — 포탈 전체 장부라 둘째 회차의 Y 는 첫 회차에서 통한 근거로 확인을 보낸다(예전 가짜는 늘 통함)
    async validateGuestCreds(c, m, cr) { if (cr.username.endsWith('x') || yBad) throw authE(); return true; },
    async runGuestScript(c, m, cr, text) { calls += 1; if (cr.username.endsWith('x') || yBad) throw authE(); return { ok: true, ended: true, exitCode: 0, stdout: okOut(nonceOf(text)), stderr: '' }; },
  });
  const base = Date.now();
  await runOnce({ trigger: 'schedule', now: () => base });   // X 끊김(어디서도 안 통함 · 둘 이상 합 4) · Y 는 통함
  yBad = true;
  await runOnce({ now: () => base + 10 * T });                  // 수동 — X 는 계정 식힘으로 건너뜀 · Y 는 이 회차에 어디서도 안 통함 → 합 4 로 끊김(10분)
  calls = 0;
  await runOnce({ now: () => base + 20 * T });
  assert.equal(calls, 0);
  assert.match(await lastNote(), /같은 게스트 계정의 거부로 식히는 중 — 대상 16개를 건너뜀 · 약 20분 뒤부터 다시 시도/, await lastNote());
  await setCfg({ conc: 4, enabled: false });
});

/* ═════════ 8회차 — 노트 길이(반증 7회차 관찰: 300자 상한에 끝이 잘림) ═════════ */
test('노트 길이 — 수동 회차에 새 근거 없음 정지 · 계정 식힘 · vCenter 식힘 · 회차 끊김 · 회차 상한(6시간)이 겹쳐도 노트가 잘리지 않는다(실제 회차) · 최악 길이 ≤ 서비스 상한', { timeout: 60_000 }, async (t) => {
  const { RUN_NOTE_MAX } = await import('../src/ossec/service/handlers.js');
  await setCfg({ conc: 1, enabled: true });
  gpuAuthGuard._resetForTest(); resetVc();
  const tag = 'r8n-';
  const LONG = (k) => `${k}-${'법인이름이아주긴vCenter'.repeat(4)}`.slice(0, 60);
  // 차례는 시험이 정한다(waitFor — 9회차 틀 · 시간에 기대지 않음): 1회차 wB 는 같은 계정 wA 의 셋이 통한 뒤 · 2회차 wD 는 같은 계정 wC 의 셋이 통한 뒤에 로그인한다.
  //   예전 판은 wB · wD 로그인을 100ms 늦춰 그 차례를 바랐는데, 바쁜 CI 에서 wA 셋이 100ms 안에 끝나지 않아 wA · wB 가 엇갈렸다 — 그 사이의 통함이 계정의 연속 거부를
  //   끊어 wB 만 멈추고(확인 0번) 계정 식힘이 생기지 않았다(PR CI 50359500792 — 노트에 '같은 게스트 계정의 거부로 식히는 중' 없음 · 'vCenter 식힘 40개').
  //   CPU 부하 8개 + nice 19 에서 예전 판 3회 중 2회 · 진단 사본 1/1 이 그 차례(wA-000 · wC-000 · wB-000 …)로 재현됐다. 제품은 규칙대로다(엇갈린 통함은 계정 연속을 끊는다).
  const vcs = [['wA', 3], ['wB', 20], ['wC', 3], ['wD', 20], ['wE', 5], ['wF', 3], ['wG', 3], ['wH', 80]];
  const h = harness({ tag, vcs, bad: new Set(names(`${tag}wB`, [0, 1, 2])) });
  for (const v of h.VCS) v.name = LONG(v.id.slice(tag.length));
  const acct = { wA: 'x', wB: 'x', wC: 'y', wD: 'y', wE: 'z', wF: 'w', wG: 'w', wH: 'h' };
  const keyOf = (id) => acct[id.slice(tag.length)];
  h.deps.loadGpuGuestSettings = () => ({ vcenters: Object.fromEntries(h.VCS.map((v) => [v.id, { username: `scan-${tag}${keyOf(v.id)}`, password: 'pw' }])) });
  const phase3 = new Set(['wE', 'wF', 'wG', 'wH'].map((k) => `${tag}${k}`));
  let step = 1;
  const okOf = (k) => h.st.okBy[`${tag}${k}`] || 0;
  const vcOf = (k) => h.VCS.find((v) => v.id === `${tag}${k}`);
  let wcAt2 = Infinity;   // 2회차 시작 때 wC 가 통한 수
  vcOf('wB').waitFor = () => step !== 1 || okOf('wA') >= 3;
  vcOf('wD').waitFor = () => step !== 2 || okOf('wC') >= wcAt2 + 3;
  const allVms = h.vms.slice();
  h.deps.getSnapshot = () => ({ vcenters: h.VCS.map((v) => ({ id: v.id, status: 'ok' })), hosts: [], vms: step >= 3 ? allVms : allVms.filter((v) => !phase3.has(v.vcenterId)) });
  h.deps.validateGuestCreds = async (c, m, cr) => { h.st.checks += 1; if (cr.username.endsWith('x')) throw new Error('GuestOperationsUnavailable'); return true; };
  let jump = false; let nowAt = 0;
  const now = () => (jump ? nowAt + 7 * 60 * T : nowAt);
  // 시계 넘김(회차 상한)은 wB · wD 가 끝나고(로그아웃) wE · wF · wG 의 거부도 끝난(로그아웃) 뒤의 wH 대상에서 — 예전 판은 wE · wF · wG 를 시간(로그인 지연)에 맡겼다
  h.deps.runGuestScript = ((orig) => async (c, m, ...a) => { if (String(m).includes(`${tag}wH-`) && ['wB', 'wD', 'wE', 'wF', 'wG'].every((k) => vcStat.logouts[`${tag}${k}`])) jump = true; return orig(c, m, ...a); })(h.deps.runGuestScript);
  RUN._setRunnerDepsForTest(h.deps);
  const base = Date.now();
  nowAt = base; await runOnce({ trigger: 'schedule', now });                  // X: wB 첫 셋 거부 · 확인 판정 못 함 → 계정 식힘
  // wD 는 둘째 회차부터 첫 셋이 거부(Y 는 wC 에서 통함 → 확인 통함 → wD 만 근거 없음 정지)
  const badSet = new Set([...names(`${tag}wB`, [0, 1, 2]), ...names(`${tag}wD`, [0, 1, 2]), ...names(`${tag}wE`, [0, 1, 2, 3, 4]), ...names(`${tag}wF`, [0, 1, 2]), ...names(`${tag}wG`, [0, 1, 2])]);
  const orig2 = h.deps.runGuestScript;
  h.deps.runGuestScript = async (c, m, cr, text) => {
    const nm = String(m).split(':').pop();
    if (badSet.has(nm)) { h.st.rej += 1; throw authE(); }
    return orig2(c, m, cr, text);
  };
  step = 2; wcAt2 = okOf('wC'); RUN._setRunnerDepsForTest(h.deps);
  nowAt = base + 10 * T; await runOnce({ now });
  step = 3; RUN._setRunnerDepsForTest(h.deps); resetVc();
  // 고른 대상 수동(전부 고름) — 수동 전체 회차의 '정지 기록 vCenter 를 뒤로' 순서를 쓰지 않아 wB · wD 가 첫 묶음에서 건너뛰어지고, 상한(시계를 7시간 넘김)은
  // wB · wD · wE · wF · wG 가 끝난(로그아웃) 뒤의 wH 대상에서 걸린다(위 jump)
  nowAt = base + 20 * T; jump = false; await runOnce({ now, targetIds: allVms.map((v) => RUN.targetIdOf(v).id) });
  const note = await lastNote();
  for (const re of [/점검을 멈춤/, /같은 게스트 계정의 거부로 식히는 중/, /멈춘 지 30분이 안 된 vCenter/, /회차를 끊음\(어디서도 안 통함 1\)/, /회차 상한\(6시간\)/]) assert.match(note, re, note);
  assert.ok(note.length > 300, `이 장면의 노트 ${note.length}자 — 예전 상한 300 을 넘는다`);
  assert.ok(note.length <= RUN_NOTE_MAX, `${note.length} ≤ ${RUN_NOTE_MAX}`);
  assert.ok(note.endsWith(')'), '끝이 잘리지 않음');
  // 최악 길이(모든 노트 · vCenter 이름 60자 셋 · 수는 7자리) — 회차 끝의 덧붙임(받지 않은 결과 · 뜻밖의 오류)까지
  const big = 9_999_999;
  const worst = RUN.runNote({ run: { vcChanged: big, credsUnread: big, vcNoBasis: new Set(['a', 'b', 'c', 'd']), noBasisSkips: big, acctCoolSkips: big, acctCoolUntil: base + 30 * T, coolSkips: big, coolUntil: base + 30 * T, acctCuts: { confirmed: big, unconfirmed: big, nobasis: big } },
    unfinished: new Set(Array.from({ length: 999 }, (_, i) => `u${i}`)), broken: new Set(Array.from({ length: 999 }, (_, i) => `b${i}`)), vcNames: new Map(['a', 'b', 'c'].map((k) => [k, 'x'.repeat(60)])), now: () => base })
    + ` · 보안 서비스가 받지 않은 결과 ${big}건(포탈 로그 [ossec]) · 뜻밖의 오류 ${big}건(포탈 로그 [ossec])`;
  t.diagnostic(`실제 회차 노트 ${note.length}자 · 최악 ${worst.length}자 · 상한 ${RUN_NOTE_MAX}`);
  assert.ok(worst.length <= RUN_NOTE_MAX, `최악 ${worst.length} ≤ ${RUN_NOTE_MAX}`);
  await setCfg({ conc: 4, enabled: false });
});

/* ═════════ 8회차 R7-L1 — 식힘 노트의 남은 변이(P1 · P2 · P6 · P7 · P8 · P9 · P14 · P15) ═════════ */
/** vCenter 마다 계정을 정하는 틀 — acct(vCenter 짧은 이름 → 계정 글자) · 그 밖은 harness 그대로. */
function acctHarness({ tag, vcs, acct, bad = new Set(), validate = null }) {
  const h = harness({ tag, vcs, bad });
  h.deps.loadGpuGuestSettings = () => ({ vcenters: Object.fromEntries(h.VCS.map((v) => [v.id, { username: `scan-${tag}${acct[v.id.slice(tag.length)]}`, password: 'pw' }])) });
  if (validate) h.deps.validateGuestCreds = validate;
  return h;
}
const coolNotes = (note) => ({
  acct: /같은 게스트 계정의 거부로 식히는 중 — 대상 (\d+)개를 건너뜀 · 약 (-?\d+)분 뒤부터 다시 시도/.exec(note)?.slice(1).map(Number) || null,
  vc: /멈춘 지 30분이 안 된 vCenter 의 대상 (\d+)개를 건너뜀 — 약 (-?\d+)분 뒤부터 다시 시도/.exec(note)?.slice(1).map(Number) || null,
});

test('P8 · P9 · P7 · P2 · P1 — 두 식힘 노트가 한 회차에: 각자의 대상 수 · 분(올림 · 분 경계 밖) · 끊긴 그 회차엔 식힘 노트 없음 · 주기 회차는 계정 식힘을 세지 않음', { timeout: 60_000 }, async () => {
  await setCfg({ conc: 1, enabled: true });
  gpuAuthGuard._resetForTest(); resetVc();
  const tag = 'r8p-';
  // 계정 X: XA · XB 전부 거부(어디서도 안 통함 → 둘 이상 합 4 → 계정 끊김 = 계정 식힘) · 계정 Y: YA 정상 · YB 는 둘째 회차부터 첫 셋 거부(Y 는 YA 에서 통함 → YB 만 근거 없음 정지 = vCenter 식힘)
  const bad = new Set([...names(`${tag}XA`, [0, 1, 2, 3]), ...names(`${tag}XB`, [0, 1, 2, 3])]);
  const h = acctHarness({ tag, vcs: [['XA', 4], ['XB', 4], ['YA', 3], ['YB', 6]], acct: { XA: 'x', XB: 'x', YA: 'y', YB: 'y' }, bad });
  // 차례(2026-12-19 — 예전 로그인 지연 80ms): YB 는 그 회차에 YA 가 끝난(로그아웃) 뒤에 로그인(P14 와 같은 틀). 셈이 맞는 것은 셋째 회차까지다 —
  //   셋째 회차의 확인이 닫힌 YA 에 다시 로그인 · 로그아웃해(R4-C) 넷째 회차의 YB 는 기다리지 않는다(반증 실측). 넷째 회차는 YB 가 식힘으로 건너뛰는 회차라
  //   차례와 무관하다(반증: 차례를 없애도 · 뒤집어도 이 시험의 변이 탐지는 같다).
  const YA = h.id('YA');
  h.VCS[3].waitFor = () => (vcStat.logouts[YA] || 0) > (vcStat.logins[h.VCS[3].id] || 0);
  RUN._setRunnerDepsForTest(h.deps);
  const base = Date.now();
  await runOnce({ now: () => base });                       // 수동 — X 가 이 회차에서 끊김
  const n1 = await lastNote();
  assert.match(n1, /회차를 끊음\(어디서도 안 통함 1\)/);
  assert.doesNotMatch(n1, /식히는 중/, 'P2: 이 회차에서 끊긴 대상은 계정 식힘 건너뜀으로 세지 않음');
  h.reset(); await runOnce({ trigger: 'schedule', now: () => base + 5 * T });   // 주기 — X 는 계정 식힘으로 건너뜀
  assert.doesNotMatch(await lastNote(), /식히는 중/, 'P1: 주기 회차는 계정 식힘 건너뜀을 노트에 세지 않음');
  for (const nm of names(`${tag}YB`, [0, 1, 2])) bad.add(nm);
  RUN._setRunnerDepsForTest(h.deps);
  h.reset(); await runOnce({ now: () => base + 10 * T });   // 수동 — YB 첫 셋 거부 → YB 만 정지(10분)
  assert.equal(h.st.rejBy[h.id('YB')], 3);
  // 20분 30초에 수동(분 경계 밖) — X: 30분 + 기록 ms 까지 남은 9분 30초 남짓 → 올림 10 · YB: 40분까지 19분 30초 → 올림 20
  h.reset(); await runOnce({ now: () => base + 20 * T + 30_000 });
  const n3 = coolNotes(await lastNote());
  assert.deepEqual(n3.acct, [8, 10], `계정 식힘 노트 ${await lastNote()}`);
  assert.deepEqual(n3.vc, [6, 20], `vCenter 식힘 노트 ${await lastNote()}`);
  await setCfg({ conc: 4, enabled: false });
});

test('P14 · P15 — \'가장 늦게 풀리는 것\' 은 건너뛴 차례와 무관(늦게 멈춘 쪽을 먼저 건너뛰어도 · 나중에 건너뛰어도 같은 분)', { timeout: 60_000 }, async () => {
  await setCfg({ conc: 1, enabled: true });
  for (const lateFirst of [false, true]) {
    gpuAuthGuard._resetForTest(); resetVc();
    const tag = `r8o${lateFirst ? 'l' : 'e'}-`;
    // vCenter 식힘: B(0분) · C(10분) — 계정 식힘: 계정 P(0분) · Q(10분). 한쪽 무리의 로그인을 다른 무리가 그 회차에 끝난(로그아웃) 뒤로 미뤄
    // 건너뛰는 차례를 뒤집는다(9회차: 로그인 지연 120ms 대신 waitFor — 시간에 기대지 않음)
    const slow = { slow: true };
    const bad = new Set([...names(`${tag}B`, [0, 1, 2]), ...names(`${tag}P1`, [0, 1]), ...names(`${tag}P2`, [0, 1])]);
    const h = acctHarness({ tag, acct: { B: 'b', C: 'c', P1: 'p', P2: 'p', Q1: 'q', Q2: 'q' }, bad,
      vcs: [['B', 6, lateFirst ? slow : {}], ['C', 6, lateFirst ? {} : slow], ['P1', 2, lateFirst ? slow : {}], ['P2', 2, lateFirst ? slow : {}], ['Q1', 2, lateFirst ? {} : slow], ['Q2', 2, lateFirst ? {} : slow]] });
    const fast = h.VCS.filter((v) => !v.slow);
    for (const v of h.VCS.filter((x) => x.slow)) v.waitFor = () => fast.every((f) => (vcStat.logouts[f.id] || 0) > (vcStat.logins[v.id] || 0));
    RUN._setRunnerDepsForTest(h.deps);
    const base = Date.now();
    await runOnce({ trigger: 'schedule', now: () => base });              // B 정지 · P 끊김(0분) · C · Q 는 통함
    for (const nm of [...names(`${tag}C`, [0, 1, 2]), ...names(`${tag}Q1`, [0, 1]), ...names(`${tag}Q2`, [0, 1])]) bad.add(nm);
    RUN._setRunnerDepsForTest(h.deps);
    h.reset(); await runOnce({ now: () => base + 10 * T });              // C 정지 · Q 끊김(10분)
    h.reset(); await runOnce({ now: () => base + 20 * T + 30_000 });     // 20분 30초 — 가장 늦은 것(C · Q 40분)까지 19분 30초 → 20
    const n = coolNotes(await lastNote());
    assert.equal(n.vc?.[1], 20, `${lateFirst ? '늦게 멈춘 쪽 먼저' : '늦게 멈춘 쪽 나중'} — vCenter 식힘 ${await lastNote()}`);
    assert.equal(n.acct?.[1], 20, `${lateFirst ? '늦게 멈춘 쪽 먼저' : '늦게 멈춘 쪽 나중'} — 계정 식힘 ${await lastNote()}`);
  }
  await setCfg({ conc: 4, enabled: false });
});

test('P6 — 식힘이 회차 도중에 끝나도 노트의 분은 아래 끝 1(0 · 음수가 아님)', { timeout: 60_000 }, async () => {
  await setCfg({ conc: 1, enabled: true });
  gpuAuthGuard._resetForTest(); resetVc();
  const tag = 'r8z-';
  // X: 전부 거부 → 끊김(0분) · S: 다른 계정 · 그 회차의 X 가 끝난(로그아웃) 뒤 로그인하고, S 의 대상이 불릴 때 시계를 식힘 끝 1분 뒤로 넘긴다
  // (9회차: 실제 시간 6초에 기대던 것을 시험이 정하는 시계로 — X 의 건너뛰기는 식힘 안 · 노트는 식힘 끝 뒤)
  const bad = new Set([...names(`${tag}XA`, [0, 1, 2]), ...names(`${tag}XB`, [0, 1, 2])]);
  const h = acctHarness({ tag, vcs: [['XA', 3], ['XB', 3], ['S', 1]], acct: { XA: 'x', XB: 'x', S: 's' }, bad });
  const Sv = h.VCS.find((v) => v.id === `${tag}S`);
  const xs = h.VCS.filter((v) => v !== Sv);
  Sv.waitFor = () => xs.every((x) => (vcStat.logouts[x.id] || 0) > (vcStat.logins[Sv.id] || 0));
  let late = false;
  h.deps.runGuestScript = ((orig) => async (c, m, ...a) => { if (String(m).includes(`${tag}S-000`)) late = true; return orig(c, m, ...a); })(h.deps.runGuestScript);
  RUN._setRunnerDepsForTest(h.deps);
  const base = Date.now();
  await runOnce({ trigger: 'schedule', now: () => base });
  assert.match(await lastNote(), /회차를 끊음/);
  resetVc(); late = false;
  h.reset(); await runOnce({ now: () => (late ? base + 31 * T : base + 30 * T - 3000) });
  const n = coolNotes(await lastNote());
  assert.ok(n.acct, `계정 식힘으로 건너뜀 — ${await lastNote()}`);
  assert.equal(n.acct[1], 1, `아래 끝 1 — ${await lastNote()}`);
  await setCfg({ conc: 4, enabled: false });
});

/* ═════════ 9회차 — 노트를 서비스에 넣어 되읽기(M1 · M3 · M5) · 실행기의 이름 자르기 · 곳 수 상한(M6 · M7) ═════════ */
test('M1 · M3 — 최악 길이 노트를 서비스의 회차 끝에 넣으면 글자 그대로(끝 응답 · runs 보기) · 제어 문자 · 방향 제어 · 겹친 공백은 정제', async () => {
  const { RUN_NOTE_MAX } = await import('../src/ossec/service/handlers.js');
  const big = 9_999_999; const base = Date.now();
  const worst = RUN.runNote({ run: { vcChanged: big, credsUnread: big, vcNoBasis: new Set(['a', 'b', 'c', 'd']), noBasisSkips: big, acctCoolSkips: big, acctCoolUntil: base + 30 * T, coolSkips: big, coolUntil: base + 30 * T, acctCuts: { confirmed: big, unconfirmed: big, nobasis: big } },
    unfinished: new Set(['u']), broken: new Set(['b']), vcNames: new Map(['a', 'b', 'c'].map((k) => [k, 'x'.repeat(60)])), now: () => base })
    + ` · 보안 서비스가 받지 않은 결과 ${big}건(포탈 로그 [ossec]) · 뜻밖의 오류 ${big}건(포탈 로그 [ossec])`;
  assert.ok(worst.length > 800 && worst.length <= RUN_NOTE_MAX, `최악 ${worst.length}`);
  const endWith = async (id, note) => {
    await CLI.ossecCall('run', { phase: 'begin', id, trigger: 'manual', actor: 't', planned: 0 });
    const r = await CLI.ossecCall('run', { phase: 'end', id, done: 0, note });
    const listed = ((await q('runs', {})).runs || []).find((x) => x.id === id);
    return { r, listed };
  };
  const a = await endWith(`r9w${Date.now().toString(36)}`, worst);
  assert.equal(a.r.note, worst, 'M1: 끝 응답의 노트가 글자 그대로');
  assert.equal(a.listed?.note, worst, 'M1: runs 보기의 노트가 글자 그대로');
  // M3: vCenter 이름으로 들어올 수 있는 글자 — 탭 · 줄바꿈 · NUL · U+202E · U+2066 · 겹친 공백
  const dirty = '법인\tA\n멈춤\u0000 ‮역순⁦격리  공백   끝 ';
  const b = await endWith(`r9d${Date.now().toString(36)}`, dirty);
  assert.equal(b.r.note, '법인 A 멈춤 역순 격리 공백 끝', `M3: ${JSON.stringify(b.r.note)}`);
  assert.equal(b.listed?.note, '법인 A 멈춤 역순 격리 공백 끝');
});

test('M5 · M6 · M7 — 아무 일 없는 회차의 노트는 빈 글 · 멈춘 vCenter 이름은 실행기가 60자로 자르고 세 곳까지만(그 밖은 \'외\')', { timeout: 60_000 }, async () => {
  await setCfg({ conc: 1, enabled: true });
  gpuAuthGuard._resetForTest(); resetVc();
  // M5: 정상만
  const g = harness({ tag: 'r9ok-', vcs: [['A', 3]] });
  RUN._setRunnerDepsForTest(g.deps);
  await runOnce({ trigger: 'schedule' });
  assert.strictEqual(await lastNote(), '', 'M5: 아무 일 없는 회차의 노트는 빈 글');
  // M6 · M7: vCenter 마다 다른 계정 · 다섯 곳 모두 거부(어디서도 안 통함 → 곳마다 근거 없음 정지) · 이름 100자
  gpuAuthGuard._resetForTest();
  const tag = 'r9nm-';
  const ks = ['V1', 'V2', 'V3', 'V4', 'V5'];
  const h = harness({ tag, same: false, vcs: ks.map((k) => [k, 3]), bad: new Set(ks.flatMap((k) => names(`${tag}${k}`, [0, 1, 2]))) });
  const longName = (k) => `${k}-${'가나다라마바사아자차'.repeat(10)}`;   // 103자
  for (const v of h.VCS) v.name = longName(v.id.slice(tag.length));
  RUN._setRunnerDepsForTest(h.deps);
  await runOnce({ trigger: 'schedule' });
  const note = await lastNote();
  const m = /vCenter 5곳\((.*?)\)의 점검을 멈춤/.exec(note);
  assert.ok(m, note);
  assert.ok(m[1].endsWith(' 외'), `M7: 세 곳 뒤에 '외' — ${m[1]}`);
  const listed = m[1].replace(/ 외$/, '').split(', ');
  assert.equal(listed.length, 3, `M7: 세 곳까지만 — ${listed.length}`);
  for (const nm of listed) {
    assert.equal(nm.length, 60, `M6: 이름은 60자로 — ${nm.length}`);
    assert.ok(ks.some((k) => longName(k).slice(0, 60) === nm), nm);
  }
  await setCfg({ conc: 4, enabled: false });
});
