/**
 * 수집 작업자는 디스크에 쓰지 않는다(server/src/collectWorker/CLAUDE.md) — 그 금지의 회귀.
 *
 * 왜: 작업자는 포탈과 **같은 수집 모듈**을 싣는다. 그 모듈들이 평소 하던 쓰기(설정 · 신뢰 저장소 · 감사 로그 · DB)가 작업자 안에서도 일어나면
 *   두 프로세스가 같은 파일을 각자의 메모리 사본으로 덮어쓴다(한쪽의 변경이 사라진다). 방어선은 둘이다:
 *   ① 프로세스 수준 — Node 권한 모델(supervisor.js permissionArgv): fs 쓰기 · 자식 프로세스 실행이 `ERR_ACCESS_DENIED`.
 *   ② 쓰기 진입점 — util/workerMode.js refuseWorkerWrite(원자 쓰기 · 손상본 보존 · 임시 파일 청소 · SQLite 열기 · 감사 로그): `COLLECT_WORKER_READONLY`.
 *      권한 모델이 막지 않는 것(node:sqlite — Node 22 실측)과 권한 모델이 없는 Node 판을 덮는다.
 *
 * 고정하는 것(실제 작업자 프로세스에서):
 *  - 쓰기 경로 13가지가 모두 거절되고 폴더에 아무것도 생기지 않는다 · 읽기는 된다(DB 핸들 생성 자체는 권한 모델 밖이라 아래 스윕이 작업자 모듈의 `new DatabaseSync` 를 막는다).
 *  - 장비 신뢰 저장소는 작업자에서 열리지 않는다(읽기도 — 판정은 포탈에 묻는다: collectWorkerTls 시험).
 *  - 작업자 안의 감사 줄은 포탈이 남긴다(작업자 이름과 함께) — 사라지지 않고, 작업자가 직접 쓰지도 않는다.
 *  - 작업자 표지는 child.js 가 스스로 켠다 — **포탈의 환경에 COLLECT_WORKER=1 이 들어가도 포탈은 쓴다**(안 그러면 전 기능이 멈춘다).
 *  - 소스 스윕: 작업자가 싣는 모듈 전부(시작점에서 import 를 따라간 것)에 진입점을 거치지 않는 쓰기 · `DatabaseSync` · 자식 프로세스가 없다(아는 예외는 사유와 함께).
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { stripComments } from './_stripComments.js';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cwro-'));
process.env.CONFIG_DIR = DIR;
process.env.AUTH_ENABLED = 'false';

const { createSupervisor, permissionArgv, childExecArgv } = await import('../src/collectWorker/supervisor.js');
const wm = await import('../src/util/workerMode.js');
const aw = await import('../src/util/atomicWrite.js');
const { CALM_PING, CALM_BOOT } = await import('./_collectWorkerPing.js');

const keepAlive = setInterval(() => {}, 1_000);
const quiet = { warn() {}, error() {}, log() {} };
const sups = [];
const mkSup = (over = {}) => { const s = createSupervisor({ testTasks: true, log: quiet, backoffMinMs: 50, ...CALM_PING, ...CALM_BOOT, ...over }); sups.push(s); return s; };
after(async () => {
  clearInterval(keepAlive);
  for (const s of sups) { try { await s.shutdown(); } catch { /* */ } }
  try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ }
});
// 기다림의 상한은 실패를 가르는 데만 쓴다(정상이면 곧 풀린다) — 작업자 기동이 들어간 기다림이 많고, 바쁜 러너에서는 기동만 5초를 넘는다(2026-12-19 굶김 실측).
const until = async (fn, ms = 60_000) => { const t0 = Date.now(); for (;;) { const v = fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('시간 안에 조건이 되지 않았습니다'); await new Promise((r) => setTimeout(r, 25)); } };

