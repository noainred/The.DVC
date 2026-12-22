/**
 * OS 보안 점검 — 디버깅 11회차 S 묶음(보안 서비스 · 판정 · 라우트). 반증 보고 dbg11 S.md 의 S11-2 ~ S11-7 · 계약 C6 의 S 몫.
 *
 *  S11-1 같은 슬롯 한 번 더(사용자 결정 '(a)') — 끊긴 회차의 결과를 지난 판정 기준에서 빼고 그 앞의 온전한 판정과 견준다(대상 상세 · 항목별 · 현황 · 이력 같은 기준).
 *  S11-2 다시 판정 차례가 그 사이 들어온 더 새 수집 결과를 차례 시작 시각으로 되돌리지 않는다(행의 수집 시각보다 이른 기준 금지 · 시계가 뒤로 간 기동 차례도).
 *  S11-3 시작 표지 — 쥔 프로세스가 없으면 바로 치움 · 시한은 끝 코드 1(start-lock-busy — 3 이 아니다: 단위가 다시 띄운다) · 시계 역행 · 내 표지만 놓음.
 *  S11-4 설정 화면의 '다음' — 이 포탈에서 도는 회차는 끊긴 회차가 아니다(runningId).
 *  S11-5 판정 칸의 아는 값 — W-RD-01 정책 칸 · L-AC-03 모듈 이름 · L-SV-01 포트 낱말 · 실패 코드 글은 자기 칸만.
 *  C6    '다시 시도해도 거부' 실패 코드 글(vc-nobasis-spent · acct-unconfirmed-spent).
 *  S11-6 살아남은 변이(N01 · N08 · N12 · N15 · N16 · N17 · N18 · N19 · N24 · N25) — N02 · N23 은 동치(근거는 시험 안 주석).
 *  S11-7 업그레이드 관리자 import 주석이 제 줄에.
 * 기준 시각은 실제 시각을 정시 경계로 떨어뜨려 고정한다(docs/rules/common.md).
 */
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { stripComments } from './_stripComments.js';

const SERVER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(SERVER, 'src');
const ROOT = path.resolve(SERVER, '..');
const SVC = await import('../src/ossec/service/main.js');
const LOCK = await import('../src/ossec/service/startLock.js');
const RPC = await import('../src/ossec/rpc.js');
const HND = await import('../src/ossec/service/handlers.js');
const CFG = await import('../src/ossec/config.js');
const JDG = await import('../src/ossec/judge.js');
const PAR = await import('../src/ossec/parse.js');
const SCR = await import('../src/ossec/script.js');
const LIFE = await import('../src/ossec/lifecycle.js');
const { openOssecDb } = await import('../src/ossec/service/db.js');

const HOUR = 3_600_000;
const DAY = 86_400_000;
const T0 = Math.floor(Date.now() / HOUR) * HOUR - 5 * DAY + 30 * 60_000;   // 정시 경계에서 30분 떨어뜨린 고정 시각
const NONCE = 'a1b2c3d4e5f60718';
const quiet = { log() {}, warn() {}, error() {} };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmps = [];
const mkTmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ossec-dbg11s-')); tmps.push(d); return d; };
test.after(() => { for (const d of tmps) try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });

async function mkHandlers({ startedAt = T0 } = {}) {
  const d = mkTmp();
  const db = await openOssecDb(path.join(d, 'ossec.db'));
  const clock = { t: startedAt };
  const h = HND.createHandlers({ db, now: () => clock.t, startedAt });
  return { d, db, clock, h, close: () => { try { db.close(); } catch { /* 이미 닫힘 */ } } };
}
const tgt = (n, vc = 'vcA', o = 'linux') => ({ id: `vm|${vc}|u-${n}`, vcenterId: vc, name: `vm-${n}`, os: o, kind: 'vm' });
const idleOf = (h) => async () => { for (let i = 0; i < 20000 && h.health().lifecycleRejudge.state === 'running'; i++) await new Promise((r) => setImmediate(r)); };
const hex32 = () => Array.from({ length: 32 }, (_, i) => '0123456789abcdef'[(i * 7 + 3) % 16]).join('');
/** 끝난 프로세스의 pid — 방금 끝나 다시 쓰일 가능성이 낮은 번호(시험 동안). */
const deadPid = () => { const r = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }); return Number(r.stdout); };

/* ═════════ S11-1 같은 슬롯 한 번 더 — 끊긴 회차는 지난 판정 기준에서 뺌(사용자 결정 2026-12-12 '(a)') ═════════ */
const fullOut = (root) => ({ stdout: [`OSSEC1 H nonce=${NONCE} pid=1 os=linux uid=0 v=1`, 'OSSEC1 V L-AC-01 count 0', 'OSSEC1 V L-AC-01 names ', 'OSSEC1 V L-AC-04 names root',
  `OSSEC1 V L-SSH-01 permitrootlogin ${root}`, 'OSSEC1 V L-SSH-02 permitemptypasswords no', 'OSSEC1 V L-FS-02 stat root root 600', 'OSSEC1 V L-SV-01 tool ss', 'OSSEC1 V L-SV-01 listen 3',
  'OSSEC1 V L-SV-01 bad -', 'OSSEC1 END', ''].join('\n'), stderr: '' });
const viewOf = (h, n) => {
  const t = h.query({ view: 'target', scope: null, detail: true, params: { id: tgt(n).id } });
  return { t, ssh: t.items.find((i) => i.id === 'L-SSH-01') };
};
const runOf = (h, id) => h.query({ view: 'runs', scope: null }).runs.find((r) => r.id === id);

