/**
 * v3.78 OS 보안 점검 — 디버깅 5회차 R 묶음(반증 4회차: 중간 R4-A · 낮음 R4-B · R4-C · R4-L3 · R4-L5~L8) 회귀.
 *
 *  R4-A '근거 없음' vCenter 정지 — 확인으로 살아 있음이 증명된 키는 문턱 5(어디서도 안 통하면 3) · 정지 사유 · 회차 노트를 사실대로 ·
 *       수동은 그 정지에 식히지 않음(수동 한 번으로 풀림 — N13 회복 경로를 기본 크기에서 고정).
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
const runOnce = (o = {}) => quietly(async () => { const r = await RUN.startRun({ actor: 't', trigger: 'manual', ...o }); if (r.ok) { await r.done; await waitIdle(); } return r; });
const lastNote = async () => { const runs = (await q('runs', {})).runs || []; return String(runs.sort((a, b) => b.started - a.started)[0]?.note || ''); };

/**
 * 세션을 흉내 내는 vCenter 클라이언트 — 진짜 VimSoapClient 의 계약(로그아웃은 맡은 뒷일을 기다림 · 로그아웃 뒤 호출은 실패)만.
 * 진짜 클라이언트의 뒷일 기다리기는 ossecDbg4R R3-A 시험이 HTTP 흉내 서버로 고정한다.
 */
const vcStat = { logins: {}, logouts: {} };
class FakeVc {
  constructor(vc) { this.vc = vc; this.held = new Set(); this.alive = false; }
  async login() { if (this.vc.loginMs) await sleep(this.vc.loginMs); this.alive = true; vcStat.logins[this.vc.id] = (vcStat.logins[this.vc.id] || 0) + 1; }
  holdLogout(p) { const h = Promise.resolve(p).then(() => {}, () => {}); this.held.add(h); h.then(() => this.held.delete(h)); return p; }
  async logout() { await Promise.allSettled([...this.held]); if (this.alive) vcStat.logouts[this.vc.id] = (vcStat.logouts[this.vc.id] || 0) + 1; this.alive = false; }
}
/**
 * vCenter 여럿 · 계정 하나 또는 vCenter 마다 — bad(이름) 거부 · 그 밖 통과. 섞기는 이름순(random 0.999999).
 * st.rejBy · st.okBy(vCenter 마다) · st.checks(확인 호출) · st.checkDead(로그아웃한 세션으로 간 확인).
 */
function harness({ tag, vcs, bad = new Set(), same = true, okMs = 10, badMs = 2, validateMs = 0, onCall = null }) {
  const VCS = vcs.map(([id, n, o]) => ({ id: `${tag}${id}`, host: 'x', n, ...(o || {}) }));
  const vms = []; for (const v of VCS) for (let i = 0; i < v.n; i++) vms.push(vmOf(v.id, `${v.id}-${String(i).padStart(3, '0')}`));
  const st = { rejBy: {}, okBy: {}, calls: 0, checks: 0, checkDead: 0, rej: 0 };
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
      const nm = nameOf(m); const vc = vcOfName(nm); st.calls += 1;
      if (onCall) await onCall(nm, st);
      if (bad.has(nm)) { await sleep(badMs); st.rej += 1; st.rejBy[vc] = (st.rejBy[vc] || 0) + 1; throw authE(); }
      await sleep(okMs);
      st.okBy[vc] = (st.okBy[vc] || 0) + 1;
      return { ok: true, ended: true, exitCode: 0, stdout: okOut(nonceOf(text)), stderr: '' };
    },
  };
  const creds = (vcId) => deps.loadGpuGuestSettings().vcenters[vcId];
  const recOf = (vcId) => gpuAuthGuard.peekAuthStop(guestAccountStopDev(vcId, creds(vcId)));
  const goodIn = (vcId) => vms.filter((v) => v.vcenterId === vcId && !bad.has(v.name)).length;
  const reset = () => { st.rejBy = {}; st.okBy = {}; st.calls = 0; st.checks = 0; st.checkDead = 0; st.rej = 0; };
  return { VCS, vms, st, deps, recOf, goodIn, reset, id: (k) => `${tag}${k}` };
}
const names = (vcId, idx) => idx.map((i) => `${vcId}-${String(i).padStart(3, '0')}`);

