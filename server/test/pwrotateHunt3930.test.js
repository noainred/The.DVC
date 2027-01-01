// v3.93 — 비밀번호 일괄 변경 5축 점검(상태 기계 · 통로 · 원장 · 권한 · 화면)에서 확정한 결함의 회귀 시험.
// 가짜 통로로 회차를 실제로 돌린다(서버 접속 없음). 화면 결함은 web 쪽 시험 · Chromium 으로 본다.
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { stripComments } from './_stripComments.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwhunt-'));
process.env.CONFIG_DIR = tmp;
delete process.env.DATA_SOURCE;
delete process.env.SSRF_ALLOW_LOOPBACK;
const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));

const O = await import('../src/pwrotate/ops.js');
const R = await import('../src/pwrotate/runner.js');
const X = await import('../src/pwrotate/exec.js');
const E = await import('../src/pwrotate/edgeOps.js');
const Lg = await import('../src/pwrotate/ledger.js');
const Lx = await import('../src/pwrotate/linux.js');
const P = await import('../src/pwrotate/policy.js');
const Sz = await import('../src/pwrotate/sanitize.js');
const St = await import('../src/pwrotate/settings.js');
const Vw = await import('../src/pwrotate/views.js');
const A = await import('../src/pwrotate/ad.js');
const W = await import('../src/agent/pwrotateWorker.js');
const { runTarget } = await import('../src/pwrotate/engine.js');
const { createGuestChannel } = await import('../src/pwrotate/chGuest.js');
const { pwDb } = await import('../src/pwrotate/db.js');

/* ── 가짜 서버 · 통로 ── */
const servers = new Map();   // key → { <account>: 값, _login:'root'|…, _policy, _suErrorOnce, _locked:Set, _logins:[], _changes }
const fakeCh = () => ({
  ssh: {
    kind: 'ssh',
    async open(t, account, password) {
      const sv = servers.get(t.key);
      if (!sv || sv._down) return { login: 'unreachable' };
      (sv._logins ||= []).push([account, password]);
      if (sv[account] !== password) return { login: 'reject' };
      return { login: 'ok', session: { persistent: true, family: 'linux',
        async probe(accts) { const o = {}; for (const a of accts) o[a] = sv[a] != null ? 'local' : 'missing'; return { uid: account === 'root' ? 0 : 1000, escalation: account === 'root' ? 'root' : 'none', accounts: o, uses: {} }; },
        async trySudo() { return 'not-allowed'; },
        async trySu(a, pw) { (sv._su ||= []).push([a, pw]); if (sv._suErrorOnce > 0 && sv._old?.[a] != null && pw === sv[a]) { sv._suErrorOnce -= 1; return 'error'; } return sv[a] === pw ? 'ok' : 'reject'; },
        async trySuDropped(a, pw) { return sv[a] === pw ? 'ok' : 'reject'; },
        async change(p) {
          sv._changes = (sv._changes || 0) + 1;
          if (sv._locked?.has(p.account)) return { ok: false, code: 'account-locked' };
          if (sv._policy) return { ok: false, code: 'policy-reject' };
          if (sv._policyOnce === p.account) { sv._policyOnce = null; return { ok: false, code: 'policy-reject' }; }
          (sv._old ||= {})[p.account] = sv[p.account];
          sv[p.account] = p.newValue;
          return sv._unknownOn === p.account ? { ok: false, unknown: true } : { ok: true };
        },
        rekey() {}, async close() {} } };
    },
    async validate(t, a, pw) { const sv = servers.get(t.key); return sv && sv[a] === pw ? 'ok' : 'unknown'; },
  },
});
function fleet(n, prefix, { corps = 1, exec = 'local' } = {}) {
  const rows = [];
  for (let i = 0; i < n; i++) {
    const key = `x:${prefix}${i}`; const c = `${prefix}-vc${i % corps}`;
    servers.set(key, { root: 'Old#Pass1' });
    rows.push({ key, kind: 'bm-linux', family: 'linux', channel: 'ssh', noChannel: '', name: `${prefix}-${String(i).padStart(4, '0')}`, hostName: `${prefix}-${String(i).padStart(4, '0')}`, ip: `10.0.${i % 3}.${i + 10}`, port: 22, vcenterId: c, corp: c, corpName: c, exec, ad: 'unknown' });
  }
  return rows;
}
const mk = (name, rows, extra = {}) => O.createOp({ campaign: name, kind: 'os', method: 'random', candidates: ['Old#Pass1'], accounts: { linuxLogin: ['root'] }, pilotCount: 5, ...extra }, { by: 'alice', _targets: { rows } });
async function ready(op) { const r = await R.startPrecheck(op.id); await r.done; const p = await R.makePlan(op.id, {}, { by: 'alice' }); assert.equal(p.ok, true); }
async function startW(id, o = {}) { let w = await R.startWave(id, { by: 'alice', ackAttention: true, ...o }); if (w.needApproval) w = await R.approveWave(id, { by: 'bob', digest: w.digest }); await w.done; return w; }
const changedBy = async (id) => { const by = {}; for (const t of await O.listOpTargets(id)) if (t.state === 'changed') by[t.corp] = (by[t.corp] || 0) + 1; return by; };
const setSettings = (patch) => St.saveSettings({ ...St.loadSettings(), ...patch });
const reset = () => { X._setChannelsForTest(fakeCh); E._resetForTest(); R._resetRunnerForTest(); };