test('S11-1 같은 슬롯 한 번 더 — 끊긴 회차가 이미 점검한 대상도 그 앞의 온전한 판정과 견준다(새로 실패 1 · 대비 -17 유지) · 대상 상세 · 항목별 · 항목 상세 · 현황 · 이력이 같은 기준 · 끊긴 회차의 결과는 그대로', async () => {
  const x = await mkHandlers();
  try {
    const h = x.h;
    h.run({ phase: 'begin', id: 'w1', trigger: 'schedule', actor: '주기 점검', planned: 2 });
    for (const n of [1, 2]) h.ingest({ runId: 'w1', target: tgt(n), nonce: NONCE, output: fullOut('no') });
    h.run({ phase: 'end', id: 'w1', done: 2, note: '' });
    const w1At = T0;
    // 이번 주 — 두 대상을 점검한 뒤 끊김(끝 기록 없음)
    x.clock.t = T0 + 7 * DAY;
    h.run({ phase: 'begin', id: 'w2a', trigger: 'schedule', actor: '주기 점검', planned: 3 });
    for (const n of [1, 2]) h.ingest({ runId: 'w2a', target: tgt(n), nonce: NONCE, output: fullOut('yes') });
    const cutAt = x.clock.t;
    assert.equal(viewOf(h, 1).ssh.newFail, true, '끊기기 전 — 새로 실패');
    // 20분 뒤 같은 슬롯 한 번 더 — 대상 1 만 다시 점검하고 끝까지 돎(대상 2 는 닿지 못함)
    x.clock.t += 20 * 60_000;
    h.run({ phase: 'begin', id: 'w2b', trigger: 'schedule', actor: '주기 점검', planned: 3 });
    assert.equal(runOf(h, 'w2a').cut, true, '시작이 끊긴 회차를 닫았다');
    assert.equal(runOf(h, 'w2b').resumeOf, 'w2a', '끊긴 회차를 잇는 회차');
    x.clock.t += 60_000;
    h.ingest({ runId: 'w2b', target: tgt(1), nonce: NONCE, output: fullOut('yes') });
    const rerunAt = x.clock.t;
    h.run({ phase: 'end', id: 'w2b', done: 1, note: '' });
    // 대상 상세 — 지난 점수 · 지난 판정 시각 · 새로 실패(재현 S.md S11-1: 예전 '지난 점수 83 · 새로 실패 0')
    const v1 = viewOf(h, 1);
    assert.deepEqual([v1.t.score, v1.t.prevScore, v1.t.prevAt, v1.ssh.result, v1.ssh.newFail], [83, 100, w1At, 'fail', true]);
    // 이력 — 끊긴 회차의 줄은 남고(cut) · 견준 줄은 지난주(basis)
    assert.deepEqual(v1.t.history.slice(0, 3).map((e) => [e.at, e.score, e.cut, e.basis]), [[rerunAt, 83, false, false], [cutAt, 83, true, false], [w1At, 100, false, true]]);
    // 끊긴 회차만 닿은 대상 — 그 결과가 최신 그대로 · 기준은 그 결과가 들고 있던 지난주
    const v2 = viewOf(h, 2);
    assert.deepEqual([v2.t.score, v2.t.at, v2.t.prevScore, v2.ssh.newFail], [83, cutAt, 100, true]);
    assert.deepEqual(v2.t.history.slice(0, 2).map((e) => [e.cut, e.basis]), [[true, false], [false, true]]);
    // 전체 현황 delta · 항목별 새로 실패 · 항목 상세 failing — 같은 기준
    assert.equal(h.query({ view: 'overview', scope: null }).delta, -17);
    const ck = h.query({ view: 'checks', scope: null }).checks.find((c) => c.id === 'L-SSH-01');
    assert.deepEqual([ck.fail, ck.newFail], [2, 2]);
    assert.deepEqual(h.query({ view: 'check', scope: null, detail: true, params: { id: 'L-SSH-01' } }).failing.map((f) => f.newFail), [true, true]);
    // 다음 주 회차(창 밖 · 앞 회차가 끝까지 돎)는 건너뛰지 않는다 — 끊긴 회차의 대상 결과(대상 2)도 그 대상의 온전한 판정이다
    x.clock.t = T0 + 14 * DAY;
    h.run({ phase: 'begin', id: 'w3', trigger: 'schedule', actor: '주기 점검', planned: 2 });
    assert.equal(runOf(h, 'w3').resumeOf, null);
    for (const n of [1, 2]) h.ingest({ runId: 'w3', target: tgt(n), nonce: NONCE, output: fullOut('yes') });
    assert.deepEqual([viewOf(h, 1).t.prevScore, viewOf(h, 1).t.prevAt, viewOf(h, 1).ssh.newFail], [83, rerunAt, false]);
    assert.deepEqual([viewOf(h, 2).t.prevScore, viewOf(h, 2).t.prevAt, viewOf(h, 2).ssh.newFail], [83, cutAt, false], '다음 주는 끊긴 회차의 결과와 견준다');
  } finally { x.close(); }
});

