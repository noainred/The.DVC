/**
 * v3.78 OS 보안 점검 — 점검(dbg1) S 그룹 결함의 재현 시험(보안 서비스 · 판정 · 파서 · 설정).
 * 항목 번호(S1 ~ S27)는 점검 보고의 고칠 것 번호다. 각 시험은 고치기 전 판본에서 실패했다(변이 검증 — 보고 fix-S.md).
 */
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.join(HERE, '..');
const { openOssecDb, ensureColumn, GONE_KEEP_DAYS } = await import('../src/ossec/service/db.js');
const { createHandlers, FAILURE_TEXT } = await import('../src/ossec/service/handlers.js');
const SVC = await import('../src/ossec/service/main.js');
const RPC = await import('../src/ossec/rpc.js');
const SCR = await import('../src/ossec/script.js');
const JDG = await import('../src/ossec/judge.js');
const PARSE = await import('../src/ossec/parse.js');
const CFG = await import('../src/ossec/config.js');
const REG = await import('../src/vcenter/registry.js');

const NOW = Date.UTC(2026, 11, 4, 3, 0);
const MIN = 60_000; const DAY = 86_400_000;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ossec-dbg1s-'));

/** 처리기 하나(임시 DB · 바꿀 수 있는 시계). wrap 이 있으면 db 를 감싼다(읽은 행 세기). */
async function mk({ startedAt = NOW, wrap = null } = {}) {
  const d = tmp();
  const db = await openOssecDb(path.join(d, 'ossec.db'));
  const clock = { t: NOW };
  const h = createHandlers({ db: wrap ? wrap(db) : db, now: () => clock.t, startedAt });
  let runSeq = 0; let rev = 0;
  const T = (n, vc = 'vcA', o = 'linux') => ({ id: `vm|${vc}|u-${n}`, vcenterId: vc, name: `vm-${vc}-${n}`, os: o, kind: 'vm' });
  const ingestRaw = (t, stdout, nonce, stderr = '') => {
    const runId = `r${++runSeq}`;
    h.run({ phase: 'begin', id: runId, trigger: 'manual', actor: 'admin', planned: 1 });
    return h.ingest({ runId, target: t, nonce, output: { stdout, stderr } });
  };
  const ingest = (t, o = {}) => { const n = SCR.newNonce(); return ingestRaw(t, linuxOut(n, clock.t, o), n); };
  const q = (view, params, scope = null, detail = true) => h.query({ view, scope: { vcenters: scope }, detail, params });
  const cfg = (req) => { const c = h.config({ op: 'set', actor: 'admin', req: { rev, ...req } }); rev = c.rev; return c; };
  const close = () => { try { db.close(); } catch { /* */ } try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } };
  return { d, db, h, clock, T, ingest, ingestRaw, q, cfg, close };
}
function linuxOut(nonce, t, { sshRoot = 'no', uid = 0, extra = [] } = {}) {
  return [`OSSEC1 H nonce=${nonce} pid=9 os=linux uid=${uid} v=1`,
    'OSSEC1 V L-AC-01 count 0', 'OSSEC1 V L-AC-01 names ',
    'OSSEC1 V L-AC-03 module pam_faillock', 'OSSEC1 V L-AC-03 pam_deny 3', 'OSSEC1 V L-AC-03 conf_deny ',
    'OSSEC1 V L-AC-04 names root', `OSSEC1 V L-SSH-01 permitrootlogin ${sshRoot}`, 'OSSEC1 V L-SSH-02 permitemptypasswords no',
    'OSSEC1 V L-FS-02 stat root shadow 0', 'OSSEC1 V L-SV-01 tool ss', 'OSSEC1 V L-SV-01 listen 4', 'OSSEC1 V L-SV-01 bad -',
    `OSSEC1 V L-PT-01 last ${Math.floor(t / 1000) - 5 * 86400}`, `OSSEC1 V L-PT-01 now ${Math.floor(t / 1000)}`,
    'OSSEC1 V L-PT-02 id rocky', 'OSSEC1 V L-PT-02 version 9.4', ...extra, 'OSSEC1 END'].join('\n');
}
const winOut = (nonce, admin, extra) => [`OSSEC1 H nonce=${nonce} pid=9 os=windows admin=${admin} v=1`,
  'OSSEC1 V W-AC-01 disabled 1', ...extra, 'OSSEC1 V W-AC-04 value 1', 'OSSEC1 V W-RD-01 deny 0', 'OSSEC1 V W-RD-01 deny_policy nokey', 'OSSEC1 V W-RD-01 nla 1', 'OSSEC1 V W-RD-01 nla_policy nokey',
  'OSSEC1 V W-SV-01 smb1 0', 'OSSEC1 V W-SV-01 source cmdlet', 'OSSEC1 V W-PT-01 last 1795000000', 'OSSEC1 V W-PT-01 now 1796000000',
  'OSSEC1 V W-PT-02 build 20348', 'OSSEC1 V W-PT-02 producttype 3', 'OSSEC1 V W-AV-01 mode Normal', 'OSSEC1 V W-AV-01 rtp 1', 'OSSEC1 END'].join('\r\n');

