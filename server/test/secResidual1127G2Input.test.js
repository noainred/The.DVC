/**
 * secResidual1127G2Input.test.js — 보안 잔여 11-27 G2 후속 반증 S-3(2026-12-06 — 실제 HTTP 라우트 재현): 낮은 신뢰 주체가 **진짜 비밀 칸**에 봉인 모양 글자를 써서
 *   평문 설치 전체의 비밀 저장을 멈췄다.
 *
 * 결함: 엣지 자기등록 POST /api/central/register-collector(공유 CENTRAL_TOKEN 이면 아무 엣지나)의 collectorToken 이 collectors.json token 에, 범위 admin 의
 *   PUT /api/admin/security/guest-scans guestPass 가 guest-scans.json 에 그대로 들어갔다. 평문 정책은 봉인하지 않으므로 'enc$1$aes-256-gcm$15$x' 가 디스크에 남고,
 *   다음 읽기에서 openSecretsDeep → masterKey → 흔적(진짜 비밀 칸의 봉인 값)으로 키를 쓸 수 없다고 판정(_keyMissing) — 모드와 무관하게 모든 비밀 등록부 저장이 거절되고
 *   다른 엣지 자기등록도 500 이었다(관리자 화면으로 되돌릴 수 없음 · 탈출은 SECRETS_KEY_LOST=true 재시작뿐인데 문구가 '키를 정말 잃었으면' 이라 평문 설치에 맞지 않았다).
 * 수정: 신뢰 경계 입력의 봉인 모양 값을 400 으로 거절 — 판정 코어 secretVault.sealedInputPath(비밀 칸 이름 · isSealed) 하나와 전역 미들웨어(security/sealedInput.js).
 *   전역 JSON 파서(+ BIG_JSON) 바로 뒤 · 모든 /api 라우터 앞. 원문 사전 거름(body-parser verify — 'enc$1$' 글자나 \u 탈출이 없으면 순회하지 않는다) ·
 *   제외는 둘(로그인 — 저장하지 않음 · vCenter 등록부 JSON 가져오기 — 같은 포탈의 암호화 사본을 다시 넣는 정당한 경로) · 수집기 라우터(전역 파서 앞)는 /idrac-scan 에 직접.
 *   이미 손상된 설치: 키 없음 문구가 그 파일 이름과 위조 값 안내를 싣는다(복구 = SECRETS_KEY_LOST=true 재시작 · 정책 파일이 없으면 저장 방식을 한 번 저장).
 *   I1 판정 코어 · I2 사전 거름 · 미들웨어(제외 목록 고정) · I3 실제 포탈(평문 공격 · 암호화 정당 경로) · I4 배선 정적 대조 · I5 손상 설치 복구.
 *
 * `G2_SRC`(저장소 루트)로 다른 트리(수정 전 판본 · 변이 사본)를 가리킬 수 있다.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { stripComments } from './_stripComments.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = process.env.G2_SRC ? path.resolve(process.env.G2_SRC) : path.resolve(HERE, '..', '..');
const SERVER = path.join(REPO, 'server');
const SRC = path.join(SERVER, 'src');
const TMP = [];
const tmpDir = (base = os.tmpdir()) => { const d = fs.mkdtempSync(path.join(base, 'g2in-')); TMP.push(d); return d; };
const procs = new Set();
after(async () => {
  for (const p of [...procs]) await new Promise((r) => { if (p.exitCode != null || p.signalCode) return r(); p.once('exit', r); p.kill('SIGKILL'); });
  for (const d of TMP) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* */ } }
});

const FAKE = 'enc$1$aes-256-gcm$15$x';   // 반증 S-3 재현 값 그대로(봉인 모양 · 복호 불가)
const KEY_A = 'G2in-key-alpha-' + 'a'.repeat(24);
const vaultInProc = () => import(pathToFileURL(path.join(SRC, 'security', 'secretVault.js')).href);
const guardInProc = () => import(pathToFileURL(path.join(SRC, 'security', 'sealedInput.js')).href);

/* ── 자식 프로세스(설정 · 정책 · 키가 프로세스에 굳으므로 '재시작' 은 새 프로세스다) ── */
const PRELUDE = `
import fs from 'node:fs'; import path from 'node:path'; import { pathToFileURL } from 'node:url';
const SRC = process.env.G2_SRC_DIR; const DIR = process.env.CONFIG_DIR;
const logs = []; for (const k of ['log', 'warn', 'error', 'info']) console[k] = (...a) => { logs.push(a.map(String).join(' ')); };
const c = { fs, path, DIR, logs, imp: (rel) => import(pathToFileURL(path.join(SRC, rel)).href), raw: (n) => { try { return fs.readFileSync(path.join(DIR, n), 'utf8'); } catch { return null; } } };
`;
const CHILD_ENV_DROP = ['CENTRAL_URL', 'CENTRAL_TOKEN', 'AUTH_SECRET', 'SECRETS_KEY', 'SECRETS_KEY_LOST', 'DEFAULT_ADMIN_PASSWORD', 'LOGIN_POLICY_USERS', 'SETTINGS_OWNERS', 'OTP_ROLE_ENFORCE', 'NODE_TEST_CONTEXT', 'HAPROXY_DATAPLANE_PASS', 'PROXY_SSH_PASS', 'COLLECTOR_TOKEN', 'EDGE_TOKEN'];
function childEnv(dir, extraEnv = {}) {
  const env = { ...process.env, CONFIG_DIR: dir, DATA_DIR: dir, AUTH_ENABLED: 'true', DATA_SOURCE: 'live', G2_SRC_DIR: SRC, ...extraEnv };
  for (const k of CHILD_ENV_DROP) if (!(k in extraEnv)) delete env[k];
  return env;
}
function child(scenario, dir, extraEnv = {}) {
  const code = `${PRELUDE}\nconst __r = await (${scenario.toString()})(c);\nprocess.stdout.write('\\n@@' + JSON.stringify(__r) + '\\n');\nprocess.exit(0);\n`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { env: childEnv(dir, extraEnv), encoding: 'utf8', timeout: 120_000 });
  const line = String(r.stdout || '').split('\n').filter((l) => l.startsWith('@@')).pop();
  assert.ok(line, `자식 프로세스 결과 없음(status ${r.status}) — ${String(r.stderr || '').slice(-1500)}`);
  return JSON.parse(line.slice(2));
}
const put = (dir, n, v) => { const s = typeof v === 'string' ? v : JSON.stringify(v, null, 2); fs.writeFileSync(path.join(dir, n), s); return s; };
const raw = (dir, n) => { try { return fs.readFileSync(path.join(dir, n), 'utf8'); } catch { return null; } };

/* ══ I1 판정 코어 ══════════════════════════════════════════════════════════════════════════════════════════════ */