test('S11-1 건너뛰는 것은 같은 슬롯 한 번 더뿐 — 수동 회차 · 창 밖 · 앞 회차가 끝까지 돎은 그대로 · 못 읽은 끊긴 결과 · 다시 뜬 서비스(기억 없음)도 같은 기준', async () => {
  const setup = async (cutResult = 'ok') => {
    const x = await mkHandlers();
    x.h.run({ phase: 'begin', id: 'a1', trigger: 'schedule', actor: '', planned: 1 });
    x.h.ingest({ runId: 'a1', target: tgt(1), nonce: NONCE, output: fullOut('no') });
    x.h.run({ phase: 'end', id: 'a1', done: 1, note: '' });
    x.clock.t = T0 + 7 * DAY;
    x.h.run({ phase: 'begin', id: 'a2', trigger: 'schedule', actor: '', planned: 2 });
    if (cutResult === 'ok') x.h.ingest({ runId: 'a2', target: tgt(1), nonce: NONCE, output: fullOut('yes') });
    else x.h.ingest({ runId: 'a2', target: tgt(1), failure: { code: 'tools' } });
    return x;
  };
  // 수동 회차(사람이 다시 돌림) — 끊긴 회차의 결과와 견준다(예전 규칙)
  let x = await setup();
  try {
    x.clock.t += 20 * 60_000;
    x.h.run({ phase: 'begin', id: 'm1', trigger: 'manual', actor: 'own', planned: 1 });
    assert.equal(runOf(x.h, 'm1').resumeOf, null);
    x.h.ingest({ runId: 'm1', target: tgt(1), nonce: NONCE, output: fullOut('yes') });
    assert.deepEqual([viewOf(x.h, 1).t.prevScore, viewOf(x.h, 1).ssh.newFail], [83, false]);
  } finally { x.close(); }
  // 창(RESUME_WINDOW_MS = 따라잡기 창) 밖에 시작한 주기 회차 — 잇지 않는다 · 창 끝은 잇는다
  for (const [gap, want] of [[HND.RESUME_WINDOW_MS + 1, null], [HND.RESUME_WINDOW_MS, 'a2']]) {
    x = await setup();
    try {
      x.clock.t = T0 + 7 * DAY + gap;
      x.h.run({ phase: 'begin', id: 'a3', trigger: 'schedule', actor: '', planned: 1 });
      assert.equal(runOf(x.h, 'a3').resumeOf, want, `시작 차 ${gap}`);
    } finally { x.close(); }
  }
  assert.equal(HND.RESUME_WINDOW_MS, CFG.CATCHUP_MS, '실행기의 따라잡기 창과 같은 값');
  // 앞 주기 회차가 끝까지 돌았으면(끊기지 않음) 잇지 않는다
  x = await setup();
  try {
    x.h.run({ phase: 'end', id: 'a2', done: 1, note: '' });
    x.clock.t += 20 * 60_000;
    x.h.run({ phase: 'begin', id: 'a3', trigger: 'schedule', actor: '', planned: 1 });
    assert.equal(runOf(x.h, 'a3').resumeOf, null);
    x.h.ingest({ runId: 'a3', target: tgt(1), nonce: NONCE, output: fullOut('yes') });
    assert.equal(viewOf(x.h, 1).t.prevScore, 83);
  } finally { x.close(); }
  // 끊긴 회차의 그 대상 결과가 못 읽음 — 그 결과가 들고 있던 지난 판정(지난주)을 잇는다(예전 규칙과 같음)
  x = await setup('unread');
  try {
    assert.equal(viewOf(x.h, 1).t.state, 'unread');
    x.clock.t += 20 * 60_000;
    x.h.run({ phase: 'begin', id: 'a3', trigger: 'schedule', actor: '', planned: 1 });
    x.h.ingest({ runId: 'a3', target: tgt(1), nonce: NONCE, output: fullOut('yes') });
    assert.deepEqual([viewOf(x.h, 1).t.prevScore, viewOf(x.h, 1).ssh.newFail], [100, true]);
  } finally { x.close(); }
  // 한 번 더가 도는 사이 보안 서비스가 다시 뜸(기억 없음) — DB 의 resume_of 로 같은 기준
  x = await setup();
  try {
    x.clock.t += 20 * 60_000;
    x.h.run({ phase: 'begin', id: 'a3', trigger: 'schedule', actor: '', planned: 1 });
    const h2 = HND.createHandlers({ db: x.db, now: () => x.clock.t, startedAt: x.clock.t });
    h2.ingest({ runId: 'a3', target: tgt(1), nonce: NONCE, output: fullOut('yes') });
    assert.deepEqual([viewOf(h2, 1).t.prevScore, viewOf(h2, 1).ssh.newFail], [100, true]);
  } finally { x.close(); }
  // 판정 코어 하나 — 지난 판정을 정하는 곳은 prevBasisOf 하나(적재)
  const src = stripComments(fs.readFileSync(path.join(SRC, 'ossec', 'service', 'handlers.js'), 'utf8'));
  assert.equal([...src.matchAll(/prev\.prev_score/g)].length, 1, 'prev_score 를 잇는 곳은 하나');
  assert.equal([...src.matchAll(/prevBasisOf\(/g)].length, 2, '정의 하나 · 부르는 곳 하나(ingest)');
  assert.equal([...src.matchAll(/applyExceptions\(/g)].length, 2, '예외를 얹는 곳은 itemsOf · prevItemsOf 둘(현황 · 항목별 · 대상 상세 · 못 읽은 대상이 같은 함수)');
});

/* ═════════ S11-2 다시 판정의 기준 시각 ═════════ */
test('S11-2 다시 판정 차례가 도는 사이 들어온 더 새 수집 결과(지남 = 실패)를 차례 시작 시각으로 되돌리지 않는다 · 시계가 뒤로 간 기동 차례도', async () => {
  const eolDay = new Date(T0 + 2 * DAY).toISOString().slice(0, 10);
  const END = LIFE.eolEndMs(eolDay);
  assert.ok(Number.isSafeInteger(END) && END > T0);
  const x = await mkHandlers({ startedAt: END - 10 * DAY });
  const idle = idleOf(x.h);
  try {
    x.h.config({ op: 'lifecycle', table: { linux: { almalinux: { 8: eolDay } }, windows: {} }, meta: { version: '1.0.0', builtAt: '2026-12-01T00:00:00.000Z', label: '시험 표' } });
    await idle();
    const out = { stdout: `OSSEC1 H nonce=${NONCE} pid=1 os=linux uid=0 v=1\nOSSEC1 V L-PT-02 id almalinux\nOSSEC1 V L-PT-02 version 8.10\nOSSEC1 END\n`, stderr: '' };
    for (const n of [1, 2, 3]) x.h.ingest({ runId: 'r1', target: tgt(n), nonce: NONCE, output: out });
    const pt = (n) => x.h.query({ view: 'target', scope: null, detail: true, params: { id: tgt(n).id } }).items.find((i) => i.id === 'L-PT-02');
    assert.equal(pt(2).result, 'pass');
    // 종료 1초 전에 하루 차례가 시작된다(첫 조각은 다음 틱) — 조각이 돌기 전에 시계가 종료를 넘고 대상 2 가 새로 점검된다
    x.clock.t = END - 1000;
    assert.equal(x.h.maybeDailyRejudge(), true);
    x.clock.t = END + 2000;
    x.h.ingest({ runId: 'r1', target: tgt(2), nonce: NONCE, output: out });
    assert.equal(pt(2).result, 'fail', '새 수집은 지남');
    await idle();
    const it = pt(2);
    assert.equal(it.result, 'fail', '차례가 그 행을 더 이른 기준(차례 시작)으로 되돌리지 않는다');
    assert.match(it.observed, /\(지남\)/);
    assert.equal(it.lifeBasisAt, END + 2000, '판정 기준 시각 = 그 행의 수집 시각(실제로 쓴 시각)');
    assert.equal(pt(1).result, 'pass', '차례 시작 시각(종료 전)으로 다시 판정한 다른 행은 통과 그대로');
    assert.equal(x.h.health().lifecycleBasisAt, END - 1000);
    // 시계가 뒤로 간 채 다시 뜬 서비스의 기동 차례 — 수집 시각(END + 2초)보다 이른 기준으로 되돌리지 않는다
    const h2 = HND.createHandlers({ db: x.db, now: () => END - DAY, startedAt: END - DAY });
    await idleOf(h2)();
    const back = h2.query({ view: 'target', scope: null, detail: true, params: { id: tgt(2).id } }).items.find((i) => i.id === 'L-PT-02');
    assert.equal(back.result, 'fail', '기동 차례(시계 역행)가 지남을 통과로 되돌리지 않는다');
  } finally { x.close(); }
});

/* ═════════ S11-3 시작 표지 ═════════ */
const lockDirOf = (dir) => path.join(dir, LOCK.START_LOCK_NAME);
const ownerOf = (dir) => path.join(lockDirOf(dir), LOCK.START_LOCK_OWNER);
const plant = (dir, { owner = null, ageMs = 0 } = {}) => {
  fs.mkdirSync(lockDirOf(dir), { recursive: true });
  if (owner != null) fs.writeFileSync(ownerOf(dir), owner);
  const t = (Date.now() - ageMs) / 1000;
  fs.utimesSync(lockDirOf(dir), t, t);
};
/** 가짜 시계(실제 시각에서 시작) · 기다림 수를 센다. */
const fakeTime = () => { const c = { t: Date.now(), sleeps: 0 }; return { c, now: () => c.t, sleep: async (ms) => { c.sleeps += 1; c.t += ms * 100; } }; };

test('S11-3 pidAlive — 있음 true · 없음 false · 다른 계정(EPERM) true · pid 가 아님 null(kill 0 · 1 · 음수를 부르지 않음)', () => {
  assert.equal(LOCK.pidAlive(process.pid), true);
  assert.equal(LOCK.pidAlive(deadPid()), false);
  const called = [];
  const k = (code) => (p) => { called.push(p); throw Object.assign(new Error('x'), { code }); };
  assert.equal(LOCK.pidAlive(1234, k('EPERM')), true, '다른 계정의 프로세스 — 산 것으로(보수적)');
  assert.equal(LOCK.pidAlive(1234, k('EINVAL')), null);
  for (const p of [0, 1, -1, NaN, 1.5, '12']) assert.equal(LOCK.pidAlive(p, k('ESRCH')), null, String(p));
  assert.deepEqual(called, [1234, 1234], '0 · 1 · 음수 · 수가 아님은 kill 을 부르지 않는다(kill 0 은 프로세스 묶음)');
  assert.equal(SVC.withStartLock, LOCK.withStartLock, 'main.js 는 startLock.js 하나를 다시 내보낸다(복제 없음)');
  // 표지 자리의 stat 은 bigint 만(main.js 소켓 stat 과 같은 이유 — 숫자형 stat 의 공유 statValues 를 소켓 · FIFO 가 흐리면 realpathSync 가 링크를 풀지 않는다 · ossecDbg1S S9-2)
  const lockSrc = stripComments(fs.readFileSync(path.join(SRC, 'ossec', 'service', 'startLock.js'), 'utf8'));
  const stats = [...lockSrc.matchAll(/\b(?:l?statSync)\([^)]*\)/g)].map((m) => m[0]);
  assert.ok(stats.length >= 2, stats.join(' | '));
  for (const c of stats) assert.match(c, /bigint:\s*true/, c);
});

test('S11-3 쥔 프로세스가 없는 표지는 기다리지 않고 바로 치운다 · 이 프로세스 pid 인데 지금 쥔 것이 아니면(같은 번호를 다시 받음) 남은 것', async () => {
  const d = mkTmp();
  plant(d, { owner: `${deadPid()} ${hex32()}` });
  const f = fakeTime(); let ran = false;
  await LOCK.withStartLock(d, async () => { ran = true; assert.match(fs.readFileSync(ownerOf(d), 'utf8'), new RegExp(`^${process.pid} [0-9a-f]{32}$`), '잡은 쪽은 owner 를 남긴다'); }, { now: f.now, sleep: f.sleep });
  assert.equal(ran, true); assert.equal(f.c.sleeps, 0, '죽은 쪽의 표지 — 기다림 없음(예전: 30초 전에는 치우지 않아 10초 뒤 끝 코드 3)');
  assert.equal(fs.existsSync(lockDirOf(d)), false, '놓았다');
  assert.deepEqual(fs.readdirSync(d).filter((n) => n.startsWith(`${LOCK.START_LOCK_NAME}.stale-`)), [], '치운 표지를 남기지 않는다');
  // 이 프로세스 pid · 쥔 적 없는 표지값 — alive 를 부르지 않고 남은 것으로
  plant(d, { owner: `${process.pid} ${hex32()}` });
  const g = fakeTime(); ran = false;
  await LOCK.withStartLock(d, async () => { ran = true; }, { now: g.now, sleep: g.sleep, alive: () => { throw new Error('자기 pid 로 kill 을 부르지 않는다'); } });
  assert.equal(ran, true); assert.equal(g.c.sleeps, 0);
});

test('S11-3 쥔 프로세스가 살아 있거나 모르는 갓 잡힌 표지는 기다리다 시한에 start-lock-busy(끝 코드 3 의 already-running 이 아니다) · 오래됨 · 30초 넘는 미래는 치움', async () => {
  const busy = async (opts, alive) => {
    const d = mkTmp(); plant(d, opts);
    const f = fakeTime(); let ran = false;
    await assert.rejects(LOCK.withStartLock(d, async () => { ran = true; }, { now: f.now, sleep: f.sleep, alive }), (e) => e.code === 'start-lock-busy' && e.code !== 'already-running');
    assert.equal(ran, false); assert.ok(f.c.sleeps > 0);
    assert.equal(fs.existsSync(lockDirOf(d)), true, '남의 표지는 그대로');
  };
  await busy({ owner: `4242 ${hex32()}` }, () => true);                       // 쥔 쪽이 살아 있음 — 시작 중
  await busy({}, () => { throw new Error('owner 없으면 부르지 않음'); });     // 쥔 쪽 모름(쓰기 전 · 옛 판 표지)
  await busy({ ageMs: -20_000 }, () => null);                                 // 20초 미래 — 작은 시계 차는 기다림
  await busy({ owner: `4242 ${hex32()}` }, () => null);                       // 확인 못 함(null) — 나이로
  const clears = async (opts, alive) => {
    const d = mkTmp(); plant(d, opts);
    const f = fakeTime(); let ran = false;
    await LOCK.withStartLock(d, async () => { ran = true; }, { now: f.now, sleep: f.sleep, alive });
    assert.equal(ran, true); assert.equal(f.c.sleeps, 0, JSON.stringify(opts));
  };
  await clears({ ageMs: LOCK.START_LOCK_STALE_MS + 1_000 }, () => null);                     // 오래됨(쥔 쪽 모름)
  await clears({ owner: `4242 ${hex32()}`, ageMs: LOCK.START_LOCK_STALE_MS + 1_000 }, () => true);   // 살아 있어 보여도 30초 넘게 쥠(번호 재사용 · 걸림)
  await clears({ ageMs: -(LOCK.START_LOCK_STALE_MS + 10_000) }, () => null);                 // 30초 넘게 미래 — 시계가 뒤로 감
});

test('S11-3 치우기에 실패해도 헛돌지 않는다(기다림 · 시한) · 내 표지일 때만 놓는다(쥔 동안 남이 치우고 다시 잡은 표지는 그대로)', async () => {
  const d = mkTmp(); plant(d, { owner: `4242 ${hex32()}` });
  const f = fakeTime(); let calls = 0;
  // 헛돌면(이름 바꾸기 실패 뒤 곧장 다시) alive 가 수없이 불린다 — 100번을 넘으면 던져 시험이 멈추지 않게 한다
  const alive = () => { calls += 1; if (calls > 100) throw new Error('헛돎'); return false; };
  await assert.rejects(LOCK.withStartLock(d, async () => {}, { now: f.now, sleep: f.sleep, alive, rename: () => { throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); } }), (e) => e.code === 'start-lock-busy');
  assert.ok(calls <= 10 && f.c.sleeps >= 1, `기다리며 다시 봄: alive ${calls}번 · 기다림 ${f.c.sleeps}번`);
  // 쥔 동안 owner 가 바뀌면(30초를 넘겨 쥐어 다른 쪽이 치우고 새로 잡음) 놓지 않는다
  const e = mkTmp();
  const other = `4343 ${hex32()}`;
  await LOCK.withStartLock(e, async () => { fs.writeFileSync(ownerOf(e), other); });
  assert.equal(fs.readFileSync(ownerOf(e), 'utf8'), other, '남의 표지를 지우지 않는다');
  // 한 프로세스 안의 두 시작 — 쥔 쪽의 pid 는 이 프로세스지만 지금 쥔 표지라 기다린다
  const g = mkTmp(); const order = [];
  let release; const held = new Promise((r) => { release = r; });
  const a = LOCK.withStartLock(g, async () => { order.push('a+'); await held; order.push('a-'); });
  await sleep(10);
  const b = LOCK.withStartLock(g, async () => { order.push('b'); });
  await sleep(80); release();
  await Promise.all([a, b]);
  assert.deepEqual(order, ['a+', 'a-', 'b'], '둘째는 첫째가 놓을 때까지 기다린다');
});