const waitFor = async (fn, ms = 10_000) => { for (let i = 0; i < ms / 50; i++) { if (fn()) return true; await new Promise((r) => setTimeout(r, 50)); } return fn(); };

test('S1 설치 경로에 심볼릭 링크가 끼어도 보안 서비스가 뜬다(조용히 끝 코드 0 으로 끝나지 않는다) · 폴백 코어(isEntryArgv)도 링크를 진입으로 본다', { skip: process.platform === 'win32' }, async () => {
  const d = tmp();
  const link = path.join(d, 'app');
  fs.symlinkSync(SERVER, link);
  const viaLink = path.join(link, 'src', 'ossec', 'service', 'main.js');
  // isEntryArgv 는 폴백 코어(import.meta.main 이 없는 Node 의 판정 — util/isMainModule.js isEntryPath)다. 22.18 이상의 실제 진입은 Node 의 답이고 아래 spawn 이 본다.
  assert.equal(SVC.isEntryArgv(viaLink), true, '링크 경로로 불려도 진입으로 본다(폴백 코어)');
  assert.equal(SVC.isEntryArgv(path.join(SERVER, 'src', 'ossec', 'service', 'db.js')), false);
  const cfgDir = path.join(d, 'cfg');
  const child = spawn(process.execPath, ['--experimental-sqlite', viaLink], { env: { PATH: process.env.PATH, CONFIG_DIR: cfgDir }, stdio: ['ignore', 'pipe', 'pipe'] });
  let exitCode = null; child.once('exit', (c) => { exitCode = c; });
  const sock = RPC.socketPathFor(RPC.ossecDirOf(cfgDir));
  try {
    assert.ok(await waitFor(() => fs.existsSync(sock) || exitCode != null), '소켓이 생기거나 끝나야 함');
    assert.equal(exitCode, null, '링크 경로로 띄운 서비스가 끝나 버렸다');
    assert.ok(fs.existsSync(sock), '소켓이 생겨야 함');
  } finally {
    const gone = new Promise((r) => { if (exitCode != null) r(); else child.once('exit', r); });
    child.kill('SIGTERM'); await gone;
    try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ }
  }
});

test('S2 예외가 걸린 대상의 지난 점수 — 저장된 지난 점수가 없으면(관리자 아님 등) 만들어 내지 않는다 · 있으면 예외를 얹어 다시 센다', async () => {
  const x = await mk();
  try {
    const T = x.T(1, 'vcA', 'windows');
    let n = SCR.newNonce();
    x.ingestRaw(T, winOut(n, 0, ['OSSEC1 E W-AC-03 perm', 'OSSEC1 E W-AC-05 perm']), n);   // 관리자 아님 — 점수 없음
    x.clock.t += 7 * DAY;
    n = SCR.newNonce();
    x.ingestRaw(T, winOut(n, 1, ['OSSEC1 V W-AC-03 lockout 0', 'OSSEC1 V W-AC-05 complexity 0']), n);
    assert.equal(x.q('target', { id: T.id }).prevScore, null);
    x.cfg({ op: 'exception-add', targetId: T.id, checkId: 'W-AV-01', reason: '다른 백신 사용', until: x.clock.t + 30 * DAY });
    x.clock.t += 11_000;
    assert.equal(x.q('target', { id: T.id }).prevScore, null, '지난 회차는 관리자 아님 — 예외를 걸어도 지난 점수가 생기지 않는다');
    assert.equal(x.q('overview').delta, null);
    // 저장된 지난 점수가 없으면 만들어 내지 않는다 · 있으면 예외를 얹어 다시 센다(2회차 — prev_admin 칸 없이 · ossecDbg2S S2-1)
    x.db.prepare('UPDATE latest SET prev_score = NULL WHERE target_id = ?').run(T.id);
    x.cfg({ op: 'exception-add', targetId: T.id, checkId: 'W-AC-01', reason: '점검 창 대기', until: x.clock.t + 30 * DAY });
    assert.equal(x.q('target', { id: T.id }).prevScore, null, '저장된 지난 점수 없음 → null');
    x.db.prepare('UPDATE latest SET prev_score = 77 WHERE target_id = ?').run(T.id);
    x.cfg({ op: 'exception-remove', id: x.h.config({ op: 'get' }).exceptions.find((e) => e.checkId === 'W-AC-01').id });
    assert.equal(typeof x.q('target', { id: T.id }).prevScore, 'number', '저장된 지난 점수 있음 → 예외를 얹어 다시 센다');
    // 관리자였던 지난 회차는 예외를 얹은 점수가 나온다
    const T2 = x.T(2, 'vcA', 'windows');
    n = SCR.newNonce(); x.ingestRaw(T2, winOut(n, 1, ['OSSEC1 V W-AC-03 lockout 3', 'OSSEC1 V W-AC-05 complexity 1']), n);
    n = SCR.newNonce(); x.ingestRaw(T2, winOut(n, 1, ['OSSEC1 V W-AC-03 lockout 3', 'OSSEC1 V W-AC-05 complexity 1']), n);
    x.cfg({ op: 'exception-add', targetId: T2.id, checkId: 'W-AV-01', reason: '다른 백신 사용', until: x.clock.t + 30 * DAY });
    assert.equal(x.q('target', { id: T2.id }).prevScore, 100);
  } finally { x.close(); }
});