test('①-1 법인을 골라 시작해도 다른 법인이 비율 단계를 건너뛰지 않는다 — 단계는 법인마다 넣은 대수에서 유도하고, 시험은 회차에 한 번이다', async () => {
  reset(); setSettings({ twoPerson: false, waves: [5, 25, 100] });
  const rows = fleet(120, 'aa', { corps: 3 });
  const op = await mk('법인별 단계', rows); await ready(op);
  // vc0 만 시험
  let pv = await R.previewWave(op.id, { corps: ['aa-vc0'] });
  assert.equal(pv.wave, 0); assert.equal(pv.rows.length, 5); assert.ok(pv.rows.every((r) => r.corp === 'aa-vc0'));
  await startW(op.id, { corps: ['aa-vc0'] });
  // vc1 을 고르면 — 시험은 회차에 한 번(시험 대수는 회차 합계)이라 vc1 의 첫 변경은 첫 비율 단계(5% = 2대)다. 시험 없이 25% · 전체로 가지 않는다
  pv = await R.previewWave(op.id, { corps: ['aa-vc1'] });
  assert.equal(pv.wave, 1, 'vc1 은 아직 한 대도 넣지 않았다 — 5% 부터'); assert.equal(pv.rows.length, 2); assert.ok(pv.rows.every((r) => r.corp === 'aa-vc1'));
  await startW(op.id, { corps: ['aa-vc1'] });
  // 전체로 시작 — 가장 뒤처진 vc2 의 5% 만 들어간다(예전에는 vc2 가 5% 없이 25% 였다). 앞선 법인 2곳은 다음 시작에서
  pv = await R.previewWave(op.id, {});
  assert.equal(pv.wave, 1); assert.equal(pv.rows.length, 2); assert.ok(pv.rows.every((r) => r.corp === 'aa-vc2')); assert.equal(pv.isLast, false); assert.equal(pv.behind, 2);
  await startW(op.id);
  assert.deepEqual(await changedBy(op.id), { 'aa-vc0': 5, 'aa-vc1': 2, 'aa-vc2': 2 });
  // 이제 모두 25%(법인당 10대) 단계 — 이미 넣은 만큼 빼고
  pv = await R.previewWave(op.id, {});
  assert.equal(pv.wave, 2); assert.equal(pv.rows.length, 5 + 8 + 8); assert.equal(pv.isLast, false); assert.equal(pv.behind, 0);
  assert.equal(O.corpStage({ assigned: 0, denom: 40, waves: [5, 25, 100] }), 0);
  assert.equal(O.corpStage({ assigned: 1, denom: 40, waves: [5, 25, 100] }), 1);
  assert.equal(O.corpStage({ assigned: 2, denom: 40, waves: [5, 25, 100] }), 2);
  assert.equal(O.corpStage({ assigned: 10, denom: 40, waves: [5, 25, 100] }), 3);
  assert.equal(O.corpStage({ assigned: 3, denom: 3, waves: [100] }), 1);
  await R.closeOp(op.id);
});

test('①-2 허용 시간 밖에서 시작하면 한 대도 바꾸지 않고, 단계도 올라가지 않는다(창이 열리면 시험부터)', async () => {
  reset();
  const hh = (d) => `${String(d.getUTCHours()).padStart(2, '0')}:00`;
  const kst = new Date(Date.now() + 9 * 3_600_000);
  const s1 = new Date(kst.getTime() + 3 * 3_600_000); const s2 = new Date(kst.getTime() + 5 * 3_600_000);
  setSettings({ twoPerson: false, waves: [5, 25, 100], window: { enabled: true, start: hh(s1), end: hh(s2), tz: 'Asia/Seoul', tzByCorp: {} } });
  const op = await mk('시간 창', fleet(40, 'bb')); await ready(op);
  // v3.141: 한 대도 나갈 수 없으면 시작 자체를 거절한다(예전에는 '시작했습니다' 뒤 0대였다 · 재현 r18)
  for (let i = 0; i < 3; i += 1) await assert.rejects(() => startW(op.id), (e) => e.status === 409 && e.code === 'outside-window');
  assert.deepEqual(await changedBy(op.id), {}, '창 밖 — 한 대도 바꾸지 않았다');
  const pv = await R.previewWave(op.id, {});
  assert.equal(pv.wave, 0, '예전에는 세 번 시작하면 전체 단계(40대)가 다음이었다'); assert.equal(pv.rows.length, 5);
  await R.closeOp(op.id);
  setSettings({ window: { enabled: false, start: '22:00', end: '06:00', tz: 'Asia/Seoul', tzByCorp: {} } });
});

test('①-3 차단기가 선 뒤 사람이 확인하고 이어 하면, 앞 실행의 실패를 다시 세어 묶음마다 서지 않는다', async () => {
  reset(); setSettings({ twoPerson: false, waves: [100], batchSize: 5, concurrency: 1 });
  const rows = fleet(45, 'cc');
  const op = await mk('차단기', rows, { pilotCount: 5 }); await ready(op);
  await startW(op.id);   // 시험 5대
  for (let i = 5; i < 10; i += 1) servers.get(`x:cc${i}`)._policy = true;   // 다음 묶음 5대가 같은 사유로 거절 → 차단기
  await startW(op.id);
  let v = await O.opView(op.id);
  assert.equal(v.status, 'paused'); assert.match(v.note, /차단기/);
  const afterTrip = (await changedBy(op.id))['cc-vc0'];
  await startW(op.id);   // 이어 하기 한 번 — 새 실패가 없으니 끝까지 간다
  v = await O.opView(op.id);
  assert.equal(v.summary.by.changed, 40, `이어 하기 한 번으로 끝난다(차단 직후 ${afterTrip}대)`); assert.equal(v.summary.by.pending, 0);
  await R.closeOp(op.id);
});