test('S11-3 프로세스 — 쥔 프로세스가 죽은 갓 남은 표지면 바로 뜬다 · 쥔 쪽을 모르는 갓 남은 표지면 시한에 끝 코드 1(단위 Restart=always 가 다시 띄움 — 3 이 아니다)', { skip: process.platform === 'win32', timeout: 60_000 }, async () => {
  const main = path.join(SRC, 'ossec', 'service', 'main.js');
  const runMain = (cfg) => new Promise((resolve) => {
    const t0 = Date.now(); let up = null;
    const ch = spawn(process.execPath, ['--experimental-sqlite', main], { env: { PATH: process.env.PATH, CONFIG_DIR: cfg }, stdio: ['ignore', 'pipe', 'ignore'] });
    ch.stdout.on('data', (b) => { if (up == null && /보안 서비스 시작/.test(String(b))) { up = Date.now() - t0; ch.kill('SIGTERM'); } });
    const kill = setTimeout(() => ch.kill('SIGKILL'), 30_000);
    ch.on('exit', (code) => { clearTimeout(kill); resolve({ code, up, ms: Date.now() - t0 }); });
  });
  const c1 = mkTmp(); plant(path.join(c1, 'ossec'), { owner: `${deadPid()} ${hex32()}` });
  const r1 = await runMain(c1);
  assert.ok(r1.up != null && r1.up < LOCK.START_LOCK_WAIT_MS - 1_000, `죽은 쪽의 표지 — 기다림 시한(10초)까지 기다리지 않고 뜬다(${JSON.stringify(r1)})`);   // 실측 약 60ms · 부하가 큰 전량 실행에도 넉넉히
  const c2 = mkTmp(); plant(path.join(c2, 'ossec'));
  const r2 = await runMain(c2);
  assert.equal(r2.up, null);
  assert.equal(r2.code, 1, `쥔 쪽 모름 · 갓 남음 — 끝 코드 1(${JSON.stringify(r2)})`);
  assert.notEqual(r2.code, SVC.EXIT_ALREADY_RUNNING);
  // 단위 계약은 그대로 — 3 은 다시 띄우지 않음(살아 있는 서비스가 답할 때만 3)
  const unit = fs.readFileSync(path.join(ROOT, 'packaging', 'offline', 'vmware-portal-sec.service'), 'utf8');
  for (const l of ['Restart=always', 'RestartPreventExitStatus=3', 'SuccessExitStatus=3']) assert.ok(unit.split('\n').includes(l), l);
  const src = stripComments(fs.readFileSync(main, 'utf8'));
  assert.match(src, /process\.exit\(e\?\.code === 'already-running' \? EXIT_ALREADY_RUNNING : 1\)/, '3 은 already-running 하나에만');
  assert.doesNotMatch(stripComments(fs.readFileSync(path.join(SRC, 'ossec', 'service', 'startLock.js'), 'utf8')), /already-running/, '표지 시한은 already-running 이 아니다');
});