test('S3 L-AC-03 · W-AC-03 — 해석하지 못한 잠금 횟수는 못 읽음 · 0 은 실패 · 음수는 못 읽음 · 칸이 비었을 때만 기본값', () => {
  const j = (fields) => JDG.JUDGES['L-AC-03']({ module: 'pam_faillock', ...fields });
  assert.equal(j({ pam_deny: '', conf_deny: '10#was3' }).result, 'unread', '꼬리 주석이 붙은 값 — 기본 3회 통과가 아니다');
  assert.equal(j({ pam_deny: '', conf_deny: '0#lockoutoff' }).result, 'unread');
  assert.equal(j({ pam_deny: '', conf_deny: '-1' }).result, 'unread', '음수');
  assert.equal(j({ pam_deny: '', conf_deny: '0' }).result, 'fail', '0 = 잠그지 않음');
  assert.equal(j({ pam_deny: '', conf_deny: '' }).result, 'pass', '칸이 비면 기본 3회');
  assert.match(j({ pam_deny: '', conf_deny: '' }).observed, /기본값/);
  assert.equal(j({ pam_deny: '4', conf_deny: 'junk' }).result, 'pass', 'PAM 줄이 앞선다');
  assert.equal(j({ pam_deny: 'x1', conf_deny: '' }).result, 'unread', 'PAM 줄 값도 같은 규칙');
  assert.equal(j({ pam_deny: '', conf_deny: '10' }).result, 'fail');
  const w = (v) => JDG.JUDGES['W-AC-03']({ lockout: v }).result;
  assert.equal(w('-1'), 'unread'); assert.equal(w('0'), 'fail'); assert.equal(w('3'), 'pass');
});

test('S4 예외를 걸어도 판정 비율은 그대로 — 점수가 판정 부족으로 사라지지 않는다', () => {
  const ids = ['L-AC-01', 'L-AC-03', 'L-AC-04', 'L-SSH-01', 'L-SSH-02', 'L-FS-02', 'L-SV-01', 'L-PT-01', 'L-PT-02'];
  const res = ['pass', 'pass', 'pass', 'unread', 'unread', 'pass', 'pass', 'fail', 'unread'];
  const items = ids.map((id, i) => ({ id, result: res[i] }));
  const a = JDG.summarize(items, { admin: true });
  assert.equal(a.scoreState, 'ok'); assert.equal(a.score, 83);
  const withEx = JDG.applyExceptions(items, new Map([['L-PT-01', { until: NOW + DAY }]]), NOW);
  const b = JDG.summarize(withEx, { admin: true });
  assert.equal(b.scoreState, 'ok', '예외 1개로 판정 부족이 되지 않는다'); assert.equal(b.score, 100);
  assert.equal(b.applicable, 9, '원래 결과가 실패인 예외는 판정 비율의 분모에 남는다');
  // 원래 결과가 없는 예외(옛 저장분 등)는 판정으로 세지 않는다
  const c = JDG.summarize([...items.slice(0, 8), { id: 'L-PT-02', result: 'exception' }], { admin: true });
  assert.equal(c.applicable, 8);
});