test('I1 판정 코어 sealedInputPath — 비밀 칸 이름(SECRET_FIELDS · 파일 한정 칸 전부 · 본문 별칭 rmaPassword · iloPassword)의 봉인 모양 값(앞 공백 무시 · 배열이면 글자로 바꿨을 때)만 · 그 경로를 돌려준다 · 표시 칸 · 배열 원소 · 평문은 null · 깊은 중첩에도 스택을 쓰지 않는다', async () => {
  const V = await vaultInProc();
  assert.equal(typeof V.sealedInputPath, 'function', '판정 코어 sealedInputPath(body) 가 있다');
  assert.equal(typeof V.inputSecretKeys, 'function', '입력 비밀 칸 목록 inputSecretKeys() 가 있다');
  const keys = V.inputSecretKeys();
  for (const k of V.SECRET_FIELDS) assert.ok(keys.has(k), `SECRET_FIELDS ${k}`);
  for (const [f, s] of Object.entries(V.FILE_EXTRA_SECRET_FIELDS)) for (const k of s) assert.ok(keys.has(k), `${f} 의 파일 한정 칸 ${k}(어느 라우트가 어느 파일에 쓸지 입력에서는 모른다 — 전부)`);
  assert.ok(keys.has('rmaPassword'), '본문 별칭 rmaPassword(RMA 배포 — rma-agents.json password 로 저장)');
  assert.ok(keys.has('iloPassword'), '본문 별칭 iloPassword(iDRAC 스캔 대역 PUT — idrac-scan-ranges.json ilo.password 로 저장 · 반증 2회차 R-1)');
  keys.add('zz-not-a-key');
  assert.equal(V.inputSecretKeys().has('zz-not-a-key'), false, '복사본을 돌려준다(바꿔도 판정에 영향 없음)');
  // 걸리지 않는 것
  for (const b of [null, undefined, 42, 'enc$1$x', FAKE, [], {}, [FAKE], { name: FAKE, note: FAKE, label: FAKE, host: FAKE, username: FAKE, passwordHash: FAKE },
    { list: [FAKE, { name: FAKE }] }, { password: '' }, { password: 'plain-pw' }, { password: 'x' + FAKE }, { password: ['', FAKE] }, { password: { name: FAKE } }, { password: 12 }, { token: null }]) {
    assert.equal(V.sealedInputPath(b), null, `걸리지 않는다: ${JSON.stringify(b)}`);
  }
  // 걸리는 것 — 경로
  const nestArr = (v, n) => { let x = v; for (let i = 0; i < n; i++) x = [x]; return x; };
  const hits = [
    [{ collectorToken: FAKE }, 'collectorToken'],
    [{ password: nestArr(FAKE, 65) }, 'password'],                                         // 반증 3회차 T-1(재현 — 64겹 상한 · gpu-physical String(password) 로 저장 → 설치 잠금)
    [{ password: nestArr(' ' + FAKE, 5000) }, 'password'],                                 // 깊이 상한 없음(String() 과 같은 판정)
    [{ name: 'edge', collectorToken: 'enc$1$x' }, 'collectorToken'],                       // 접두만(isSealed — 저장 · 복호 경로가 봉인으로 보는 모양)
    [{ hostA: { host: 'h', password: FAKE } }, 'hostA.password'],
    [{ items: [{ name: 'a' }, { token: FAKE }] }, 'items[1].token'],
    [{ a: [[{ guestPass: FAKE }]] }, 'a[0][0].guestPass'],
    [{ password: `  \t${FAKE}` }, 'password'],                                             // 앞 공백(trim 하는 라우트)
    [{ password: [FAKE] }, 'password'],                                                    // String([...]) 로 바뀌는 라우트
    [{ password: [[FAKE, 'y']] }, 'password'],
    [{ ilo: { username: 'u', password: FAKE } }, 'ilo.password'],
    [{ rmaPassword: FAKE }, 'rmaPassword'],
    [{ iloUsername: 'u', iloPassword: FAKE }, 'iloPassword'],                               // 반증 2회차 R-1(재현 — 저장 뒤 재시작하면 설치 전체 비밀 저장이 멈췄다)
    [[{ password: FAKE }], '[0].password'],                                                // 맨 배열 본문(assignments/import — 반증 2회차 R-2 MI1)
    [[{ name: 'a' }, [{ token: FAKE }]], '[1][0].token'],
    [{ guestPass: ['  ' + FAKE] }, 'guestPass'],                                           // 배열 머리의 앞 공백(String 강제 + trim — 반증 2회차 R-2 MI17)
    [{ password: [[' \t' + FAKE]] }, 'password'],
  ];
  hits.forEach(([b, want], i) => assert.equal(V.sealedInputPath(b), want, `걸리는 것 ${i}번(${want})`));   // 메시지에 본문을 직렬화하지 않는다 — 5000겹 배열은 JSON.stringify 가 스택을 넘친다
  assert.equal(V.sealedInputPath(JSON.parse(`{"__proto__":{"password":"${FAKE}"}}`)), '__proto__.password', 'JSON 의 __proto__ 는 자기 칸 — 따라간다');
  for (const k of keys) if (k !== 'zz-not-a-key') assert.equal(V.sealedInputPath({ wrap: { [k]: FAKE } }), `wrap.${k}`, `칸 ${k}`);
  // 깊은 중첩(재귀면 스택 넘침) · 큰 배열 — 경로는 끝을 남기고 자른다
  const N = 20000;
  const deep = JSON.parse(`${'{"a":'.repeat(N)}{"password":"${FAKE}"}${'}'.repeat(N)}`);
  const p = V.sealedInputPath(deep);
  assert.ok(typeof p === 'string' && p.endsWith('a.password') && p.length <= 256, `깊은 중첩: ${String(p).slice(0, 80)}… (${String(p).length}자)`);
  const wide = { rows: Array.from({ length: 200_000 }, (_, i) => ({ id: i, name: `n${i}` })) };
  const t0 = process.hrtime.bigint();
  assert.equal(V.sealedInputPath(wide), null);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(ms < 1500, `20만 행 순회 ${ms.toFixed(0)}ms(사전 거름을 통과한 본문만 순회한다)`);
  // 반증 3회차 T-2: '방문 상한을 두지 않는다' 를 고정 — 상한(원소 수 · 방문 수)을 넘은 뒤의 봉인 값도 찾는다(넘으면 통과 = 우회 — 맨 배열 assignments/import 의 65번째 원소가 설치를 잠갔다)
  wide.rows.push({ id: 'last', password: FAKE });
  assert.equal(V.sealedInputPath(wide), 'rows[200000].password', '20만 행 끝의 봉인 값');
  assert.equal(V.sealedInputPath([...Array.from({ length: 64 }, (_, i) => ({ name: `a${i}` })), { password: FAKE }]), '[64].password', '맨 배열 65번째 원소');
  // 자기 자신을 품은 배열(JSON 에서는 생기지 않는다) — String() 처럼 '' 로 보고 멈춘다(무한 반복 없음)
  const cyc = []; cyc.push(cyc);
  assert.equal(V.sealedInputPath({ password: cyc }), null);
  // 순환 객체도 멈춘다(경로 위 집합) — 같은 객체를 두 갈래에서 가리키는 것(순환 아님)은 둘 다 본다
  const loop = { name: 'x' }; loop.self = loop; loop.list = [loop];
  assert.equal(V.sealedInputPath(loop), null);
  loop.inner = { password: FAKE };
  assert.equal(V.sealedInputPath(loop), 'inner.password');
  const shared = { password: FAKE };
  assert.equal(V.sealedInputPath({ a: { name: 'n' }, b: [{ ok: 1 }, { ref: shared }], c: shared }), 'b[1].ref.password');
});

test('I1b 순회 메모리(반증 2회차 R-3 — 실측) — 지금 경로 위의 틀만 든다: 넓은 본문(4MB · 빈 객체 약 140만 개)을 순회하는 동안 힙이 본문 크기에 비례해 늘지 않는다(예전 판 약 +150MB · 원소마다 틀 객체 · 첨자 글자)', () => {
  const script = `
    import { pathToFileURL } from 'node:url'; import path from 'node:path';
    const V = await import(pathToFileURL(path.join(process.env.G2_SRC_DIR, 'security', 'secretVault.js')).href);
    const n = Math.floor((4 * 1024 * 1024 - 40) / 3);
    const obj = JSON.parse('{"a":"\\\\u0041","x":[' + '{},'.repeat(n - 1) + '{}]}');
    globalThis.gc(); const h0 = process.memoryUsage().heapUsed;
    const t = Date.now(); const r = V.sealedInputPath(obj); const ms = Date.now() - t;
    const h1 = process.memoryUsage().heapUsed;
    console.log('@@' + JSON.stringify({ n, ms, growMB: (h1 - h0) / 1048576, r }));`;
  // 반증 3회차 T-7(실측): young 세대 크기(--max-semi-space-size=64 면 올바른 구현도 +55MB)에 따라 흔들린다 — 자식의 세대 크기를 고정한다(NODE_OPTIONS 는 비운다)
  const r = spawnSync(process.execPath, ['--expose-gc', '--max-semi-space-size=16', '--input-type=module', '-e', script], { encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '', G2_SRC_DIR: SRC }, timeout: 120_000 });
  const line = String(r.stdout).split('\n').find((l) => l.startsWith('@@'));
  assert.ok(line, r.stdout + r.stderr);
  const o = JSON.parse(line.slice(2));
  assert.equal(o.r, null);
  assert.ok(o.n > 1_000_000, `넓은 본문: ${o.n}`);
  assert.ok(o.growMB < 48, `순회 중 힙 증가 ${o.growMB.toFixed(1)}MB(48MB 미만이어야 — 예전 판은 원소 수에 비례해 약 +150MB)`);
});

