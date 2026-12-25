/**
 * v3.78 OS 보안 점검 — 디버깅 2회차 S 묶음(보안 서비스 · 판정 · 설정) 시험.
 * 시험 이름 머리의 S2-n 은 2회차 고칠 것 번호(반증 1회차 R1 ~ R8 · 살아남은 변이). 각 시험은 그 줄을 되돌린 변이에서 실패한다(변이 검증 — 보고 fix-S2.md).
 * 처리기 시계는 주입(고정 시각 NOW — 순수 시계라 날짜가 지나도 깨지지 않는다). 실제 소켓 시험(S2-8)은 통신 시각 검사가 실제 시계를 쓴다.
 */
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.join(HERE, '..');
const DB = await import('../src/ossec/service/db.js');
const { openOssecDb, pruneGone, HISTORY_KEEP_DAYS, GONE_KEEP_DAYS } = DB;
const { createHandlers, PRUNE_EVERY_INGESTS } = await import('../src/ossec/service/handlers.js');
const SVC = await import('../src/ossec/service/main.js');
const RPC = await import('../src/ossec/rpc.js');
const SCR = await import('../src/ossec/script.js');
const JDG = await import('../src/ossec/judge.js');
const PARSE = await import('../src/ossec/parse.js');
const CFG = await import('../src/ossec/config.js');

const NOW = Date.UTC(2026, 11, 4, 3, 0);
const MIN = 60_000; const HOUR = 3_600_000; const DAY = 86_400_000;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ossec-dbg2s-'));
const LINUX_IDS = ['L-AC-01', 'L-AC-03', 'L-AC-04', 'L-SSH-01', 'L-SSH-02', 'L-FS-02', 'L-SV-01', 'L-PT-01', 'L-PT-02'];

/** 리눅스 출력 — uid(관리자 여부) · sshRoot(yes 면 L-SSH-01 실패) · keep(남길 항목 — 없는 항목은 '출력에 없음' 못 읽음) · na(해당 없음 항목). */
function linuxOut(nonce, t, { sshRoot = 'no', uid = 0, keep = LINUX_IDS, na = [] } = {}) {
  const lines = {
    'L-AC-01': ['count 0', 'names '], 'L-AC-03': ['module pam_faillock', 'pam_deny 3', 'conf_deny '], 'L-AC-04': ['names root'],
    'L-SSH-01': [`permitrootlogin ${sshRoot}`], 'L-SSH-02': ['permitemptypasswords no'], 'L-FS-02': ['stat root shadow 0'],
    'L-SV-01': ['tool ss', 'listen 4', 'bad -'], 'L-PT-01': [`last ${Math.floor(t / 1000) - 5 * 86400}`, `now ${Math.floor(t / 1000)}`],
    'L-PT-02': ['id rocky', 'version 9.4'],
  };
  const body = [];
  for (const id of LINUX_IDS) {
    if (na.includes(id)) body.push(`OSSEC1 N ${id}`);
    else if (keep.includes(id)) for (const l of lines[id]) body.push(`OSSEC1 V ${id} ${l}`);
  }
  return [`OSSEC1 H nonce=${nonce} pid=9 os=linux uid=${uid} v=1`, ...body, 'OSSEC1 END'].join('\n');
}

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
  const fail = (t) => { const runId = `r${++runSeq}`; h.run({ phase: 'begin', id: runId, trigger: 'manual', actor: 'admin', planned: 1 }); return h.ingest({ runId, target: t, failure: { code: 'tools' } }); };
  const q = (view, params, scope = null, detail = true) => h.query({ view, scope: { vcenters: scope }, detail, params });
  const cfg = (req) => { const c = h.config({ op: 'set', actor: 'admin', req: { rev, ...req } }); rev = c.rev; return c; };
  const close = () => { try { db.close(); } catch { /* */ } try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } };
  return { d, db, h, clock, T, ingest, ingestRaw, fail, q, cfg, close };
}
/** 읽은 '항목 JSON 행' 수를 세는 db 감쌈(조회가 어떤 행을 읽었는지). */
// 읽은 대상 행 수 — 항목 JSON 이 든 행 또는 대상 행(target_id). 12회차 S12-4: 목록 · 현황은 요약 칸(항목 JSON 없음)만 읽으므로 'items' 만 세면 읽은 행이 0 으로 보였다 —
// 대상 행(요약 칸 포함)도 센다(더 많이 세는 쪽 — 같은 시험이 '그 행만 읽는다' 를 그대로 본다).
const readsRow = (x) => !!x && ('items' in x || 'target_id' in x);
function rowCounter() {
  const box = { n: 0 };
  const wrap = (db) => new Proxy(db, { get(t, k) {
    if (k !== 'prepare') { const v = t[k]; return typeof v === 'function' ? v.bind(t) : v; }
    return (sql) => { const st = t.prepare(sql); return new Proxy(st, { get(s, kk) {
      if (kk === 'all') return (...a) => { const r = s.all(...a); box.n += r.filter(readsRow).length; return r; };
      if (kk === 'get') return (...a) => { const r = s.get(...a); if (readsRow(r)) box.n += 1; return r; };
      const v = s[kk]; return typeof v === 'function' ? v.bind(s) : v; } }); };
  } });
  return { box, wrap };
}
const exAdd = (x, targetId, checkId, until = x.clock.t + 30 * DAY) => x.cfg({ op: 'exception-add', targetId, checkId, reason: '예외 사유', until });
const exclAdd = (x, targetId) => x.cfg({ op: 'exclude-add', targetId, reason: '뺄 사유', until: x.clock.t + 30 * DAY });

