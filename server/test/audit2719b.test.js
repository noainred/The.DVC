/**
 * audit2719b.test.js — v2.719 그룹 B: mock 모드 데모 계정의 '실접속 GET' 과 보안 조회 차단(R1-02·R1-08).
 *
 * ① 순수 판정 — 실접속 GET·보안 조회는 거부, 같은 화면의 캐시 조회는 허용.
 * ② 실제 라우터 스택(api·admin·ping 등)을 자식 프로세스에서 훑는다 —
 *    · LIVE_GET_DENY 의 경로가 전부 실재하는 GET 라우트인지(목록이 낡지 않게)
 *    · 라우트 소스에서 실제 접속 함수를 부르는 GET 핸들러를 찾아 그 URL 이 전부 거부되는지(새 실접속 GET 누락을 잡는다).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { demoGuestDenial, LIVE_GET_DENY, READ_DENY } from '../src/auth/demoGuest.js';
import { stripComments } from './_stripComments.js';

// v3.18.8: 이 파일이 만든 임시 폴더는 시험이 끝나면 지운다(지우지 않아 전량 실행마다 /tmp 에 쌓였다 — tmpCleanup3188 이 고정).
//   exit 에서 한 번 더 지운다 — 모듈의 종료 flush(util/exitFlush.js)가 뒤늦게 다시 만든 폴더(수 MB 실측)까지.
const TMP_DIRS = [];
const tmpDir = (prefix) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); TMP_DIRS.push(d); return d; };
const rmTmpDirs = () => { for (const d of TMP_DIRS) { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다(늦게 flush 되는 기록기와의 경합 — exit 에서 한 번 더) */ } } };
after(() => { rmTmpDirs(); process.once('exit', () => { try { rmTmpDirs(); } catch { /* 종료 중 */ } }); });

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(HERE, '../src');

test('① 실접속 GET 은 거부, 같은 경로의 캐시 조회는 허용 (R1-02)', () => {
  for (const u of ['/api/admin/vcenter/relay-test?host=127.0.0.1:4931', '/api/Admin/vCenter/Relay-Test/',
    '/api/admin/idrac/srv-1/gpu-probe', '/api/admin/idrac/srv-1/inventory?refresh=1',
    '/api/admin/idrac/srv-1/inventory?x=2&refresh=%31', '/api/admin/idrac/srv-1/sensors?live=1',
    '/api/admin/idrac/srv-1/sensors?live=0&live=1', '/api/tools/network-check']) {
    assert.ok(demoGuestDenial('GET', u), `GET ${u}`);
    assert.ok(demoGuestDenial('HEAD', u), `HEAD ${u}`);
  }
  for (const u of ['/api/admin/idrac/srv-1/inventory', '/api/admin/idrac/srv-1/inventory?refresh=0',
    '/api/admin/idrac/srv-1/sensors?minutes=60', '/api/admin/idrac', '/api/tools/service-check', '/api/tools/portal-check/arch'])
    assert.equal(demoGuestDenial('GET', u), null, u);
});

test('① 보안·비밀 조회(/api/tools 아래)도 거부 (R1-08)', () => {
  for (const u of ['/api/tools/secret-scan', '/api/tools/portal-check/tokens', '/api/tools/Portal-Check/Tokens/'])
    assert.ok(demoGuestDenial('GET', u), u);
  assert.ok(READ_DENY.includes('/api/tools/secret-scan'));
});

// 실제 장비·네트워크에 접속하는 함수(라우트 핸들러에서 부르면 '실접속 GET').
const LIVE_CALLEES = ['probeRelayPath', 'fetchIdracInventory', 'fetchIdracSensors', 'probeGpuTelemetry', 'getNetworkCheck', 'tcpProbeMany', 'tcpProbe(',
  'collectHorizonLicenses', 'fetchHorizonLicenses',
  // v2.820: Bareos Director 콘솔 — 조회 라우트는 readDirector(데모 필터), 그 밖(카탈로그)은 withDirector 로 READ_DENY 여야 한다.
  // v2.823: 법인별 Director 의 작업 표 호출(onDirector)도 같은 규칙. 카탈로그·매핑 제안 GET 은 헬퍼 catalogOf 를 거친다 —
  //   v2.823 검토(S4): 스윕은 핸들러 본문 글자만 보므로 헬퍼 이름도 여기 둔다(빠지면 두 GET 이 스윕에서 보이지 않았다).
  'withDirector(', 'onDirector(', 'readDirector', 'catalogOf(',
  // 보안 잔여 11-27 G7: Veeam EM 세션 상세(등록 EM 에 실제 접속). G7 후속(반증 M-1): LIVE_GET_DENY 로 경로째 막으면 순수 데모 모드의 데모 EM 합성 상세까지
  //   막혀(재현) 그 항목을 뺐다 — 라우트 안 데모 가드(아래 inlineDemoGuard — 실접속 호출 **앞**)로 인정한다.
  'sessionDetail('];