test('I1c 반증 4회차(U-1 · U-6) — 파서 출력 호출자는 acyclic(경로 위 집합 없음) · 두 판 모두 같은 판정 · 방문 상한 없음을 본문 상한 크기로 고정(60만 겹 배열 머리 · 30만 행 뒤) · 순환은 시한 안에 멈춘다', async () => {
  const V = await vaultInProc();
  // U-1: 유일한 호출자(security/sealedInput.js — req.body = 파서 출력)는 순환을 만들 수 없다 → acyclic 로 부른다(3회차 집합이 미인증 깊은 본문 순회를 약 2배로 늘렸다)
  const mw = stripComments(fs.readFileSync(path.join(SRC, 'security', 'sealedInput.js'), 'utf8'));
  assert.match(mw, /sealedInputPath\(b, \{ acyclic: true \}\)/, '미들웨어는 acyclic 로 부른다');
  assert.deepEqual([(mw.match(/sealedInputPath\(/g) || []).length, (mw.match(/sealedInputPath\(.{1,60}, \{ acyclic: true \}\)/g) || []).length], [2, 2], '부르는 곳은 둘(본문 · 가져오기 본문 안의 JSON) — 둘 다 파서 출력이다');
  const both = (b) => { const a = V.sealedInputPath(b); const c = V.sealedInputPath(b, { acyclic: true }); assert.equal(c, a, '두 판의 판정이 같다'); return a; };
  // U-6 MA(변이 생존 — 시험이 5000겹까지만): 배열 머리를 상한 없이 따라간다 — 1MB 미인증 본문으로 약 52만 겹이 가능하다
  let d = FAKE; for (let i = 0; i < 600_000; i++) d = [d];
  assert.equal(both({ password: d }), 'password', '60만 겹 배열의 머리');
  assert.equal(both({ password: [d, 'x'] }), 'password');
  // U-6 MB(변이 생존 — 시험이 20만 행까지만): 객체 방문 상한 없음 — 30만 행 뒤의 봉인 값
  const rows = Array.from({ length: 300_000 }, (_, i) => ({ id: i }));
  rows.push({ id: 'last', nested: { password: FAKE } });
  assert.equal(both({ rows }), 'rows[300000].nested.password', '30만 행 뒤');
  // 깊은 객체 사슬(30만 겹) 끝의 봉인 값 — 경로는 끝을 남기고 자른다
  let o = { password: FAKE }; for (let i = 0; i < 300_000; i++) o = { a: o };
  const p = both(o);
  assert.ok(typeof p === 'string' && p.endsWith('a.password') && p.length <= 256, `깊은 객체: ${String(p).slice(-40)}`);
  // 순환(기본 판 — 다른 호출자)은 시한 안에 멈춘다: 자식 프로세스에서 돌려 무한 반복이면 시한 초과로 바로 실패한다(반증 3회차 변이 T1 은 시험 전체 시한으로만 잡혔다)
  const script = `
    import { pathToFileURL } from 'node:url'; import path from 'node:path';
    const V = await import(pathToFileURL(path.join(process.env.G2_SRC_DIR, 'security', 'secretVault.js')).href);
    const F = ${JSON.stringify(FAKE)};
    const out = [];
    const c1 = []; c1.push(c1); out.push(V.sealedInputPath({ password: c1 }));
    const c2 = [[]]; c2[0].push(c2); out.push(V.sealedInputPath({ token: c2 }));
    const c3 = [[[]]]; c3[0][0].push(c3[0]); out.push(V.sealedInputPath({ password: c3 }));
    let long = []; const head = long; for (let i = 0; i < 1000; i++) { const n = []; long.push(n); long = n; } long.push(head); out.push(V.sealedInputPath({ password: head }));
    const loop = { name: 'x' }; loop.self = loop; loop.list = [loop]; out.push(V.sealedInputPath(loop));
    loop.inner = { password: F }; out.push(V.sealedInputPath(loop));
    console.log('@@' + JSON.stringify(out));`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '', G2_SRC_DIR: SRC }, timeout: 20_000 });
  assert.equal(r.signal, null, `순환에서 멈추지 않았다(시한 초과 — ${r.signal})`);
  const line = String(r.stdout).split('\n').find((l) => l.startsWith('@@'));
  assert.ok(line, r.stdout + r.stderr);
  assert.deepEqual(JSON.parse(line.slice(2)), [null, null, null, null, null, 'inner.password'], '순환 배열은 String() 처럼 \'\' · 순환 객체는 멈추고 그 밖의 칸은 본다');
});

test('I1d 반증 5회차 V-5 — acyclic 는 실제로 경로 위 집합을 두지 않는다(옵션을 무시하고 늘 집합을 쓰면 U-1 비용 회귀 — 변이 MJ_ignoreAcyclic 생존 자리) · 기본 판은 집합을 쓴다', async () => {
  const V = await vaultInProc();
  const body = { rows: Array.from({ length: 50 }, (_, i) => ({ id: i, sub: [{ a: i }] })), meta: { x: { y: [1, 2] } } };
  V.sealedInputPath(body); V.sealedInputPath(body, { acyclic: true });   // 이름 집합 등 첫 호출 준비를 미리
  const orig = Set.prototype.add; let n = 0;
  Set.prototype.add = function add(...a) { n++; return orig.apply(this, a); };
  let fast; let slow; let nFast; let nSlow;
  try {
    n = 0; fast = V.sealedInputPath(body, { acyclic: true }); nFast = n;
    n = 0; slow = V.sealedInputPath(body); nSlow = n;
  } finally { Set.prototype.add = orig; }
  assert.equal(fast, null); assert.equal(slow, null);
  assert.equal(nFast, 0, 'acyclic 판은 집합에 넣지 않는다');
  assert.ok(nSlow >= 100, `기본 판은 방문한 객체를 경로 집합에 넣는다(${nSlow})`);
});

/* ══ I6 본문 별칭 전수(반증 2회차 R-1) ══════════════════════════════════════════════════════════════════════════════ */

// 본문에서 읽는 비밀류 칸 이름 중 입력 거름 목록(inputSecretKeys)에 없어도 되는 것 — 검토한 사유와 함께. 새 이름은 별칭(INPUT_ALIAS_FIELDS)에 더하거나 여기 사유를 적는다.
const BODY_SECRET_NAMES_REVIEWED = Object.freeze({
  vcpass: '원격 Bareos FD 의 플러그인 INI 로만 간다(포탈 비밀 파일에 저장하지 않음 — bareos/autoSetup.js fdIniText)',
  accountPassword: '원격 Director 의 콘솔 설정 파일로만 간다(bareos/manage/apply.js — 포탈에 저장하지 않음)',
  oncePassword: '이번 한 번 접속에만 쓴다(sshaccess/service.js readInstalledKeys — 저장하지 않음)',
  clearPassword: '불리언 표지(저장된 비밀번호 지우기)',
  ackPassword: '불리언 표지(앞뒤 공백 · 제조사 기본값 조합을 보고도 그대로 저장하겠다고 확인함 — keyvault/ops.js passwordInput)',
  registerPassword: '불리언 표지(RMA 배포 — 비밀번호 등록 여부)',
  hasPassword: '불리언 표지(비밀 유무)',
  nopasswd: '불리언 표지(sudo NOPASSWD)',
  autoCollectorToken: '불리언 표지(수집 토큰 자동 발급)',
  autoCentralToken: '불리언 표지(중앙 토큰 자동 기입)',
  generateToken: '불리언 표지(일괄 추가 — 토큰 생성 여부)',
  // 반증 3회차 T-6 — 스윕을 넓히며(구조 분해 · 대괄호 접근 · Pw/Cred/Community 꼬리) 새로 잡힌 이름
  cred: '계정 저장소 항목 id 참조(bmstor · 온보딩 가져오기 — KS.accountById) · 또는 대상별 계정 객체(focusmon 감사 엣지 push — 안의 칸 이름은 순회가 본다)',
  creds: '엣지 에이전트가 실행 직전 만든 작업 객체(rma/agent.js — 요청 본문 아님 · 파일에 쓰지 않음)',
  revealCreds: '불리언 표지(SSH 테스트 로그에 가린 자격 표시)',
  opW: '랙 장비 운용 전력(W) 숫자(rack/db.js — 비밀 아님 · 꼬리 pW 가 걸린 것)',
});