/* ── S2-1 지난 점수 — 저장된 지난 점수가 있을 때만 예외를 얹어 다시 센다(prev_admin 칸 없음) ───────────────────── */
test('S2-1 예외를 얹은 지난 점수 — 지난 회차가 관리자 아님 · 판정 부족 · 판정 없음이면 null · 정상이면 다시 센 점수', async () => {
  const x = await mk();
  try {
    const cases = {
      noadmin: { uid: 1000 },
      insufficient: { keep: ['L-AC-01', 'L-AC-04', 'L-SSH-01'] },
      none: { na: LINUX_IDS },
      ok: { sshRoot: 'yes' },
    };
    const ids = {};
    let i = 0;
    for (const [k, prevOpt] of Object.entries(cases)) {
      const t = x.T(++i); ids[k] = t.id;
      x.ingest(t, prevOpt);
      x.clock.t += MIN;
      x.ingest(t, { sshRoot: 'yes' });   // 이번 회차는 관리자 · 89점(L-SSH-01 실패)
    }
    const stored = (id) => x.db.prepare('SELECT prev_score FROM latest WHERE target_id = ?').get(id).prev_score;
    assert.deepEqual(Object.fromEntries(Object.entries(ids).map(([k, id]) => [k, stored(id)])), { noadmin: null, insufficient: null, none: null, ok: 89 });
    for (const id of Object.values(ids)) exAdd(x, id, 'L-SSH-01');   // 실패 항목에 예외 — 이번 점수 100
    x.clock.t += 11_000;
    const got = Object.fromEntries(Object.entries(ids).map(([k, id]) => [k, x.q('target', { id }).prevScore]));
    assert.deepEqual(got, { noadmin: null, insufficient: null, none: null, ok: 100 }, '지난 점수가 없던 회차는 예외를 얹어도 점수가 생기지 않는다');
    for (const id of Object.values(ids)) assert.equal(x.q('target', { id }).score, 100);
    // 현황의 지난 대비는 지난 점수가 있는 대상만(100 − 100)
    assert.equal(x.q('overview').delta, 0);
    // 못 읽은 회차가 끼어도 지난 판정의 점수 · 항목을 이어 받아 같은 규칙
    x.fail(x.T(4));
    assert.equal(ids.ok, x.T(4).id);
    x.clock.t += 11_000;
    assert.equal(x.q('target', { id: ids.ok }).prevScore, 100);
  } finally { x.close(); }
});

test('S2-1 내려 깔았다 다시 올림(반증 R2 재현) — 낡은 prev_admin 칸이 남은 DB 에서도 관리자 아님이던 지난 회차에 점수가 생기지 않는다', async () => {
  const x = await mk();
  try {
    assert.ok(!x.db.prepare('PRAGMA table_info(latest)').all().some((c) => c.name === 'prev_admin'), 'prev_admin 칸을 만들지 않는다');
    // 1회차 판(v3.78.1 전 작업본)이 만든 칸 · 값이 남은 DB 를 흉내 — 관리자였던 회차가 적은 1
    x.db.exec('ALTER TABLE latest ADD COLUMN prev_admin INTEGER');
    const t = x.T(1);
    x.ingest(t, { sshRoot: 'yes' }); x.clock.t += 7 * DAY; x.ingest(t, { sshRoot: 'yes' });
    x.db.prepare('UPDATE latest SET prev_admin = 1').run();
    // 옛 판으로 내려 깔아 돈 두 회차(그 판도 prev_score · prev_items 는 같은 규칙으로 쓴다): 관리자 아님 → 관리자
    x.clock.t += 7 * DAY; x.ingest(t, { sshRoot: 'yes', uid: 1000 });
    x.clock.t += 7 * DAY; x.ingest(t, { sshRoot: 'yes', uid: 0 });
    x.db.prepare('UPDATE latest SET prev_admin = 1').run();   // 옛 판은 이 칸을 갱신하지 않는다 — 낡은 1
    assert.equal(x.q('target', { id: t.id }).prevScore, null);
    exAdd(x, t.id, 'L-PT-01');
    x.clock.t += 11_000;
    assert.equal(x.q('target', { id: t.id }).prevScore, null, '지난 회차는 관리자 아님(점수 없음)이었다');
    assert.equal(x.q('overview').delta, null);
    // 다시 올린 판으로 한 번 더 돌면 정상 비교
    x.clock.t += 7 * DAY; x.ingest(t, { sshRoot: 'yes' });
    assert.equal(x.q('target', { id: t.id }).prevScore, 88, '지난 회차(89 → 예외 뒤 8개 중 7 통과)');
  } finally { x.close(); }
});

/* ── S2-2 점수 없음 칸 ─────────────────────────────────────────────────────────────────────── */
test('S2-2 현황 — 읽은 대상은 점수 · 판정 부족 · 관리자 아님 · 점수 없음 중 하나로 센다(ok = scored + insufficient + noAdmin + noScore)', async () => {
  const x = await mk();
  try {
    const a = x.T(1); const b = x.T(2); const c = x.T(3, 'vcB'); const d = x.T(4, 'vcB'); const e = x.T(5, 'vcB'); const f = x.T(6, 'vcB');
    x.ingest(a, { sshRoot: 'yes' });          // 전부 예외로 만들 대상
    x.ingest(b, { na: LINUX_IDS });           // 전부 해당 없음
    x.ingest(c);                               // 점수
    x.ingest(d, { uid: 1000 });               // 관리자 아님
    x.ingest(e, { keep: ['L-AC-01'] });       // 판정 부족
    x.fail(f);                                 // 못 읽음 — ok 가 아니다
    for (const id of LINUX_IDS) exAdd(x, a.id, id);
    x.clock.t += 11_000;
    assert.equal(x.q('target', { id: a.id }).scoreState, 'none');
    const o = x.q('overview');
    const t = o.totals;
    assert.equal(t.noScore, 2, '전부 예외 · 전부 해당 없음');
    assert.equal(t.ok, 5);
    assert.equal(t.ok, t.scored + t.insufficient + t.noAdmin + t.noScore);
    assert.deepEqual([t.scored, t.insufficient, t.noAdmin], [1, 1, 1]);
    // vCenter 별도 같은 등식(vCenter 별 insufficient 는 관리자 아님을 함께 센다)
    for (const v of o.byVcenter) assert.equal(v.ok, v.scored + v.insufficient + v.noScore, v.vcenterId);
    assert.deepEqual(o.byVcenter.map((v) => [v.vcenterId, v.noScore]).sort(), [['vcA', 2], ['vcB', 0]]);
  } finally { x.close(); }
});