/*
 * 보안 잔여 11-27 G7 후속(반증 M-1): 핸들러 **안의** 데모 가드 — 실접속 함수를 처음 부르는 곳보다 **앞에** `if (isDemoGuest(req.user)) return res.status(403)`
 *   이 있으면 '가드됨' 으로 본다(같은 경로의 데모 합성 분기는 그 앞에서 답할 수 있다 — EM 세션 상세의 데모 EM). 가드가 호출 뒤에 있거나 없으면 다시
 *   '열린 실접속 GET' 이다(demoGuestDenial 로 막혀 있어야 한다). 실제로 접속하지 않는지는 그 라우트의 실행 시험이 본다(secResidual1127DemoViews ② · M-1 후속).
 *   화면 후속 반증 2회차 S-A(재현): 예전 판은 '호출 앞 어딘가의 글자' 면 인정해 실행되지 않는 조건 안 · 문자열 안 · 404 분기 안 · 부르지 않는 안쪽 함수 안의 가드도
 *   통과했다 — 새 실접속 GET 이 그 꼴이면 데모 요청이 사람 EM 에 실제로 접속했다(변이 C8). 이제 ① 인정하는 라우트를 목록(INLINE_GUARD_ROUTES — 실행 시험이 있는 것만)으로 묶고
 *   ② 가드가 핸들러 본문의 **최상위 문장**(중괄호 깊이 1 · 문자열 밖 · 앞 글자가 ; { } — 다른 if · else 의 몸이 아니다)이어야 한다.
 */
const INLINE_DEMO_GUARD_RE = /if\s*\(\s*isDemoGuest\(\s*req\.user\s*\)\s*\)\s*return\s+res\.status\(\s*403\s*\)/g;
// 핸들러 안 가드를 인정하는 라우트 — 넣을 때는 그 라우트의 실행 시험(데모 요청이 바깥에 접속하지 않음)을 함께 둔다(EM 세션 상세: secResidual1127DemoViews ② · M-1 후속).
//   화면 반증 3회차 N3-1(재현 C16): 경로 글자만 보면 다른 라우터 파일(/api/admin — routes/admin/veeamEm.js)에 같은 글자의 GET 을 두고 가드를 위장해도 인정했다
//   (데모 요청이 사람 EM 에 실제로 접속 — 실행 시험은 /api/tools 경로만 본다). 그래서 **파일 + 경로 글자** 쌍으로 묶는다(파일은 server/src 기준).
const INLINE_GUARD_ROUTES = Object.freeze([Object.freeze({ file: 'routes/api/veeam.js', lit: '/tools/backup-em/session' })]);
/** 문자열 · 템플릿 글자를 같은 길이의 공백으로(위치 보존) — 글자 안의 '{' · '}' · 가드 글자를 코드로 보지 않게. */
function maskStrings(src) {
  const s = String(src); let out = ''; let q = null;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '\\' && i + 1 < s.length) { out += '  '; i++; continue; }
      if (ch === q) { q = null; out += ch; continue; }
      out += ch === '\n' ? '\n' : ' '; continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') { q = ch; out += ch; continue; }
    out += ch;
  }
  return out;
}
// 화면 반증 4회차 N4-3(변이 A2 생존): file 에 기본값을 두면 스윕 호출부가 인자를 빠뜨려도 '그 파일' 로 읽혀 파일 쌍 방어가 꺼졌다 — 필수(없으면 던진다)
function inlineDemoGuard(body, firstCallAt, lit, file) {
  if (typeof file !== 'string' || !file) throw new Error('inlineDemoGuard: 라우터 파일(SRC 기준 상대 경로)을 넘기세요');
  if (!(firstCallAt > 0) || !INLINE_GUARD_ROUTES.some((r) => r.lit === lit && r.file === file)) return false;
  const m = maskStrings(body);
  const hb = m.indexOf('=> {');
  if (hb < 0 || hb > firstCallAt) return false;
  for (const g of m.slice(0, firstCallAt).matchAll(INLINE_DEMO_GUARD_RE)) {
    if (g.index <= hb) continue;
    let depth = 0;
    for (let i = hb + 3; i < g.index; i++) { if (m[i] === '{') depth++; else if (m[i] === '}') depth--; }
    const prev = m.slice(hb + 3, g.index).trimEnd().slice(-1);
    if (depth === 1 && [';', '{', '}'].includes(prev)) return true;
  }
  return false;
}