test('I6 본문 별칭 전수 — server/src 가 요청 본문(req.body · body · b · input · patch · payload)에서 읽는 비밀류 칸 이름은 모두 입력 거름 목록에 있거나 검토 목록(사유)에 있다 · 검토 목록은 실제로 쓰이는 이름만', async () => {
  const V = await vaultInProc();
  const keys = V.inputSecretKeys();
  // 반증 3회차 T-6: 점 접근만 보던 규칙에 대괄호 접근(body['x']) · 구조 분해(const { x, y: z } = req.body) · 꼬리 pw · pwd · cred · credential · community 를 더했다.
  //   다른 변수 이름으로 옮겨 담은 뒤 읽는 꼴(v.winPassword)은 여전히 못 본다 — 그 몫은 판정 코어가 저장 칸 이름 전부를 보는 것과 시험 I3 의 실제 라우트가 진다.
  const OBJ = '(?:req\\.body|body|b|input|patch|payload)';
  const RE = new RegExp(`\\b${OBJ}\\??\\.([A-Za-z_][A-Za-z0-9_]*)\\b(?!\\s*\\()`, 'g');
  const RE_BR = new RegExp(`\\b${OBJ}\\??\\.?\\[\\s*['"]([A-Za-z_][A-Za-z0-9_]*)['"]\\s*\\]`, 'g');
  const RE_DS = new RegExp(`(?:const|let|var)\\s*\\{([^{}]{1,2000})\\}\\s*=\\s*\\(?\\s*${OBJ}\\b`, 'g');
  const NAME = /^(?:[a-z][A-Za-z0-9]*)?(?:password|passwd|pass|pw|pwd|token|secret|passphrase|privatekey|apikey|accesskey|secretkey|cred|creds|credential|credentials|community)$/i;
  const namesIn = (code) => [...[...code.matchAll(RE)].map((m) => m[1]), ...[...code.matchAll(RE_BR)].map((m) => m[1]),
    ...[...code.matchAll(RE_DS)].flatMap((m) => m[1].split(',').map((x) => x.trim().split(/[:=\s]/)[0].replace(/^\.\.\./, '')).filter((k) => /^[A-Za-z_]\w*$/.test(k)))];
  const seen = new Map();
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p); continue; }
      if (!e.name.endsWith('.js')) continue;
      const code = stripComments(fs.readFileSync(p, 'utf8'));
      for (const nm of namesIn(code)) if (NAME.test(nm)) { if (!seen.has(nm)) seen.set(nm, new Set()); seen.get(nm).add(path.relative(SRC, p).split(path.sep).join('/')); }
    }
  };
  walk(SRC);
  assert.ok(seen.has('password') && seen.has('iloPassword') && seen.has('rmaPassword') && seen.has('collectorToken'), `스윕이 실제로 이름을 모은다: ${[...seen.keys()].join(' ')}`);
  const missing = [...seen].filter(([n]) => !keys.has(n) && !Object.hasOwn(BODY_SECRET_NAMES_REVIEWED, n)).map(([n, f]) => `${n}(${[...f].join(', ')})`);
  assert.deepEqual(missing, [], '본문 비밀류 칸이 입력 거름 목록에도 검토 목록에도 없다 — 저장 칸으로 가면 secretVault.js INPUT_ALIAS_FIELDS 에, 아니면 이 시험의 검토 목록에 사유와 함께');
  const stale = Object.keys(BODY_SECRET_NAMES_REVIEWED).filter((n) => !seen.has(n) || keys.has(n));
  assert.deepEqual(stale, [], '검토 목록에 더는 쓰이지 않거나(지울 것) 이미 거름 목록에 있는 이름');
  // 스윕 규칙 자체 — 반증 2회차가 찾은 꼴을 잡는다
  const probe = (src) => namesIn(stripComments(src)).filter((n) => NAME.test(n));
  assert.deepEqual(probe("const ip = (body.iloPassword != null) ? String(body.iloPassword) : cur;"), ['iloPassword', 'iloPassword']);
  assert.deepEqual(probe("if (req.body?.fooToken) x(); b.secretKey; payload.apiKey;"), ['fooToken', 'secretKey', 'apiKey']);
  assert.deepEqual(probe("body.generateToken(); b.name; body.tokenCount;"), [], '함수 호출 · 비밀이 아닌 이름은 잡지 않는다');
  // 반증 3회차 T-6: 대괄호 · 구조 분해 · 넓힌 꼬리
  assert.deepEqual(probe("const { name, winPassword, sshPw: pw2, ...rest } = req.body;"), ['winPassword', 'sshPw']);
  assert.deepEqual(probe("let {adminPwd} = (body); x = body['apiCred']; y = req.body?.['snmpCommunity'];"), ['apiCred', 'snmpCommunity', 'adminPwd']);
});

/* ══ I2 사전 거름 · 미들웨어 ═══════════════════════════════════════════════════════════════════════════════════ */

const runMw = (mw, req) => {
  let st = null; let body = null; let nexted = false;
  const res = { status(c) { st = c; return this; }, json(b) { body = b; return this; }, end() { return this; } };
  mw({ method: 'POST', ip: '10.9.9.9', ...req }, res, () => { nexted = true; });
  return { st, body, nexted };
};