/* ═════════ R4-A 문턱 5 — 상태 기계 위의 빈도(씨앗 고정 · 빠름) ═════════ */
test('R4-A 빈도 — 같은 계정(다른 vCenter 에서 통함 · 확인 통함)이면 첫 시도들이 모두 거부여서 멈추는 비율이 p⁵ 근처 · 어디서도 안 통하면 p³ 그대로(씨앗 고정 · 4,000번)', () => {
  const lcg = (seed) => { let s = seed % 2147483647 || 1; return () => { s = (s * 48271) % 2147483647; return s / 2147483647; }; };
  const trial = (rnd, p, shared) => {
    const b = ACCT.createAcctBook({ concurrency: 4 });
    const g = b.of('k');
    if (shared) { const s0 = b.begin(g, 'A', {}); b.succeed(g, 'A', s0, { vcId: 'A', moref: 'a', creds: {} }); b.end(g, 'A'); }
    for (let i = 0; i < 30; i++) {
      if (b.blocked(g, 'B')) return true;
      const gen = b.begin(g, 'B', {});
      let act;
      if (rnd() < p) act = b.reject(g, 'B', 'x');
      else { b.succeed(g, 'B', gen, { vcId: 'B', moref: `b${i}`, creds: {} }); act = { confirm: false, vcStop: [] }; }
      const e = b.end(g, 'B');
      for (const a of [act, e]) if (a.confirm) b.confirmed(g, 'ok');   // 확인은 A 의 통했던 VM — 통함
      if (b.blocked(g, 'B')) return true;
    }
    return false;
  };
  const rate = (p, shared, n = 4000) => { const rnd = lcg(7 + Math.round(p * 100) + (shared ? 1 : 0)); let k = 0; for (let i = 0; i < n; i++) if (trial(rnd, p, shared)) k += 1; return k / n; };
  const r20s = rate(0.2, true); const r20d = rate(0.2, false); const r50s = rate(0.5, true); const r50d = rate(0.5, false);
  // 계산값: 같은 계정 p⁵(0.032% · 3.1%) · 어디서도 안 통함 p³(0.8% · 12.5%)
  assert.ok(r20d > 0.004 && r20d < 0.013, `20% · 어디서도 안 통함 ${r20d}`);
  assert.ok(r20s < 0.002, `20% · 같은 계정 ${r20s}`);
  assert.ok(r50d > 0.10 && r50d < 0.15, `50% · 어디서도 안 통함 ${r50d}`);
  assert.ok(r50s > 0.015 && r50s < 0.05, `50% · 같은 계정 ${r50s}(계산 3.1%)`);
});

/* ═════════ R4-A 실행기 — 문턱 · 사유 · 노트 · 회복(N13) ═════════ */
test('R4-A 같은 계정 — 다른 vCenter 에서 통한 뒤 B 의 첫 세 대가 거부여도(넷째 정상) B 는 멈추지 않고 정상 전부 · 첫 다섯이 거부면 다섯째에 멈춤(거부 5 · 사유 · 노트)', { timeout: 60_000 }, async () => {
  await setCfg({ conc: 1, enabled: true });
  for (const k of [3, 5]) {
    gpuAuthGuard._resetForTest();
    const tag = `r4a${k}-`;
    const h = harness({ tag, vcs: [['A', 6], ['B', 12, { loginMs: 150 }]], bad: new Set(names(`${tag}B`, [...Array(k).keys()])) });
    RUN._setRunnerDepsForTest(h.deps);
    await runOnce({ trigger: 'schedule' });
    const B = h.id('B');
    if (k === 3) {
      assert.equal(h.st.okBy[B], h.goodIn(B), `첫 셋 거부: B 정상 ${h.goodIn(B)} 중 ${h.st.okBy[B]}`);
      assert.equal(h.recOf(B), null, '기록 없음');
      assert.ok(h.st.checks >= 1, '셋째 거부에서 확인 먼저');
    } else {
      assert.equal(h.st.rejBy[B], 5, `첫 다섯 거부: B 거부 ${h.st.rejBy[B]}`);
      assert.equal(h.st.okBy[B] || 0, 0);
      const rec = h.recOf(B);
      assert.ok(ACCT.isVcOnlyStop(rec), `근거 없음 기록 ${rec?.reason}`);
      assert.match(rec.reason, /5회/);
      const rows = (await q('targets', { q: B, limit: 500 })).rows;
      assert.equal(rows.filter((r) => r.reason === FAILURE_TEXT['vc-nobasis']).length, 7, '남은 대상의 사유는 사실대로(계정이 틀렸다고 단정하지 않음)');
      assert.match(await lastNote(), /vCenter 1곳.*점검을 멈춤/);
    }
  }
  await setCfg({ conc: 4, enabled: false });
});