/* ── S2-3 확장자 없이 부른 진입 ─────────────────────────────────────────────────────────────────── */
test('S2-3 진입 판정 폴백 코어(isEntryArgv) — 확장자 없이 불러도 이 파일이면 진입 · 다른 파일 · 없는 파일은 아님 · 실제 프로세스도 확장자 없이 뜬다', { skip: process.platform === 'win32' }, async () => {
  // 아래 단언은 폴백 코어(import.meta.main 이 없는 Node 의 판정 — util/isMainModule.js isEntryPath)를 본다. 22.18 이상의 실제 진입은 Node 의 답이고 끝의 spawn 이 본다.
  const self = path.join(SERVER, 'src', 'ossec', 'service', 'main');
  assert.equal(SVC.isEntryArgv(self), true, '확장자 없는 이 파일');
  assert.equal(SVC.isEntryArgv(`${self}.js`), true);
  assert.equal(SVC.isEntryArgv(path.join(SERVER, 'src', 'ossec', 'service', 'db')), false, '다른 파일(확장자 없이)');
  assert.equal(SVC.isEntryArgv(path.join(SERVER, 'src', 'ossec', 'service', 'nope')), false, '없는 파일');
  assert.equal(SVC.isEntryArgv(path.join(SERVER, 'src', 'ossec', 'service')), false, '폴더');
  // 이름이 같은 확장자 없는 파일이 따로 있으면 그것이 진입이다(그 파일을 이 파일로 보지 않는다)
  const d = tmp();
  try {
    fs.writeFileSync(path.join(d, 'main'), '');
    fs.symlinkSync(`${self}.js`, path.join(d, 'main.js'));
    assert.equal(SVC.isEntryArgv(path.join(d, 'main')), false);
    fs.rmSync(path.join(d, 'main'));
    assert.equal(SVC.isEntryArgv(path.join(d, 'main')), true, '링크 + 확장자 없음');
  } finally { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
  // 실제 프로세스 — 확장자 없이 띄워도 소켓이 생기고 끝나지 않는다(예전: 출력 없이 끝 코드 0)
  const d2 = tmp();
  const cfgDir = path.join(d2, 'cfg');
  const child = spawn(process.execPath, ['--experimental-sqlite', self], { env: { PATH: process.env.PATH, CONFIG_DIR: cfgDir }, stdio: ['ignore', 'pipe', 'pipe'] });
  let exitCode = null; child.once('exit', (c) => { exitCode = c; });
  const sock = RPC.socketPathFor(RPC.ossecDirOf(cfgDir, {}));
  try {
    for (let i = 0; i < 200 && !fs.existsSync(sock) && exitCode == null; i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(exitCode, null, '확장자 없이 띄운 서비스가 끝나 버렸다');
    assert.ok(fs.existsSync(sock), '소켓이 생겨야 함');
  } finally {
    const gone = new Promise((r) => { if (exitCode != null) r(); else child.once('exit', r); });
    child.kill('SIGTERM'); await gone;
    try { fs.rmSync(d2, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ }
  }
});

/* ── S2-4 범위 밖 행 정리 ─────────────────────────────────────────────────────────────────────── */
const putRow = (db, id, { vc = 'vcA', at, goneAt = null }) => db.prepare(`INSERT INTO latest (target_id, vcenter_id, name, os, kind, run_id, at, state, gone_at)
  VALUES (?, ?, ?, 'linux', 'vm', 'r0', ?, 'unread', ?)`).run(id, vc, id, at, goneAt);
const has = (db, id) => !!db.prepare('SELECT 1 FROM latest WHERE target_id = ?').get(id);

test('S2-4 범위 밖 보관 — 이력과 같은 400일 · gone_at 기준 · 범위 안 행은 지우지 않음 · 이력은 건드리지 않음 · 조각 상한', async () => {
  assert.equal(GONE_KEEP_DAYS, HISTORY_KEEP_DAYS, '범위 밖 보관일은 이력 보관일과 같은 상수');
  assert.equal(HISTORY_KEEP_DAYS, 400);
  const x = await mk();
  try {
    const now = x.clock.t; const db = x.db;
    putRow(db, 'g-399', { at: now - 500 * DAY, goneAt: now - 400 * DAY + HOUR });   // 보관일 1시간 전
    putRow(db, 'g-401', { at: now - 500 * DAY, goneAt: now - 400 * DAY - HOUR });   // 1시간 넘음
    putRow(db, 'g-recent-oldat', { at: now - 900 * DAY, goneAt: now - 10 * DAY });   // 마지막 점검은 오래됐지만 범위 밖이 된 지는 열흘
    putRow(db, 'g-old-newat', { at: now - DAY, goneAt: now - 401 * DAY });           // 기준은 gone_at
    putRow(db, 'live-ancient', { at: now - 3000 * DAY });                              // 범위 안 — 아무리 오래돼도
    db.prepare("INSERT INTO history (target_id, at, run_id, state) VALUES ('g-401', ?, 'h', 'ok')").run(now - 300 * DAY);
    assert.equal(pruneGone(db, now), 2);
    assert.deepEqual(['g-399', 'g-401', 'g-recent-oldat', 'g-old-newat', 'live-ancient'].map((id) => has(db, id)), [true, false, true, false, true]);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM history WHERE target_id = 'g-401'").get().n, 1, '그 대상의 이력은 이력 보관 규칙으로만');
    // 조각 상한 — 한 번에 limit 행씩
    for (let i = 0; i < 5; i++) putRow(db, `c-${i}`, { at: now - 500 * DAY, goneAt: now - 450 * DAY - i });
    assert.equal(pruneGone(db, now, { limit: 3 }), 3);
    assert.equal(pruneGone(db, now, { limit: 3 }), 2);
    assert.equal(pruneGone(db, now, { limit: 3 }), 0);
  } finally { x.close(); }
});

test('S2-4 정리는 조각 상한을 넘는 양을 다음 적재에서 이어 지운다 · 설정으로만 범위 밖인 행(gone_at 없음)은 지우지 않는다', async () => {
  const x = await mk({ startedAt: NOW });
  try {
    const db = x.db; const now = x.clock.t;
    db.exec('BEGIN');
    for (let i = 0; i < 5001; i++) putRow(db, `old-${i}`, { vc: 'vcZ', at: now - 600 * DAY, goneAt: now - 500 * DAY });
    db.exec('COMMIT');
    // 끈 vCenter 의 오래된 행(gone_at 없음) — 설정으로만 범위 밖
    putRow(db, 'off-old', { vc: 'vcOff', at: now - 3000 * DAY });
    x.cfg({ op: 'vcenter-mode', vcenterId: 'vcOff', mode: 'off' });
    const gone = () => db.prepare("SELECT COUNT(*) AS n FROM latest WHERE target_id LIKE 'old-%'").get().n;
    const kv = () => db.prepare("SELECT v FROM kv WHERE k = 'prunedAt'").get()?.v ?? null;
    x.clock.t += 11 * MIN; x.ingest(x.T(1));
    assert.equal(gone(), 1, '한 번에 5000행');
    assert.equal(kv(), null, '다 못 지웠으면 정리 시각을 남기지 않는다');
    x.clock.t += MIN; x.ingest(x.T(1));
    assert.equal(gone(), 0, '다음 적재가 이어 지운다');
    assert.equal(Number(kv()), x.clock.t);
    assert.ok(has(db, 'off-old'), '설정으로만 범위 밖인 행은 지우지 않는다');
    assert.equal(x.q('targets', { state: 'gone' }).rows.find((r) => r.targetId === 'off-old')?.goneReason, 'off');
  } finally { x.close(); }
});

/* ── S2-5 끝날 때 소켓을 지우지 않는다 — Node 가 close() 에서 지운다 ────────────────────────────────────── */
test('S2-5 Node 의 server.close() 는 연결이 열려 있어도 부른 순간 유닉스 소켓 파일을 지운다(콜백은 나중) — 서비스가 따로 지우지 않는 근거', { skip: process.platform === 'win32' }, async () => {
  const d = tmp();
  const p = path.join(d, 'x.sock');
  const conns = [];
  const s = net.createServer((c) => conns.push(c));
  await new Promise((r) => s.listen(p, r));
  const cl = net.createConnection(p);
  await new Promise((r) => cl.once('connect', r));
  let cb = false;
  const closed = new Promise((r) => s.close(() => { cb = true; r(); }));
  try {
    assert.equal(fs.existsSync(p), false, 'close() 직후 소켓 파일이 없어야 함(이 Node 판의 동작이 바뀌면 main.js 의 끝 처리를 다시 볼 것)');
    assert.equal(cb, false, '연결이 열려 있어 콜백은 아직');
  } finally { cl.destroy(); for (const c of conns) c.destroy(); await closed; try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
  // 서비스 소스 — 소켓 경로를 지우는 곳은 남은 소켓 치우기(clearStaleSocket) 하나뿐
  const src = fs.readFileSync(path.join(SERVER, 'src', 'ossec', 'service', 'main.js'), 'utf8').replace(/^\s*\/\/.*$/gm, '');
  assert.equal([...src.matchAll(/unlinkSync\(/g)].length, 1, '소켓 지우기는 clearStaleSocket 하나');
});

test('S2-5 옛 서비스가 연결을 붙든 채 닫히는 동안 새 서비스가 같은 경로로 떠도 새 소켓이 남는다', { skip: process.platform === 'win32' }, async () => {
  const d = tmp();
  const dir = path.join(d, 'sec');
  const quiet = { log() {}, warn() {}, error() {} };
  const A = await SVC.startService({ configDir: d, dir, dbFile: path.join(d, 'a.db'), log: quiet });
  const held = net.createConnection(A.socketPath);
  await new Promise((r) => held.once('connect', r));
  const closing = A.close();
  const B = await SVC.startService({ configDir: d, dir, dbFile: path.join(d, 'b.db'), log: quiet });
  try {
    held.destroy();
    await closing;
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(fs.existsSync(B.socketPath), '새 서비스의 소켓이 남아야 함');
    const r = await RPC.callService({ socketPath: B.socketPath, token: RPC.readToken(dir), call: 'health', args: {} });
    assert.equal(typeof r.uptimeMs, 'number');
  } finally { await B.close(); try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
});

/* ── S2-6 · S2-9(H16 · X18 · H49 · X9 · X1) 범위 밖 · 뺀 대상 목록 ───────────────────────────────────── */
test('S2-6 범위 밖 · 뺀 대상 목록은 그 행만 읽는다 · 결과는 모든 행을 읽고 거른 것과 같다(무작위 대조)', async () => {
  const { box, wrap } = rowCounter();
  const x = await mk({ wrap });
  try {
    let seed = 7; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    const VCS = ['vcA', 'vcB', 'vcC', '__proto__'];
    const all = [];
    for (let i = 0; i < 160; i++) { const t = x.T(i, VCS[i % VCS.length]); all.push(t); x.ingest(t); }
    // DB 범위 밖 — vcA 의 절반 · vcC 전부(등록부에서 지움)
    x.h.run({ phase: 'present', id: 'p1', vcenterId: 'vcA', ids: all.filter((t, i) => t.vcenterId === 'vcA' && i % 8 === 0).map((t) => t.id) });
    x.h.run({ phase: 'present', id: 'p2', known: ['vcA', 'vcB', '__proto__'] });
    for (let round = 0; round < 12; round++) {
      // 설정 무작위: vCenter 방식 · 고른 대상 · 뺀 대상
      for (const vc of VCS) {
        const mode = ['all', 'selected', 'off'][Math.floor(rnd() * 3)];
        const selected = mode === 'selected' ? all.filter((t) => t.vcenterId === vc && rnd() < 0.5).map((t) => t.id) : [];
        x.cfg({ op: 'vcenter-mode', vcenterId: vc, mode, selected });
      }
      const ex = x.h.config({ op: 'get' }).exclusions;
      for (const e of ex) if (rnd() < 0.5) x.cfg({ op: 'exclude-remove', id: e.id });
      for (const t of all) if (rnd() < 0.05 && !x.h.config({ op: 'get' }).exclusions.some((e) => e.targetId === t.id)) exclAdd(x, t.id);
      x.clock.t += 11_000;
      const cfg = x.h.config({ op: 'get' });
      const outOf = CFG.configScopeOf(cfg);
      const excl = new Set(cfg.exclusions.map((e) => e.targetId));
      const rows = x.db.prepare('SELECT target_id, vcenter_id, gone_at FROM latest').all();
      for (const scope of [null, ['vcA'], ['__proto__', 'vcC'], []]) {
        const inS = (r) => !scope || scope.includes(r.vcenter_id);
        const goneExp = rows.filter((r) => inS(r) && (r.gone_at != null || outOf(r.vcenter_id, r.target_id)) && !excl.has(r.target_id)).map((r) => r.target_id).sort();
        const exclExp = rows.filter((r) => inS(r) && excl.has(r.target_id)).map((r) => r.target_id).sort();
        const g = x.q('targets', { state: 'gone', limit: 500 }, scope);
        const e = x.q('targets', { state: 'excluded', limit: 500 }, scope);
        assert.deepEqual(g.rows.map((r) => r.targetId).sort(), goneExp, `gone round ${round} scope ${scope}`);
        assert.equal(g.total, goneExp.length);
        assert.deepEqual(e.rows.map((r) => r.targetId).sort(), exclExp, `excluded round ${round} scope ${scope}`);
        // 현황의 범위 밖 · 뺀 대상 수와 같다
        const o = x.q('overview', null, scope);
        assert.equal(o.totals.gone, goneExp.length);
        assert.equal(o.totals.excluded, exclExp.length);
      }
    }
    // 읽는 행 — 'gone' 은 DB 범위 밖 + 설정이 좁힌 vCenter 의 범위 안 행만 · 'excluded' 는 뺀 대상 행만
    for (const vc of VCS) x.cfg({ op: 'vcenter-mode', vcenterId: vc, mode: vc === 'vcB' ? 'off' : 'all', selected: [] });
    for (const e of x.h.config({ op: 'get' }).exclusions) x.cfg({ op: 'exclude-remove', id: e.id });
    exclAdd(x, all[1].id); exclAdd(x, all[2].id);
    x.clock.t += 11_000;
    const dbGone = x.db.prepare('SELECT COUNT(*) AS n FROM latest WHERE gone_at IS NOT NULL').get().n;
    const vcBLive = x.db.prepare("SELECT COUNT(*) AS n FROM latest WHERE gone_at IS NULL AND vcenter_id = 'vcB'").get().n;
    box.n = 0; x.q('targets', { state: 'gone', q: 'zz-no-match' });
    assert.equal(box.n, dbGone + vcBLive, '모든 행을 읽지 않는다');
    box.n = 0; x.q('targets', { state: 'excluded', q: 'zz-no-match' });
    assert.equal(box.n, 2, '뺀 대상 행만');
  } finally { x.close(); }
});

test('S2-9 범위 밖 ∧ 뺀 대상 — 현황은 뺀 대상으로 · 뺀 대상 목록에만 · DB 범위 밖의 까닭은 inventory · 범위 계정은 자기 vCenter 의 범위 밖 수', async () => {
  const x = await mk();
  try {
    const a = [x.T(1), x.T(2), x.T(3)]; const b = [x.T(4, 'vcB'), x.T(5, 'vcB')];
    for (const t of [...a, ...b]) x.ingest(t);
    x.h.run({ phase: 'present', id: 'p1', vcenterId: 'vcA', ids: [a[0].id] });   // a1 · a2 DB 범위 밖
    exclAdd(x, a[1].id);                                                            // a1: 범위 밖 ∧ 뺀 대상
    exclAdd(x, a[0].id);                                                            // a0: 범위 안 ∧ 뺀 대상
    x.cfg({ op: 'vcenter-mode', vcenterId: 'vcB', mode: 'off' });
    exclAdd(x, b[0].id);                                                            // b0: 설정 범위 밖 ∧ 뺀 대상
    x.clock.t += 11_000;
    const o = x.q('overview');
    assert.equal(o.totals.excluded, 3, '범위 밖이어도 뺀 대상이면 뺀 대상으로(H49)');
    assert.equal(o.totals.gone, 2, 'a2(DB) · b1(설정)');
    assert.equal(o.totals.targets, 0);
    const ex = x.q('targets', { state: 'excluded' });
    assert.deepEqual(ex.rows.map((r) => r.targetId).sort(), [a[0].id, a[1].id, b[0].id].sort(), 'DB 범위 밖인 뺀 대상도(H16) · 뺀 대상 아닌 범위 밖은 없음(X18)');
    const g = x.q('targets', { state: 'gone' });
    assert.deepEqual(g.rows.map((r) => [r.targetId, r.goneReason, r.goneAt != null]).sort(), [[a[2].id, 'inventory', true], [b[1].id, 'off', false]].sort(), 'X1');
    // 범위 계정 — 자기 vCenter 의 DB 범위 밖은 센다(X9) · 다른 vCenter 의 것은 싣지 않는다
    assert.equal(x.q('overview', null, ['vcA']).totals.gone, 1);
    assert.equal(x.q('overview', null, ['vcA']).totals.excluded, 2);
    assert.equal(x.q('overview', null, ['vcB']).totals.gone, 1);
    assert.equal(x.q('overview', null, ['vcC']).totals.gone, 0);
  } finally { x.close(); }
});

/* ── S2-7 health.latestCount ─────────────────────────────────────────────────────────────────── */
test('S2-7 health.latestCount 는 현황 totals.targets(범위 없음)와 같은 수 — 설정 범위 밖 · 뺀 대상 · DB 범위 밖을 빼고 센다', async () => {
  const x = await mk();
  try {
    const ts = [x.T(1), x.T(2), x.T(3), x.T(4, 'vcB'), x.T(5, 'vcB'), x.T(6, 'vcC')];
    for (const t of ts) x.ingest(t);
    const same = (msg) => { x.clock.t += 11_000; assert.equal(x.h.health().latestCount, x.q('overview').totals.targets, msg); };
    same('처음');
    assert.equal(x.h.health().latestCount, 6);
    x.h.run({ phase: 'present', id: 'p', vcenterId: 'vcA', ids: [ts[0].id, ts[1].id] });
    same('DB 범위 밖');
    x.cfg({ op: 'vcenter-mode', vcenterId: 'vcB', mode: 'off' });
    same('끈 vCenter');
    assert.equal(x.h.health().latestCount, 3);
    x.cfg({ op: 'vcenter-mode', vcenterId: 'vcB', mode: 'selected', selected: [ts[3].id] });
    same('고른 대상만');
    exclAdd(x, ts[5].id);
    same('뺀 대상');
    assert.equal(x.h.health().latestCount, 3);
  } finally { x.close(); }
});

/* ── S2-8 검사 단계 오류의 표지 — 실제 소켓 ──────────────────────────────────────────────────────── */
async function rawCall(socketPath, token, body, { tokenForSeal = token } = {}) {
  const line = `${JSON.stringify({ v: RPC.PROTOCOL_V, body: RPC.sealBody(tokenForSeal, 'req', JSON.stringify(body)) })}\n`;
  const s = net.createConnection(socketPath);
  await new Promise((r, j) => { s.once('connect', r); s.once('error', j); });
  s.write(line);
  try {
    const res = await RPC.readLine(s, { maxBytes: RPC.RESPONSE_MAX_BYTES, timeoutMs: 5000 });
    return JSON.parse(RPC.openBody(token, 'res', JSON.parse(res).body));
  } finally { s.destroy(); }
}
test('S2-8 실제 소켓 — 봉인을 푼 뒤의 검사 오류는 요청 표지로 답한다(포탈이 원래 코드로 받는다) · 봉인 전 오류는 빈 표지', { skip: process.platform === 'win32' }, async () => {
  const d = tmp();
  const dir = path.join(d, 'sec');
  const svc = await SVC.startService({ configDir: d, dir, dbFile: path.join(d, 'o.db'), log: { log() {}, warn() {}, error() {} } });
  try {
    const token = RPC.readToken(dir);
    const call = (c, args) => RPC.callService({ socketPath: svc.socketPath, token, call: c, args });
    const codeOf = (p) => p.then(() => 'ok', (e) => e.code);
    // 포탈 쪽(callService)이 받는 오류 코드 — 빈 표지면 모두 '다른 요청의 응답'(unauthorized)이 됐다
    assert.equal(await codeOf(call('purge', {})), 'unknown-call');
    assert.equal(await codeOf(call('health', [])), 'bad-frame');
    assert.equal(await codeOf(call('health', {})), 'ok');
    // 손으로 봉인한 요청 — 시각 폭 밖 · 되보내기
    const nonce = () => crypto.randomBytes(16).toString('hex');
    const n1 = nonce();
    const late = await rawCall(svc.socketPath, token, { call: 'health', args: {}, app: '', nonce: n1, ts: Date.now() - RPC.SKEW_MS - MIN });
    assert.deepEqual([late.ok, late.error?.code, late.nonce], [false, 'unauthorized', n1], '시각 폭 밖 — 그 표지로');
    const n2 = nonce(); const body = { call: 'health', args: {}, app: '', nonce: n2, ts: Date.now() };
    const first = await rawCall(svc.socketPath, token, body);
    assert.deepEqual([first.ok, first.nonce], [true, n2]);
    const replay = await rawCall(svc.socketPath, token, body);
    assert.deepEqual([replay.ok, replay.error?.code, replay.nonce], [false, 'unauthorized', n2], '되보내기 — 그 표지로');
    // 봉인을 풀지 못한(인증 전) 오류 · 본문 표지 형식이 틀린 오류에는 표지를 싣지 않는다
    const forged = await rawCall(svc.socketPath, token, { call: 'health', args: {}, nonce: nonce(), ts: Date.now() }, { tokenForSeal: 'f'.repeat(64) });
    assert.deepEqual([forged.ok, forged.error?.code, forged.nonce], [false, 'unauthorized', '']);
    const badNonce = await rawCall(svc.socketPath, token, { call: 'health', args: {}, nonce: 'xyz', ts: Date.now() });
    assert.deepEqual([badNonce.ok, badNonce.error?.code, badNonce.nonce], [false, 'bad-frame', '']);
  } finally { await svc.close(); try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
});

/* ── S2-9 살아남은 변이를 잡는 시험 ──────────────────────────────────────────────────────────────── */
test('S2-9 항목 상세(check) — 설정으로 범위 밖인 대상은 실패 목록 · vCenter 별에 없다(H38) · 범위 안 행만 읽는다(H17)', async () => {
  const { box, wrap } = rowCounter();
  const x = await mk({ wrap });
  try {
    const a = x.T(1); const b = x.T(2, 'vcB'); const c = x.T(3, 'vcB'); const g = x.T(4);
    for (const t of [a, b, c, g]) x.ingest(t, { sshRoot: 'yes' });
    x.h.run({ phase: 'present', id: 'p', vcenterId: 'vcA', ids: [a.id] });   // g 는 DB 범위 밖
    let r = x.q('check', { id: 'L-SSH-01' });
    assert.deepEqual(r.failing.map((f) => f.targetId).sort(), [a.id, b.id, c.id].sort());
    x.cfg({ op: 'vcenter-mode', vcenterId: 'vcB', mode: 'selected', selected: [b.id] });
    x.clock.t += 11_000;
    r = x.q('check', { id: 'L-SSH-01' });
    assert.deepEqual(r.failing.map((f) => f.targetId).sort(), [a.id, b.id].sort(), '고르지 않은 대상은 빠진다');
    x.cfg({ op: 'vcenter-mode', vcenterId: 'vcB', mode: 'off' });
    x.clock.t += 11_000;
    box.n = 0;
    r = x.q('check', { id: 'L-SSH-01' });
    assert.deepEqual(r.failing.map((f) => f.targetId), [a.id]);
    assert.deepEqual(r.byVcenter.map((v) => v.vcenterId), ['vcA']);
    assert.equal(box.n, 3, '범위 안(gone_at 없음) 행만 읽는다 — DB 범위 밖 g 는 읽지 않는다');
  } finally { x.close(); }
});

test('S2-9 configScopeOf — 고른 대상만인 vCenter 가 둘이면 고른 목록을 vCenter 마다 따로 본다(C19)', () => {
  const cfg = CFG.normalizeConfig({ vcenters: { A: { mode: 'selected', selected: ['a1'] }, B: { mode: 'selected', selected: ['b1'] }, C: { mode: 'off' } } });
  const out = CFG.configScopeOf(cfg);
  assert.deepEqual([out('A', 'a1'), out('B', 'b1'), out('A', 'b1'), out('B', 'a1'), out('C', 'a1'), out('D', 'a1')], [null, null, 'notSelected', 'notSelected', 'off', null]);
  const out2 = CFG.configScopeOf(cfg);
  assert.deepEqual([out2('B', 'b1'), out2('A', 'a1'), out2('A', 'b1')], [null, null, 'notSelected'], '부르는 순서가 달라도');
  // selectTargets 도 같은 판정
  const r = CFG.selectTargets([{ id: 'a1', vcenterId: 'A' }, { id: 'b1', vcenterId: 'B' }, { id: 'b1', vcenterId: 'A' }], cfg, { now: NOW });
  assert.deepEqual(r.targets.map((t) => `${t.vcenterId}:${t.id}`), ['A:a1', 'B:b1']);
  assert.equal(r.skipped.notSelected, 1);
});

test('S2-9 판정 — 판정한 항목이 전부 예외면 점수 없음(none · NaN 아님 · J19) · pam_tally2 는 faillock.conf 를 보지 않는다(J6)', () => {
  const items = [{ id: 'L-AC-01', result: 'pass' }, { id: 'L-SSH-01', result: 'fail' }, { id: 'L-PT-02', result: 'na' }];
  const ex = new Map([['L-AC-01', { until: NOW + DAY }], ['L-SSH-01', { until: NOW + DAY }]]);
  const s = JDG.summarize(JDG.applyExceptions(items, ex, NOW), { admin: true });
  assert.equal(s.scoreState, 'none'); assert.equal(s.score, null);
  // pam_tally2 + 해석 못 한 faillock.conf — conf 는 pam_faillock 만 읽으므로 '잠금 횟수 없음(실패)' 이지 못 읽음이 아니다
  const j = JDG.JUDGES['L-AC-03']({ module: 'pam_tally2', pam_deny: '', conf_deny: 'junk' });
  assert.equal(j.result, 'fail'); assert.match(j.observed, /잠그지 않음/);
  assert.equal(JDG.JUDGES['L-AC-03']({ module: 'pam_tally2', pam_deny: '3', conf_deny: 'junk' }).result, 'pass');
});

test('S2-9 설정 — 사유 1자 거부(C7) · 지난 예외 바꾸기는 같은 (대상 · 항목)의 지난 것만(C13 · C14) · 기한 = 지금이면 지난 것(C12)', () => {
  let cur = CFG.normalizeConfig(null);
  let seq = 0;
  const op = (req, now = NOW) => { cur = CFG.applyConfigOp(cur, { rev: cur.rev, ...req }, { now, actor: 'a', newId: () => `x${++seq}` }); return cur; };
  const base = { op: 'exception-add', targetId: 't1', checkId: 'L-AC-01', until: NOW + 2 * DAY };
  for (const reason of ['a', '가', '1', ' 가 ']) assert.throws(() => op({ ...base, reason }), /2자 이상/, reason);
  op({ ...base, reason: 'ab' });
  // 같은 대상의 다른 항목 · 다른 대상의 같은 항목 · 같은 (대상 · 항목) — 모두 같은 시각에 만료
  op({ ...base, checkId: 'L-AC-04', reason: '다른 항목' });
  op({ ...base, targetId: 't2', reason: '다른 대상' });
  const at = NOW + 2 * DAY;   // 정확히 기한 — 지난 것(적용 판정과 같은 경계: until > now 일 때만 적용)
  assert.equal(JDG.applyExceptions([{ id: 'L-AC-01', result: 'fail' }], new Map([['L-AC-01', { until: at }]]), at)[0].result, 'fail', '기한 = 지금이면 적용되지 않는다');
  op({ ...base, reason: '새 사유', until: at + 2 * DAY }, at);
  const keys = cur.exceptions.map((e) => `${e.targetId}:${e.checkId}:${e.reason}`).sort();
  assert.deepEqual(keys, ['t1:L-AC-01:새 사유', 't1:L-AC-04:다른 항목', 't2:L-AC-01:다른 대상'], '다른 항목 · 다른 대상의 지난 예외는 남는다');
  // 살아 있는 예외는 409
  assert.throws(() => op({ ...base, reason: '또 다른 사유', until: at + 3 * DAY }, at), (e) => e.status === 409);
});

test('S2-9 정리 — 시계가 거꾸로 간 정리 시각은 정리 대상(H21) · 적재 500건마다(10분 전이어도 · H47)', async () => {
  const x = await mk({ startedAt: NOW });
  const oldRow = () => x.db.prepare("INSERT INTO history (target_id, at, run_id, state) VALUES ('t', ?, 'old', 'ok')").run(x.clock.t - 500 * DAY);
  const old = () => x.db.prepare("SELECT COUNT(*) AS n FROM history WHERE run_id = 'old'").get().n;
  try {
    oldRow();
    const t = x.T(1);
    assert.equal(PRUNE_EVERY_INGESTS, 500);
    for (let i = 1; i < PRUNE_EVERY_INGESTS; i++) x.ingest(t);
    assert.equal(old(), 1, '499건 — 뜬 지 10분 전이라 정리하지 않음');
    x.ingest(t);
    assert.equal(old(), 0, '500건째 정리');
    // 시계 역행: DB 의 정리 시각이 지금보다 미래(시계를 되돌림) — 하루를 기다리지 않고 정리
    const x2 = await mk({ startedAt: NOW });
    try {
      x2.db.prepare("INSERT INTO kv (k, v, at) VALUES ('prunedAt', ?, 0)").run(String(NOW + 5 * DAY));
      x2.db.prepare("INSERT INTO history (target_id, at, run_id, state) VALUES ('t', ?, 'old', 'ok')").run(NOW - 500 * DAY);
      x2.clock.t += 11 * MIN; x2.ingest(x2.T(1));
      assert.equal(x2.db.prepare("SELECT COUNT(*) AS n FROM history WHERE run_id = 'old'").get().n, 0);
      assert.equal(Number(x2.db.prepare("SELECT v FROM kv WHERE k = 'prunedAt'").get().v), x2.clock.t);
    } finally { x2.close(); }
  } finally { x.close(); }
});

test('S2-9 머리 줄 없음 — 오류 출력의 구체 사유를 앞세운다(H48) · 줄 머리 BOM 여러 개(P2)', async () => {
  const x = await mk();
  try {
    const n = SCR.newNonce();
    const r = x.ingestRaw(x.T(1), 'some text without header', n, 'bash: /tmp/x: Permission denied');
    assert.equal(r.state, 'unread'); assert.equal(r.reason, '실행 권한 거부');
    const r2 = x.ingestRaw(x.T(2), 'some text without header', SCR.newNonce(), '');
    assert.equal(r2.reason, '출력을 해석하지 못함(점검 머리 줄 없음)');
  } finally { x.close(); }
  const n = SCR.newNonce();
  const out = linuxOut(n, NOW).split('\n');
  out[0] = `﻿﻿${out[0]}`;
  const p = PARSE.parseOutput(out.join('\n'), { os: 'linux', nonce: n });
  assert.equal(p.ok, true, 'BOM 둘');
});

/* ── S2-10 설정 수 칸 범위 ────────────────────────────────────────────────────────────────────── */
test('S2-10 CONFIG_RANGES — 정규화 · 저장 검사 · 오류 문구가 같은 범위', () => {
  const R = CFG.CONFIG_RANGES;
  assert.deepEqual(JSON.parse(JSON.stringify(R)), { concurrency: { min: 1, max: 16 }, targetTimeoutSec: { min: 30, max: 600 } });
  assert.ok(Object.isFrozen(R) && Object.isFrozen(R.concurrency) && Object.isFrozen(R.targetTimeoutSec));
  const norm = (c, t) => { const d = CFG.normalizeConfig({ concurrency: c, targetTimeoutSec: t }); return [d.concurrency, d.targetTimeoutSec]; };
  assert.deepEqual(norm(R.concurrency.min, R.targetTimeoutSec.min), [R.concurrency.min, R.targetTimeoutSec.min]);
  assert.deepEqual(norm(R.concurrency.max, R.targetTimeoutSec.max), [R.concurrency.max, R.targetTimeoutSec.max]);
  assert.deepEqual(norm(R.concurrency.max + 1, R.targetTimeoutSec.max + 1), [4, 120], '범위 밖은 기본값');
  assert.deepEqual(norm(R.concurrency.min - 1, R.targetTimeoutSec.min - 1), [4, 120]);
  const cur = CFG.normalizeConfig(null);
  const set = (c, t) => CFG.applyConfigOp(cur, { op: 'schedule', rev: 0, enabled: false, schedule: { weekday: 1, hour: 1 }, concurrency: c, targetTimeoutSec: t }, { now: NOW, actor: 'a', newId: () => 'x' });
  assert.equal(set(R.concurrency.max, R.targetTimeoutSec.max).concurrency, R.concurrency.max);
  assert.equal(set(R.concurrency.min, R.targetTimeoutSec.min).targetTimeoutSec, R.targetTimeoutSec.min);
  for (const [c, t] of [[R.concurrency.max + 1, 120], [R.concurrency.min - 1, 120], [4, R.targetTimeoutSec.max + 1], [4, R.targetTimeoutSec.min - 1]]) {
    assert.throws(() => set(c, t), (e) => e.status === 400 && e.message.includes(`(${R.concurrency.min}~${R.concurrency.max})`) && e.message.includes(`(${R.targetTimeoutSec.min}~${R.targetTimeoutSec.max}초)`), `${c} ${t}`);
  }
});

/* ── 3회차(반증 2회차 T6 · 살아남은 변이 N2 · N45 · N3b) ─────────────────────────────────────────────── */
test('S3-1 대상 목록 state=noscore — 현황 noScore 와 같은 대상(전부 해당 없음 · 판정이 전부 예외) · 모르는 state 는 전체 목록(호환)', async () => {
  const x = await mk();
  try {
    const a = x.T(1); const b = x.T(2); const c = x.T(3, 'vcB'); const d = x.T(4, 'vcB'); const e = x.T(5, 'vcB'); const f = x.T(6, 'vcB');
    x.ingest(a, { sshRoot: 'yes' });          // 전부 예외로 만들 대상 → 조회 때 점수 없음
    x.ingest(b, { na: LINUX_IDS });           // 전부 해당 없음 → 저장부터 점수 없음
    x.ingest(c);                               // 점수
    x.ingest(d, { uid: 1000 });               // 관리자 아님
    x.ingest(e, { keep: ['L-AC-01'] });       // 판정 부족
    x.fail(f);                                 // 못 읽음 — score_state 'none' 으로 저장되지만 읽지 못한 것이지 점수 없음이 아니다
    for (const id of LINUX_IDS) exAdd(x, a.id, id);
    x.clock.t += 11_000;
    const ids = (p) => x.q('targets', p).rows.map((r) => r.targetId).sort();
    assert.deepEqual(ids({ state: 'noscore' }), [a.id, b.id].sort());
    assert.equal(x.q('targets', { state: 'noscore' }).total, x.q('overview').totals.noScore);
    assert.deepEqual(ids({ state: 'noscore', vcenterId: 'vcB' }), [], 'vCenter 거르기와 함께');
    // 범위 계정 — 자기 vCenter 의 것만
    assert.deepEqual(x.q('targets', { state: 'noscore' }, ['vcB']).rows, []);
    // 뺀 대상은 집계와 같이 빠진다
    exclAdd(x, b.id);
    x.clock.t += 11_000;
    assert.deepEqual(ids({ state: 'noscore' }), [a.id]);
    assert.equal(x.q('overview').totals.noScore, 1);
    // 모르는 state 값은 조용히 전체 목록(기존 동작 — 옛 화면 호환)
    assert.equal(x.q('targets', { state: 'no-such' }).total, x.q('targets', {}).total);
    assert.equal(x.q('targets', {}).total, 5);
  } finally { x.close(); }
});

test('S3-2 지난 점수 — 이번 회차가 관리자 아님이어도 관리자였던 지난 회차의 점수는 예외를 얹어 다시 센다(사라지지 않는다 · 변이 N2)', async () => {
  const x = await mk();
  try {
    const t = x.T(1);
    x.ingest(t, { sshRoot: 'yes' });              // 지난 회차: 관리자 · 89점
    x.clock.t += MIN;
    x.ingest(t, { sshRoot: 'yes', uid: 1000 });  // 이번 회차: 관리자 아님
    const stored = x.db.prepare('SELECT prev_score, admin FROM latest WHERE target_id = ?').get(t.id);
    assert.deepEqual([stored.prev_score, stored.admin], [89, 0]);
    assert.equal(x.q('target', { id: t.id }).prevScore, 89, '예외 없음 — 저장값 그대로');
    exAdd(x, t.id, 'L-SSH-01');
    x.clock.t += 11_000;
    const v = x.q('target', { id: t.id });
    assert.equal(v.scoreState, 'noadmin', '이번 회차는 점수 없음');
    assert.equal(v.prevScore, 100, '지난 회차(관리자)의 점수는 예외를 얹어 100 — 이번 회차의 관리자 여부로 세면 사라진다');
    const row = x.q('targets', {}).rows.find((r) => r.targetId === t.id);
    assert.equal(row.prevScore, 100, '목록도 같은 값');
  } finally { x.close(); }
});

test('S3-3 지난 점수 — 못 읽은 회차 뒤의 적재도 지난 판정의 점수를 잇는다(판정 → 못 읽음 → 판정 · 변이 N45)', async () => {
  const x = await mk();
  try {
    const t = x.T(1);
    x.ingest(t, { sshRoot: 'yes' });   // 89
    x.clock.t += MIN;
    x.fail(t);                          // 못 읽음 — 지난 판정 89 를 이어 받아야 한다
    const stored = () => x.db.prepare('SELECT state, score, prev_score FROM latest WHERE target_id = ?').get(t.id);
    assert.deepEqual({ ...stored() }, { state: 'unread', score: null, prev_score: 89 });
    x.clock.t += MIN;
    x.fail(t);                          // 못 읽음이 두 번 이어져도
    assert.equal(stored().prev_score, 89);
    x.clock.t += MIN;
    x.ingest(t);                        // 100 — 비교 기준은 마지막 판정(89)
    assert.deepEqual({ ...stored() }, { state: 'ok', score: 100, prev_score: 89 });
    x.clock.t += 11_000;
    assert.equal(x.q('target', { id: t.id }).prevScore, 89);
    assert.equal(x.q('overview').delta, 11, '현황의 지난 대비도 이어진 기준으로');
  } finally { x.close(); }
});

test('S3-4 지난 점수 — 예외를 얹어 다시 센 지난 판정이 점수 없음이면 옛 점수를 두지 않는다(null · 변이 N3b)', async () => {
  const x = await mk();
  try {
    const t = x.T(1);
    x.ingest(t, { sshRoot: 'yes' });   // 지난 회차 89
    x.clock.t += MIN;
    x.ingest(t, { sshRoot: 'yes' });   // 이번 회차 89 · 저장된 지난 점수 89
    assert.equal(x.db.prepare('SELECT prev_score FROM latest WHERE target_id = ?').get(t.id).prev_score, 89);
    for (const id of LINUX_IDS) exAdd(x, t.id, id);   // 판정한 항목이 전부 예외 → 지난 판정도 점수 없음
    x.clock.t += 11_000;
    const v = x.q('target', { id: t.id });
    assert.equal(v.scoreState, 'none');
    assert.equal(v.prevScore, null, '점수 없음으로 다시 센 지난 판정에 옛 점수(89)를 남기지 않는다');
    assert.equal(x.q('overview').delta, null, '견줄 지난 점수가 없다');
  } finally { x.close(); }
});