test('I2 사전 거름(body-parser verify) · 미들웨어 — 원문에 enc$1$ 글자나 \\u 탈출이 있거나 utf-8 이 아니면 순회 · 아니면 건너뜀(같은 값을 \\u 로 쓴 64 가지 모두 잡는다) · 400 SEALED_INPUT(값은 싣지 않음) · 제외 목록은 둘로 고정', async () => {
  const G = await guardInProc();
  const V = await vaultInProc();
  assert.equal(typeof G.sealScanVerify, 'function'); assert.equal(typeof G.sealedInputGuard, 'function');
  const scan = (text, enc = 'utf-8') => { const r = {}; G.sealScanVerify(r, null, Buffer.isBuffer(text) ? text : Buffer.from(text), enc); return r._vpSealScan; };
  assert.equal(scan(`{"collectorToken":"${FAKE}"}`), 'suspect');
  assert.equal(scan('{"name":"edge","collectorToken":"normal-123"}'), 'clean');
  assert.equal(scan('{"name":"edge"}', 'UTF-8'), 'clean');
  assert.equal(scan('{"name":"edge"}', 'utf-16'), 'suspect', 'utf-8 이 아니면 원문 바이트로 판단할 수 없다');
  assert.equal(scan('{"name":"edge"}', null), 'suspect', '문자 집합을 모르면 순회');
  // 반증 2회차 R-6(MI3): utf-16 만이 아니라 utf-8 이 아닌 문자 집합 전부 — utf-7 은 '+ACQ-' 로 '$' 를 감춘다 · latin1 · utf-32(파서가 415 로 먼저 끝내도 판정은 순회 쪽)
  for (const enc of ['utf-7', 'utf-32', 'utf-32le', 'latin1', 'iso-8859-1', 'us-ascii', '']) assert.equal(scan('{"name":"edge"}', enc), 'suspect', `문자 집합 ${JSON.stringify(enc)}`);
  // 건전성: 'enc$1$' 여섯 글자를 \uXXXX 로 쓰는 모든 조합(2^6) — 원문 거름이 놓치면 순회 없이 통과한다
  const P = 'enc$1$';
  for (let m = 0; m < 64; m++) {
    const esc = [...P].map((ch, i) => ((m >> i) & 1 ? `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}` : ch)).join('');
    const text = `{"name":"e","token":"${esc}aes-256-gcm$15$x"}`;
    assert.equal(JSON.parse(text).token.startsWith(P), true);
    assert.equal(scan(text), 'suspect', `조합 ${m}: ${esc}`);
    assert.equal(V.sealedInputPath(JSON.parse(text)), 'token');
  }
  // 칸 이름을 \u 로 쓴 경우도 순회(파싱 뒤 키로 본다)
  assert.equal(scan(`{"p\\u0061ssword":"${FAKE}"}`), 'suspect');

  const mw = G.sealedInputGuard();
  const hit = runMw(mw, { path: '/api/central/register-collector', body: { name: 'edge-evil', collectorToken: FAKE } });
  assert.equal(hit.st, 400); assert.equal(hit.nexted, false);
  assert.equal(hit.body?.code, 'SEALED_INPUT'); assert.equal(hit.body?.field, 'collectorToken'); assert.equal(hit.body?.ok, false);
  assert.match(String(hit.body?.reason), /봉인/, '사유');
  assert.equal(JSON.stringify(hit.body).includes(FAKE), false, '응답에 값을 싣지 않는다');
  assert.equal(runMw(mw, { path: '/api/central/register-collector', body: { collectorToken: FAKE }, _vpSealScan: 'clean' }).nexted, true, '원문 거름이 깨끗하다고 본 본문은 순회하지 않는다');
  assert.equal(runMw(mw, { path: '/api/central/register-collector', body: { collectorToken: FAKE }, _vpSealScan: 'suspect' }).st, 400);
  // 반증 2회차 R-2(MI1): 맨 배열 본문도 순회한다(POST /api/admin/assignments/import 는 배열을 받는다)
  const arr = runMw(mw, { path: '/api/admin/assignments/import', body: [{ name: 'a' }, { password: FAKE }] });
  assert.equal(arr.st, 400, '맨 배열 본문'); assert.equal(arr.body?.field, '[1].password');
  assert.equal(runMw(mw, { path: '/api/x', body: undefined }).nexted, true);
  assert.equal(runMw(mw, { path: '/api/x', body: { name: 'a', password: 'pw' } }).nexted, true);
  // 제외 — 로그인(저장하지 않는다 · 그런 비밀번호의 기존 계정을 잠그지 않게) · vCenter 등록부 JSON 가져오기(같은 포탈 암호화 사본의 정당한 재입력 · 전 법인 admin)
  assert.deepEqual([...G.SEALED_INPUT_SKIP].sort(), ['/api/admin/vcenters/import', '/api/auth/login'], '제외 목록(넓히면 이 시험과 문서를 함께)');
  for (const pth of ['/api/auth/login', '/API/Auth/Login', '/api/auth/login/', '/api/auth/login//', '/api/admin/vcenters/import', '/api/admin/VCenters/Import/']) {
    assert.equal(runMw(mw, { path: pth, body: { password: FAKE, vcenters: [{ password: FAKE }] } }).nexted, true, `제외: ${pth}`);
  }
  for (const pth of ['/api/auth/login/x', '/api/auth/loginx', '/api/admin/vcenters/import-file', '/api/admin/idrac/import', '/api/admin/assignments/import', '/api/auth/password', '/api/central/agent-config', '/api/admin/vcenters']) {
    assert.equal(runMw(mw, { path: pth, body: { password: FAKE } }).st, 400, `제외 아님: ${pth}`);
  }
  assert.equal(runMw(mw, { path: `/api/auth/login${'/'.repeat(100_000)}x`, body: { password: FAKE } }).st, 400, '긴 경로');
  // 가져오기 본문은 글자 한 칸이다 — 그 안의 봉인 모양 비밀번호는 칸 이름으로 보는 판정에 걸리지 않았다(재현: iDRAC CSV 한 줄 → 재시작 뒤 평문 포탈의 비밀 저장이 모두 거절). 붙여넣은 글(text)은 가져오기 경로에서만 본다(위키 같은 본문과 이름이 같다)
  for (const [pth, k] of [['/api/admin/idrac/import', 'csv'], ['/api/tools/pdu/csv/import', 'csv'], ['/api/admin/horizon/servers/import/test', 'text'], ['/API/Tools/Storage/Devices/Import/', 'text']]) { const r = runMw(mw, { path: pth, body: { [k]: `id,host,password\na,10.0.0.1,${FAKE}` } }); assert.deepEqual([r.st, r.body?.code, r.body?.field], [400, 'SEALED_INPUT', k], pth); assert.equal(JSON.stringify(r.body).includes(FAKE), false); }
  for (const b of [{ path: '/api/wiki/posts', body: { text: `봉인 값은 ${FAKE} 꼴이다` } }, { path: '/api/admin/idrac/import', body: { csv: 'id,host,password\na,10.0.0.1,pw' } }, { path: '/api/tools/relaytopo/import', body: { text: '{"main":{"ssh":{"password":"pw"}},"note":"enc 1"}' } }, { path: '/api/tools/relaytopo/import', body: { text: '{ 깨진 글' } }, { path: '/api/admin/idrac/import', body: { csv: { toString: 1 } } }]) assert.equal(runMw(mw, b).nexted, true, JSON.stringify(b).slice(0, 80));
  // 라우트가 읽는 그대로 본다(재현 — 다섯 모양이 지나가 등록부에 남았다): 따옴표로 쪼갠 칸 · 제어 문자로 쪼갠 칸(글 형식 해석이 지운다) · 배열로 감싼 글 · JSON 탈출(앞 공백이 길어도). 원문에는 봉인 글자가 없어 사전 거름이 clean 이다
  const SPLIT = 'id,host,password\na,10.0.0.1,"enc"$1$aes-256-gcm$15$x'; const ESC = `{"main":{"ssh":{"password":"${FAKE.replace('e', '\\u0065')}"}}}`; assert.equal(ESC.includes('enc$1$'), false, '전제');
  for (const [pth, k, v] of [['/api/admin/idrac/import', 'csv', SPLIT], ['/api/admin/horizon/servers/import', 'text', [`id=h host=10.0.0.1 password=${FAKE}`]], ['/api/tools/storage/devices/import', 'csv', [[SPLIT]]], ['/api/tools/relaytopo/import', 'text', ESC], ['/api/tools/relaytopo/import', 'text', `\uFEFF ${ESC}`], ['/api/tools/relaytopo/import', 'text', `${' '.repeat(65)}\n\uFEFF${ESC}`], ['/api/tools/sanswitch/import', 'text', `name=h host=10.0.0.1 password=en\u0001c$1$aes-256-gcm$15$x`], ['/api/tools/storage/devices/import', 'csv', `id,password\na,enc\u007f$1$aes-256-gcm$15$x`], ['/api/svcmon/targets/import', 'content', SPLIT]]) {
    const r = runMw(mw, { path: pth, body: { [k]: v }, _vpSealScan: 'clean' }); assert.deepEqual([r.st, r.body?.code, r.body?.field], [400, 'SEALED_INPUT', k], `${pth} ${JSON.stringify(v).slice(0, 60)}`);
  }
  // 엣지 대량 배포(붙여넣은 글을 줄마다 풀어 저장하는데 경로에 import 가 없다)와 공통값(글처럼 해석된다 — 따옴표로 쪼갠 값 · 배열) — 재현: 둘 다 저장됐다. 정상 값 · 저장하지 않는 글(로그 붙여넣기 · 봉인 사본 점검)은 지나간다
  const Q = `"${FAKE.slice(0, 3)}"${FAKE.slice(3)}`;
  for (const [pth, body, field] of [['/api/admin/agent-deploy/bulk/preview', { text: `host,password\n10.0.0.1,${FAKE}` }, 'text'], ['/api/admin/agent-deploy/bulk/run', { text: `10.0.0.1 root ${Q}` }, 'text'], ['/api/admin/agent-deploy/bulk/run/', { text: '10.0.0.1', defaults: { password: Q } }, 'defaults.password'], ['/api/admin/horizon/servers/import', { text: 'id=h host=10.0.0.1', defaults: { username: 'u', password: `"${FAKE}"` } }, 'defaults.password'], ['/api/tools/storage/devices/import', { text: 'id=h', defaults: { password: [[FAKE]] } }, 'defaults.password']]) {
    const r = runMw(mw, { path: pth, body, _vpSealScan: 'clean' }); assert.deepEqual([r.st, r.body?.code, r.body?.field], [400, 'SEALED_INPUT', field], `${pth} ${JSON.stringify(body).slice(0, 70)}`);
  }
  for (const [pth, body] of [['/api/admin/agent-deploy/bulk/run', { text: '10.0.0.1 root pw', defaults: { password: 'pw', port: 22, x: null } }], ['/api/admin/horizon/servers/import', { text: 'id=h', defaults: 'x' }], ['/api/admin/log-analysis/paste', { text: `로그 ${FAKE}` }], ['/api/admin/pwrotate/ledger/offsite-test', { text: `{"v":"${FAKE}"}` }], ['/api/admin/agent-deploy/bulkhead', { text: FAKE }]]) assert.equal(runMw(mw, { path: pth, body, _vpSealScan: 'clean' }).st, null, `${pth} ${JSON.stringify(body).slice(0, 70)}`);
  // 핸들러 첫 줄에서 부르는 판(제외 목록 없음 — 수집기 /idrac-scan): 거절했으면 true + 400 · 아니면 false + 응답 없음
  assert.equal(typeof G.rejectSealedInput, 'function');
  const inH = (req) => { let st = 0; let body; const res = { status(c) { st = c; return this; }, json(b) { body = b; return this; } }; const r = G.rejectSealedInput({ method: 'POST', ip: '127.0.0.1', get: () => '', ...req }, res); return { r, st, body }; };
  const h1 = inH({ path: '/idrac-scan', body: { ips: '10.0.0.1', username: 'root', password: FAKE } });
  assert.deepEqual([h1.r, h1.st, h1.body?.code, h1.body?.field], [true, 400, 'SEALED_INPUT', 'password']);
  const h2 = inH({ path: '/api/auth/login', body: { password: FAKE } });
  assert.deepEqual([h2.r, h2.st], [true, 400], '핸들러 판은 제외 목록을 보지 않는다');
  const h3 = inH({ path: '/idrac-scan', body: { ips: '10.0.0.1', username: 'root', password: 'pw' } });
  assert.deepEqual([h3.r, h3.st], [false, 0]);
  assert.deepEqual([inH({ path: '/idrac-scan', body: { password: FAKE }, _vpSealScan: 'clean' }).r], [false]);
});