test('R4-A 어디서도 안 통하면 문턱 3 그대로(vCenter 마다 다른 계정) · 다음 주기는 사유 vc-nobasis 로 건너뜀 · 30분 안 수동은 식힘(R14 — 계정이 어디서도 안 통함) · 30분 뒤 수동 한 번이 풀고 · 그 뒤 주기 전부(N13 회복 경로)', { timeout: 60_000 }, async () => {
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
  assert.doesNotMatch(h.recOf(B).reason, new RegExp(ACCT.VC_ALIVE_MARK));
  // 다음 주기 — B 를 건너뛰고 사유는 vc-nobasis(그 vCenter 의 VM 정지 셋은 auth-stopped — 그 VM 이 거부한 것은 사실)
  h.reset(); await runOnce({ trigger: 'schedule', now: () => base + 31 * T });
  assert.equal(h.st.okBy[B] || 0, 0); assert.equal(h.st.okBy[h.id('A')], 5);
  const rows = (await q('targets', { q: B, limit: 500 })).rows;
  assert.equal(rows.filter((r) => r.reason === FAILURE_TEXT['vc-nobasis']).length, 7);
  assert.match(await lastNote(), /근거 없음.*건너뛴 대상 7개/);
  // 1분 뒤 수동 — 이 계정은 어디서도 통한 적이 없다: 30분 식힘(점검 R14 — 재시작 뒤 수동을 잇달아 눌러도 3번씩 더 두드리지 않게)
  RUN._setRunnerDepsForTest(h.deps);   // 재시작 흉내(메모리 비움) — 디스크 기록으로 이어진다
  h.reset(); await runOnce({ now: () => base + 1 * T });
  assert.equal((h.st.okBy[B] || 0) + (h.st.rejBy[B] || 0), 0, '30분 안 수동 — B 시도 0(A 는 다른 계정이라 돈다)');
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

test('R4-A 3항 같은 계정(다른 vCenter 에서 통함 — 계정은 살아 있음)의 근거 없음 정지는 수동이 식히지 않는다 — 멈춘 직후(1분 뒤 · 재시작 뒤) 수동 한 번이 풀고 다음 주기 전부', { timeout: 60_000 }, async () => {
  await setCfg({ conc: 1, enabled: true });
  for (const restart of [false, true]) {
    gpuAuthGuard._resetForTest();
    const tag = `r4alive${restart ? 'r' : 'm'}-`;
    const h = harness({ tag, vcs: [['A', 6], ['B', 12, { loginMs: 150 }]], bad: new Set(names(`${tag}B`, [0, 1, 2, 3, 4])) });
    RUN._setRunnerDepsForTest(h.deps);
    const B = h.id('B');
    const base = Date.now();
    await runOnce({ trigger: 'schedule', now: () => base });
    assert.equal(h.st.rejBy[B], 5);
    assert.match(h.recOf(B)?.reason || '', new RegExp(ACCT.VC_ALIVE_MARK));
    if (restart) RUN._setRunnerDepsForTest(h.deps);   // 재시작 흉내(메모리 비움 — 디스크 기록만) · 아니면 이 프로세스의 vCenter 식힘 기억이 남은 채로
    h.reset(); await runOnce({ now: () => base + 1 * T });
    assert.equal(h.st.okBy[B], 7, `${restart ? '재시작 뒤' : '같은 프로세스'} 멈춘 직후 수동 — B 정상 7대(${JSON.stringify(h.st.okBy)})`);
    assert.equal(h.recOf(B), null);
    h.reset(); await runOnce({ trigger: 'schedule', now: () => base + 40 * T });
    assert.equal(h.st.okBy[B], 7);
  }
  await setCfg({ conc: 4, enabled: false });
});

test('R4-B 같은 계정 — 멈춘 vCenter 의 정상 VM 1대가 통하는 사이 다른 vCenter 거부로 세대가 바뀌어도 그 vCenter 의 근거 없음 기록은 지워진다', { timeout: 60_000 }, async () => {
  await setCfg({ conc: 4, enabled: true });
  gpuAuthGuard._resetForTest();
  const tag = 'r4b-';
  // C 는 큰 vCenter(거부 VM 이 섞임 · 수동은 다 두드림) · S 는 정상 1대(+ 거부 3대 — 지난 회차 VM 정지 기록)
  const h = harness({ tag, vcs: [['C', 12], ['S', 4]], bad: new Set([...names(`${tag}C`, [1, 2, 4, 5, 7, 8]), ...names(`${tag}S`, [0, 1, 2])]), okMs: 60, badMs: 5 });
  RUN._setRunnerDepsForTest(h.deps);
  const S = h.id('S');
  const cr = h.deps.loadGpuGuestSettings().vcenters[S];
  const ad = guestAccountStopDev(S, cr);
  gpuAuthGuard.markAuthStopped(ad.id, ad, `${ACCT.VC_ONLY_REASON} 3회 — 시험(지난 회차)`);
  const base = Date.now();
  await runOnce({ now: () => base + 40 * T });
  assert.equal(h.st.okBy[S], 1, 'S 의 정상 1대가 통함');
  assert.ok((h.st.rejBy[h.id('C')] || 0) >= 1, '그 사이 C 의 거부(세대가 바뀜)');
  assert.equal(h.recOf(S), null, 'S 의 근거 없음 기록이 지워짐(세대와 무관)');
  // 계정 단위 기록(근거 없음이 아님)은 세대 규칙대로 남는다 — 대조
  gpuAuthGuard._resetForTest();
  gpuAuthGuard.markAuthStopped(ad.id, ad, '게스트 계정 거부 연속 3회 · 이 회차에 통했던 VM 으로 확인해도 거부 — 시험');
  h.reset(); await runOnce({ now: () => base + 80 * T });
  assert.equal(h.st.okBy[S], 1);
  assert.ok(h.recOf(S), '확인된 끊김 기록은 세대가 바뀐 성공으로 지우지 않는다');
  await setCfg({ conc: 4, enabled: false });
});

test('R4-A 차례가 섞인 같은 계정(동시 1 — A 의 통함이 사이사이) — B 의 연속 수는 3인데 계정 연속 수는 1이어도 확인을 먼저 보내 문턱 5로 · B 정상 전부', { timeout: 60_000 }, async () => {
  await setCfg({ conc: 1, enabled: true });
  gpuAuthGuard._resetForTest();
  const tag = 'r4ai-';
  const h = harness({ tag, vcs: [['A', 12], ['B', 10]], bad: new Set(names(`${tag}B`, [0, 1, 2])) });
  RUN._setRunnerDepsForTest(h.deps);
  await runOnce({ trigger: 'schedule' });
  const B = h.id('B');
  assert.equal(h.st.rejBy[B], 3);
  assert.ok(h.st.checks >= 1, `확인 ${h.st.checks}`);
  assert.equal(h.st.okBy[B], 7, `B 정상 7대(${JSON.stringify(h.st.okBy)})`);
  assert.equal(h.recOf(B), null);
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
test('R4-C 같은 계정 — 앞 vCenter 들이 끝나 세션이 닫힌 뒤 새 vCenter 의 첫 셋이 거부 → 다시 로그인해 확인 · 회차가 끊기지 않고 정상 전부 · 다시 로그인한 세션은 로그아웃', { timeout: 60_000 }, async () => {
  await setCfg({ conc: 1, enabled: true });
  gpuAuthGuard._resetForTest();
  const tag = 'r4c-';
  vcStat.logins = {}; vcStat.logouts = {};
  // A1~A4 가 먼저 끝나고(VC_PARALLEL 4) 다섯째 E 가 시작 — 첫 셋 거부
  const h = harness({ tag, vcs: [['A1', 2], ['A2', 2], ['A3', 2], ['A4', 2], ['E', 8]], bad: new Set(names(`${tag}E`, [0, 1, 2])) });
  RUN._setRunnerDepsForTest(h.deps);
  await runOnce({ trigger: 'schedule' });
  const E = h.id('E');
  assert.equal(h.st.okBy[E], 5, `E 정상 5대 전부(${JSON.stringify(h.st.okBy)})`);
  for (const k of ['A1', 'A2', 'A3', 'A4']) assert.equal(h.st.okBy[h.id(k)], 2);
  assert.ok(h.st.checks >= 1 && h.st.checkDead === 0, `확인 ${h.st.checks} · 닫힌 세션으로 간 확인 ${h.st.checkDead}`);
  const relogged = Object.entries(vcStat.logins).filter(([, n]) => n >= 2).map(([id]) => id);
  assert.ok(relogged.length >= 1 && relogged.length <= RUN.CONFIRM_RELOGIN_MAX, `다시 로그인한 vCenter ${relogged.join(',')}`);
  for (const id of Object.keys(vcStat.logins)) assert.equal(vcStat.logouts[id], vcStat.logins[id], `${id} 로그인 ${vcStat.logins[id]} · 로그아웃 ${vcStat.logouts[id]}`);
  assert.match(await lastNote(), /^((?!회차를 끊음).)*$/, '회차를 끊지 않았다');
  await setCfg({ conc: 4, enabled: false });
});

test('R4-C — 후보 vCenter 가 vCenter 인증 정지 중이면 다시 로그인하지 않는다(판정 못 함 → 그 회차만 끊음 · 지금처럼)', { timeout: 60_000 }, async () => {
  await setCfg({ conc: 1, enabled: true });
  gpuAuthGuard._resetForTest();
  const tag = 'r4cs-';
  vcStat.logins = {}; vcStat.logouts = {};
  const h = harness({ tag, vcs: [['A1', 2], ['A2', 2], ['A3', 2], ['A4', 2], ['E', 8]], bad: new Set(names(`${tag}E`, [0, 1, 2])) });
  // A1~A4 가 끝난 뒤(E 의 첫 대상에서) 네 vCenter 를 vCenter 인증 정지로 — 다시 로그인 금지
  h.deps.runGuestScript = ((orig) => async (c, m, ...a) => {
    if (String(m).includes(`${tag}E-000`)) for (const v of h.VCS.slice(0, 4)) vcAuthGuard.markAuthStopped(v.id, v, '시험 — vCenter 인증 실패');
    return orig(c, m, ...a);
  })(h.deps.runGuestScript);
  RUN._setRunnerDepsForTest(h.deps);
  try {
    await runOnce({ trigger: 'schedule' });
    for (const k of ['A1', 'A2', 'A3', 'A4']) assert.equal(vcStat.logins[h.id(k)], 1, `${k}: 다시 로그인하지 않음`);
    assert.equal(h.st.checks, 0, '확인 호출 0');
    assert.match(await lastNote(), /확인하지 못함 1/);
  } finally { for (const v of h.VCS) vcAuthGuard.clearAuthStop?.(v.id); }
  await setCfg({ conc: 4, enabled: false });
});

/* ═════════ R4-L7 N1 · N3 — 확인과 로그아웃의 순서 ═════════ */
test('N1 — 확인(B 의 일꾼)이 A 의 세션으로 가는 사이 A 가 끝나 로그아웃해도 확인은 로그아웃 전에 간다(세션에 맡김 — holdLogout) · A 에 다시 로그인하지 않음', { timeout: 60_000 }, async () => {
  await setCfg({ conc: 1, enabled: true });
  gpuAuthGuard._resetForTest();
  const tag = 'r4n1-';
  // A: 정상 1대 + 계정 문을 거치지 않고 끝나는 대상(VMware Tools 꺼짐) 여럿 — 확인이 계정 문을 쥐고 있어도 A 는 그사이 끝나 로그아웃한다.
  // B: 로그인이 늦고 첫 셋 거부 → 셋째 거부에서 A 의 통했던 VM 으로 확인(0.4초)
  const h = harness({ tag, vcs: [['A', 1], ['B', 6, { loginMs: 40 }]], bad: new Set(names(`${tag}B`, [0, 1, 2])), validateMs: 400 });
  const tools = Array.from({ length: 120 }, (_, i) => ({ ...vmOf(h.id('A'), `${h.id('A')}-t${String(i).padStart(3, '0')}`), toolsStatus: 'NOT_RUNNING' }));
  h.vms.push(...tools);
  RUN._setRunnerDepsForTest(h.deps);
  vcStat.logins = {}; vcStat.logouts = {};
  await runOnce({ trigger: 'schedule' });
  assert.ok(h.st.checks >= 1);
  assert.equal(h.st.checkDead, 0, '로그아웃한 세션으로 간 확인 0');
  assert.equal(h.st.okBy[h.id('B')], 3, 'B 정상 3대 — 회차가 끊기지 않음');
  assert.equal(vcStat.logins[h.id('A')], 1, 'A 에 다시 로그인하지 않음(살아 있는 세션으로 확인)');
  await setCfg({ conc: 4, enabled: false });
});

/* ═════════ R4-L3 멈춘 회차 · M8 · M11 · M12 ═════════ */
test('R4-L3 — 회차가 멈춘(길이 바뀐) 뒤에는 확인 호출을 보내지 않는다', { timeout: 60_000 }, async () => {
  await setCfg({ conc: 1, enabled: true });
  gpuAuthGuard._resetForTest();
  const tag = 'r4l3-';
  const h = harness({ tag, vcs: [['A', 3], ['B', 6, { loginMs: 100 }]], bad: new Set(names(`${tag}B`, [0, 1, 2])),
    onCall: async (nm) => { if (nm === `${tag}B-002`) OSSEC_MODE._setOssecModeForTest(() => ({ mode: 'off', reason: 'off' })); } });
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