test('S5 · S27 범위 밖 — SQL 로 걸러 항목을 읽지 않음 · 설정의 끔 · 고른 대상만 · 범위 가림 · latestCount · 오래된 범위 밖 정리', async () => {
  let itemRows = 0;
  const wrap = (db) => new Proxy(db, { get(t, k) {
    if (k !== 'prepare') { const v = t[k]; return typeof v === 'function' ? v.bind(t) : v; }
    return (sql) => { const st = t.prepare(sql); return new Proxy(st, { get(s, kk) {
      if (kk === 'all') return (...a) => { const r = s.all(...a); itemRows += r.filter((x) => 'items' in x).length; return r; };
      const v = s[kk]; return typeof v === 'function' ? v.bind(s) : v; } }); };
  } });
  const x = await mk({ wrap });
  try {
    const live = [x.T(1), x.T(2), x.T(3, 'vcB'), x.T(4, 'vcB')];
    const gone = [x.T(5), x.T(6), x.T(7)];
    for (const t of [...live, ...gone]) x.ingest(t);
    x.h.run({ phase: 'present', id: 'p1', vcenterId: 'vcA', ids: [live[0].id, live[1].id] });
    assert.equal(x.h.health().latestCount, 4, '범위 안 행만');
    itemRows = 0;
    const ov = x.q('overview');
    assert.equal(ov.totals.targets, 4); assert.equal(ov.totals.gone, 3);
    // 12회차 S12-4: 현황은 요약 칸만 읽는다 — 범위 밖 행은 물론 항목이 필요 없는 범위 안 행의 항목 JSON 도 읽지 않는다(예전 판은 범위 안 4행을 읽어 4 였다)
    assert.equal(itemRows, 0, '현황이 범위 밖 행(항목 JSON)을 읽지 않는다');
    itemRows = 0; x.clock.t += 11_000; x.q('checks'); assert.equal(itemRows, 4);
    assert.equal(x.q('targets', { state: 'gone' }).total, 3);
    assert.equal(x.q('overview', null, ['vcB']).totals.gone, 0, '범위 계정에 다른 vCenter 의 범위 밖 수를 싣지 않는다');
    // S27 — 설정에서 끈 vCenter 는 조회 때 범위 밖(DB 의 gone_at 은 그대로)
    x.cfg({ op: 'vcenter-mode', vcenterId: 'vcB', mode: 'off' });
    let o = x.q('overview');
    assert.equal(o.totals.targets, 2); assert.equal(o.totals.gone, 5);
    assert.ok(!o.byVcenter.some((v) => v.vcenterId === 'vcB'), '끈 vCenter 는 vCenter 별 집계에도 없다');
    assert.equal(x.q('checks').targets, 2);
    const tb = x.q('target', { id: live[2].id });
    assert.equal(tb.gone, true); assert.equal(tb.goneReason, 'off'); assert.equal(tb.goneAt, null);
    assert.equal(x.q('targets', { state: 'gone' }).total, 5);
    assert.equal(x.q('targets', {}).total, 2);
    assert.equal(x.q('overview', null, ['vcB']).totals.gone, 2, '범위 계정은 자기 vCenter 만');
    assert.equal(x.q('overview', null, ['vcB']).totals.targets, 0);
    // 고른 대상만 — 고르지 않은 대상은 범위 밖
    x.cfg({ op: 'vcenter-mode', vcenterId: 'vcB', mode: 'selected', selected: [live[2].id] });
    o = x.q('overview'); assert.equal(o.totals.targets, 3); assert.equal(o.totals.gone, 4);
    assert.equal(x.q('target', { id: live[3].id }).goneReason, 'notSelected');
    // 되돌리면 바로 다시 들어온다
    x.cfg({ op: 'vcenter-mode', vcenterId: 'vcB', mode: 'all' });
    o = x.q('overview'); assert.equal(o.totals.targets, 4); assert.equal(o.totals.gone, 3);
    assert.equal(x.db.prepare('SELECT COUNT(*) AS n FROM latest WHERE gone_at IS NOT NULL').get().n, 3, 'gone_at 을 건드리지 않는다');
    // 보관일이 지난 범위 밖 행은 정리된다(하루 · 10분 조건)
    x.clock.t += (GONE_KEEP_DAYS + 1) * DAY;
    x.ingest(live[0]);
    assert.equal(x.db.prepare('SELECT COUNT(*) AS n FROM latest').get().n, 4, '오래된 범위 밖 3행 정리');
    assert.equal(x.q('overview').totals.gone, 0);
    // 색인으로 거른다
    const plan = x.db.prepare('EXPLAIN QUERY PLAN SELECT * FROM latest WHERE gone_at IS NULL').all().map((r) => r.detail).join(' ');
    assert.match(plan, /idx_latest_gone/);
  } finally { x.close(); }
});