/* ══ I3 실제 포탈 ═══════════════════════════════════════════════════════════════════════════════════════════════ */

const freePort = () => new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const waitFor = async (pred, ms = 60_000) => { const until = Date.now() + ms; while (!(await pred()) && Date.now() < until) await new Promise((r) => setTimeout(r, 50)); return pred(); };
const CT = 'g2in-shared-central-token-' + 'c'.repeat(20);
const COLLECTOR_TOK = 'g2in-collector-token-' + 'k'.repeat(20);

async function bootPortal(cfg, extraEnv = {}) {
  const port = await freePort();
  const env = { ...process.env, CONFIG_DIR: cfg, DATA_DIR: cfg, DATA_SOURCE: 'live', AUTH_ENABLED: 'false', PORT: String(port), HOST: '127.0.0.1',
    CENTRAL_TOKEN: CT, COLLECTOR_TOKEN: COLLECTOR_TOK, CENTRAL_VERIFY_SELF_REGISTER: 'false', IDRAC_ENABLED: 'false', STALL_WATCH: '0', NODE_ENV: 'test', SSH_HOSTKEY_POLICY: 'observe', SVCMON_WORKERS: '0', ...extraEnv };
  for (const k of ['SECRETS_KEY', 'SECRETS_KEY_LOST', 'CENTRAL_URL', 'HZSESS_DB_PATH', 'NODE_TEST_CONTEXT']) if (!(k in extraEnv)) delete env[k];
  const p = spawn(process.execPath, ['src/index.js'], { cwd: SERVER, env, stdio: ['ignore', 'pipe', 'pipe'] });
  procs.add(p);
  const log = [];
  p.stdout.on('data', (d) => log.push(String(d))); p.stderr.on('data', (d) => log.push(String(d)));
  const base = `http://127.0.0.1:${port}`;
  const up = await waitFor(async () => { try { return (await fetch(`${base}/api/health`)).ok; } catch { return false; } });
  assert.ok(up, `포탈이 뜨지 않았다:\n${log.join('').slice(-2500)}`);
  const send = async (method, pth, body, { headers = {}, rawBody = null } = {}) => {
    const r = await fetch(`${base}${pth}`, { method, headers: { 'content-type': 'application/json', 'X-Central-Token': CT, ...headers }, body: rawBody ?? JSON.stringify(body) });
    const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* */ }
    return { status: r.status, json, text: text.slice(0, 400) };
  };
  const stop = () => new Promise((r) => { if (p.exitCode != null || p.signalCode) return r(); p.once('exit', r); p.kill('SIGTERM'); });
  return { send, stop, log };
}