test('작업자 프로세스 안의 쓰기는 모두 거절된다 — 폴더에 아무것도 생기지 않고 읽기는 된다', async () => {
  const W = path.join(DIR, 'w1'); fs.mkdirSync(W);
  fs.writeFileSync(path.join(W, 'corrupt.dat'), '{oops');
  fs.writeFileSync(path.join(W, `.swept.dat.atmp-1-1-t0-1`), 'stale');   // 다른 프로세스가 남긴 임시 파일 — 작업자는 치우지도 않는다
  const sup = mkSup();
  sup.ensure('w');
  const r = await sup.run('w', 'test.write', { dir: W });
  // ② 쓰기 진입점
  assert.equal(r.atomicSync, 'COLLECT_WORKER_READONLY');
  assert.equal(r.atomicAsync, 'COLLECT_WORKER_READONLY');
  assert.equal(r.preserve, 'null', '손상본을 옮기지 않는다(포탈이 보존한다)');
  assert.equal(r.sweep, '0', '남은 임시 파일을 치우지 않는다');
  assert.equal(r.sqlite, 'COLLECT_WORKER_READONLY+closed', 'DB 를 열지 않는다 — PRAGMA 전에 핸들을 닫고 던진다(권한 모델은 node:sqlite 를 막지 않는다 — Node 22.23.5 실측)');
  assert.equal(r.peerTrust, 'COLLECT_WORKER_READONLY', '장비 신뢰 저장소로 스스로 판정하지 않는다');
  assert.equal(r.peerList, 'COLLECT_WORKER_READONLY', '읽기도 하지 않는다(낡은 사본을 쓰지 않게)');
  // ① 프로세스 수준(이 Node 가 권한 모델을 줄 때)
  const perm = permissionArgv();
  if (perm.length) {
    for (const k of ['rawWrite', 'rawAppend', 'mkdir', 'rename', 'unlink', 'spawn']) assert.equal(r[k], 'ERR_ACCESS_DENIED', `${k} 는 권한 모델이 막는다`);
    assert.deepEqual(r.permission, { fsWrite: false, fsRead: true, child: false });
    for (const a of perm) assert.ok(r.execArgv.includes(a), `작업자가 ${a} 로 떴다`);
  }
  assert.equal(r.read, '{oops', '읽기는 된다');
  const left = fs.readdirSync(W).sort();
  assert.deepEqual(left, ['.swept.dat.atmp-1-1-t0-1', 'corrupt.dat'], `작업자가 남긴 것이 없다(실제: ${left.join(', ')})`);
  assert.equal(fs.readFileSync(path.join(W, 'corrupt.dat'), 'utf8'), '{oops', '손상본은 그 자리에 그대로');
});

test('권한 모델 인자 — 있는 표지만 쓴다(모르는 표지를 주면 작업자가 뜨지 못한다) · 부모의 권한 표지를 겹쳐 주지 않는다', () => {
  assert.deepEqual(permissionArgv(new Set(['--permission', '--allow-fs-read', '--allow-worker'])), ['--permission', '--allow-fs-read=*', '--allow-worker']);
  assert.deepEqual(permissionArgv(new Set(['--experimental-permission', '--allow-fs-read', '--allow-worker'])), ['--experimental-permission', '--allow-fs-read=*', '--allow-worker']);
  assert.deepEqual(permissionArgv(new Set(['--permission'])), [], '읽기 · 스레드 허용 표지가 없으면 켜지 않는다(켜면 코드도 못 읽는다)');
  assert.deepEqual(permissionArgv(new Set()), []);
  assert.deepEqual(permissionArgv(null), []);
  const a = childExecArgv(['--experimental-permission', '--experimental-sqlite', '--allow-fs-write=*', '--allow-child-process'], 300, new Set(['--permission', '--allow-fs-read', '--allow-worker']));
  assert.deepEqual(a, ['--experimental-sqlite', '--permission', '--allow-fs-read=*', '--allow-worker', '--max-old-space-size=300'], '쓰기 · 자식 프로세스 허용은 물려주지 않는다');
  assert.ok(!a.some((x) => /allow-fs-write|allow-child/.test(x)));
});

test('작업자 표지는 child.js 가 켠다 — 포탈 환경의 COLLECT_WORKER=1 로는 포탈이 쓰기를 거절하지 않는다', async () => {
  const before = process.env.COLLECT_WORKER;
  process.env.COLLECT_WORKER = '1';
  try {
    assert.equal(wm.inCollectWorker(), false);
    const f = path.join(DIR, 'portal-writes.json');
    aw.atomicWriteFileSync(f, '{"a":1}');
    assert.equal(fs.readFileSync(f, 'utf8'), '{"a":1}');
    assert.equal(wm.workerNote('audit', []), false, '포탈은 알림을 보내지 않는다');
    await assert.rejects(wm.workerAsk('tls-judge', {}), { code: 'WORKER_ASK_FAILED' }, '포탈에서 물으면 거절(닫힘)');
  } finally { if (before === undefined) delete process.env.COLLECT_WORKER; else process.env.COLLECT_WORKER = before; }
  // 표지가 켜지면(작업자) 같은 함수가 거절한다 — 그리고 임시 파일 · 폴더도 만들지 않는다.
  wm._setCollectWorkerForTest(true);
  try {
    const sub = path.join(DIR, 'never', 'x.json');
    assert.throws(() => aw.atomicWriteFileSync(sub, '{}'), { code: 'COLLECT_WORKER_READONLY' });
    await assert.rejects(aw.atomicWriteFileAsync(sub, '{}'), { code: 'COLLECT_WORKER_READONLY' });
    assert.equal(fs.existsSync(path.join(DIR, 'never')), false, '폴더도 만들지 않는다');
    assert.throws(() => wm.refuseWorkerWrite('/etc/portal/secret-name.json'), (e) => e.code === 'COLLECT_WORKER_READONLY' && e.message.includes('secret-name.json') && !e.message.includes('/etc/portal'), '오류에 경로를 싣지 않는다(파일 이름만)');
  } finally { wm._setCollectWorkerForTest(false); }
  assert.doesNotThrow(() => wm.refuseWorkerWrite('x'));
});