test('①-4 한 실행 그룹이 던지면 전체를 멈추고 모든 그룹이 끝난 뒤에 닫는다 — 진행 중으로 남는 서버가 없다', async () => {
  reset(); setSettings({ twoPerson: false, waves: [100], batchSize: 5, concurrency: 2 });
  const local = fleet(10, 'dl'); const edge = fleet(20, 'de', { exec: 'edge:e9' });
  let stop = false; let edgeBatches = 0;
  const pump = (async () => { while (!stop) { for (const job of E.takeEdgeJobs('e9')) { if (job.kind === 'change') edgeBatches += 1; await new Promise((r) => setTimeout(r, 30)); E.completeEdgeJob(job.id, 'e9', await W.runPwRotateJob(job, { _runBatch: (b, o) => X.runBatch(b, { ...o, _channels: fakeCh() }) })); } await new Promise((r) => setTimeout(r, 5)); } })();
  try {
    const op = await mk('그룹 오류', [...local, ...edge], { pilotCount: 200 }); await ready(op);
    X._setChannelsForTest(() => { throw new Error('boom-local-channel'); });   // 중앙 그룹만 던진다(엣지 그룹은 pump 가 가짜 통로로 돈다)
    const w = await R.startWave(op.id, { by: 'alice' }); await w.done;
    const atDone = edgeBatches; const v = await O.opView(op.id);
    assert.equal(R.isRunning(op.id), false); assert.equal(v.status, 'paused'); assert.match(v.note, /오류로 멈췄습니다/); assert.equal(v.note.includes('boom'), false, '내부 오류 원문은 싣지 않는다');
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(edgeBatches, atDone, '회차가 닫힌 뒤에는 어떤 그룹도 더 보내지 않는다');
    assert.ok(edgeBatches < 4, `던진 뒤 엣지 그룹도 멈췄다(엣지 묶음 ${edgeBatches}개 — 전부 돌면 4개)`);
    assert.equal((await O.listOpTargets(op.id)).filter((t) => t.state === 'running').length, 0, '진행 중으로 남은 서버가 없다');
    await R.closeOp(op.id);
  } finally { stop = true; await pump; E._resetForTest(); }
});

test('①-5 다시 대기로 돌린 서버는 재시작 복구가 "변경 보냄" 으로 만들지 않는다(이전 시도의 보냄 이력 뒤에 "보내지 않음" 이 있다)', async () => {
  reset(); setSettings({ twoPerson: false, waves: [100], batchSize: 10, concurrency: 4, breaker: { consecutive: 20, sameReason: 50, minSample: 200, failPct: 90 } });
  const rows = fleet(3, 'ee');
  const op = await mk('복구', rows, { pilotCount: 200 }); await ready(op);
  servers.get('x:ee1')._policy = true;
  await startW(op.id);
  assert.equal((await O.listOpTargets(op.id)).find((t) => t.key === 'x:ee1').state, 'failed');
  await R.retryTargets(op.id, ['x:ee1']); await R.makePlan(op.id, {}, { by: 'alice' });   // 정책이 거절한 값은 새로 만든다(v3.141)
  const db = await pwDb();
  // 다시 넣은 직후(보내기 전)에 포탈이 죽었다고 하자
  db.run("UPDATE op_targets SET state = 'running' WHERE op_id = ? AND key = 'x:ee1'", op.id);
  db.run("UPDATE ops SET status = 'running' WHERE id = ?", op.id);
  R._resetRunnerForTest(); await R.recover();
  assert.equal((await O.listOpTargets(op.id)).find((t) => t.key === 'x:ee1').state, 'pending', '보내지 않았다 — 검증(새 값 로그인)으로 가지 않는다');
  // 반대: 실제로 보낸 뒤 죽은 서버는 그대로 '변경 보냄'
  await Lg.markSent(op.id, 'x:ee1', 'root');
  db.run("UPDATE op_targets SET state = 'running' WHERE op_id = ? AND key = 'x:ee1'", op.id);
  R._resetRunnerForTest(); await R.recover();
  assert.equal((await O.listOpTargets(op.id)).find((t) => t.key === 'x:ee1').state, 'sent');
  await R.closeOp(op.id).catch(() => {});
  setSettings({ breaker: St.DEFAULTS.breaker });
});

test('②-1 잠긴 계정은 바꾸지 않는다 — 변경 명령이 shadow 의 잠금 표시를 먼저 보고, 엔진은 그 계정만 건너뛴다', async () => {
  // 실제 셸로: 잠금(! · * · !!)이면 chpasswd 자리까지 가지 않는다
  const f = path.join(tmp, 'shadow.t');
  fs.writeFileSync(f, 'ok:$6$abc:1\nlk:!$6$abc:1\nst:*:1\nnp::1\nbb:!!:1\n');
  const runSh = (a) => { const inner = Lx.rootChangeSh(a, f).replace(/chpasswd$/, 'echo WOULD-CHANGE'); try { return execFileSync('sh', ['-c', `sh -c '${inner}'`]).toString().trim().replace(/\n/g, '|'); } catch (e) { return `${e.stdout.toString().trim()} rc=${e.status}`; } };
  assert.equal(runSh('ok'), 'PWR go|WOULD-CHANGE|PWR rc=0|PWR hash=same'); assert.equal(runSh('np'), 'PWR go|WOULD-CHANGE|PWR rc=0|PWR hash=unknown'); assert.equal(runSh('zz'), 'PWR go|WOULD-CHANGE|PWR rc=0|PWR hash=unknown', 'shadow 에서 못 찾으면 예전처럼 바꾼다(표지는 모름)');
  for (const a of ['lk', 'st', 'bb']) assert.equal(runSh(a), 'PWR locked rc=3');
  assert.throws(() => Lx.rootChangeSh("a'; id; '"));
  assert.ok(!Lx.rootChangeSh('root').includes("'"), '작은따옴표가 없어야 sh -c · su -c 안에 그대로 들어간다');
  // changeLinux: 어느 승격 방식이든 잠금 확인이 든 명령을 보내고, 표지를 받으면 '잠긴 계정'
  for (const esc of ['root', 'sudo-nopasswd', 'sudo', 'su']) {
    let seen = '';
    const r = await Lx.changeLinux({ exec: async (cmd) => { seen = cmd; return { code: 3, stdout: 'PWR locked\n', stderr: '' }; } }, { escalation: esc, loginPw: 'L#1', rootPw: 'R#1', account: 'root', newValue: 'N#1' });
    assert.deepEqual(r, { ok: false, code: 'account-locked' }, esc);
    assert.ok(seen.includes('PWR locked') && seen.includes('/etc/shadow'), esc);
  }
  // 엔진: root 는 잠겨 있고 admin 으로 들어간 서버 — root 는 건너뛰고 admin 은 바꾼다(서버 전체를 실패로 만들지 않는다)
  servers.set('x:lock', { admin: 'Adm#Old1', root: 'x', _locked: new Set(['root']) });
  const ch = fakeCh().ssh;
  ch.open = (async (orig) => async (t, a, pw) => { const r = await orig(t, a, pw); if (r.session) { r.session.probe = async (accts) => ({ uid: 1000, escalation: 'sudo-nopasswd', accounts: Object.fromEntries(accts.map((x) => [x, 'local'])), uses: {} }); } return r; })(ch.open);
  ch.open = await ch.open;
  const base = { key: 'x:lock', family: 'linux', tries: [{ account: 'admin', fp: 'fpfpfpfp1', value: 'Adm#Old1' }], probeAccounts: ['admin', 'root'], want: { root: true, login: true, extra: [] }, opts: { revert: true } };
  const r = await runTarget(ch, { ...base, plan: { root: 'Root#New1', admin: 'Adm#New1' } }, 'change', {});
  assert.equal(r.state, 'changed', JSON.stringify(r));
  assert.equal(servers.get('x:lock').root, 'x', '잠긴 root 는 그대로'); assert.equal(servers.get('x:lock').admin, 'Adm#New1');
  assert.deepEqual(r.survey.skippedAccounts, [{ account: 'root', why: 'account-locked' }]);
  assert.deepEqual(r.accounts.map((a) => [a.account, a.state]), [['admin', 'changed']]);
  // 바꿀 계정이 전부 잠겨 있으면 제외(사유 표시)
  servers.set('x:lock2', { admin: 'Adm#Old1', root: 'x', _locked: new Set(['root']) });
  const r2 = await runTarget(ch, { ...base, key: 'x:lock2', want: { root: true, login: false, extra: [] }, plan: { root: 'Root#New1' } }, 'change', {});
  assert.equal(r2.state, 'excluded'); assert.equal(r2.reason, 'account-locked');
});