test('S6 이력 정리 — 적재가 적어도 하루 한 번(마지막 정리 시각은 DB) · 뜬 지 10분 전 · 같은 날은 돌지 않는다', async () => {
  const x = await mk({ startedAt: NOW });
  const oldRow = () => x.db.prepare("INSERT INTO history (target_id, at, run_id, state) VALUES ('t', ?, 'old', 'ok')").run(x.clock.t - 500 * DAY);
  const old = () => x.db.prepare('SELECT COUNT(*) AS n FROM history WHERE run_id = ?').get('old').n;
  try {
    oldRow();
    x.ingest(x.T(1));
    assert.equal(old(), 1, '기동 첫 적재(10분 전)에는 정리하지 않는다');
    x.clock.t += 11 * MIN; x.ingest(x.T(1));
    assert.equal(old(), 0, '10분 뒤 · 정리한 적 없음 → 정리');
    assert.equal(Number(x.db.prepare("SELECT v FROM kv WHERE k = 'prunedAt'").get().v), x.clock.t);
    oldRow(); x.clock.t += MIN; x.ingest(x.T(1));
    assert.equal(old(), 1, '같은 날 두 번 돌지 않는다');
    // 다시 시작한 처리기도 DB 의 정리 시각을 본다(프로세스 안 기억이 아니다)
    const h2 = createHandlers({ db: x.db, now: () => x.clock.t, startedAt: x.clock.t });
    const ing2 = () => { const n = SCR.newNonce(); h2.ingest({ runId: 'rr1', target: x.T(1), nonce: n, output: { stdout: linuxOut(n, x.clock.t), stderr: '' } }); };
    h2.run({ phase: 'begin', id: 'rr1', trigger: 'manual', actor: 'a', planned: 1 });
    ing2(); assert.equal(old(), 1, '다시 시작한 직후(10분 전)');
    x.clock.t += 11 * MIN; ing2();
    assert.equal(old(), 1, '다시 시작했어도 DB 의 정리 시각이 하루 안 — 돌지 않는다');
    x.clock.t += DAY; ing2();
    assert.equal(old(), 0, '하루가 지났고 뜬 지 10분 — 정리');
  } finally { x.close(); }
});

test('S7 · S8 조회 캐시 키 — 범위 없음과 범위 {*} 가 겹치지 않음 · 대상 목록 인자를 자르지 않음', async () => {
  const x = await mk();
  try {
    x.ingest(x.T(1, 'vcA')); x.ingest(x.T(2, '*'));
    assert.equal(x.q('overview').totals.targets, 2);
    assert.equal(x.q('overview', null, ['*']).totals.targets, 1, '전 법인 수를 범위 계정에 주지 않는다');
    assert.equal(x.q('checks', null, ['*']).targets, 1);
    assert.equal(x.q('targets', {}, ['*']).total, 1);
    for (let i = 3; i < 7; i++) x.ingest(x.T(i, 'vcA'));
    const qq = '\u0001'.repeat(80);
    const a = x.q('targets', { q: qq, offset: 0, limit: 2 });
    const b = x.q('targets', { q: qq, offset: 2, limit: 2 });
    assert.equal(b.offset, 2, '다른 인자가 같은 캐시를 받지 않는다');
    assert.notDeepEqual(a.rows.map((r) => r.targetId), b.rows.map((r) => r.targetId));
  } finally { x.close(); }
});