test('작업자 안의 감사 줄은 포탈이 남긴다(작업자 이름과 함께) — 작업자는 감사 파일에 직접 쓰지 않는다', async () => {
  const sup = createSupervisor({ testTasks: true, log: quiet, ...CALM_PING, ...CALM_BOOT });   // 실제 등록부(notes.js)로 처리한다
  sups.push(sup);
  sup.ensure('aud');
  const tag = `작업자감사-${process.pid}`;
  await sup.run('aud', 'test.audit', { action: tag });
  const file = path.join(DIR, 'audit.ndjson');
  const lines = await until(() => { try { const xs = fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.includes(tag)); return xs.length >= 3 ? xs : null; } catch { return null; } });
  const rows = lines.map((l) => JSON.parse(l));
  assert.deepEqual(rows.map((x) => x.action), [`수집 작업자: ${tag}`, `수집 작업자: ${tag}-2`, `수집 작업자: ${tag}-3`], '온 순서대로 · 동작 이름에도 표지(작업자가 고른 이름이 포탈이 남긴 동작의 줄로 읽히지 않게)');
  for (const x of rows) assert.ok(x.detail.startsWith('[수집 작업자 aud] '), `누가 남겼는지 밝힌다 — 세부의 앞에(길이 상한에서 잘리지 않는 자리): ${x.detail}`);
  for (const x of rows) assert.equal(x.user, 'system', '작업자 안의 줄은 늘 system — 작업자가 사람 이름을 정하지 못한다');
  const st = sup.get('aud');
  assert.equal(st.notes, 2, 'logAudit 1건 + logAuditMany 1건');
  assert.equal(st.talkDropped, 0);
});

test('물음 · 알림 — 모르는 kind 의 물음은 거절로 답한다(작업자는 닫힌 쪽) · 상한을 넘으면 버리고 센다 · 알림 처리 오류가 다음 알림을 막지 않는다', async () => {
  const { answerWorkerAsk, handleWorkerNote, workerNoteKinds } = await import('../src/collectWorker/notes.js');
  assert.throws(() => answerWorkerAsk('eval', { code: '1' }), { code: 'UNKNOWN_WORKER_ASK' });
  assert.throws(() => answerWorkerAsk('constructor', {}), { code: 'UNKNOWN_WORKER_ASK' }, '객체의 기본 속성 이름을 kind 로 받지 않는다');
  assert.equal(handleWorkerNote('nope', {}), false);
  assert.equal(handleWorkerNote('toString', {}), false);
  assert.ok(workerNoteKinds().unknown >= 2);
  for (const bad of [null, 'x', {}, { subsystem: 'vcenter' }, { subsystem: 'VCENTER', mode: 'verify', host: 'h', port: 443, facts: {} }, { subsystem: 'vcenter', mode: 'insecure', host: 'h', port: 443, facts: {} },
    { subsystem: 'vcenter', mode: 'verify', host: '', port: 443, facts: {} }, { subsystem: 'vcenter', mode: 'verify', host: 'h', port: 70000, facts: {} }, { subsystem: 'vcenter', mode: 'verify', host: 'h', port: 443 }]) {
    assert.throws(() => answerWorkerAsk('tls-judge', bad), { code: 'BAD_WORKER_ASK' }, `모양이 틀린 물음은 거절: ${JSON.stringify(bad)}`);
  }
  // 상한 — 감독이 센다
  const seen = [];
  const sup = mkSup({ talkMax: 3, talkWindowMs: 60_000, onNote: async (kind, payload) => { seen.push(payload?.[0]?.action); if (seen.length === 1) throw new Error('첫 알림 처리 실패'); } });
  sup.ensure('cap');
  await sup.run('cap', 'test.audit', { action: 'a' });   // 알림 2건
  await sup.run('cap', 'test.audit', { action: 'b' });   // 알림 2건 — 넷째부터 버린다
  await until(() => sup.get('cap').notes === 4);
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(seen, ['a', 'a-2', 'b'], '첫 알림의 처리 오류 뒤에도 다음 알림을 처리한다 · 상한(3) 뒤는 버린다');
  assert.equal(sup.get('cap').talkDropped, 1);
});