test('②-2 · ②-3 게스트 통로: 시작에 실패하면 올린 비밀번호 임시 파일을 지우고, 시작 전 실패는 "결과 모름" 이 아니라 미변경이다(새 값 로그인을 시도하지 않는다)', async () => {
  const deleted = []; let validated = 0;
  const api = {
    validateGuestCreds: async () => { validated += 1; },
    startGuestScript: async (c, moref, creds, text, { files }) => { if (text.includes('chpasswd')) throw Object.assign(new Error('파일 업로드 실패: x'), { uploaded: files.map((f) => f.path), notStarted: true }); return { pid: '1', outFile: '/o', errFile: '/e', uploaded: ['/s'] }; },
    guestProcessState: async () => ({ ended: true, exitCode: 0 }),
    readGuestText: async (c, m, cr, file) => ({ text: file === '/o' ? 'PWR uid=0\nPWR user=root\nPWR esc=root\nPWR acct=root local\nPWR end\n' : '' }),
    deleteGuestFiles: async (c, m, cr, paths) => { deleted.push(...paths); },
  };
  const ch = createGuestChannel({ clientFor: async () => ({ c: {}, dlHostsOf: () => [] }), _api: api, pollMs: 1, runMs: 500 });
  const r = await runTarget(ch, { key: 'vm:g1', family: 'linux', vcenterId: 'vc', moref: 'vm-1', tries: [{ account: 'root', fp: 'fpfpfpfp1', value: 'Old#1' }], probeAccounts: ['root'], want: { root: true, login: true, extra: [] }, plan: { root: 'New#Val1' }, opts: { revert: true } }, 'change', {});
  assert.equal(r.state, 'failed', JSON.stringify(r)); assert.equal(r.accounts[0].reason, 'change-error');
  assert.ok(deleted.some((p) => /portal-pwr-.*\.in$/.test(p)), '비밀번호 임시 파일을 지웠다');
  assert.equal(validated, 1, '로그인 확인 한 번뿐 — 새 값으로 다시 인증해 보지 않는다');
});

test('③-1 검증은 이 회차가 보낸 계정만, 보낸 값으로만 — 보내지 않은 로그인 계정의 예정 값으로 접속하지 않는다', async () => {
  reset(); setSettings({ twoPerson: false, waves: [100] });
  const rows = fleet(1, 'ff');
  const sv = servers.get('x:ff0'); delete sv.root; Object.assign(sv, { ubuntu: 'Ubu#Old1', root: 'Root#Old1', _unknownOn: 'root', _suErrorOnce: 1 });
  const op = await O.createOp({ campaign: '검증 입력', kind: 'os', method: 'random', candidates: ['Ubu#Old1', 'Root#Old1'], accounts: { linuxLogin: ['ubuntu'] }, pilotCount: 200 }, { by: 'alice', _targets: { rows } });
  await ready(op);
  await startW(op.id);
  let t = (await O.listOpTargets(op.id))[0];
  assert.equal(t.state, 'sent', 'root 변경은 됐는데 결과를 못 받았고, 직후 확인도 판정하지 못했다 — 결과 모름');
  assert.notEqual(sv.root, 'Root#Old1'); assert.equal(sv.ubuntu, 'Ubu#Old1', 'ubuntu 는 보내지 않았다');
  const led = async (a) => (await Lg.listLedger()).rows.find((l) => l.key === 'x:ff0' && l.account === a);
  assert.equal((await led('ubuntu')).phase, 'planned');
  sv._logins = []; sv._su = [];
  const db = await pwDb();
  const att0 = db.get("SELECT COUNT(*) AS n FROM attempts WHERE key = 'x:ff0'").n;
  const v = await R.startVerify(op.id); await v.done;
  assert.deepEqual(sv._logins, [['ubuntu', 'Ubu#Old1']], '로그인은 한 번 — ubuntu 의 옛 값(사전 점검에서 맞은 후보)으로. 예전에는 ubuntu 의 예정 값으로 두 번 거부당했다');
  assert.deepEqual(sv._su, [['root', sv.root]], '보낸 계정(root)만 새 값으로 확인한다');
  assert.equal((await led('root')).phase, 'verified');
  assert.equal((await Lg.revealValue('x:ff0', 'root', 'cur', { by: 't' })).value, sv.root, '실제로 바뀐 값이 원장의 현재 값');
  assert.equal((await led('ubuntu')).phase, 'planned', '보내지 않은 계정의 단계를 건드리지 않는다');
  t = (await O.listOpTargets(op.id))[0];
  assert.deepEqual([t.state, t.reason], ['failed', 'partial-left'], '일부만 바뀜 — 다시 대기로 돌려 남은 계정을 바꾼다');
  assert.ok(db.get("SELECT COUNT(*) AS n FROM attempts WHERE key = 'x:ff0'").n > att0, '검증의 인증 결과도 시도 기록에 남는다');
  // 반증 v3.93: 보낸 계정이 없는데 '변경 보냄' 으로 남은 서버(다시 돌리다 보내기 전에 죽음)는 검증이 접속 없이 원장으로 판정한다 — 그대로 남지 않는다
  db.run("UPDATE op_targets SET state = 'sent', reason = 'internal' WHERE op_id = ? AND key = 'x:ff0'", op.id);
  sv._logins = [];
  { const v2 = await R.startVerify(op.id); await v2.done; }
  t = (await O.listOpTargets(op.id))[0];
  assert.deepEqual([t.state, t.reason, sv._logins.length], ['failed', 'partial-left', 0]);
  // 다시 대기로 → 남은 계정(ubuntu)만 바꾼다
  await R.retryTargets(op.id, ['x:ff0']); sv._unknownOn = null;
  const rootNow = sv.root;
  await startW(op.id);
  t = (await O.listOpTargets(op.id))[0];
  assert.equal(t.state, 'changed', t.reason); assert.equal(sv.root, rootNow); assert.notEqual(sv.ubuntu, 'Ubu#Old1');
  await R.closeOp(op.id);
});