/* ═════════ S11-4 설정 화면의 다음 예정 ═════════ */
const slotCfg = () => {
  const local = new Date(T0 + 540 * 60_000);
  return CFG.normalizeConfig({ enabled: true, schedule: { weekday: local.getUTCDay(), hour: local.getUTCHours() }, scheduleSetAt: T0 - 8 * DAY });
};
const SLOT = Math.floor(T0 / HOUR) * HOUR;

test('S11-4 이 포탈에서 도는 회차(runningId)는 끊긴 회차가 아니다 — 도는 동안 다음 예정은 다음 주 · 도는 회차가 없으면(포탈이 다시 뜸) 끊긴 것으로 한 번 더', () => {
  const cfg = slotCfg();
  const open = [{ id: 'run1', started: SLOT + 5 * 60_000, finished: null, cut: false }];
  const at = { now: SLOT + 40 * 60_000, lastScheduledAt: open[0].started, tzOffsetMin: 540, recentScheduled: open };
  assert.equal(CFG.scheduleDue(cfg, { ...at, runningId: 'run1' }), false, '도는 회차');
  assert.equal(CFG.nextScheduledAt(cfg, { ...at, runningId: 'run1' }), SLOT + 7 * DAY, '다음 예정은 다음 주(예전: 이미 지난 이 슬롯)');
  for (const rid of [null, undefined, '', 'other']) {
    assert.equal(CFG.scheduleDue(cfg, { ...at, runningId: rid }), true, `도는 회차가 ${String(rid)} — 끝 기록 없는 그 회차는 끊긴 것`);
    assert.equal(CFG.nextScheduledAt(cfg, { ...at, runningId: rid }), SLOT);
  }
  // 끊김으로 닫힌 회차는 id 가 같아도(늦은 상태) 끊긴 것 — 도는 회차 표시는 끝 기록 없는 회차에만 뜻이 있다
  assert.equal(CFG.scheduleDue(cfg, { ...at, recentScheduled: [{ ...open[0], finished: SLOT + 6 * 60_000, cut: true }], runningId: 'other' }), true);
  // 라우트(설정 조회)가 실행기의 도는 회차 id 를 넘긴다 — 서비스에 묻기 전에 읽은 실행기 상태로
  const route = stripComments(fs.readFileSync(path.join(SRC, 'routes', 'api', 'osSecurity.js'), 'utf8'));
  const i0 = route.indexOf('const runner = runnerStatus();');
  const i1 = route.indexOf("ossecCall('run', { phase: 'last-schedule', id: 'view' })");
  assert.ok(i0 > 0 && i1 > i0, '실행기 상태를 먼저 읽는다');
  assert.match(route, /nextScheduledAt\(normalizeConfig\(cfg\), \{[^}]*runningId: runner\.running\?\.id \?\? null \}\)/);
});

/* ═════════ S11-5 판정 칸의 아는 값 ═════════ */
test('S11-5 W-RD-01 — 보는 칸(정책 → 로컬)의 값이 absent · nokey · 10진 수가 아니면 못 읽음 · 정책이 꺼짐(1)이면 NLA 칸은 보지 않음 · 예전 판정은 그대로', () => {
  const J = JDG.JUDGES['W-RD-01'];
  const base = { deny: '0', deny_policy: 'absent', nla: '1', nla_policy: 'absent' };
  const r = (o) => J({ ...base, ...o });
  for (const v of ['', ' ', '1 0 0 0', 'x', '0x1', '1e3', '1.0', 'true']) {
    assert.equal(r({ deny_policy: v }).result, 'unread', `deny_policy=${JSON.stringify(v)}`);
    assert.equal(r({ nla_policy: v }).result, 'unread', `nla_policy=${JSON.stringify(v)}`);
    assert.equal(r({ deny: v }).result, 'unread', `deny=${JSON.stringify(v)}`);
    assert.equal(r({ nla: v }).result, 'unread', `nla=${JSON.stringify(v)}`);
    // 정책이 값을 정했으면 로컬 칸은 보지 않는다(모르는 로컬 값이어도 정책대로)
    assert.equal(r({ deny_policy: '0', deny: v }).result, 'pass', `정책 deny 0 · 로컬 deny ${JSON.stringify(v)}`);
    assert.equal(r({ nla_policy: '1', nla: v }).result, 'pass', `정책 nla 1 · 로컬 nla ${JSON.stringify(v)}`);
    assert.equal(r({ deny_policy: '1', nla_policy: v, nla: v }).result, 'na', '정책이 원격 데스크톱을 껐으면 NLA 칸은 보지 않는다');
  }
  assert.match(r({ deny_policy: '1 0 0 0' }).reason, /정책 값\(fDenyTSConnections\)/);
  assert.match(r({ deny: 'x' }).reason, /^원격 데스크톱 값\(fDenyTSConnections\)을 해석하지 못함/);
  assert.match(r({ nla_policy: 'x' }).reason, /NLA 정책 값\(UserAuthentication\)/);
  assert.match(r({ nla: 'x' }).reason, /^NLA 값\(UserAuthentication\)을 해석하지 못함/, '모르는 값 — 값 없음(읽지 못함)과 가른다');
  // 예전 판정(아는 값) 그대로
  assert.deepEqual([r({}).result, r({}).observed], ['pass', 'NLA 사용(로컬 설정)']);
  assert.equal(r({ deny: '1' }).result, 'na');
  assert.equal(r({ deny_policy: '1', deny: '0' }).result, 'na');
  assert.equal(r({ deny_policy: '0', deny: '1' }).result, 'pass', '정책 0 이 로컬 1 보다 앞선다');
  assert.deepEqual([r({ nla_policy: '0' }).result, r({ nla_policy: '0' }).observed], ['fail', 'NLA 사용 안 함(그룹 정책)']);
  assert.equal(r({ deny: 'absent' }).result, 'pass', '로컬 deny 없음 = 켜짐으로 NLA 를 본다(10회차 규칙)');
  assert.equal(r({ deny_policy: 'nokey', nla_policy: 'nokey' }).result, 'pass');
  assert.equal(r({ nla: 'absent' }).result, 'unread', 'NLA 값 없음');
});