/* ── 소스 스윕 ───────────────────────────────────────────────────────────────── */

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
/** 작업자가 싣는 모듈 전부 — 시작점(child.js)과 일 모듈(tasks/*.js)에서 정적 · 동적 import 를 따라간다(시험 전용 일은 뺀다). */
function workerGraph() {
  const roots = [path.join(SRC, 'collectWorker', 'child.js'), ...fs.readdirSync(path.join(SRC, 'collectWorker', 'tasks')).filter((n) => n.endsWith('.js')).map((n) => path.join(SRC, 'collectWorker', 'tasks', n))];
  const skip = path.join(SRC, 'collectWorker', 'testTasks.js');
  const re = /(?:import\s+(?:[^'"()]*?\sfrom\s+)?|export\s+[^'"]*?\sfrom\s+|import\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g;
  const seen = new Map();
  const q = [...roots];
  while (q.length) {
    const f = q.pop();
    if (seen.has(f) || f === skip) continue;
    const text = stripComments(fs.readFileSync(f, 'utf8'));
    seen.set(f, text);
    for (const m of text.matchAll(re)) q.push(path.resolve(path.dirname(f), m[1]));
  }
  return new Map([...seen].map(([f, t]) => [path.relative(SRC, f).split(path.sep).join('/'), t]));
}

test('소스 스윕 — 작업자가 싣는 모듈에 진입점을 거치지 않는 쓰기 · DatabaseSync · 자식 프로세스가 없다(아는 예외만)', () => {
  const g = workerGraph();
  assert.ok(g.size >= 40 && g.has('vcenter/soapClient.js') && g.has('security/tlsTrust.js') && g.has('util/atomicWrite.js'), `그래프가 수집 모듈까지 닿는다(${g.size}개)`);
  assert.ok(!g.has('collectWorker/testTasks.js'));
  // 디스크를 바꾸는 fs 호출 · DB 핸들 · 프로세스 실행. 진입점(atomicWrite · sqliteOpen)은 스스로 거절하므로 그 파일은 따로 본다.
  const RAW = /\bfs\.(?:promises\.)?(writeFileSync|writeFile|appendFileSync|appendFile|mkdirSync|mkdir|renameSync|rename|unlinkSync|unlink|rmSync|rm|rmdirSync|copyFileSync|copyFile|chmodSync|chmod|chownSync|truncateSync|utimesSync|symlinkSync|linkSync|createWriteStream|mkdtempSync)\s*\(|\bnew\s+DatabaseSync\b|from\s+['"]node:child_process['"]|\bfs\.openSync\([^)]*,\s*['"][wa]/g;
  /** 아는 예외 — 파일 → { 호출 이름: 사유 }. 여기 없는 것이 나오면 실패한다(새 쓰기는 진입점을 거치게 하거나, 작업자가 부르지 않는 까닭을 적는다). */
  const KNOWN = {
    'util/atomicWrite.js': '쓰기 진입점 — atomicWriteFileSync · atomicWriteFileAsync · fileWriteProblem · preserveCorrupt · sweepStaleAsyncTmp 가 첫 문장에서 거절한다(아래에서 따로 확인)',
    'audit.js': { mkdirSync: 'appendLines — 첫 문장 refuseWorkerWrite 뒤', appendFileSync: 'appendLines — 첫 문장 refuseWorkerWrite 뒤', chmodSync: 'ensurePerms — appendLines 안에서만(거절 뒤)', unlinkSync: 'pruneAuditArchive — 첫 문장이 작업자면 0 을 돌려준다(v3.102 D12 보관 정리)' },
    'metrics/settings.js': { mkdirSync: 'saveMetricsSettings(저장) — 작업자는 읽기(loadMetricsSettings)만 부른다 · 권한 모델이 막는다' },
    'util/authGuard.js': { rmSync: '_resetForTest — 시험 전용' },
  };
  const found = [];
  for (const [file, text] of g) {
    if (file === 'util/atomicWrite.js') continue;
    for (const m of text.matchAll(RAW)) {
      const name = m[1] || (m[0].includes('DatabaseSync') ? 'DatabaseSync' : m[0].includes('child_process') ? 'child_process' : 'openSync(w)');
      if (KNOWN[file] && typeof KNOWN[file] === 'object' && KNOWN[file][name]) continue;
      found.push(`${file}: ${name}`);
    }
  }
  assert.deepEqual(found, [], `작업자가 싣는 모듈의 새 쓰기 경로 — 진입점(util/atomicWrite.js)을 거치게 하거나 KNOWN 에 사유와 함께 적을 것:\n  ${found.join('\n  ')}`);
  // 예외로 적은 것이 실제로 남아 있는가(낡은 예외가 다른 쓰기를 가리지 않게)
  for (const [file, v] of Object.entries(KNOWN)) {
    assert.ok(g.has(file), `KNOWN 의 ${file} 이 그래프에 있다`);
    if (typeof v === 'object') for (const name of Object.keys(v)) assert.ok(new RegExp(`\\bfs\\.${name}\\s*\\(`).test(g.get(file)), `${file} 의 ${name} 이 아직 있다(없어졌으면 예외를 지울 것)`);
  }
  // 진입점이 스스로 거절한다 — 함수마다 첫 실행 문장이 거절이다.
  const awText = g.get('util/atomicWrite.js');
  for (const [fn, guard] of [['export function atomicWriteFileSync(', 'refuseWorkerWrite(file)'], ['export async function atomicWriteFileAsync(', 'refuseWorkerWrite(file)'],
    ['export function fileWriteProblem(', "if (inCollectWorker()) return 'worker-read-only'"], ['export function sweepStaleAsyncTmp(', 'if (inCollectWorker()) return 0'], ['export function preserveCorrupt(', 'if (inCollectWorker()) return null']]) {
    const i = awText.indexOf(fn);
    assert.ok(i >= 0, `${fn} 가 있다`);
    const body = awText.slice(awText.indexOf('{\n', awText.indexOf(')', i + fn.length - 1)) + 1, i + 900).trim();
    assert.ok(body.startsWith(guard), `${fn.replace('export ', '')} 의 첫 문장이 작업자 거절이다(실제: ${body.slice(0, 60)})`);
  }
  // atomicWrite 의 쓰기는 그 다섯 함수 안에만 있다(새 내보내기 함수가 거절 없이 쓰지 않게)
  const exported = [...awText.matchAll(/^export (?:async )?function (\w+)\(/gm)].map((m) => m[1]);
  const writers = exported.filter((n) => { const i = awText.indexOf(`function ${n}(`); const j = awText.indexOf('\nexport ', i + 1); return /\bfs\.(?:promises\.)?(write|append|mkdir|rename|unlink|rm|open|chmod)/.test(awText.slice(i, j < 0 ? undefined : j)); });
  assert.deepEqual(writers.sort(), ['atomicWriteFileAsync', 'atomicWriteFileSync', 'fileWriteProblem', 'preserveCorrupt', 'sweepStaleAsyncTmp']);
  // SQLite 진입점 · 감사 로그 · 장비 신뢰 저장소
  const sq = stripComments(fs.readFileSync(path.join(SRC, 'util', 'sqliteOpen.js'), 'utf8'));
  assert.match(sq, /export function openSqlite\(db, opts = \{\}\) \{\s*if \(inCollectWorker\(\)\) \{\s*try \{ db\.close\(\); \}/, 'openSqlite 의 첫 문장 — 작업자면 닫고 던진다(PRAGMA 전)');
  assert.match(g.get('audit.js'), /function appendLines\(objs\) \{\s*(?:\/\/[^\n]*\n\s*)?refuseWorkerWrite\(FILE\);/);   // v3.111: 줄 객체를 받아 이음(prev)을 붙인다 — 첫 문장은 여전히 거절
  assert.match(g.get('security/peerTrust.js'), /function load\(\) \{\s*if \(inCollectWorker\(\)\) throw /, '작업자는 장비 신뢰 저장소를 열지 않는다');
  // 작업자 표지를 켜는 곳은 child.js 하나다
  const callers = [];
  const walk = (d) => { for (const n of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, n.name); if (n.isDirectory()) walk(p); else if (n.name.endsWith('.js') && /\benterCollectWorker\s*\(/.test(stripComments(fs.readFileSync(p, 'utf8')))) callers.push(path.relative(SRC, p).split(path.sep).join('/')); } };
  walk(SRC);
  assert.deepEqual(callers.sort(), ['collectWorker/child.js', 'util/workerMode.js'], 'enterCollectWorker 는 작업자 시작점만 부른다(정의 + child.js)');
  assert.match(g.get('collectWorker/child.js'), /^enterCollectWorker\(\);/m);
});