test('S9 끝나는 서비스가 새 서비스의 소켓을 지우지 않는다(끝날 때 지우지 않는다 — Node close() 가 지운다 · ossecDbg2S S2-5)', { skip: process.platform === 'win32' }, async () => {
  const d = tmp();
  const dir = path.join(d, 'sec');
  const quiet = { log() {}, warn() {}, error() {} };
  const A = await SVC.startService({ configDir: d, dir, dbFile: path.join(d, 'a.db'), log: quiet });
  const held = net.createConnection(A.socketPath);
  await new Promise((r) => held.once('connect', r));
  const closing = A.close();   // 열린 연결이 끝나야 콜백이 온다
  await new Promise((r) => setTimeout(r, 50));
  const B = await SVC.startService({ configDir: d, dir, dbFile: path.join(d, 'b.db'), log: quiet });
  try {
    held.destroy();
    await closing;
    assert.ok(fs.existsSync(B.socketPath), '새 서비스의 소켓이 남아야 함');
    const token = RPC.readToken(dir);
    const r = await RPC.callService({ socketPath: B.socketPath, token, call: 'health', args: {} });
    assert.equal(typeof r.latestCount, 'number');
  } finally { await B.close(); try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
});

test('S10 검사 단계 오류에 붙은 요청 표지(e.nonce)로 답한다', () => {
  const n = 'ab'.repeat(16);
  assert.equal(SVC.replyNonceOf('', Object.assign(new Error('x'), { code: 'unknown-call', nonce: n })), n);
  assert.equal(SVC.replyNonceOf('', Object.assign(new Error('x'), { nonce: 'zz' })), '', '형식이 아니면 빈 표지');
  assert.equal(SVC.replyNonceOf('', new Error('x')), '');
  assert.equal(SVC.replyNonceOf('cd'.repeat(16), Object.assign(new Error('x'), { nonce: n })), 'cd'.repeat(16), '다 읽은 요청의 표지가 앞선다');
});

test('S11 · S12 · S21 · S22 설정 — 사유 글자 · __proto__ vCenter · 지난 예외 바꾸기 · 365일 여유', () => {
  const ctx = { now: NOW, actor: 'a', newId: (() => { let i = 0; return () => `i${++i}`; })() };
  const tid = 'vm|vcA|u-1';
  const c0 = CFG.normalizeConfig(null);
  for (const reason of ['︀︁', '᠋᠌', '\u{E0100}\u{E0101}', '￰￱', '́́', '!!', 'ㅤㅤ']) {
    assert.throws(() => CFG.applyConfigOp(c0, { op: 'exclude-add', rev: 0, targetId: tid, reason, until: NOW + 2 * DAY }, ctx), /사유/, JSON.stringify(reason));
  }
  for (const reason of ['점검', 'ab', '12']) CFG.applyConfigOp(c0, { op: 'exclude-add', rev: 0, targetId: tid, reason, until: NOW + 2 * DAY }, ctx);
  // __proto__ — 저장이 조용히 사라지지 않는다 · 통신(JSON)을 거쳐도 남는다 · 대상 고르기가 따른다
  const c1 = CFG.applyConfigOp(c0, { op: 'vcenter-mode', rev: 0, vcenterId: '__proto__', mode: 'off' }, ctx);
  assert.equal(Object.hasOwn(c1.vcenters, '__proto__'), true);
  const wire = JSON.parse(JSON.stringify(c1));
  const back = CFG.normalizeConfig(wire);
  assert.equal(back.vcenters.__proto__?.mode, 'off');
  const cands = [{ id: 'vm|x|1', vcenterId: '__proto__' }, { id: 'vm|y|1', vcenterId: 'constructor' }];
  assert.deepEqual(CFG.selectTargets(cands, wire, { now: NOW }).targets.map((t) => t.id), ['vm|y|1'], '통신으로 온 설정에서도 끔 · constructor 는 전부');
  // 기한이 지난 예외는 새 것으로 바꾼다
  const c2 = CFG.applyConfigOp(c0, { op: 'exception-add', rev: 0, targetId: tid, checkId: 'L-SSH-01', reason: '처음', until: NOW + 2 * DAY }, ctx);
  const later = { ...ctx, now: NOW + 3 * DAY };
  const c3 = CFG.applyConfigOp(c2, { op: 'exception-add', rev: 1, targetId: tid, checkId: 'L-SSH-01', reason: '다시', until: NOW + 10 * DAY }, later);
  assert.equal(c3.exceptions.length, 1); assert.equal(c3.exceptions[0].reason, '다시');
  assert.throws(() => CFG.applyConfigOp(c3, { op: 'exception-add', rev: 2, targetId: tid, checkId: 'L-SSH-01', reason: '세 번째', until: NOW + 20 * DAY }, later), (e) => e.status === 409);
  // 365일 — 브라우저 시계가 조금 빨라도 받는다 · 한 시간 넘게는 거절
  CFG.applyConfigOp(c0, { op: 'exclude-add', rev: 0, targetId: tid, reason: '사유', until: NOW + 365 * DAY + 30 * MIN }, ctx);
  assert.throws(() => CFG.applyConfigOp(c0, { op: 'exclude-add', rev: 0, targetId: tid, reason: '사유', until: NOW + 365 * DAY + 2 * 3_600_000 }, ctx), /최장/);
});

test('S13 VC_ID_RE 는 등록부가 받는 id 를 모두 받는다(DEL 포함) · 제어 문자는 둘 다 거부', () => {
  const samples = ['vcA', '*', 'a\u007fb', 'vc/1 2', '한글-vc', '__proto__', 'x'.repeat(128), 'a\u001fb', 'a\u0000b', 'tab\there', 'x'.repeat(129)];
  let i = 0;
  for (const id of samples) {
    const r = REG.addVcenter({ id, name: `n${++i}`, host: 'https://vc.example', username: 'u' });
    const ok = r.ok === true;
    if (ok) assert.equal(CFG.VC_ID_RE.test(id), true, `등록부가 받는 id 를 거부: ${JSON.stringify(id)}`);
    if (/[\u0000-\u001f]/.test(id)) { assert.equal(ok, false); assert.equal(CFG.VC_ID_RE.test(id), false, JSON.stringify(id)); }
  }
  assert.equal(CFG.VC_ID_RE.test('a\u007fb'), true);
});

test('S14 실패 대상이 정확히 상한이면 잘림이 아니다 · 넘으면 잘림', async () => {
  const x = await mk();
  try {
    const max = x.q('overview').limits.failingMax;
    for (let i = 0; i < max; i++) x.ingest(x.T(i), { sshRoot: 'yes' });
    let c = x.q('check', { id: 'L-SSH-01' });
    assert.equal(c.failing.length, max); assert.equal(c.failingTruncated, false);
    x.ingest(x.T(max), { sshRoot: 'yes' });
    x.clock.t += 11_000;
    c = x.q('check', { id: 'L-SSH-01' });
    assert.equal(c.failing.length, max); assert.equal(c.failingTruncated, true);
  } finally { x.close(); }
});

test('S15 · S16 수명 표 날짜 형식 · 기준 시각 없음은 못 읽음 · 제품 종류 못 읽음 사유 · 미래의 마지막 갱신은 0일', () => {
  const p = { ok: true, items: { 'L-PT-02': { fields: { id: 'rhel', version: '9.2' }, error: null, na: false } } };
  const item = (ctx) => JDG.judgeTarget(p, { os: 'linux', ...ctx }).find((i) => i.id === 'L-PT-02');
  assert.equal(item({ now: NOW, linuxTable: { rhel: { 9: '2032/05/31' } } }).result, 'unread', '날짜 형식이 틀리면 지남(실패)이 아니다');
  assert.equal(item({}).result, 'unread', '기준 시각이 없으면 못 읽음');
  assert.equal(item({ now: NOW }).result, 'pass');
  const w = JDG.JUDGES['W-PT-02']({ build: '17763', producttype: '' }, { now: NOW });
  assert.equal(w.result, 'unread'); assert.match(w.reason, /제품 종류/);
  const now = Math.floor(NOW / 1000);
  const a = JDG.JUDGES['L-PT-01']({ last: String(now + 100), now: String(now) });
  assert.equal(a.result, 'pass'); assert.match(a.observed, /^0일 전/);
});

test('S17 판정 0건(머리 줄만)은 판정 부족으로 세고 그 거르기에 나온다 · 옛 none 행도', async () => {
  const x = await mk();
  try {
    const t = x.T(1);
    const n = SCR.newNonce();
    x.ingestRaw(t, `OSSEC1 H nonce=${n} pid=9 os=linux uid=0 v=1\nOSSEC1 END`, n);
    const o = x.q('overview');
    assert.equal(o.totals.ok, 1); assert.equal(o.totals.insufficient, 1);
    assert.equal(x.q('targets', { state: 'insufficient' }).total, 1);
    x.db.prepare("UPDATE latest SET score_state = 'none'").run();
    x.cfg({ op: 'schedule', enabled: false, schedule: { weekday: 1, hour: 1 }, concurrency: 2, targetTimeoutSec: 90 });   // 캐시를 비운다
    assert.equal(x.q('overview').totals.insufficient, 1, '옛 none 행도 지금 규칙으로');
  } finally { x.close(); }
});

test('S18 머리 줄 없는 비어 있지 않은 출력은 출력 없음이 아니다 · BOM 을 뗀다', async () => {
  const x = await mk();
  try {
    const n = SCR.newNonce();
    const r = x.ingestRaw(x.T(1), 'garbage line\nmore', n);
    assert.equal(r.state, 'unread'); assert.notEqual(r.reason, '출력 없음'); assert.match(r.reason, /해석하지 못함/);
    assert.equal(x.ingestRaw(x.T(2), '\n  \n', n).reason, '출력 없음');
    const n2 = SCR.newNonce();
    assert.equal(x.ingestRaw(x.T(3), `﻿${linuxOut(n2, x.clock.t)}`, n2).state, 'ok', '맨 앞 BOM');
    const p = PARSE.parseOutput(`﻿OSSEC1 H nonce=${n} os=linux uid=0\n﻿OSSEC1 V L-AC-01 count 0\nOSSEC1 END`, { os: 'linux', nonce: n });
    assert.equal(p.ok, true); assert.equal(p.items['L-AC-01'].fields.count, '0');
  } finally { x.close(); }
});

test('S19 대상 목록 limit — 1 이상 정수가 아니면 기본값', async () => {
  const x = await mk();
  try {
    for (let i = 0; i < 5; i++) x.ingest(x.T(i));
    assert.equal(x.q('targets', { limit: 0 }).rows.length, 5);
    assert.equal(x.q('targets', { limit: 0 }).limit, 200);
    assert.equal(x.q('targets', { limit: -3 }).limit, 200);
    assert.equal(x.q('targets', { limit: 2 }).rows.length, 2);
  } finally { x.close(); }
});

test('S20 대상의 OS 와 다른 OS 의 항목에 예외를 받지 않는다(최신 결과가 있을 때)', async () => {
  const x = await mk();
  try {
    const t = x.T(1); x.ingest(t);
    assert.throws(() => x.cfg({ op: 'exception-add', targetId: t.id, checkId: 'W-AV-01', reason: '다른 OS', until: x.clock.t + 2 * DAY }), (e) => e.status === 400);
    x.cfg({ op: 'exception-add', targetId: t.id, checkId: 'L-SSH-01', reason: '같은 OS', until: x.clock.t + 2 * DAY });
    x.cfg({ op: 'exception-add', targetId: 'vm|vcA|unknown', checkId: 'W-AV-01', reason: '결과 없음', until: x.clock.t + 2 * DAY });
  } finally { x.close(); }
});

test('S23 실패 코드 out-blocked 의 글 · 회차 건너뜀의 system 칸', async () => {
  const x = await mk();
  try {
    assert.match(FAILURE_TEXT['out-blocked'], /먼저 차지/);
    x.h.run({ phase: 'begin', id: 'rs', trigger: 'manual', actor: 'a', planned: 1, skipped: { off: 1, system: 3 } });
    assert.equal(x.h.ingest({ runId: 'rs', target: x.T(1), failure: { code: 'out-blocked' } }).reason, FAILURE_TEXT['out-blocked']);
    assert.equal(x.h.query({ view: 'runs', scope: { vcenters: null } }).runs[0].skipped.system, 3);
  } finally { x.close(); }
});

test('S24 듣기 시작한 뒤의 서버 오류로 프로세스가 끝나지 않는다', { skip: process.platform === 'win32' }, async () => {
  const d = tmp();
  const errs = [];
  const svc = await SVC.startService({ configDir: d, dir: path.join(d, 'sec'), log: { log() {}, warn() {}, error: (m) => errs.push(m) } });
  try {
    assert.doesNotThrow(() => svc.server.emit('error', Object.assign(new Error('too many'), { code: 'EMFILE' })));
    assert.equal(errs.length, 1); assert.match(errs[0], /EMFILE/);
  } finally { await svc.close(); try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
});

test('S25 칸 더하기 — 다른 프로세스가 먼저 더한 duplicate column 은 삼키고 다른 오류는 던진다', () => {
  const fake = (msg) => ({ prepare: () => ({ all: () => [{ name: 'a' }] }), exec: () => { throw new Error(msg); } });
  assert.doesNotThrow(() => ensureColumn(fake('duplicate column name: x'), 't', 'x', 'INTEGER'));
  assert.throws(() => ensureColumn(fake('database is locked'), 't', 'x', 'INTEGER'), /locked/);
});

test('S9-2 소켓 경로에 거는 stat 은 bigint 만(소스 스윕) — Node realpathSync 의 공유 statValues 함정', () => {
  const src = fs.readFileSync(path.join(SERVER, 'src', 'ossec', 'service', 'main.js'), 'utf8');
  const calls = [...src.matchAll(/\b(?:l?statSync)\(\s*(socketPath|p)\b[^)]*\)/g)].map((m) => m[0]);
  // 2회차(반증 R6) — 끝날 때의 표지 stat 을 없애 남은 것은 clearStaleSocket 의 lstat 하나
  assert.ok(calls.length >= 1, `소켓 경로 stat 호출을 찾지 못함: ${calls}`);
  for (const c of calls) assert.match(c, /bigint:\s*true/, c);
});

/*
 * 동작: 죽은 소켓 파일을 둔 채 startService(= clearStaleSocket 이 그 파일을 lstat) 뒤 같은 프로세스의 모듈 경로 풀기가 링크를 푸는가.
 * Node 의 fs.realpathSync 는 캐시된 경로 조각을 만나면 공유 statValues(숫자형 stat 이 쓰는 배열)를 보고 소켓 · FIFO 면 멈춘다 —
 * 마지막 숫자형 stat 대상이 소켓이면 링크를 풀지 않은 경로가 나온다. **node_modules 가 링크일 때만 의미가 있다**(worktree 사본 ·
 * 설치 폴더가 링크인 서버). CI 는 node_modules 가 링크가 아니라 이 시험을 건너뛴다.
 */
const nmLinked = (() => { try { return fs.lstatSync(path.join(SERVER, 'node_modules')).isSymbolicLink(); } catch { return false; } })();
test('S9-3 죽은 소켓을 치운 뒤에도 모듈 경로가 실제 경로로 풀린다', { skip: process.platform === 'win32' || !nmLinked ? 'node_modules 가 링크가 아님(CI) · Windows' : false }, async () => {
  const d = tmp();
  const dir = path.join(d, 'sec');
  fs.mkdirSync(dir, { recursive: true });
  const sock = RPC.socketPathFor(dir);
  // 듣다가 SIGKILL 로 죽은 프로세스 — 소켓 파일이 남는다
  spawnSync(process.execPath, ['-e', `require('net').createServer().listen(${JSON.stringify(sock)}, () => process.kill(process.pid, 'SIGKILL'))`]);
  assert.ok(fs.lstatSync(sock, { bigint: true }).isSocket(), '죽은 소켓이 남아야 함');
  const req = createRequire(path.join(SERVER, 'src', 'index.js'));
  req.resolve('balanced-match');   // 경로 조각(/home · …)을 CJS realpath 캐시에 넣는다(함정은 캐시된 조각에서 난다)
  const svc = await SVC.startService({ configDir: d, dir, log: { log() {}, warn() {}, error() {} } });
  try {
    // 이 프로세스에서 처음 푸는 패키지여야 한다(전체 경로가 캐시돼 있으면 함정을 지나친다) — 이 파일은 concat-map 을 불러오지 않는다
    const got = req.resolve('concat-map');
    assert.equal(got, fs.realpathSync.native(got), '링크를 풀지 않은 경로 — 같은 모듈이 둘로 갈린다');
  } finally { await svc.close(); try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
});