test('S11-5 L-AC-03 모듈 · L-SV-01 포트 낱말 — 스크립트가 내는 아는 값만 · 밖은 못 읽음(읽은 사실의 실패가 앞선다) · 아는 셋은 스크립트와 같다', () => {
  const lac = JDG.JUDGES['L-AC-03'];
  assert.equal(lac({ module: 'pam_unknown', pam_deny: '3' }).result, 'unread');
  assert.equal(lac({ module: 'pam_faillockx', pam_deny: '3' }).result, 'unread');
  assert.equal(lac({ module: 'pam_unknown', pam_deny: '3', nolock: 'sshd' }).result, 'fail', '잠금 없는 스택(읽은 사실)이 앞선다');
  for (const m of JDG.LOCK_MODULES) assert.equal(lac({ module: m, pam_deny: '3' }).result, 'pass', m);
  assert.equal(lac({ module: 'none', pam_deny: '' }).result, 'fail');
  const lsv = JDG.JUDGES['L-SV-01'];
  const s = (bad) => lsv({ tool: 'ss', listen: '5', bad });
  assert.equal(s('-').result, 'pass');
  for (const b of ['err', '- x', '8080', '023', '- -', '21x', '１']) assert.equal(s(b).result, 'unread', `bad=${JSON.stringify(b)}`);
  assert.deepEqual([s('21 err').result, s('21 err').observed], ['fail', '듣는 포트: 21'], '아는 포트가 있으면 실패(읽은 사실)');
  assert.deepEqual([s('23 514').result, s('23 514').observed], ['fail', '듣는 포트: 23, 514']);
  // 스크립트가 고르는 셋과 같다(모듈: LR · grep -oE / 포트: grep -xE)
  const sh = SCR.buildLinuxScript({ nonce: NONCE });
  const alt = (re) => { const m = re.exec(sh); assert.ok(m, String(re)); return m[1].split('|').sort(); };
  assert.deepEqual(alt(/LR='pam_\(([a-z0-9|]+)\)\[\.\]so'/).map((x) => `pam_${x}`), [...JDG.LOCK_MODULES].sort());
  assert.deepEqual(alt(/grep -oE 'pam_\(([a-z0-9|]+)\)'/).map((x) => `pam_${x}`), [...JDG.LOCK_MODULES].sort());
  assert.deepEqual(alt(/grep -xE '([0-9|]+)' \| sort -un/), [...JDG.CLEARTEXT_PORTS].sort());
});

test('S11-5 실패 코드 · 해석 사유 글은 표의 자기 칸만 — constructor · toString · __proto__ 는 실행 실패(예전: Object 함수가 저장 칸에 들어가 던짐)', async () => {
  const x = await mkHandlers();
  try {
    x.h.run({ phase: 'begin', id: 'f1', trigger: 'manual', actor: 'a', planned: 9 });
    let n = 0;
    for (const code of ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf', 'nope', '']) {
      n += 1;
      const r = x.h.ingest({ runId: 'f1', target: tgt(n), failure: { code } });
      assert.deepEqual([r.state, r.reason], ['unread', HND.FAILURE_TEXT.error], JSON.stringify(code));
    }
    // 표의 코드는 자기 글
    assert.equal(x.h.ingest({ runId: 'f1', target: tgt(50), failure: { code: 'tools' } }).reason, HND.FAILURE_TEXT.tools);
    // 해석 사유(PARSE_TEXT)도 — 머리 줄 없음 · 오류 출력 갈래
    const r = x.h.ingest({ runId: 'f1', target: tgt(51), nonce: NONCE, output: { stdout: '', stderr: 'permission denied' } });
    assert.equal(r.reason, '실행 권한 거부');
  } finally { x.close(); }
  const src = stripComments(fs.readFileSync(path.join(SRC, 'ossec', 'service', 'handlers.js'), 'utf8'));
  assert.doesNotMatch(src, /(FAILURE_TEXT|PARSE_TEXT)\[(?!'[a-z-]+'\])/, '표를 바깥 값으로 직접 찾지 않는다(자기 칸 확인 — textOf)');
  assert.doesNotMatch(stripComments(fs.readFileSync(path.join(SRC, 'ossec', 'judge.js'), 'utf8')), /ERROR_TEXT\[it\.error\] \|\|/);
  assert.ok(PAR.ERROR_CODES.length > 0);
});