test('① G7 후속(M-1) — 핸들러 안 데모 가드 판정: 실접속 호출 앞이어야 인정 · 뒤에 있거나 없으면 아니다', () => {
  const call = 'sessionDetail(em, uid)';
  const guard = 'if (isDemoGuest(req.user)) return res.status(403).json({ ok: false });';
  const at = (b) => b.toLowerCase().indexOf('sessiondetail(');
  const before = `(req, res) => { if (demoEm) return res.json(x); ${guard} const d = await ${call}; }`;
  const afterCall = `(req, res) => { const d = await ${call}; ${guard} }`;
  const none = `(req, res) => { const d = await ${call}; }`;
  const other = `(req, res) => { if (isDemoGuest(req.user)) return res.json({ demo: true }); const d = await ${call}; }`;   // 403 이 아니면 가드가 아니다
  const L = '/tools/backup-em/session';
  const VE = 'routes/api/veeam.js';
  assert.equal(inlineDemoGuard(before, at(before), L, VE), true);
  assert.equal(inlineDemoGuard(afterCall, at(afterCall), L, VE), false);
  assert.equal(inlineDemoGuard(none, at(none), L, VE), false);
  assert.equal(inlineDemoGuard(other, at(other), L, VE), false);
  assert.equal(inlineDemoGuard(before, -1, L, VE), false, '호출을 못 찾았으면 가드로 보지 않는다');
  // 화면 후속 반증 2회차 S-A(재현 C1~C4 · C8): 최상위 문장이 아니면 · 목록 밖 라우트면 인정하지 않는다
  const forms = {
    C1: `(req, res) => { if (emId === '__never__') { ${guard} } const d = await ${call}; }`,
    C2: `(req, res) => { const _note = '${guard.replace(/'/g, '')}'; const d = await ${call}; }`,
    C2b: `(req, res) => { const _note = \`${guard}\`; const d = await ${call}; }`,
    C3: `(req, res) => { const em = get(); if (!em) { ${guard} return res.status(404).json({}); } const d = await ${call}; }`,
    C4: `(req, res) => { const _dead = () => { ${guard} }; const d = await ${call}; }`,
    C9: `(req, res) => { if (emId === 'x') ${guard} const d = await ${call}; }`,
    C10: `(req, res) => { if (a) return 1; else ${guard} const d = await ${call}; }`,
  };
  for (const [k, b] of Object.entries(forms)) assert.equal(inlineDemoGuard(b, at(b), L, VE), false, `${k}: 최상위 문장이 아닌 가드는 인정하지 않는다`);
  assert.equal(inlineDemoGuard(before, at(before), '/tools/backup-em/zz-peek', VE), false, '목록 밖 라우트(C8)는 핸들러 안 가드를 인정하지 않는다 — LIVE_GET_DENY · demoOnly 로 막는다');
  assert.throws(() => inlineDemoGuard(before, at(before), L), /라우터 파일/, '화면 반증 4회차 N4-3: 파일 인자를 빠뜨리면 던진다(기본값으로 그 파일이 되지 않는다)');
  assert.equal(inlineDemoGuard(before, at(before), L, 'routes/admin/veeamEm.js'), false, '화면 반증 3회차 N3-1(C16): 같은 경로 글자라도 다른 라우터 파일이면 인정하지 않는다');
  for (const r of INLINE_GUARD_ROUTES) assert.ok(fs.existsSync(path.join(SRC, r.file)) && fs.readFileSync(path.join(SRC, r.file), 'utf8').includes(`'${r.lit}'`), `목록 항목 ${r.file} ${r.lit} 이 실제로 있다(낡은 항목 금지)`);
  const brace = `(req, res) => { if (demoEm) { return res.json(x); } ${guard} const d = await ${call}; }`;
  assert.equal(inlineDemoGuard(brace, at(brace), L, VE), true, '앞 분기가 중괄호로 끝나도 최상위 문장이면 인정');
  const strBrace = `(req, res) => { const t = '{{'; ${guard} const d = await ${call}; }`;
  assert.equal(inlineDemoGuard(strBrace, at(strBrace), L, VE), true, '문자열 안의 중괄호는 깊이에 세지 않는다');
});
/*
 * v2.732(점검 2회차 B3-01): 함수 **안에** 데모 계정 필터(`demoOnly`)가 있는 실접속 함수 — 라우트가 그 호출에 `demoOnly: isDemoGuest(req.user)` 를
 * 넘기면 경로 전체를 거부하는 대신 허용한다(같은 화면의 데모 데이터는 보여야 한다 — v2.720 R1-03 '수집형 실행은 demoOnly' 의 GET 판).
 * 인자를 빼면 그 GET 은 다시 '열린 실접속 GET' 으로 잡힌다. 실제로 접속하지 않는지는 audit2732h ① 이 가짜 커넥션 서버로 확인한다.
 */