test('③-3 · ③-4 단일 방식은 같은 범위에 다른 값을 나눠 넣을 수 없고, 규칙 조합은 같은 값이 된 서버 수를 알려 준다', async () => {
  reset(); setSettings({ twoPerson: false, waves: [100] });
  const rows = fleet(4, 'gg', { corps: 2 });
  const op = await O.createOp({ campaign: '단일', kind: 'os', method: 'single', singleScope: 'corp', candidates: ['Old#Pass1'], accounts: { linuxLogin: ['root'] } }, { by: 'alice', _targets: { rows } });
  let r = await R.startPrecheck(op.id, { keys: ['x:gg0'] }); await r.done;
  assert.equal((await R.makePlan(op.id, { single: { values: { 'gg-vc0': 'Corp0#Value-A1', 'gg-vc1': 'Corp1#Value-B1' } } }, { by: 'alice' })).ok, true);
  r = await R.startPrecheck(op.id); await r.done;
  await assert.rejects(() => R.makePlan(op.id, { single: { values: { 'gg-vc0': 'Corp0#OTHER-zz9', 'gg-vc1': 'Corp1#Value-B1' } } }, { by: 'alice' }), /같은 범위에 처음 넣은 값과 다릅니다/);
  assert.equal((await R.makePlan(op.id, { single: { values: { 'gg-vc0': 'Corp0#Value-A1', 'gg-vc1': 'Corp1#Value-B1' } } }, { by: 'alice' })).ok, true);
  assert.equal((await O.opView(op.id)).cfg.singleFps, undefined, '지문은 화면 응답에 싣지 않는다');
  await R.closeOp(op.id, { cancel: true });
  const rule = { tokens: [{ type: 'host', from: 'tail', n: 4 }, { type: 'fixed', text: '#' }, { type: 'secret' }, { type: 'ip', n: 3 }] };
  const tg = (name, ip, k) => ({ key: `${k}\nroot`, name, ip, kind: 'bm-linux', account: 'root' });
  const p = P.planPasswords({ method: 'compose', rule, secrets: { secret: 'Blue!river7' }, targets: [tg('web-0142', '10.0.1.23', 'a'), tg('app-0142', '10.0.12.23', 'b'), tg('db-0777', '10.0.5.9', 'c')] });   // v3.94: 주소 조각은 옥텟을 3자리로 채운 숫자열의 끝자리 — 끝 옥텟이 같은 두 서버(예전 입력 10.0.1.23 · 10.0.12.3 은 이제 같아지지 않는다 — pwrotateLeft3940c 가 고정)
  assert.equal(p.ok, true); assert.equal(p.sameValue, 2, '이름 끝 · 주소 끝이 같은 두 서버');
  assert.equal(P.planPasswords({ method: 'compose', rule, secrets: { secret: 'Blue!river7' }, targets: [tg('db1', '10.0.5.9', 'c')] }).failures[0].issues[0], 'host-short');
});

