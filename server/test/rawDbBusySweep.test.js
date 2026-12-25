/**
 * 시험이 따로 여는 SQLite 연결(원시 연결)은 쓰기 잠금을 **기다려야** 한다 — 헬퍼 동작 재현 + 시험 소스 스윕(v3.87.3 릴리스 실행 실패 후속).
 *
 * 왜: 오래 사는 DB 파일은 v3.80 부터 WAL 체크포인트 워커 스레드가 WAL 을 다시 시작하는 동안 쓰기 잠금을 쥔다(src/util/walCheckpointer.js 머리말 ⚠ v3.82).
 *   시험이 `new DatabaseSync(p)` 로 연 연결은 busy_timeout 0 이라 그 순간과 겹치면 기다리지 않고 곧바로 `database is locked` 로 던진다 —
 *   v3.87.3 릴리스 실행에서 stall2675 ⑦ 이 0.6ms 만에 실패했다(PR CI 는 통과 — 겹치는 순간에만 드러나 시험 하나를 고쳐도 같은 꼴이 남는다).
 *
 *  ① 재현(헬퍼 동작 고정 — 실제 스레드): 다른 스레드가 쓰기 잠금을 쥔 동안
 *     a. busy_timeout 0 연결의 BEGIN IMMEDIATE 는 곧바로 실패한다(잠금이 정말 쥐어져 있다는 전제 확인)
 *     b. openRawDb 연결의 withWriteTxn 은 기다렸다가 성공한다
 *     c. 늦춘 BEGIN 으로 먼저 읽은 트랜잭션은 그 사이 다른 연결이 커밋하면 busy_timeout 이 있어도 첫 쓰기가 곧바로 SQLITE_BUSY(snapshot)다
 *     d. withWriteTxn(BEGIN IMMEDIATE) 은 읽고 나서 써도 — 다른 연결이 그 사이에 끼지 못한다(그래서 c 가 생기지 않는다)
 *  ② withWriteTxn · openRawDb 단위 성질(되돌림 · 동기 강제 · 옵션 전달 · 대기 0 거절)
 *  ③ 판정기 자체 시험 — 알려진 나쁜 꼴 · 좋은 꼴을 맞게 가른다(스윕이 조용히 무뎌지지 않게)
 *  ④ 스윕: server/test/*.test.js 를 주석을 뺀 소스로 훑어, 원시 연결로 쓰는데
 *       · 대기가 없다(busy_timeout 이 첫 쓰기보다 먼저 걸리지 않음 · 생성자 timeout 이 양수 아님 · openRawDb 아님) → 실패
 *       · 쓰는 연결에서 늦춘 `BEGIN` 을 쓴다(openRawDb 연결 포함) → 실패(BEGIN IMMEDIATE 또는 withWriteTxn)
 *  ⑤ 허용 목록: 잠금 자체를 시험하는 연결만 — 파일 · 연결 이름 · 사유. 더는 걸리지 않는 항목은 실패(죽은 예외가 쌓이지 않게).
 *
 * 판정기의 한계(정직하게 — 거친 정적 분석이다):
 *   · '원시 연결' 은 `new …DatabaseSync(` · 그 별칭(`{ DatabaseSync: X }`)으로 연 것과 `openRawDb(` 로 연 것이다. `openSqlite(new DatabaseSync(…))` 는
 *     모듈 표준 열기(busy_timeout 3초를 먼저 건다)라 보지 않는다. `:memory:` · 인자 없는 열기는 다른 연결이 없으므로 보지 않는다.
 *   · 연결은 **이름**으로 따라간다 — `const x = new DatabaseSync(…)` · `x = …` · 화살표/함수 공장(`const open = (n) => new DatabaseSync(n)` → `const c = open(…)`).
 *     이름의 구간은 그 열기부터 같은 이름이 다시 묶일 때(`const x` · `x =`)까지다. 객체 속성(`{ a: open(…) }`) · 함수가 돌려준 연결을 다른 이름으로 받는 것 ·
 *     연결을 모듈 함수에 넘겨 그 함수가 쓰는 것(`db.migrate(raw)`)은 따라가지 못한다.
 *   · 쓰기는 `x.exec(…)` · `x.prepare(…)` 의 **글자 그대로의 SQL**(첫 인자 문자열)로 가른다 — INSERT · UPDATE · DELETE · REPLACE · CREATE · DROP · ALTER · VACUUM ·
 *     BEGIN IMMEDIATE/EXCLUSIVE · PRAGMA user_version=/journal_mode=/wal_checkpoint. `x.exec(변수)` 는 쓰기로 본다(모르면 엄하게).
 *     늦춘 `BEGIN` 만 있고 쓰기가 없는 연결(읽기 스냅숏을 쥐는 쪽)은 쓰기가 아니다.
 *   · 모듈이 돌려준 연결(`await getDb()` 등)로 직접 쓰는 시험은 보지 않는다 — 그 연결은 모듈이 busy_timeout 을 이미 걸었다(늦춘 BEGIN 은 손으로 IMMEDIATE 로 고쳤다).
 *   · 템플릿 문자열 안의 코드(자식 프로세스 · 워커로 돌리는 글)도 문자열이 남으므로 함께 훑는다.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import { stripComments } from './_stripComments.js';
import { openRawDb, withWriteTxn, RAW_DB_TIMEOUT_MS } from './_rawDb.js';

const TEST_DIR = path.dirname(new URL(import.meta.url).pathname);
const SELF = path.basename(new URL(import.meta.url).pathname);
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'rawdb-busy-'));
test.after(() => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });

// SQLITE_BUSY(5) · 그 확장 코드(BUSY_SNAPSHOT 517 등 — 아래 8비트가 5)
const isBusy = (e) => (Number(e?.errcode) & 0xff) === 5 || /database is locked/i.test(String(e?.message || ''));
let nDb = 0;
function newWalDb() {
  const f = path.join(TMP, `t${++nDb}.db`);
  const d = openRawDb(f);
  d.exec('PRAGMA journal_mode=WAL; CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)');
  d.close();
  return f;
}
// 다른 스레드의 연결. 'hold' — 쓰기 잠금(BEGIN IMMEDIATE + INSERT)을 쥐고, 신호(go)를 받은 뒤 holdMs 더 쥐었다가 커밋한다
//     (신호 전에는 놓지 않으므로 '대기 0 연결이 실패하는가' 를 볼 때 잠금이 반드시 쥐어져 있다 — 부하로 주 스레드가 늦어도 흔들리지 않는다.
//      신호 뒤에는 시간이 되면 스스로 놓으므로 주 스레드가 동기로 기다려도 풀린다).
//   'once' — 연결을 연 뒤 신호(go)를 기다렸다가 한 줄 쓰고 커밋(busy_timeout 5초 — 다른 연결의 쓰기 잠금을 기다린다).
//   상태 낱말 s[0]: 0 준비 중 · 1 준비됨(hold: 잠금을 쥠) · 2 커밋하고 닫음. s[1]: go 신호. s[2]: hold 가 잠자는 자리.
const WORKER_SRC = `
const { workerData } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');
const s = new Int32Array(workerData.sab);
const c = new DatabaseSync(workerData.file);
c.exec('PRAGMA busy_timeout = 5000');
if (workerData.mode === 'hold') {
  c.exec('BEGIN IMMEDIATE'); c.exec("INSERT INTO t (v) VALUES ('worker-hold')");
  Atomics.store(s, 0, 1); Atomics.notify(s, 0);
  Atomics.wait(s, 1, 0, 10000);
  Atomics.wait(s, 2, 0, workerData.holdMs);
  c.exec('COMMIT');
} else {
  Atomics.store(s, 0, 1); Atomics.notify(s, 0);
  Atomics.wait(s, 1, 0, 10000);
  c.exec('BEGIN IMMEDIATE'); c.exec("INSERT INTO t (v) VALUES ('worker-once')"); c.exec('COMMIT');
}
c.close();
Atomics.store(s, 0, 2); Atomics.notify(s, 0);
`;
function startWorker(file, mode, holdMs = 0) {
  const s = new Int32Array(new SharedArrayBuffer(12));
  const w = new Worker(WORKER_SRC, { eval: true, workerData: { file, mode, holdMs, sab: s.buffer } });
  const errs = [];
  w.on('error', (e) => errs.push(e));
  const exited = new Promise((r) => w.once('exit', r));
  Atomics.wait(s, 0, 0, 10_000);
  assert.equal(Atomics.load(s, 0), 1, `다른 스레드가 준비되지 않았다(${mode})`);
  return {
    s,
    go() { Atomics.store(s, 1, 1); Atomics.notify(s, 1); },
    async done() { await exited; assert.deepEqual(errs.map(String), [], '다른 스레드의 오류'); assert.equal(Atomics.load(s, 0), 2); },
  };
}
const rowsOf = (f) => { const d = openRawDb(f, { readOnly: true }); try { return d.prepare('SELECT v FROM t ORDER BY id').all().map((r) => r.v); } finally { d.close(); } };

test('① a · b 다른 스레드가 쓰기 잠금을 쥔 동안 — 대기 0 연결은 곧바로 실패하고 openRawDb + withWriteTxn 은 기다렸다 성공한다', async () => {
  const f = newWalDb();
  const h = openRawDb(f);
  try {
    assert.equal(h.prepare('PRAGMA busy_timeout').get().timeout, RAW_DB_TIMEOUT_MS, '헬퍼 연결은 busy_timeout 을 건다');
    const w = startWorker(f, 'hold', 300);
    // a. 전제 — 잠금이 정말 쥐어져 있다(대기 0 연결은 기다리지 않는다). 다른 스레드는 go 전에는 놓지 않는다.
    const bare = new DatabaseSync(f);
    let t0 = performance.now();
    let bareErr = null;
    try { bare.exec('BEGIN IMMEDIATE'); } catch (e) { bareErr = e; }
    const bareMs = performance.now() - t0;
    bare.close();
    assert.ok(bareErr && isBusy(bareErr), `대기 0 연결은 잠금 오류여야 한다: ${bareErr}`);
    assert.ok(bareMs < 1_000, `대기 0 연결은 기다리지 않는다(${bareMs.toFixed(1)}ms)`);
    // b. 헬퍼 — 다른 스레드는 go 뒤 300ms 더 쥐었다가 커밋한다. 헬퍼는 그동안 기다렸다가 쓴다(같은 동기 구간에서 곧바로 시작)
    w.go();
    t0 = performance.now();
    withWriteTxn(h, (d) => d.prepare("INSERT INTO t (v) VALUES ('helper')").run());
    const waitedMs = performance.now() - t0;
    await w.done();
    assert.ok(waitedMs < RAW_DB_TIMEOUT_MS, `시한 안에 끝났다(${waitedMs.toFixed(1)}ms)`);
    assert.deepEqual(rowsOf(f), ['worker-hold', 'helper'], '다른 스레드의 커밋 뒤에 들어갔다');
  } finally { h.close(); }
});

test('① c · d 늦춘 BEGIN 으로 먼저 읽으면 busy_timeout 이 있어도 첫 쓰기가 곧바로 실패하고 — withWriteTxn(IMMEDIATE)은 읽고 나서 써도 된다', async () => {
  const f = newWalDb();
  const h = openRawDb(f);
  try {
    // c. 늦춘 BEGIN — 읽기 스냅숏을 쥔 뒤 다른 연결이 커밋한다(WAL 이라 읽는 쪽은 쓰는 쪽을 막지 않는다)
    const w1 = startWorker(f, 'once');
    h.exec('BEGIN');
    assert.equal(h.prepare('SELECT COUNT(*) AS n FROM t').get().n, 0);
    w1.go();
    Atomics.wait(w1.s, 0, 1, 10_000);
    assert.equal(Atomics.load(w1.s, 0), 2, '다른 연결이 커밋했다');
    const t0 = performance.now();
    let err = null;
    try { h.prepare("INSERT INTO t (v) VALUES ('stale')").run(); } catch (e) { err = e; }
    const ms = performance.now() - t0;
    h.exec('ROLLBACK');
    await w1.done();
    assert.ok(err && isBusy(err), `옛 스냅숏으로는 쓸 수 없다: ${err}`);
    assert.ok(ms < 1_000, `busy_timeout(${RAW_DB_TIMEOUT_MS}ms)을 기다리지 않고 곧바로 던진다(${ms.toFixed(1)}ms)`);
    // d. withWriteTxn — BEGIN IMMEDIATE 가 쓰기 잠금을 먼저 잡으므로 읽은 뒤 다른 연결이 끼지 못한다(그 연결은 우리 커밋을 기다린다)
    const w2 = startWorker(f, 'once');
    const n = withWriteTxn(h, (d) => {
      const before = d.prepare('SELECT COUNT(*) AS n FROM t').get().n;
      w2.go();
      Atomics.wait(w2.s, 0, 1, 300);   // 끼어들 틈을 준다
      assert.equal(Atomics.load(w2.s, 0), 1, '쓰기 잠금을 쥔 동안 다른 연결은 커밋하지 못한다');
      d.prepare("INSERT INTO t (v) VALUES ('fresh')").run();
      return before;
    });
    await w2.done();
    assert.equal(n, 1);
    assert.deepEqual(rowsOf(f), ['worker-once', 'fresh', 'worker-once'], '우리 쓰기 → 기다린 다른 연결의 쓰기 순서');
  } finally { h.close(); }
});

test('② withWriteTxn — 던지면 되돌리고 다시 던진다 · Promise 는 되돌리고 TypeError · 값을 돌려준다 / openRawDb — 옵션 전달 · 대기 0 거절', () => {
  const f = newWalDb();
  const h = openRawDb(f, { timeoutMs: 1234 });
  try {
    assert.equal(h.prepare('PRAGMA busy_timeout').get().timeout, 1234);
    assert.throws(() => withWriteTxn(h, (d) => { d.prepare("INSERT INTO t (v) VALUES ('x')").run(); throw new Error('boom'); }), /boom/);
    assert.equal(h.isTransaction, false, '트랜잭션이 남지 않는다');
    assert.deepEqual(rowsOf(f), [], '던진 트랜잭션은 되돌렸다');
    assert.throws(() => withWriteTxn(h, async (d) => { d.prepare("INSERT INTO t (v) VALUES ('y')").run(); }), TypeError);
    assert.equal(h.isTransaction, false);
    assert.deepEqual(rowsOf(f), [], 'Promise 를 돌려준 트랜잭션도 되돌렸다');
    assert.equal(withWriteTxn(h, (d) => d.prepare("INSERT INTO t (v) VALUES ('z')").run().changes), 1);
    assert.deepEqual(rowsOf(f), ['z']);
  } finally { h.close(); }
  const ro = openRawDb(f, { readOnly: true });
  try { assert.throws(() => ro.exec("INSERT INTO t (v) VALUES ('ro')"), /readonly/i, '생성자 옵션을 넘긴다'); } finally { ro.close(); }
  for (const bad of [0, -1, 1.5, 'x']) assert.throws(() => openRawDb(f, { timeoutMs: bad }), TypeError, `timeoutMs ${bad}`);
});

/* ── 판정기 ─────────────────────────────────────────────────────────── */