test('I3 실제 포탈(평문 · 정책 파일 · 키 없음) — 엣지 자기등록 collectorToken · \\u 탈출 · utf-16 · BIG_JSON push 의 깊은 칸 · 범위 admin guestPass 의 봉인 모양 값은 400 · 디스크에 남지 않고 다른 엣지 등록 · 비밀 저장은 계속된다 · 수집기 /idrac-scan 도 400 · 엣지 설정 사본(봉인된 파일 글자) · 로그인은 막지 않는다', { timeout: 120_000 }, async () => {
  const cfg = tmpDir();
  const P = await bootPortal(cfg);
  try {
    const reg = (name, tok, extra = {}) => P.send('POST', '/api/central/register-collector', { name, urlHint: `https://10.20.30.${40 + name.length}:8443`, collectorToken: tok, ...extra });
    const r1 = await reg('edge-evil', FAKE);
    assert.equal(r1.status, 400, `엣지 자기등록 봉인 모양 토큰: ${r1.text}`);
    assert.equal(r1.json?.code, 'SEALED_INPUT'); assert.equal(r1.json?.field, 'collectorToken');
    const esc = '{"name":"edge-esc","urlHint":"https://10.20.30.77:8443","collectorToken":"\\u0065nc$1$aes-256-gcm$15$x"}';
    const r2 = await P.send('POST', '/api/central/register-collector', null, { rawBody: esc });
    assert.equal(r2.status, 400, `\\u 탈출: ${r2.text}`); assert.equal(r2.json?.code, 'SEALED_INPUT');
    const u16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(JSON.stringify({ name: 'edge-u16', urlHint: 'https://10.20.30.78:8443', collectorToken: FAKE }), 'utf16le')]);
    const r3 = await P.send('POST', '/api/central/register-collector', null, { rawBody: u16, headers: { 'content-type': 'application/json; charset=utf-16' } });
    assert.equal(r3.status, 400, `utf-16 본문: ${r3.text}`); assert.equal(r3.json?.code, 'SEALED_INPUT');
    const r4 = await P.send('POST', '/api/central/inventory', { agent: 'edge-a', vcenterId: 'vc-x', vms: [{ id: 'vm-1', guest: { username: 'u', password: FAKE } }] });
    assert.equal(r4.status, 400, `BIG_JSON 경로(엣지 push)의 깊은 칸: ${r4.text}`);
    assert.equal(r4.json?.field, 'vms[0].guest.password');
    const r5 = await P.send('PUT', '/api/admin/security/guest-scans', { name: 'scan', vcenterId: 'vc-scoped', guestUser: 'u', guestPass: FAKE });
    assert.equal(r5.status, 400, `범위 admin 경로 guestPass: ${r5.text}`); assert.equal(r5.json?.code, 'SEALED_INPUT'); assert.equal(r5.json?.field, 'guestPass');
    // 반증 2회차 R-1 · R-2 · R-6 — 실제 라우트(수정 전: 앞의 둘은 200 + 파일에 봉인 모양 값 · 재시작 뒤 설치 전체 비밀 저장 정지)
    const r6 = await P.send('PUT', '/api/admin/idrac/scan-ranges', { ranges: [{ name: 'r1', cidr: '10.9.8.0/30' }], iloUsername: 'admin', iloPassword: FAKE });
    assert.equal(r6.status, 400, `iDRAC 스캔 대역 iloPassword 별칭: ${r6.text}`); assert.equal(r6.json?.field, 'iloPassword');
    const r7 = await P.send('POST', '/api/admin/assignments/import', [{ vcenterId: 'vc-a', agent: 'edge-a', password: FAKE }]);
    assert.equal(r7.status, 400, `맨 배열 본문: ${r7.text}`); assert.equal(r7.json?.field, '[0].password');
    const r8 = await P.send('PUT', '/api/admin/security/guest-scans', { name: 'scan2', vcenterId: 'vc-scoped', guestUser: 'u', guestPass: ['  ' + FAKE] });
    assert.equal(r8.status, 400, `배열 머리의 앞 공백: ${r8.text}`); assert.equal(r8.json?.field, 'guestPass');
    const u7 = Buffer.from('{"name":"edge-u7","urlHint":"https://10.20.30.79:8443","collectorToken":"enc+ACQ-1+ACQ-aes-256-gcm+ACQ-15+ACQ-x"}', 'latin1');
    const r9 = await P.send('POST', '/api/central/register-collector', null, { rawBody: u7, headers: { 'content-type': 'application/json; charset=utf-7' } });
    assert.equal(r9.status, 400, `utf-7 본문('+ACQ-' = '$'): ${r9.text}`); assert.equal(r9.json?.code, 'SEALED_INPUT');
    // 수집기 라우터(전역 파서 앞 · 자기 파서) — 엣지가 중앙에서 받은 iDRAC · iLO 계정을 현지 등록부(idrac.json)에 쓰는 /idrac-scan
    for (const b of [{ ips: '127.0.0.1', username: 'root', password: FAKE }, { ips: '127.0.0.1', ilo: { username: 'a', password: FAKE } }]) {
      const ri = await P.send('POST', '/api/collector/idrac-scan', b, { headers: { 'X-Collector-Token': COLLECTOR_TOK } });
      assert.equal(ri.status, 400, `수집기 /idrac-scan: ${ri.text}`); assert.equal(ri.json?.code, 'SEALED_INPUT');
    }
    assert.equal(String(raw(cfg, 'idrac.json') || '').includes('enc$1$'), false, 'idrac.json 에 봉인 모양 값이 없다');
    for (const f of ['collectors.json', 'guest-scans.json', 'idrac.json', 'idrac-scan-ranges.json', 'agent-assignments.json']) assert.equal(String(raw(cfg, f) || '').includes('enc$1$'), false, `${f} 에 봉인 모양 값이 없다`);
    // 공격 뒤에도 다른 엣지 자기등록 · 비밀 저장이 된다(수정 전: 500 '자격증명 암호화 키를 쓸 수 없습니다')
    const ok1 = await reg('edge-good', 'normal-token-1234567890');
    assert.equal(ok1.status, 200, `정상 엣지 등록: ${ok1.text}`);
    const ok2 = await reg('edge-good2', 'normal-token-0987654321');
    assert.equal(ok2.status, 200, `두 번째 정상 등록(다시 읽은 뒤 저장): ${ok2.text}`);
    assert.match(String(raw(cfg, 'collectors.json')), /normal-token-0987654321/);
    // 엣지 설정 사본(파일 글자 안의 봉인 값 — 봉인 칸 이름의 키가 아니다)은 그대로 받는다
    const files = { 'vcenters.json': JSON.stringify({ vcenters: [{ id: 'vc1', host: 'h', password: FAKE }] }), 'collectors.json': JSON.stringify({ collectors: [{ id: 'c', token: FAKE }] }) };
    const ac = await P.send('POST', '/api/central/agent-config', { agent: 'edge-good', files });
    assert.equal(ac.status, 200, `엣지 설정 사본: ${ac.text}`);
    assert.notEqual(ac.json?.code, 'SEALED_INPUT');
    // 로그인은 제외(저장하지 않는다)
    const li = await P.send('POST', '/api/auth/login', { username: 'nobody-x', password: FAKE });
    assert.notEqual(li.json?.code, 'SEALED_INPUT', `로그인: ${li.text}`);
    assert.ok(P.log.join('').includes('봉인 모양'), '거절을 콘솔에 남긴다(값 없이)');
    assert.equal(P.log.join('').includes(FAKE), false, '콘솔에 값을 싣지 않는다');
  } finally { await P.stop(); }
});

test('I3b 실제 포탈(암호화 정책 · 같은 키) — vCenter 등록부 JSON 가져오기는 같은 포탈이 봉인한 값을 그대로 받는다(제외 — 정당한 경로) · 같은 값을 다른 라우트로 보내면 400', { timeout: 120_000 }, async () => {
  const sealed = child(async (c) => {
    const V = await c.imp('security/secretVault.js');
    return V.sealSecret('vc-real-password', { mode: 'encrypted', level: 1 });
  }, tmpDir(), { SECRETS_KEY: KEY_A });
  assert.ok(sealed.startsWith('enc$1$'), sealed);
  const cfg = tmpDir();
  put(cfg, 'secrets-policy.json', { mode: 'encrypted', level: 1 });
  const P = await bootPortal(cfg, { SECRETS_KEY: KEY_A });
  try {
    const imp = await P.send('POST', '/api/admin/vcenters/import', { vcenters: [{ id: 'vc-imp', name: 'vc-imp', host: 'https://vc-imp.example.local', username: 'administrator@vsphere.local', password: sealed }], mode: 'merge' });
    assert.notEqual(imp.json?.code, 'SEALED_INPUT', `가져오기는 제외: ${imp.text}`);
    assert.equal(imp.status, 200, imp.text);
    const file = JSON.parse(raw(cfg, 'vcenters.json'));
    const pw = file.vcenters.find((v) => v.id === 'vc-imp')?.password;
    assert.equal(pw, sealed, '같은 포탈의 봉인 값을 다시 봉인하지 않고 그대로 저장');
    const opened = child(async (c) => { const V = await c.imp('security/secretVault.js'); return V.openSecret(process.env.G2_V); }, tmpDir(), { SECRETS_KEY: KEY_A, G2_V: pw });
    assert.equal(opened, 'vc-real-password', '그 값은 이 포탈의 키로 열린다');
    const other = await P.send('POST', '/api/admin/idrac/import', { servers: [{ host: '10.1.1.1', username: 'root', password: sealed }] });
    assert.equal(other.status, 400, `다른 가져오기(제외 아님): ${other.text}`);
    assert.equal(other.json?.field, 'servers[0].password');
  } finally { await P.stop(); }
});

/* ══ I4 배선 정적 대조 ═════════════════════════════════════════════════════════════════════════════════════════ */