const DEMO_ONLY_CALLEES = ['collectHorizonLicenses', 'readDirector'];
const demoOnlyCallRe = (c) => new RegExp(`${c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\(\\s*\\{[^}]*\\bdemoOnly:\\s*isDemoGuest\\(req\\.user\\)`);

/** 라우트 파일에서 '실접속 함수를 부르는 GET 선언' → [{ lit, query }]. 질의 조건(req.query.X === '1')이 그 앞에 있으면 함께. */
function liveGetDecls() {
  const out = [];
  const files = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith('.js')) files.push(p); } };
  walk(path.join(SRC, 'routes'));
  for (const f of files) {
    const src = stripComments(fs.readFileSync(f, 'utf8'));
    const re = /\b\w+\.(get|post|put|patch|delete|use)\(\s*'([^']+)'/g;
    const decls = [...src.matchAll(re)].map((m) => ({ method: m[1], lit: m[2], at: m.index }));
    decls.forEach((d, i) => {
      if (d.method !== 'get') return;
      const body = src.slice(d.at, i + 1 < decls.length ? decls[i + 1].at : src.length);
      // v2.830 검토 H1(재현): 대소문자를 구분하면 'bareosCatalogOf(' 같은 감싼 이름(접두어 + 대문자)을 놓쳤다 — 소문자로 비교한다
      const low = body.toLowerCase();
      const callees = LIVE_CALLEES.filter((c) => low.includes(c.toLowerCase()));
      if (!callees.length) return;
      const callee = callees[0];
      const ci = body.indexOf(callee);
      const qm = body.slice(0, ci).match(/req\.query\.(\w+)\s*===\s*'([^']+)'/);
      // 호출한 실접속 함수가 **전부** 함수 안 데모 필터를 갖고 그 인자를 넘길 때만 '거부 대신 필터' 로 인정한다.
      const filtered = callees.every((c) => DEMO_ONLY_CALLEES.includes(c) && demoOnlyCallRe(c).test(body));
      // G7 후속(M-1): 또는 핸들러 안 데모 가드가 **첫** 실접속 호출보다 앞(어느 실접속 함수든 — 소문자 비교 위치 그대로)
      const firstCallAt = Math.min(...callees.map((c) => low.indexOf(c.toLowerCase())));
      const inline = inlineDemoGuard(body, firstCallAt, d.lit, path.relative(SRC, f).split(path.sep).join('/'));
      out.push({ file: path.relative(SRC, f), lit: d.lit, query: qm ? [qm[1], qm[2]] : null, demoGuarded: filtered || inline, guard: filtered ? 'demoOnly' : inline ? 'inline' : '', callees });
    });
  }
  return out;
}

function routerGetPaths() {
  const dir = tmpDir('audit2719b-');
  const script = `
    const R = ${JSON.stringify(path.join(SRC, 'routes') + '/')};
    const list = [['/api','api.js','api'],['/api/admin','admin.js','adminRouter'],['/api/ping','ping.js','pingRouter'],
      ['/api/svcmon','svcmon.js','svcmonRouter'],['/api/capacity','capacity.js','capacityRouter'],['/api/insights','insights.js','insightsRouter'],
      ['/api/remote','remote.js','remoteRouter'],['/api/upgrade','upgrade.js','upgradeRouter']];
    const out = [];
    const walk = (stack, pre) => { for (const l of stack) {
      if (l.route) { if (l.route.methods.get) out.push(pre + l.route.path); }
      else if (l.handle && l.handle.stack) { const m = (l.regexp && l.regexp.source || '').match(/^\\^\\\\\\/(.*?)\\\\\\/\\?\\(\\?=/); walk(l.handle.stack, pre + (m ? '/' + m[1].replace(/\\\\\\//g, '/') : '')); } } };
    for (const [pre, f, n] of list) { const m = await import(R + f); walk(m[n].stack, pre); }
    console.log('@@' + JSON.stringify(out));
    process.exit(0);`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    env: { ...process.env, CONFIG_DIR: dir, DATA_SOURCE: 'mock', AUTH_SECRET: 'x'.repeat(40) },
    encoding: 'utf8', cwd: path.resolve(SRC, '..'), timeout: 120_000,
  });
  assert.equal(r.status, 0, r.stderr.slice(-1500));
  const line = r.stdout.split('\n').find((l) => l.startsWith('@@'));
  assert.ok(line, r.stdout.slice(-600));
  return JSON.parse(line.slice(2));
}