const WRITE_SQL = /(?:^|;)\s*(?:INSERT|UPDATE|DELETE|REPLACE|CREATE|DROP|ALTER|VACUUM|BEGIN\s+(?:IMMEDIATE|EXCLUSIVE)|PRAGMA\s+(?:(?:user_version|journal_mode)\s*=|wal_checkpoint))/i;
const DEFERRED_BEGIN = /(?:^|;)\s*BEGIN(?:\s+DEFERRED)?(?:\s+TRANSACTION)?\s*(?:;|$)/i;
const BUSY_SQL = /PRAGMA\s+busy_timeout\s*(?:=|\()\s*(\$\{|[0-9][0-9_]*)/i;
const ID = '[A-Za-z_$][\\w$]*';
const esc = (s) => s.replace(/[$]/g, '\\$');
const lineAt = (s, i) => s.slice(0, i).split('\n').length;

/** s[i] 가 여는 괄호 바로 뒤일 때, 짝이 맞는 닫는 괄호까지의 인자 글(문자열 안의 괄호는 건너뛴다). */
function argsAt(s, i) {
  let depth = 1; let j = i;
  while (j < s.length && depth > 0) {
    const c = s[j];
    if (c === '"' || c === "'" || c === '`') { j += 1; while (j < s.length && s[j] !== c) { if (s[j] === '\\') j += 1; j += 1; } }
    else if (c === '(') depth += 1;
    else if (c === ')') depth -= 1;
    j += 1;
  }
  return { text: s.slice(i, j - 1), end: j };
}
/** s[i] 부터 공백을 건너 문자열 리터럴이면 그 내용(템플릿의 ${…} 는 그대로), 아니면 null. */
function literalAt(s, i) {
  let j = i; while (/\s/.test(s[j] || '')) j += 1;
  const q = s[j];
  if (q !== '"' && q !== "'" && q !== '`') return null;
  let k = j + 1;
  while (k < s.length && s[k] !== q) { if (s[k] === '\\') k += 1; k += 1; }
  return s.slice(j + 1, k);
}

/**
 * 주석을 뺀 시험 소스에서 원시 연결과 그 쓰기를 찾는다.
 * @returns {{ name: string, line: number, helper: boolean, problems: string[], writes: number[], deferred: number[] }[]} 쓰기가 있는 연결만
 */
export function scanRawWrites(src) {
  const s = stripComments(src);
  const aliases = new Set(['DatabaseSync']);
  for (const m of s.matchAll(new RegExp(`\\bDatabaseSync\\s*:\\s*(${ID})`, 'g'))) aliases.add(m[1]);
  const ctor = [...aliases].map(esc).join('|');
  const opens = [];
  const bindName = (before) => {
    let m = before.match(new RegExp(`(?:\\b(?:const|let|var)\\s+)?(${ID})\\s*=\\s*(?:await\\s+)?$`));
    if (m) return { name: m[1], factory: false };
    m = before.match(new RegExp(`\\b(?:const|let|var)\\s+(${ID})\\s*=\\s*(?:async\\s*)?(?:\\([^()]*\\)|${ID})\\s*=>\\s*(?:\\{[^{}]*?\\breturn\\s+)?$`));
    if (m) return { name: m[1], factory: true };
    m = before.match(new RegExp(`\\bfunction\\s+(${ID})\\s*\\([^()]*\\)\\s*\\{[^{}]*?\\breturn\\s+$`));
    if (m) return { name: m[1], factory: true };
    return { name: null, factory: false };
  };
  // 1) 열기 — new …DatabaseSync( · 별칭 · openRawDb(
  for (const m of s.matchAll(new RegExp(`(?:\\bnew\\s+(?:[\\w$]+\\.)*(?:${ctor})|\\bopenRawDb)\\s*\\(`, 'g'))) {
    const helper = m[0].startsWith('openRawDb');
    const before = s.slice(Math.max(0, m.index - 240), m.index);
    if (!helper && /\bopenSqlite\s*\(\s*$/.test(before)) continue;   // 모듈 표준 열기(busy_timeout 먼저)
    const { text: args, end } = argsAt(s, m.index + m[0].length);
    if (/^\s*$/.test(args) || /^\s*(['"`]):memory:\1/.test(args)) continue;   // 메모리 DB — 다른 연결이 없다
    const t = args.match(/\btimeout\s*:\s*([0-9][0-9_]*)/);
    const guarded = helper || (t && Number(t[1].replace(/_/g, '')) > 0);
    const b = bindName(before);
    opens.push({ at: m.index, after: end, line: lineAt(s, m.index), helper, guarded, ...b });
  }
  // 공장 호출로 연 연결 — `const c = open(…)` · `c = await open(…)`
  for (const o of opens.filter((x) => x.factory)) {
    for (const m of s.matchAll(new RegExp(`(?:\\b(?:const|let|var)\\s+)?(${ID})\\s*=\\s*(?:await\\s+)?${esc(o.name)}\\s*\\(`, 'g'))) {
      opens.push({ at: m.index, after: m.index + m[0].length, line: lineAt(s, m.index), helper: o.helper, guarded: o.guarded, name: m[1], factory: false });
    }
  }
  const out = [];
  for (const o of opens.filter((x) => !x.factory)) {
    const writes = []; const deferred = []; let busyAt = Infinity;
    const classify = (sql, at, isExec) => {
      if (sql == null) { if (isExec) writes.push(at); return; }
      const v = sql.match(BUSY_SQL);
      if (v && (v[1] === '${' || Number(v[1].replace(/_/g, '')) > 0)) busyAt = Math.min(busyAt, at);
      if (WRITE_SQL.test(sql)) writes.push(at);
      if (DEFERRED_BEGIN.test(sql)) deferred.push(at);
    };
    if (o.name) {
      const n = esc(o.name);
      const rebind = new RegExp(`\\b(?:const|let|var)\\s+${n}\\b|(?<![\\w$.])${n}\\s*=(?![=>])`, 'g');
      rebind.lastIndex = o.after;
      const stop = rebind.exec(s)?.index ?? s.length;
      const seg = s.slice(o.after, stop);
      for (const m of seg.matchAll(new RegExp(`(?<![\\w$.])${n}\\s*\\.\\s*(exec|prepare)\\s*\\(`, 'g'))) {
        classify(literalAt(seg, m.index + m[0].length), o.after + m.index, m[1] === 'exec');
      }
    } else {
      const chain = s.slice(o.after).match(/^\s*\.\s*(exec|prepare)\s*\(/);
      if (chain) classify(literalAt(s, o.after + chain[0].length), o.after, chain[1] === 'exec');
    }
    if (!writes.length) continue;
    const problems = [];
    if (!o.guarded && !(busyAt < Math.min(...writes))) problems.push('no-wait');
    if (deferred.length) problems.push('deferred-begin');
    out.push({ name: o.name || '(이름 없음)', line: o.line, helper: o.helper, problems, writes: writes.map((i) => lineAt(s, i)), deferred: deferred.map((i) => lineAt(s, i)) });
  }
  return out;
}

test('③ 판정기 — 나쁜 꼴은 잡고 좋은 꼴은 지나간다', () => {
  const probs = (code) => scanRawWrites(code).filter((c) => c.problems.length).map((c) => `${c.name}:${c.problems.join('+')}`);
  // 나쁜 꼴
  assert.deepEqual(probs("const raw = new DatabaseSync(p); raw.exec('BEGIN IMMEDIATE'); raw.exec('COMMIT');"), ['raw:no-wait']);
  assert.deepEqual(probs("const c = new sqlite.DatabaseSync(f); c.prepare('DELETE FROM t WHERE a = ?').run(1);"), ['c:no-wait'], '자동 커밋 쓰기 · 한정 이름');
  assert.deepEqual(probs("const raw = new DatabaseSync(p); const ins = raw.prepare('INSERT INTO t VALUES (?)'); raw.exec('BEGIN'); ins.run(1); raw.exec('COMMIT');"), ['raw:no-wait+deferred-begin']);
  assert.deepEqual(probs("const raw = openRawDb(p); raw.exec('BEGIN'); raw.prepare('INSERT INTO t VALUES (1)').run(); raw.exec('COMMIT');"), ['raw:deferred-begin'], '헬퍼 연결도 늦춘 BEGIN 은 안 된다');
  assert.deepEqual(probs("const open = (n) => new DatabaseSync(n); const w = open('a.db'); w.exec(`INSERT INTO t VALUES (1)`);"), ['w:no-wait'], '공장으로 연 연결');
  assert.deepEqual(probs("function mk(f) { const x = 1; return new DatabaseSync(f); }\nconst q = mk(F); q.exec('CREATE TABLE t (a)');"), ['q:no-wait'], '함수 공장');
  assert.deepEqual(probs("const { DatabaseSync: D } = await import('node:sqlite'); const z = new D(f); z.exec('CREATE TABLE t (a)');"), ['z:no-wait'], '별칭');
  assert.deepEqual(probs("const o = new DatabaseSync(f, { timeout: 0 }); o.exec(\"INSERT INTO t VALUES (1)\");"), ['o:no-wait'], '생성자 timeout 0');
  assert.deepEqual(probs("new DatabaseSync(f).exec('CREATE TABLE t (a)');"), ['(이름 없음):no-wait'], '사슬');
  assert.deepEqual(probs("let d; d = new DatabaseSync(f); d.exec(schemaSql);"), ['d:no-wait'], '변수 SQL 은 쓰기로 본다');
  assert.deepEqual(probs("const raw = new DatabaseSync(p); raw.exec('INSERT INTO t VALUES (1)'); raw.exec('PRAGMA busy_timeout=5000');"), ['raw:no-wait'], '대기는 첫 쓰기보다 먼저');
  assert.deepEqual(probs("const d = new DatabaseSync(f); d.exec('PRAGMA journal_mode=WAL; CREATE TABLE t(a)');"), ['d:no-wait']);
  // 좋은 꼴
  assert.deepEqual(probs("const m = new DatabaseSync(':memory:'); m.exec('CREATE TABLE t (a); INSERT INTO t VALUES (1)');"), [], '메모리 DB');
  assert.deepEqual(probs("const db = openSqlite(new DatabaseSync(f), { walWorker: true }); db.exec('BEGIN'); db.exec('INSERT INTO t VALUES (1)');"), [], '모듈 표준 열기는 보지 않는다');
  assert.deepEqual(probs("const raw = new DatabaseSync(p); raw.exec('PRAGMA busy_timeout=5000'); raw.exec('BEGIN IMMEDIATE'); raw.exec('COMMIT');"), [], '대기를 먼저 건 원시 연결');
  assert.deepEqual(probs("const r = new DatabaseSync(p, { timeout: 5_000 }); r.exec('BEGIN IMMEDIATE');"), [], '생성자 timeout 양수');
  assert.deepEqual(probs("const raw = openRawDb(p); withWriteTxn(raw, (d) => d.prepare('INSERT INTO t VALUES (1)').run()); raw.prepare('DELETE FROM t').run();"), [], '헬퍼');
  assert.deepEqual(probs("const reader = new DatabaseSync(f); reader.exec('BEGIN'); reader.prepare('SELECT COUNT(*) FROM t').get();"), [], '읽기 스냅숏만 쥐는 연결');
  assert.deepEqual(probs("const c = new DatabaseSync(f, { readOnly: true }); c.prepare('SELECT 1').get();"), [], '읽기만');
  assert.deepEqual(probs("let c = new DatabaseSync(f); c.prepare('SELECT 1').get(); c = await mod.getDb(); c.exec('BEGIN'); c.exec('DELETE FROM t');"), [], '다시 묶은 이름(모듈 연결)은 따라가지 않는다');
  assert.deepEqual(probs("const raw = new DatabaseSync(p); raw.prepare('EXPLAIN QUERY PLAN DELETE FROM t WHERE a < ?').all(1);"), [], 'EXPLAIN 은 쓰기가 아니다');
  assert.deepEqual(probs("// const raw = new DatabaseSync(p); raw.exec('BEGIN IMMEDIATE');\n/* new DatabaseSync(q).exec('CREATE TABLE t (a)') */"), [], '주석은 보지 않는다');
});

/* ── 허용 목록 — 잠금 자체를 시험하는 연결(일부러 기다리지 않게 하거나 잠금을 쥐는 쪽) ─────────────── */
//   이 파일 자체는 훑지 않는다 — ③ 의 판정기 시험 글(나쁜 꼴 견본)과 ① a 의 대기 0 연결(bare — 잠금이 정말 쥐어졌다는 전제 확인)이 일부러 그 꼴이다.
//   사유는 '왜 기다리면 안 되는가'(또는 '왜 그 연결이 잠금을 쥐는 쪽인가')로 적는다 — 시드처럼 그냥 기다려도 되는 연결은 여기 두지 말고 openRawDb 로.
const ALLOW = [
  { file: 'audit2599e.test.js', conn: 'holder', why: '첫 open 잠금 시험 — BEGIN EXCLUSIVE 로 잠금을 쥐는 쪽(모듈이 잠금을 래치하지 않는지 본다)' },
  { file: 'audit2602e.test.js', conn: 'holder', why: 'dirusage 첫 open 잠금 래치 시험 — BEGIN EXCLUSIVE 로 잠금을 쥐는 쪽' },
  { file: 'audit2603c.test.js', conn: 'holder', why: '열 추가 마이그레이션 잠금 시험 — busy_timeout 0 으로 쓰기 잠금을 쥐는 쪽' },
  { file: 'audit2603c.test.js', conn: 'a', why: '열 추가 마이그레이션 잠금 시험 — 짧은 대기(50ms)로 잠금 오류가 삼켜지지 않는지 보는 쪽(대기 길이가 시험 조건)' },
  { file: 'audit2606f.test.js', conn: 'c', why: 'RMA · SAN 점검 이력 DB 첫 open 잠금 시험 — BEGIN EXCLUSIVE 로 잠금을 쥐는 쪽' },
  { file: 'audit2732d_ledgerChunk.test.js', conn: 'probe', why: 'IPAM 쓰기 워커가 조각 수신 중 잠금을 쥐지 않음을 대기 0 으로 확인하는 쪽(기다리면 시험이 무의미)' },
  { file: 'keyvaultConsumers.test.js', conn: 'held', why: '키볼트 저장소가 잠긴 동안의 화면 · 저장 시험 — EXCLUSIVE 로 잠금을 쥐는 쪽' },
  { file: 'keyvaultJudge.test.js', conn: 'holder', why: '키볼트 저장소가 잠긴 동안의 삭제 · 다시 쓰기 시험 — BEGIN IMMEDIATE 로 쓰기 잠금을 쥐는 쪽(다른 프로세스)' },
  { file: 'keyvaultLate.test.js', conn: 'lock', why: '저장소가 잠긴 동안 평문 저장이 기다리지 않는지 보는 시험 — BEGIN IMMEDIATE 로 쓰기 잠금을 쥐는 쪽' },
  { file: 'keyvaultSettle.test.js', conn: 'lock', why: '짧은 잠금을 화면이 거절로 말하지 않는지 보는 시험 — BEGIN IMMEDIATE 로 쓰기 잠금을 쥐는 쪽' },
  { file: 'keyvaultOrphans.test.js', conn: 'x', why: '다른 프로그램이 잠근 동안 남은 줄을 지우지 않고 말하는지 보는 시험 — BEGIN IMMEDIATE 로 쓰기 잠금을 쥐는 쪽' },
  { file: 'periodicBackup3590.test.js', conn: 'holder', why: '두 프로세스가 같은 순간 처음 여는 경합 시험 — BEGIN IMMEDIATE 로 잠금을 쥐는 쪽' },
  { file: 'periodicBackupDemo3850.test.js', conn: 'real', why: '칸 더하기 잠금 시험 — 모듈 함수에 넘겨 BEGIN IMMEDIATE 순서를 만드는 연결(other · r0 · r1 과 짝)' },
  { file: 'periodicBackupDemo3850.test.js', conn: 'other', why: '칸 더하기 잠금 시험 — timeout 0 으로 쓰기가 곧바로 막히는지 보는 쪽(대기 0 이 시험 조건)' },
  { file: 'periodicBackupDemo3850.test.js', conn: 'r0', why: '칸 더하기 경합 모사 — 빠른 확인 뒤 잠금 사이에 다른 연결(r1)이 끼는 순서를 만드는 연결' },
  { file: 'periodicBackupDemo3850.test.js', conn: 'r1', why: '칸 더하기 경합 모사 — r0 의 BEGIN IMMEDIATE 직전에 끼어드는 다른 프로세스 역할' },
  { file: 'rackMaterialMut1127.test.js', conn: 'other', why: '랙 파일 쓰기가 잠금을 기다리지 않는지 보는 시험 — busy_timeout 0 으로 쓰기 잠금을 쥐는 쪽' },
  { file: 'rackR7fix1127.test.js', conn: 'other', why: '종료 훅 쓰기의 잠금 시한 시험 — busy_timeout 0 으로 쓰기 잠금을 쥐는 쪽' },
  { file: 'sqliteOpenWalRace3810.test.js', conn: 'c', why: 'WAL 전환 경합 시험 — 다른 스레드에서 BEGIN IMMEDIATE 로 쓰기 잠금을 쥐는 쪽' },
  { file: 'veeam2761b.test.js', conn: 'locker', why: 'Veeam 스냅숏 DB 잠금 중 open 시험 — BEGIN EXCLUSIVE 로 잠금을 쥐는 쪽' },
  { file: 'veeam2762b.test.js', conn: 'locker', why: 'Veeam 스냅숏 DB 잠금 대기 · 표지 시험 — BEGIN EXCLUSIVE 로 잠금을 쥐는 쪽' },
  { file: 'walAddRetry3820.test.js', conn: 'holder', why: 'WAL 워커 등록 재시도 시험 — locking_mode=EXCLUSIVE 로 파일을 잠근 채 쥐는 쪽' },
  { file: 'walBound3820.test.js', conn: 'x', why: 'WAL 상한 시험 — busy_timeout 0 으로 쓰기 잠금을 쥐어 워커의 다시 시작을 막는 쪽' },
  { file: 'walRelease3820.test.js', conn: 'a', why: '늦춘 BEGIN 의 SQLITE_BUSY(snapshot) 엔진 성질 재현 — 늦춘 BEGIN 자체가 시험 대상' },
  { file: 'walRelease3820.test.js', conn: 'db', why: '되돌린 뒤 워커 스레드가 쓰기 잠금을 쥔 상황 모사 — busy_timeout 0 으로 잠금을 쥐는 쪽(워커 파일 안)' },
];

test('④ 스윕 — 시험의 원시 연결로 쓰면 대기(openRawDb · busy_timeout)가 먼저이고 쓰기 트랜잭션은 BEGIN IMMEDIATE 다 · ⑤ 허용 목록은 살아 있다', () => {
  const files = fs.readdirSync(TEST_DIR).filter((f) => f.endsWith('.test.js') && f !== SELF).sort();
  assert.ok(files.length > 1_000, `시험 파일을 찾았다(${files.length})`);
  const allowKey = new Set(ALLOW.map((a) => `${a.file}\u0000${a.conn}`));
  const bad = []; const hit = new Set(); let scanned = 0;
  for (const f of files) {
    const conns = scanRawWrites(fs.readFileSync(path.join(TEST_DIR, f), 'utf8'));
    scanned += conns.length;
    for (const c of conns) {
      if (!c.problems.length) continue;
      const k = `${f}\u0000${c.name}`;
      if (allowKey.has(k)) { hit.add(k); continue; }
      bad.push(`${f}:${c.line} ${c.name} — ${c.problems.map((p) => (p === 'no-wait' ? `대기 없이 씀(줄 ${c.writes.join(',')}) → openRawDb` : `늦춘 BEGIN(줄 ${c.deferred.join(',')}) → BEGIN IMMEDIATE · withWriteTxn`)).join(' · ')}`);
    }
  }
  assert.ok(scanned > 50, `쓰는 원시 연결을 찾았다(${scanned}) — 판정기가 아무것도 못 보면 스윕이 빈 통과다`);
  assert.deepEqual(bad, [], `시험이 따로 연 SQLite 연결로 기다리지 않고 쓴다(WAL 워커의 쓰기 잠금과 겹치면 곧바로 'database is locked' — test/_rawDb.js 를 쓸 것):\n${bad.join('\n')}`);
  for (const a of ALLOW) {
    assert.ok(a.why && a.why.length >= 10, `${a.file} ${a.conn}: 허용 사유가 없다`);
    assert.ok(fs.existsSync(path.join(TEST_DIR, a.file)), `${a.file}: 없는 파일(허용 목록에서 지울 것)`);
    assert.ok(hit.has(`${a.file}\u0000${a.conn}`), `${a.file} ${a.conn}: 더는 걸리지 않는 허용 항목 — 목록에서 지울 것(죽은 예외)`);
  }
});