test('I4 배선 — index.js 의 JSON 파서(전역 · BIG_JSON)는 모두 verify 사전 거름 · 미들웨어는 전역 파서 바로 뒤 · 모든 /api 라우터 앞 · 수집기 /idrac-scan 은 자기 파서(verify) + 핸들러 첫 문장에서 거절 · 전역 파서 뒤에 도는 라우터 자체 JSON 파서 없음', () => {
  const idx = stripComments(fs.readFileSync(path.join(SRC, 'index.js'), 'utf8'));
  const parsers = [...idx.matchAll(/express\.json\(\s*\{([^}]*)\}/g)];
  assert.ok(parsers.length >= 2, `index.js 의 express.json ${parsers.length}개`);
  for (const m of parsers) assert.match(m[1], /\bverify\s*:\s*sealScanVerify\b/, `express.json({${m[1].trim()}}) 에 verify: sealScanVerify`);
  const globalAt = idx.search(/app\.use\(\s*express\.json\(\s*\{\s*limit:\s*'1mb'/);
  const guardAt = idx.search(/app\.use\(\s*sealedInputGuard\(/);
  assert.ok(globalAt > 0 && guardAt > globalAt, '미들웨어는 전역 JSON 파서 뒤');
  const between = idx.slice(globalAt, guardAt);
  assert.equal((between.match(/app\.use\(/g) || []).length, 1, '전역 파서와 미들웨어 사이에 다른 마운트가 없다');
  const firstApiRouter = idx.slice(guardAt).search(/app\.use\(\s*'\/api/);
  assert.ok(firstApiRouter > 0, '미들웨어 뒤에 /api 라우터');
  // 전역 파서 앞에 마운트되는 라우터(자기 파서) — 수집기 · 물리서버 이벤트. 그 밖의 라우터가 자기 JSON 파서를 가지면(전역 파서가 못 읽은 본문을 뒤에서 읽어) 미들웨어를 비켜 간다.
  const own = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p); } else if (e.name.endsWith('.js')) { const s = stripComments(fs.readFileSync(p, 'utf8')); if (/express\.(json|urlencoded)\(|bodyParser\.(json|urlencoded)\(/.test(s)) own.push(path.relative(SRC, p).split(path.sep).join('/')); } } };
  walk(path.join(SRC, 'routes'));
  assert.deepEqual(own.sort(), ['routes/bmEvents.js', 'routes/collector.js'], `자기 JSON 파서를 가진 라우터: ${own}`);
  const col = stripComments(fs.readFileSync(path.join(SRC, 'routes', 'collector.js'), 'utf8'));
  const at = col.indexOf("collectorRouter.post('/idrac-scan'");
  assert.ok(at > 0, '/idrac-scan 선언');
  const decl = col.slice(at, col.indexOf('\n', at));
  assert.match(decl, /express\.json\(\s*\{[^}]*verify\s*:\s*sealScanVerify[^}]*\}\s*\)\s*,\s*async \(req, res\) => \{/, `/idrac-scan: ${decl.slice(0, 200)}`);
  // 핸들러의 첫 문장이 거절 판정이다(본문을 읽기 전) — 게이트 목록(API 문서 생성기가 읽는다)에는 넣지 않는다
  const body = col.slice(at + decl.length).replace(/^\s+/, '');
  assert.match(body, /^if \(rejectSealedInput\(req, res\)\) return;/, `/idrac-scan 핸들러 첫 문장: ${body.slice(0, 120)}`);
  assert.match(col, /import \{[^}]*\brejectSealedInput\b[^}]*\} from '\.\.\/security\/sealedInput\.js'/);
});

/* ══ I5 이미 손상된 설치의 복구 ═════════════════════════════════════════════════════════════════════════════════ */

const COLS = () => ({ collectors: [
  { id: 'edge-good', name: 'edge-good', url: 'https://10.0.0.5:8443', token: 'plain-token-1234567890' },
  { id: 'edge-evil', name: 'edge-evil', url: 'https://10.0.0.6:8443', token: FAKE },
] });
const loadStep = async (c) => {
  const V = await c.imp('security/secretVault.js'); const R = await c.imp('collector/registry.js');
  R.loadCollectors();
  const out = { keyMissing: V.secretsKeyMissing() };
  V._resetSecretsPolicyCache();
  const pol = V.loadSecretsPolicy(); out.mode = pol.mode; out.evidenceFile = pol.evidenceFile || null;
  if (process.env.G2_SAVE_PLAIN === '1') { try { V.saveSecretsPolicy({ mode: 'plain' }); out.policySaved = true; } catch (e) { out.policySaved = e.code || e.message; } }
  if (process.env.G2_DELETE === '1') { try { out.del = R.removeCollector('edge-evil').ok; } catch (e) { out.del = e.code || e.message; } }
  try { V.sealSecretsDeep({ password: 'x' }); out.seal = 'ok'; } catch (e) { out.seal = e.code; }
  out.logs = c.logs.filter((l) => l.includes('[secrets]')).join('\n').slice(0, 3000);
  return out;
};

test('I5 손상 설치 복구(정책 파일 없는 평문 설치 — 기본) — 키 없음 문구가 그 파일 이름과 위조 값 안내를 싣는다 · SECRETS_KEY_LOST=true 재시작 + 저장 방식 한 번 저장으로 풀리고 위조 항목을 지울 수 있다 · env 를 지운 재시작 뒤 정상', () => {
  const dir = tmpDir();
  put(dir, 'collectors.json', COLS());
  const s1 = child(loadStep, dir, { G2_DELETE: '1' });
  assert.ok(s1.keyMissing, `전제: 잠김 — ${JSON.stringify(s1)}`);
  assert.equal(s1.del, 'SECRETS_KEY_MISSING', '전제: 화면으로 지울 수 없다');
  assert.match(s1.keyMissing, /collectors\.json/, `어느 파일인지 밝힌다: ${s1.keyMissing}`);
  assert.match(s1.keyMissing, /SECRETS_KEY_LOST=true/);
  assert.match(s1.keyMissing, /봉인 모양/, '키를 만든 적 없는 평문 설치에 맞는 안내(위조 값)');
  assert.match(s1.keyMissing, /저장 방식/, '정책 파일이 없으면 저장 방식을 한 번 저장');
  assert.equal(s1.evidenceFile, 'collectors.json', `정책 잠금 상태도 파일을 밝힌다: ${JSON.stringify(s1)}`);
  const s2 = child(loadStep, dir, { SECRETS_KEY_LOST: 'true', G2_SAVE_PLAIN: '1', G2_DELETE: '1' });
  assert.equal(s2.keyMissing, null, JSON.stringify(s2));
  assert.equal(s2.policySaved, true, JSON.stringify(s2));
  assert.equal(s2.del, true, `위조 항목을 지운다: ${JSON.stringify(s2)}`);
  assert.equal(s2.seal, 'ok');
  const after2 = String(raw(dir, 'collectors.json'));
  assert.equal(after2.includes('enc$1$'), false, after2);
  assert.match(after2, /plain-token-1234567890/, '다른 항목의 평문 토큰은 그대로');
  const s3 = child(loadStep, dir);
  assert.deepEqual([s3.keyMissing, s3.mode, s3.seal], [null, 'plain', 'ok'], JSON.stringify(s3));
});

test('I5b 손상 설치 복구(정책 파일이 있는 평문 설치) — SECRETS_KEY_LOST=true 재시작만으로 풀리고 위조 항목을 지울 수 있다', () => {
  const dir = tmpDir();
  put(dir, 'collectors.json', COLS());
  put(dir, 'secrets-policy.json', { mode: 'plain', level: 2 });
  const s1 = child(loadStep, dir, { G2_DELETE: '1' });
  assert.ok(s1.keyMissing && s1.del === 'SECRETS_KEY_MISSING', `전제: ${JSON.stringify(s1)}`);
  assert.match(s1.keyMissing, /collectors\.json/);
  const s2 = child(loadStep, dir, { SECRETS_KEY_LOST: 'true', G2_DELETE: '1' });
  assert.deepEqual([s2.keyMissing, s2.mode, s2.del, s2.seal], [null, 'plain', true, 'ok'], JSON.stringify(s2));
  assert.equal(String(raw(dir, 'collectors.json')).includes('enc$1$'), false);
});