test('④-1 시험 단계로 2인 승인을 건너뛸 수 없다 — 시험 대수는 대상의 일부까지, 남은 서버를 전부 넣는 시작은 승인이 필요하다', async () => {
  reset(); setSettings({ twoPerson: true, waves: [5, 25, 100], batchSize: 10, concurrency: 4 });
  const L = St.LIMITS;
  assert.equal(O.pilotCap(12, true), L.pilotFloor); assert.equal(O.pilotCap(1000, true), 100); assert.equal(O.pilotCap(8000, true), L.pilotMax); assert.equal(O.pilotCap(12, false), L.pilotMax);
  const op = await mk('시험 우회', fleet(12, 'hh'), { pilotCount: 200 }); await ready(op);
  assert.equal((await O.opView(op.id)).cfg.pilotCount, L.pilotFloor, '요청한 200대가 아니라 상한까지');
  let w = await R.startWave(op.id, { by: 'alice' });
  assert.equal(w.needApproval, undefined); await w.done;
  assert.equal((await changedBy(op.id))['hh-vc0'], 5, '예전에는 이 한 번으로 12대가 전부 바뀌었다');
  await R.closeOp(op.id).catch(() => {});
  // 대상이 시험 대수 이하인 회차 — 시험이 곧 전체다
  const small = await mk('작은 회차', fleet(3, 'hs')); await ready(small);
  w = await R.startWave(small.id, { by: 'alice' });
  assert.equal(w.needApproval, true, '남은 서버를 전부 넣는 시작'); assert.deepEqual(await changedBy(small.id), {});
  // 승인 뒤 시작이 실패하면 승인 표지를 되돌린다(다시 승인할 수 있다) — 시작 쓰기(한 트랜잭션)가 실패한 경우로 본다. 예전에는 상태를 '진행 중' 으로 바꿔 시험했다: 도는 것이 없는 '진행 중' 은 이제 스스로 풀린다(v3.141 — `pwrotateHunt3123i`)
  const db = await pwDb(); const tx0 = db.tx; let threw = 0;
  db.tx = () => { threw += 1; throw Object.assign(new Error('database or disk is full'), { code: 'ERR_SQLITE_ERROR' }); };
  const { digest } = w;
  try { await assert.rejects(() => R.approveWave(small.id, { by: 'bob', digest }), (e) => e.status === 503 && /저장 실패/.test(e.message)); } finally { db.tx = tx0; }
  assert.equal(threw, 1); assert.deepEqual(await changedBy(small.id), {}, '한 대도 시작하지 않았다'); assert.equal((await O.opView(small.id)).status, 'idle');
  assert.equal((await O.opView(small.id)).approval?.approvedBy || null, null, '승인됨으로 남지 않는다');
  w = await R.approveWave(small.id, { by: 'bob', digest }); await w.done;
  assert.equal((await changedBy(small.id))['hs-vc0'], 3);
  await R.closeOp(small.id);
});