/* ═════════ 계약 C6 '다시 시도해도 거부' ═════════ */
test('계약 C6 — vc-nobasis-spent · acct-unconfirmed-spent 글: 한 번 다시도 거부 · 주기 점검은 더 시도 안 함 · 계정을 고친 뒤 30분 뒤 지금 점검 · 실행 실패가 아님', async () => {
  for (const code of ['vc-nobasis-spent', 'acct-unconfirmed-spent']) {
    const t = HND.FAILURE_TEXT[code];
    assert.ok(typeof t === 'string' && t.length > 0, code);
    // 12회차 R12-L3: 표지는 멈춘 지 30분 뒤 수동 회차의 다시 시도로도 붙는다 — 글은 주기 · 수동 둘 다를 말한다(예전 기대 '30분 뒤 첫 주기 점검의 한 번 다시 확인도 거부됨' 은 주기만 말했다)
    assert.match(t, /멈춘 지 30분 뒤의 다시 시도\(첫 주기 점검의 한 번 또는 지금 점검\)도 거부됨/, code);
    assert.match(t, /주기 점검은 더 시도하지 않습니다/, code);
    assert.match(t, /계정을 고친 뒤 멈춘 지 30분이 지나면 지금 점검으로 확인/, code);
    assert.doesNotMatch(t, /`/, `${code} — 백틱 없음`);
    assert.doesNotMatch(t, /한 번 다시 확인합니다/, `${code} — '다시 확인합니다'(아직 남음)라고 말하지 않는다`);
    assert.notEqual(t, HND.FAILURE_TEXT.error);
  }
  assert.match(HND.FAILURE_TEXT['vc-nobasis-spent'], /이 vCenter 에서 먼저 시도한 VM 들이/);
  assert.match(HND.FAILURE_TEXT['acct-unconfirmed-spent'], /통했던 VM 으로 확인하지 못해/);
  const x = await mkHandlers();
  try {
    for (const [i, code] of ['vc-nobasis-spent', 'acct-unconfirmed-spent'].entries()) {
      const r = x.h.ingest({ runId: 'c6', target: tgt(i + 1), failure: { code } });
      assert.deepEqual([r.state, r.reason], ['unread', HND.FAILURE_TEXT[code]]);
    }
    const ov = x.h.query({ view: 'overview', scope: null });
    assert.ok(!ov.unreadReasons.some((u) => u.reason === HND.FAILURE_TEXT.error), '실행 실패로 세지 않는다');
  } finally { x.close(); }
});

/* ═════════ S11-6 살아남은 변이 ═════════ */
test('S11-6 N01 기다리는 연결은 온 차례대로(FIFO) · 상한이 비면 줄의 맨 앞부터', { skip: process.platform === 'win32' }, async () => {
  const d = mkTmp(); const dir = path.join(d, 'sec');
  const s = await SVC.startService({ configDir: d, dir, dbFile: path.join(d, 'o.db'), log: quiet, maxConn: 1, waitMax: 10, waitMs: 3_900, readMs: 8_000 });
  const raw = [];
  try {
    const token = RPC.readToken(dir);
    // 자리 하나를 보내지 않는 연결로 채운다
    const c0 = net.createConnection(s.socketPath); c0.on('error', () => {}); raw.push(c0);
    await new Promise((r) => c0.once('connect', r)); await sleep(50);
    const order = []; const ps = [];
    for (let k = 0; k < 4; k++) {
      ps.push(RPC.callService({ socketPath: s.socketPath, token, call: 'health', timeoutMs: 8_000 }).then(() => order.push(k)));
      await sleep(60);   // 받는 차례를 정한다
    }
    c0.destroy();
    await Promise.all(ps);
    assert.deepEqual(order, [0, 1, 2, 3], '먼저 온 연결 먼저(LIFO 면 3 · 2 · 1 · 0)');
    const h = await RPC.callService({ socketPath: s.socketPath, token, call: 'health', timeoutMs: 5_000 });
    assert.ok(h.conn.waited >= 4); assert.equal(h.conn.waitTimeouts, 0);
  } finally { for (const c of raw) c.destroy(); await s.close(); }
});

/*
 * N02(`&& !queue.length` 뺌)은 동치다: 줄에 넣는 곳은 받기 처리기 하나이고(상한 이상일 때) 자리가 비는 곳은 serve 한 연결의 'close' 하나인데, 거기서 바로
 * drain() 이 '자리 < 상한 · 줄 있음' 인 동안 줄을 비운다(같은 동기 구간). 그래서 받기 처리기가 도는 어느 순간에도 '줄이 있으면 자리 = 상한' 이다 —
 * `conn.open < maxConn && queue.length > 0` 이 참인 순간이 없어 그 조건을 빼도 갈래가 같다(방어로 둔다).
 * N23(`rejudgeUp` 의 `at = ?` 대조 무력화)도 동치다: 다시 판정 조각은 행을 읽고(latestOne) 바로 쓰는(rejudgeUp) 사이에 await 가 없는 한 동기 구간이고,
 * ossec.db 의 쓰는 쪽은 이 프로세스의 연결 하나뿐이다(포탈은 열지 않는다 · 시작 표지 + 소켓으로 서비스는 하나). 그래서 쓸 때의 at 은 늘 읽은 r.at 이다.
 * 더 새 수집과의 경합(S11-2)은 그 대조가 아니라 기준 시각(max(차례 시각, 수집 시각))이 막는다 — 위 S11-2 시험.
 */

test('S11-6 N08 시계가 거꾸로 가면 매일 다시 판정을 다시 돈다 · N12 끝 기록의 halted 는 정확히 true 일 때만 끊김', async () => {
  const x = await mkHandlers();
  try {
    await idleOf(x.h)();
    assert.equal(x.h.health().lifecycleBasisAt, T0, '기동 차례(대상 0) — 기준 시각을 남김');
    x.clock.t = T0 + HOUR;
    assert.equal(x.h.maybeDailyRejudge(), false, '하루 안');
    x.clock.t = T0 - 2 * HOUR;
    assert.equal(x.h.maybeDailyRejudge(), true, '시계가 뒤로 감 — 다시(예전 기준 시각이 미래라 영영 돌지 않던 것)');
    await idleOf(x.h)();
    assert.equal(x.h.health().lifecycleBasisAt, T0 - 2 * HOUR);
    for (const [id, halted, cut] of [['h1', true, true], ['h2', 1, false], ['h3', 'true', false], ['h4', {}, false], ['h5', undefined, false]]) {
      x.h.run({ phase: 'begin', id, trigger: 'schedule', actor: '', planned: 1 });
      x.h.run({ phase: 'end', id, done: 0, note: '', halted });
      assert.equal(x.h.query({ view: 'runs', scope: null }).runs.find((r) => r.id === id).cut, cut, `halted=${JSON.stringify(halted)}`);
    }
  } finally { x.close(); }
});

test('S11-6 N15 서비스 목록이 비었는데 lastScheduledAt 은 슬롯 뒤면 돌지 않는다(덜 도는 쪽 — 같은 슬롯을 거듭 돌리지 않게)', () => {
  const cfg = slotCfg();
  assert.equal(CFG.scheduleDue(cfg, { now: T0, lastScheduledAt: SLOT + 60_000, tzOffsetMin: 540, recentScheduled: [] }), false);
  assert.equal(CFG.scheduleDue(cfg, { now: T0, lastScheduledAt: SLOT - 60_000, tzOffsetMin: 540, recentScheduled: [] }), true);
  assert.equal(CFG.scheduleDue(cfg, { now: T0, lastScheduledAt: null, tzOffsetMin: 540, recentScheduled: [] }), true);
});

test('S11-6 N16 범위 알림 보류는 회차마다 따로 · N17 모은 대상 상한(조각 중간에 거부 · 보류 버림) · N18 보류 열쇠 수 상한', async () => {
  const x = await mkHandlers();
  const gone = () => new Set(x.db.prepare('SELECT target_id FROM latest WHERE gone_at IS NOT NULL').all().map((r) => r.target_id));
  try {
    for (let i = 1; i <= 5; i++) x.h.ingest({ runId: 'r1', target: tgt(i), failure: { code: 'tools' } });
    const id = (n) => tgt(n).id;
    // N16: 다른 회차(p2)의 첫 조각이 p1 의 보류를 지우거나 섞지 않는다
    x.h.run({ phase: 'present', id: 'p1', vcenterId: 'vcA', ids: [id(1), id(2)], more: true, part: 0 });
    x.h.run({ phase: 'present', id: 'p2', vcenterId: 'vcA', ids: [id(3)], more: true, part: 0 });
    assert.deepEqual(x.h.run({ phase: 'present', id: 'p1', vcenterId: 'vcA', ids: [id(4)], part: 1 }), { marked: 2, cleared: 0 });
    assert.deepEqual([...gone()].sort(), [id(3), id(5)], 'p1 의 조각(1 · 2 · 4)만 범위 안');
    // N17: 모은 대상이 상한(PRESENT_IDS_MAX)을 넘는 조각에서 거부하고 보류를 버린다(마지막 조각까지 쌓지 않는다)
    const per = CFG.LIMITS.selected;
    const chunks = Math.ceil(HND.PRESENT_IDS_MAX / per);
    for (let c = 0; c < chunks; c++) {
      const ids = Array.from({ length: per }, (_, i) => `vm|vcB|z-${c * per + i}`);
      x.h.run({ phase: 'present', id: 'q1', vcenterId: 'vcB', ids, more: true, part: c });
    }
    assert.throws(() => x.h.run({ phase: 'present', id: 'q1', vcenterId: 'vcB', ids: ['vm|vcB|over-1'], more: true, part: chunks }), (e) => e.status === 400 && /너무 많습니다/.test(e.message));
    assert.equal(x.h.run({ phase: 'present', id: 'q1', vcenterId: 'vcB', ids: [], part: chunks + 1 }).incomplete, true, '거부한 보류는 버렸다 — 다음 조각은 앞을 잃은 것');
  } finally { x.close(); }
  // N18: 보류 열쇠(회차 · vCenter) 수 상한 — 새 서비스(위의 남은 보류 p2 가 없는)에서
  const y = await mkHandlers();
  try {
    for (let i = 0; i < HND.PRESENT_KEYS_MAX; i++) y.h.run({ phase: 'present', id: 'k1', vcenterId: `vk-${i}`, ids: [], more: true, part: 0 });
    assert.throws(() => y.h.run({ phase: 'present', id: 'k1', vcenterId: 'vk-over', ids: [], more: true, part: 0 }), (e) => e.status === 400 && /조각이 너무 많습니다/.test(e.message));
    // 있는 열쇠의 다음 조각은 상한과 무관하게 받는다
    assert.deepEqual(y.h.run({ phase: 'present', id: 'k1', vcenterId: 'vk-0', ids: [], more: true, part: 1 }), { marked: 0, cleared: 0, held: 0 });
  } finally { y.close(); }
});

test('S11-6 N19 통신 검사 거부(bad-frame · version-mismatch)는 뜻밖의 오류로 세지 않는다 · N25 상한을 넘는 요청 줄은 센다(요청 읽기)', { skip: process.platform === 'win32' }, async () => {
  const d = mkTmp(); const dir = path.join(d, 'sec');
  const s = await SVC.startService({ configDir: d, dir, dbFile: path.join(d, 'o.db'), log: quiet });
  try {
    const token = RPC.readToken(dir);
    const health = () => RPC.callService({ socketPath: s.socketPath, token, call: 'health', timeoutMs: 5_000 });
    const sendRaw = (buf) => new Promise((resolve) => {
      const c = net.createConnection(s.socketPath); let got = '';
      c.on('error', () => {}); c.on('data', (b) => { got += b; }); c.on('close', () => resolve(got));
      c.once('connect', () => c.write(buf));
      setTimeout(() => c.destroy(), 3_000);
    });
    const h0 = await health();
    assert.ok((await sendRaw('garbage\n')).length > 0, 'bad-frame 도 답한다');
    assert.ok((await sendRaw(`${JSON.stringify({ v: RPC.PROTOCOL_V + 1, body: 'x' })}\n`)).length > 0, 'version-mismatch 도 답한다');
    const h1 = await health();
    assert.equal(h1.errors.count, h0.errors.count, '정해 둔 거부는 뜻밖의 오류가 아니다');
    await sendRaw(Buffer.alloc(RPC.REQUEST_MAX_BYTES + 1024, 0x61));
    await sleep(50);
    const h2 = await health();
    assert.equal(h2.errors.count, h1.errors.count + 1, '큰 요청 줄은 센다(포탈 쪽 결함의 단서)');
    assert.equal(h2.errors.lastWhere, '요청 읽기'); assert.equal(h2.errors.lastCode, 'too-large');
    assert.ok(h2.conn.readFails >= 1);
  } finally { await s.close(); }
});

test('S11-6 N24 진단 줄의 스로틀은 시계가 뒤로 가면 풀린다(막히지 않음) · 같은 시계에서는 1분에 한 줄', () => {
  const lines = []; let t = 10 * DAY;
  const diag = SVC.createDiag({ log: { error: (m) => lines.push(m), warn: (m) => lines.push(m) }, now: () => t });
  const e = Object.assign(new Error('디스크'), { code: 'ERR_X' });
  diag.note('정리', e);
  t += 30_000; diag.note('정리', e);
  assert.equal(lines.length, 1, '1분 안 — 한 줄');
  t -= 5 * 60_000; diag.note('정리', e);
  assert.equal(lines.length, 2, '시계가 뒤로 감 — 다시 남긴다(예전 시각이 미래라 막히지 않게)');
  assert.match(lines[1], /그 사이 같은 오류 1건 더/);
  assert.equal(diag.view().errors.count, 3, '수는 다 센다');
});

/* ═════════ S11-7 주석 자리 ═════════ */
test('S11-7 업그레이드 관리자의 긴 작업 import 주석이 제 줄에(Veeam V-3 · Bareos G15 · OS 보안 S10-2)', () => {
  const lines = fs.readFileSync(path.join(SRC, 'upgrade', 'manager.js'), 'utf8').split('\n');
  const lineOf = (re) => { const l = lines.find((x) => re.test(x)); assert.ok(l, String(re)); return l; };
  assert.match(lineOf(/^import \{ runningVeeamWork \}/), /전체 점검 2회차 V-3/);
  assert.match(lineOf(/^import \{ runningBareosWork \}/), /v2\.825\.1\(G15\)/);
  assert.match(lineOf(/^import \{ runningAuditWork \}/), /전체 점검 50회차 R3/);
  assert.match(lineOf(/^import \{ runnerStatus as ossecRunnerStatus \}/), /S10-2/);
  for (const l of lines.filter((x) => x.startsWith('import '))) assert.ok((l.match(/\/\/ /g) || []).length <= 1, `한 줄에 주석 하나: ${l.slice(0, 80)}`);
});

test('메인(합친 뒤 — W 가 넘김) — 화면이 읽는 limits.lifeRejudgeHours 는 다시 판정 간격 LIFE_REJUDGE_MS 에서 나온다(숫자를 두 곳에 두지 않음)', () => {
  const src = stripComments(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'ossec', 'service', 'handlers.js'), 'utf8'));
  assert.match(src, /lifeRejudgeHours: LIFE_REJUDGE_MS \/ 3_600_000/);
  assert.doesNotMatch(src, /lifeRejudgeHours: \d/);
});