const toUrl = (p, q) => p.replace(/:[A-Za-z_]\w*/g, 'x') + (q ? `?${q[0]}=${q[1]}` : '');

test('② 라우터 스택: LIVE_GET_DENY 는 실재 GET 이고, 실접속 함수를 부르는 GET 은 전부 거부된다', () => {
  const gets = routerGetPaths();
  assert.ok(gets.length > 300, `GET 라우트 ${gets.length}개 — 스택을 제대로 못 읽었다`);
  const lower = new Set(gets.map((g) => g.toLowerCase()));
  for (const d of LIVE_GET_DENY) assert.ok(lower.has(d.path.toLowerCase()), `LIVE_GET_DENY 의 ${d.path} 가 라우터 스택에 없다(낡은 목록)`);

  const decls = liveGetDecls();
  // 감사 시점에 확인한 다섯 곳은 반드시 잡혀야 한다(스윕 자체가 무력해지지 않게).
  assert.ok(decls.length >= 5, JSON.stringify(decls));
  // v2.732 B3-01: 라이선스 만료 조회(Horizon 실로그인)도 스윕이 보고, 데모 필터 인자를 넘기는 것으로 판정된다.
  const lic = decls.find((d) => d.lit === '/tools/license-expiry');
  assert.ok(lic, `라이선스 만료 GET 을 실접속 GET 으로 못 찾았다: ${JSON.stringify(decls)}`);
  assert.equal(lic.demoGuarded, true, `라이선스 만료 GET 이 demoOnly: isDemoGuest(req.user) 를 넘기지 않는다: ${JSON.stringify(lic)}`);
  // v2.823 검토(S4): 법인 Director 의 카탈로그·매핑 제안 GET(헬퍼 catalogOf 경유)도 스윕이 본다 — 빠지면 데모 계정 거부를 아무도 확인하지 않는다.
  for (const lit of ['/tools/bareos-backup/settings/directors/:directorId/catalog', '/tools/bareos-backup/settings/directors/:directorId/suggest']) {
    assert.ok(decls.some((d) => d.lit === lit), `${lit} 를 실접속 GET 으로 못 찾았다: ${JSON.stringify(decls.map((d) => d.lit))}`);
  }
  // 보안 잔여 11-27 G7 후속(M-1): Veeam EM 세션 상세는 경로째 거부가 아니라 핸들러 안 가드(실접속 호출 앞) — 데모 EM 합성 상세는 데모 계정에도 열린다
  const sess = decls.find((d) => d.lit === '/tools/backup-em/session');
  assert.ok(sess, `EM 세션 상세 GET 을 실접속 GET 으로 못 찾았다: ${JSON.stringify(decls.map((d) => d.lit))}`);
  assert.equal(sess.guard, 'inline', `EM 세션 상세의 데모 가드가 sessionDetail 호출 앞에 없다: ${JSON.stringify(sess)}`);
  assert.equal(demoGuestDenial('GET', '/api/tools/backup-em/session?em=mock-em-1&uid=x'), null, 'EM 세션 상세는 경로째 막지 않는다(데모 EM 합성 상세 — 반증 M-1)');
  for (const d of decls) {
    const full = gets.filter((g) => g.endsWith(d.lit));
    assert.ok(full.length, `${d.file} 의 GET ${d.lit} 를 라우터 스택에서 못 찾았다`);
    if (d.demoGuarded) continue;   // 경로는 열려 있고 함수 안 필터가 사람이 등록한 장비 접속을 막는다(audit2732h ①)
    for (const g of full) {
      const u = toUrl(g, d.query);
      assert.ok(demoGuestDenial('GET', u), `데모 계정에 열린 실접속 GET: ${u} (${d.file} — ${d.callees.join(',')})`);
    }
  }
});