test('④ 정제 · 주소 · 재시도 · 인증 꺼짐 — 배열은 계정 이름이 아니다, 루프백 · 메타데이터 주소는 등록하지 않는다, 인출은 다시 시도하지 않는다', async () => {
  const fp = 'AAAAAAAAAAAAAAAAAAAAAA';
  const out = Sz.sanitizeResults('change', [{ key: 'k', state: 'changed', attempts: [{ account: ['root'], fp, result: 'ok' }, { account: 'root', fp: [fp], result: 'ok' }, { account: 'root', fp, result: 'ok' }],
    accounts: [{ account: ['root'], state: 'changed' }, { account: 'root', state: 'changed' }], sentAccounts: [['root'], 'root'], survey: { accounts: [['a']], skippedAccounts: [{ account: ['x'] }, { account: 'y', why: 'account-locked' }] } }], ['k']).get('k');
  assert.deepEqual(out.attempts, [{ account: 'root', fp, result: 'ok' }]);
  assert.deepEqual(out.accounts.map((a) => a.account), ['root']); assert.deepEqual(out.sentAccounts, ['root']);
  assert.deepEqual(out.survey.accounts, []); assert.deepEqual(out.survey.skippedAccounts, [{ account: 'y', why: 'account-locked' }]);
  assert.deepEqual(Sz.sanitizeResults('verify', [{ key: 'k', state: 'changed', accounts: [{ account: ['root'], login: 'ok', state: 'changed' }] }], ['k']).get('k').accounts, []);
  for (const host of ['127.0.0.1', '169.254.169.254', '2130706433']) await assert.rejects(() => Vw.addExtra([{ corp: 'vc1', kind: 'bm-linux', name: 'x', host }]), /쓸 수 없는 주소|주소 형식/, host);
  assert.equal(A.normalizeLink({ url: 'ldaps://169.254.169.254', baseDn: 'DC=a,DC=b', bindDn: 'cn=r,dc=a,dc=b' }).ok, false);
  assert.equal(A.normalizeLink({ url: 'ldaps://127.0.0.1:636', baseDn: 'DC=a,DC=b', bindDn: 'cn=r,dc=a,dc=b' }).ok, false);
  assert.equal(A.normalizeLink({ url: 'ldaps://dc01.corp.example.com', baseDn: 'DC=a,DC=b', bindDn: 'cn=r,dc=a,dc=b' }).ok, true);
  const worker = stripComments(fs.readFileSync(path.join(SRC, 'agent', 'pwrotateWorker.js'), 'utf8'));
  assert.match(worker, /pwrotate-ops`[^\n]{0,200}retries: 0/, '인출은 읽으면 지워진다 — 재시도 없음');
  const route = stripComments(fs.readFileSync(path.join(SRC, 'routes', 'admin', 'pwrotate.js'), 'utf8'));
  const otp = route.slice(route.indexOf('function requireOwnOtp'), route.indexOf('const gateOtp'));
  assert.match(otp, /if \(!config\.auth\.enabled\) \{\s*if \(isMockMode\(\)\) return next\(\);\s*return res\.status\(409\)/, '인증이 꺼진 포탈은 데모가 아니면 거절');
  assert.equal(/if \(!config\.auth\.enabled\) return next\(\)/.test(otp), false);
  const ad = stripComments(fs.readFileSync(path.join(SRC, 'pwrotate', 'ad.js'), 'utf8'));
  assert.equal(/reason: e\.result\.reason|\? e\.result :/.test(ad), false, '엣지가 보낸 실패 문구를 그대로 쓰지 않는다');
});

test('반증 v3.93 — 앞에 넣은 서버가 끝나지 않았으면 다음 시작을 받지 않는다 · 다른 회차가 바꾸는 중인 서버는 재검증하지 않는다 · 이미 바꾼 로그인 계정은 새 값으로 들어간다', async () => {
  reset(); setSettings({ twoPerson: false, waves: [50, 100] });
  const op = await mk('앞 단계', fleet(6, 'hh'), { pilotCount: 1 }); await ready(op);
  await startW(op.id);
  const db = await pwDb();
  const first = (await O.listOpTargets(op.id)).find((t) => t.state === 'changed');
  // v3.141: 결과를 모르는 서버(변경 보냄)는 막는 대신 확인을 묻는다(`pwrotateHunt3123d`) — 아직 도는 서버가 있으면 확인해도 넘어가지 않는다
  db.run("UPDATE op_targets SET state = 'sent' WHERE op_id = ? AND key = ?", op.id, first.key);
  await assert.rejects(R.startWave(op.id, { by: 'alice' }), (e) => e.status === 409 && e.needAck === true && e.unknown === 1);
  db.run("UPDATE op_targets SET state = 'running' WHERE op_id = ? AND key = ?", op.id, first.key);
  await assert.rejects(R.startWave(op.id, { by: 'alice', ackAttention: true }), /앞 단계가 아직 끝나지 않았습니다/);
  db.run("UPDATE op_targets SET state = 'changed' WHERE op_id = ? AND key = ?", op.id, first.key);
  // 재검증: 다른 회차가 그 서버에 예정 값을 보낸 상태면 건너뛴다(원장의 현재 값이 이미 옛 값일 수 있다)
  db.run("UPDATE ledger SET plan = cur, plan_op = 'other-op', phase = 'sent' WHERE key = ?", first.key);
  servers.get(first.key)._logins = [];
  await assert.rejects(R.startVerify(op.id, { re: true }), (e) => e.status === 400 && e.moving === 1 && /다른 회차가 바꾸는 중입니다/.test(e.message));   // v3.141: '재검증할 서버가 없습니다' 대신 까닭을 말한다
  assert.equal(servers.get(first.key)._logins.length, 0);
  await R.closeOp(op.id);

  // 로그인 계정(root)을 이 회차가 이미 바꾼 서버가 다시 대기로 돌아오면(대상 행만 못 고친 경우) — 사전 점검 조합의 옛 값이 아니라 원장의 현재 값으로 들어간다(거부 0회)
  reset(); setSettings({ twoPerson: false, waves: [100] });
  const rows = fleet(1, 'ii'); const sv = servers.get('x:ii0');
  const op2 = await mk('조합 보정', rows, { pilotCount: 200 });
  await ready(op2); await startW(op2.id);
  assert.equal((await O.listOpTargets(op2.id))[0].state, 'changed'); assert.notEqual(sv.root, 'Old#Pass1');
  db.run("UPDATE op_targets SET state = 'pending', done_at = NULL WHERE op_id = ? AND key = 'x:ii0'", op2.id);
  sv._logins = [];
  const inp = await O.buildTargetInput(await O.opRow(op2.id), db.get("SELECT * FROM op_targets WHERE op_id = ? AND key = 'x:ii0'", op2.id), [{ fp: await Lg.fingerprint('Old#Pass1'), value: 'Old#Pass1' }]);
  assert.deepEqual(inp.tries.map((x) => [x.account, x.value === sv.root]), [['root', true]], '옛 값을 다시 넣지 않는다');
  await R.closeOp(op2.id).catch(() => {});
});

test('반증 v3.93 — 설정 파일을 읽기 오류로 못 읽은 상태에서는 저장을 거절한다(원본을 기본값으로 덮어쓰지 않는다)', () => {
  const f = path.join(tmp, 'pwrotate-settings.json');
  const files = fs.readdirSync(tmp).filter((n) => /pwrotate.*settings.*\.json$/.test(n) && !n.includes('corrupt'));
  assert.equal(files.length, 1, files.join());
  const real = path.join(tmp, files[0]); const keep = fs.readFileSync(real);
  fs.rmSync(real); fs.mkdirSync(real);   // 읽으면 EISDIR — 권한 · I/O 오류와 같은 갈래
  try { assert.throws(() => St.saveSettings({ ...St.DEFAULTS }), (e) => e.status === 503 && e.code === 'settings-unreadable'); }
  finally { fs.rmdirSync(real); fs.writeFileSync(real, keep); }
  assert.equal(St.saveSettings(St.loadSettings()).winrmPort, St.loadSettings().winrmPort);
  void f;
});

test('v3.94 — 잠긴 계정을 건너뛴 서버는 메모를 남기고, 보내지 않은 예정 값을 원장에 남기지 않는다', async () => {
  reset(); setSettings({ twoPerson: false, waves: [100] });
  const rows = fleet(1, 'lk');
  const sv = servers.get('x:lk0'); delete sv.root; Object.assign(sv, { admin: 'Adm#Old1', root: 'Root#Old1', _locked: new Set(['root']) });
  const op = await O.createOp({ campaign: '잠긴 계정 메모', kind: 'os', method: 'random', candidates: ['Adm#Old1', 'Root#Old1'], accounts: { linuxLogin: ['admin'] }, pilotCount: 200 }, { by: 'alice', _targets: { rows } });
  await ready(op); await startW(op.id);
  const t = (await O.listOpTargets(op.id))[0];
  assert.deepEqual([t.state, t.reason], ['changed', 'account-locked'], JSON.stringify(t));
  assert.match(t.detail || '', /잠긴 계정은 바꾸지 않음\(root\)/);
  assert.equal(sv.root, 'Root#Old1'); assert.notEqual(sv.admin, 'Adm#Old1');
  const led = (await Lg.listLedger()).rows.filter((l) => l.key === 'x:lk0');
  assert.equal(led.find((l) => l.account === 'admin')?.phase, 'verified');
  const root = led.find((l) => l.account === 'root');
  assert.ok(!root || (root.phase !== 'planned' && !root.hasPlan), `root 의 예정 값이 남지 않는다: ${JSON.stringify(root)}`);
  await R.closeOp(op.id);
});

/* ── v3.94 반증 재확인(B) — 새 배선을 문구가 아니라 실제 경로로 지킨다 ── */
const busyEdge = async (agent) => { const p = E.enqueueEdgeJob(agent, 'precheck', { targets: [{ key: 'x:dummy' }] }, null); const g = E.takeEdgeJobs(agent); return { p, id: g[0].id }; };
const ledOf = async (prefix) => (await Lg.listLedger()).rows.filter((l) => l.key.startsWith(`x:${prefix}`));
const pumpEdge = (agent) => { let stop = false; const done = (async () => { while (!stop) { for (const job of E.takeEdgeJobs(agent)) E.completeEdgeJob(job.id, agent, await W.runPwRotateJob(job, { _runBatch: (b, o) => X.runBatch(b, { ...o, _channels: fakeCh() }) })); await new Promise((r) => setTimeout(r, 5)); } })(); return async () => { stop = true; await done; }; };

test('v3.94 반증 6 — 멈추면 줄 선 엣지 변경 묶음을 거두고 원장의 보냄 표시를 되돌린다(서버에는 아무것도 가지 않는다)', async () => {
  reset(); setSettings({ twoPerson: false, waves: [100], batchSize: 5, concurrency: 2 });
  const edge = fleet(5, 'qa', { exec: 'edge:e7' });
  const op = await mk('멈춤', edge, { pilotCount: 200 });
  const stopPump = pumpEdge('e7'); await ready(op); await stopPump();
  const before = [...'01234'].map((i) => servers.get(`x:qa${i}`).root);
  const b = await busyEdge('e7');   // 엣지가 앞 묶음을 실행 중 — 변경 묶음은 줄을 선다
  const w = await R.startWave(op.id, { by: 'alice', ackAttention: true });
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(E._peekForTest().some((j) => j.kind === 'change' && j.status === 'queued'), true, '변경 묶음이 줄 서 있다');
  assert.equal(R.stopOp(op.id), true);
  await w.done;
  assert.equal(E._peekForTest().some((j) => j.kind === 'change'), false, '줄 선 묶음을 거뒀다');
  assert.deepEqual((await ledOf('qa')).map((l) => `${l.phase}${l.hasPlan ? '+plan' : ''}`), Array(5).fill('planned+plan'), '보냄 표시를 되돌렸다(예정 값은 남는다)');
  E.completeEdgeJob(b.id, 'e7', { ok: true, results: [] });
  assert.equal(E.takeEdgeJobs('e7').length, 0, '엣지가 한가해져도 나갈 묶음이 없다');
  assert.deepEqual([...'01234'].map((i) => servers.get(`x:qa${i}`).root), before, '서버 값은 그대로');
  assert.equal((await O.listOpTargets(op.id)).every((t) => t.state === 'pending'), true);
  await R.closeOp(op.id); E._resetForTest();
});

test('v3.94 반증 6 — 줄 서 있는 동안 허용 시간이 지나면 인출 때 보내지 않는다', async () => {
  reset();
  const nowH = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
  const pad = (n) => String((n + 24) % 24).padStart(2, '0');
  setSettings({ twoPerson: false, waves: [100], batchSize: 5, concurrency: 2, window: { enabled: true, start: `${pad(nowH - 1)}:00`, end: `${pad(nowH + 2)}:00`, tz: 'UTC', tzByCorp: {} } });
  const edge = fleet(5, 'qb', { exec: 'edge:e8' });
  const op = await mk('허용 창', edge, { pilotCount: 200 });
  const stopPump = pumpEdge('e8'); await ready(op); await stopPump();
  const before = [...'01234'].map((i) => servers.get(`x:qb${i}`).root);
  const b = await busyEdge('e8');
  const w = await R.startWave(op.id, { by: 'alice', ackAttention: true });
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(E._peekForTest().some((j) => j.kind === 'change' && j.status === 'queued'), true);
  const real = Date.now; Date.now = () => real() + 6 * 3600_000;   // 6시간 뒤 — 창 밖
  let got;
  try { E.completeEdgeJob(b.id, 'e8', { ok: true, results: [] }); got = E.takeEdgeJobs('e8'); } finally { Date.now = real; }
  assert.equal(got.length, 0, '창 밖에서는 내주지 않는다');
  await w.done;
  assert.deepEqual((await ledOf('qb')).map((l) => `${l.phase}${l.hasPlan ? '+plan' : ''}`), Array(5).fill('planned+plan'));
  assert.deepEqual([...'01234'].map((i) => servers.get(`x:qb${i}`).root), before);
  await R.closeOp(op.id); E._resetForTest();
  setSettings({ window: { enabled: false, start: '22:00', end: '06:00', tz: 'Asia/Seoul', tzByCorp: {} } });
});

test('v3.94 반증 7 — 재검증에서 거부된 서버는 같은 작전의 다음 회차가 실제로 다시 바꾸고, 새 값이 검증되면 표지가 지워진다', async () => {
  reset(); setSettings({ twoPerson: false, waves: [100], batchSize: 5, concurrency: 2 });
  const rows = fleet(3, 'sa');
  const op1 = await mk('표지 작전', rows, { pilotCount: 200 }); await ready(op1); await startW(op1.id);
  servers.get('x:sa1').root = 'Changed#Outside9';   // 포탈 밖에서 누가 다시 바꿨다
  await (await R.startVerify(op1.id, { re: true })).done;
  const led = async () => Object.fromEntries((await ledOf('sa')).map((l) => [l.key, `${l.phase}${l.stale ? '+stale' : ''}${l.hasPlan ? '+plan' : ''}`]));
  assert.deepEqual(await led(), { 'x:sa0': 'verified', 'x:sa1': 'verified+stale', 'x:sa2': 'verified' });
  await R.closeOp(op1.id);
  const op2 = await mk('표지 작전', rows, { pilotCount: 200, candidates: ['Changed#Outside9'] });
  await (await R.startPrecheck(op2.id)).done;
  const p = await R.makePlan(op2.id, {}, { by: 'alice' });
  assert.equal(p.ok, true);
  assert.deepEqual(Object.fromEntries((await O.listOpTargets(op2.id)).map((t) => [t.key, t.state])), { 'x:sa0': 'skipped', 'x:sa1': 'pending', 'x:sa2': 'skipped' });
  assert.equal((await led())['x:sa1'], 'planned+stale+plan', '표지 계정에도 새 값을 만든다(끝난 계정이 아니다)');
  assert.equal(await Lg.markStale(op2.id, 'x:sa1', 'root'), false, '예정 값이 있는 행은 표지 대상이 아니다');
  await startW(op2.id);
  assert.equal((await led())['x:sa1'], 'verified', '새 값이 검증되면 표지가 지워진다');
  assert.notEqual(servers.get('x:sa1').root, 'Changed#Outside9');
  await R.closeOp(op2.id);
});
