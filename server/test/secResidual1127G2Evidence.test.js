/**
 * secResidual1127G2Evidence.test.js — 보안 잔여 11-27 G2 후속 [7](통합 점검 2차 — 반증 통과 · 2026-12-05): 봉인 모양 이름 한 줄이 평문 설치 전체를 정책 잠금으로 만들었다.
 *
 * 결함: secretVault encryptionEvidence(정책 파일 · 신뢰 사본이 없을 때 '신규 설치' 와 '정책 유실' 을 가르는 흔적)가 users.json 밖의 SECRET_FILES 는 원문 정규식이라,
 *   operator(remote.access 기본 권한)의 quick-connect 매핑 이름 'enc$1$aes-256-gcm$15$x' 가 remote-access.json 에 들어가면 정책 파일 없는 평문 설치가
 *   unavailable · locked 가 됐다 — 장비 비밀 저장 · 기존 평문 비밀이 든 파일 재저장 · 매핑 삭제 저장 · OTP 새 키 발급(G2 가 넓힌 영향)까지 SECRETS_POLICY_UNAVAILABLE.
 * 수정: 모든 SECRET_FILES 에서 **저장 경로가 봉인하는 칸의 값만** 본다(secretVault sealedFieldsOf · fileTextHasSealed — 판정 코어 하나).
 *   G5 순수 판정(전 파일 × 봉인 칸 · 미끼 칸) · G6 실제 등록부 재현(재시작 · 비밀 저장 · 매핑 삭제 · OTP begin · 암호화 켜기) · G6b 전 파일 미끼 ·
 *   G7 진짜 봉인 + 정책 · 키 없음 = 잠금 · G7b 암호화 정책 + 키 없음 + 진짜 봉인 = 새 키 안 만듦 ·
 *   G8 봉인 칸 대조(소스: 봉인 호출이 넘기는 칸 ⊆ 판정 칸) · G8b 실제 저장 대조(암호화 정책으로 쓴 파일의 봉인 값이 모두 판정 칸에 있다).
 *
 * `G2_SRC`(저장소 루트)로 다른 트리(수정 전 판본 · 변이 사본)를 가리킬 수 있다.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { stripComments } from './_stripComments.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = process.env.G2_SRC ? path.resolve(process.env.G2_SRC) : path.resolve(HERE, '..', '..');
const SRC = path.join(REPO, 'server', 'src');
const TMP = [];
const tmpDir = (base = os.tmpdir()) => { const d = fs.mkdtempSync(path.join(base, 'g2ev-')); TMP.push(d); return d; };
after(() => { for (const d of TMP) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* */ } } });

const KEY_A = 'G2fu-key-alpha-' + 'a'.repeat(24);
const FAKE = 'enc$1$aes-256-gcm$15$x';   // 지적 [7] 의 매핑 이름 그대로(봉인 모양 · 복호 불가)

/* ── 자식 프로세스(정책 · 흔적 · 키가 프로세스에 굳으므로 '재시작' 은 새 프로세스다) ───────────────────────────────── */
const PRELUDE = `
import fs from 'node:fs'; import path from 'node:path'; import { pathToFileURL } from 'node:url';
const SRC = process.env.G2_SRC_DIR; const DIR = process.env.CONFIG_DIR;
const logs = []; for (const k of ['log', 'warn', 'error', 'info']) console[k] = (...a) => { logs.push(a.map(String).join(' ')); };
const c = {
  fs, path, DIR, logs,
  imp: (rel) => import(pathToFileURL(path.join(SRC, rel)).href),
  raw: (n) => { try { return fs.readFileSync(path.join(DIR, n), 'utf8'); } catch { return null; } },
  json: (n) => { try { return JSON.parse(fs.readFileSync(path.join(DIR, n), 'utf8')); } catch { return null; } },
};
`;
const CHILD_ENV_DROP = ['CENTRAL_URL', 'CENTRAL_TOKEN', 'AUTH_SECRET', 'SECRETS_KEY', 'SECRETS_KEY_LOST', 'DEFAULT_ADMIN_PASSWORD', 'LOGIN_POLICY_USERS', 'SETTINGS_OWNERS', 'OTP_ROLE_ENFORCE', 'NODE_TEST_CONTEXT', 'HAPROXY_DATAPLANE_PASS', 'PROXY_SSH_PASS'];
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
const put = (dir, n, v) => { const s = typeof v === 'string' ? v : JSON.stringify(v, null, 2); fs.mkdirSync(path.dirname(path.join(dir, n)), { recursive: true }); fs.writeFileSync(path.join(dir, n), s); return s; };
const raw = (dir, n) => { try { return fs.readFileSync(path.join(dir, n), 'utf8'); } catch { return null; } };

/** 키 k 로 봉인한 값들(새 프로세스). */
function sealWith(key, plains) {
  return child(async (c) => {
    const V = await c.imp('security/secretVault.js');
    return JSON.parse(process.env.G2_PLAINS).map((p) => V.sealSecret(p, { mode: 'encrypted', level: 1 }));
  }, tmpDir(), { SECRETS_KEY: key, G2_PLAINS: JSON.stringify(plains) });
}
const SEALED = sealWith(KEY_A, ['vc-real-password', 'https://hooks.slack.example/T0/B0/real', 'K'.repeat(43), 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP', 'dp-real-password']);
const [S_PW, S_URL, S_KEY, S_SEED, S_DP] = SEALED;

const PH = (() => { const salt = crypto.randomBytes(16); return `scrypt$${salt.toString('hex')}$${crypto.scryptSync('Passw0rd!x', salt, 64).toString('hex')}`; })();
const baseUsers = (extra = []) => ({ users: [
  { username: 'adm', name: 'Adm', role: 'admin', passwordHash: PH, tokenVersion: 3 },
  { username: 'noainred', name: 'Super', role: 'super_admin', superuser: true, tokenVersion: 5 },
  ...extra,
] });

function jsFiles(dir) {
  const out = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p); } else if (e.name.endsWith('.js')) out.push(p); } };
  walk(dir);
  return out;
}

/* ══ [7] 흔적 판정 — 봉인 칸의 값만 본다(모든 SECRET_FILES) ══════════════════════════════════════════════════════ */
const vaultInProc = () => import(pathToFileURL(path.join(SRC, 'security', 'secretVault.js')).href);
const DECOY_KEYS = ['name', 'note', 'label', 'title', 'description', 'comment', 'host', 'username', 'id', 'displayName', 'memo'];

test('G5 순수 판정 — 모든 SECRET_FILES: 그 파일의 봉인 칸(어느 깊이 · users.json 은 레코드 칸)에 있는 봉인 값만 흔적 · 이름 · 메모 · 다른 파일 한정 칸 · 배열 원소의 봉인 모양은 흔적이 아니다 · 손상 JSON 은 원문으로(보수 쪽) · 깊은 중첩', async () => {
  const V = await vaultInProc();
  assert.equal(typeof V.fileTextHasSealed, 'function', '판정 코어 fileTextHasSealed(name, text) 가 있다');
  assert.equal(typeof V.sealedFieldsOf, 'function', '봉인 칸 목록 sealedFieldsOf(name) 이 있다');
  const allExtra = new Set(Object.values(V.FILE_EXTRA_SECRET_FIELDS).flatMap((s) => [...s]));
  for (const name of V.SECRET_FILES) {
    const spec = V.sealedFieldsOf(name);
    assert.ok(spec && spec.fields instanceof Set && spec.fields.size > 0, `${name}: 봉인 칸 목록`);
    for (const f of spec.fields) {
      const doc = spec.records ? { users: [{ username: 'u', [f]: S_PW }] } : { a: { b: [{ x: 1 }, { [f]: S_PW }] } };
      assert.equal(V.fileTextHasSealed(name, JSON.stringify(doc)), true, `${name}.${f}: 봉인 칸의 봉인 값 = 흔적`);
      if (!spec.records) assert.equal(V.fileTextHasSealed(name, JSON.stringify({ [f]: S_PW })), true, `${name}.${f}: 최상위 칸`);
    }
    const decoys = [...DECOY_KEYS, ...allExtra, ...V.SECRET_FIELDS, ...V.USER_SECRET_FIELDS].filter((k) => !spec.fields.has(k));
    for (const k of decoys) {
      for (const v of [FAKE, S_PW]) {
        const doc = spec.records ? { users: [{ username: 'u', [k]: v, scope: { [k]: v } }] } : { items: [{ [k]: v, nested: { [k]: v } }] };
        assert.equal(V.fileTextHasSealed(name, JSON.stringify(doc)), false, `${name}.${k}: 봉인 칸이 아닌 곳의 봉인 모양은 흔적이 아니다`);
      }
    }
    const f0 = [...spec.fields][0];
    assert.equal(V.fileTextHasSealed(name, JSON.stringify(spec.records ? { users: [{ list: [S_PW] }] } : { list: [S_PW], [f0]: [S_PW] })), false, `${name}: 배열 원소(봉인 칸이 아니다 — sealSecretsDeep 도 봉인하지 않는다)`);
    if (spec.records) assert.equal(V.fileTextHasSealed(name, JSON.stringify({ users: [{ scope: { [f0]: S_PW } }] })), false, `${name}: 레코드 칸이 아닌 깊은 곳`);
    assert.equal(V.fileTextHasSealed(name, `{ "x": [ { "${f0}": "${S_PW}" `), true, `${name}: 파싱 못 하는 원문은 원문 정규식(보수 쪽)`);
    assert.equal(V.fileTextHasSealed(name, JSON.stringify({ [f0]: 'plain-value', name: 'enc$1$ 이름' })), false, `${name}: 평문`);
    const notShape = { [f0]: 'enc$1$ 이름', name: FAKE };   // 봉인 칸 값이 접두만 같고 봉인 모양(알고리즘 · 레벨)이 아니다 — 원문 사전 거름은 옆 칸의 FAKE 로 통과
    assert.equal(V.fileTextHasSealed(name, JSON.stringify(spec.records ? { users: [notShape] } : notShape)), false, `${name}: 봉인 칸의 값도 봉인 모양이어야 흔적`);
    for (const t of ['null', '[]', '"enc$1$aes-256-gcm$15$x"', '7']) assert.equal(V.fileTextHasSealed(name, t), false, `${name}: 객체가 아닌 JSON ${t}`);
  }
  // 깊은 중첩(재귀 없이) — 일반 파일
  const N = 20_000; const deep = '{"a":'.repeat(N) + JSON.stringify({ password: S_PW }) + '}'.repeat(N);   // JSON.stringify 는 재귀라 글자로 만든다
  assert.equal(V.fileTextHasSealed('vcenters.json', deep), true, '깊은 중첩에서도 찾는다(스택 넘침 없음)');
  assert.equal(V.fileTextHasSealed('vcenters.json', deep.replace('"password"', '"name"')), false, '깊은 중첩의 이름 칸은 흔적이 아니다');
  // 칸 목록의 모양 — 레코드 파일은 users.json 하나 · 파일 한정 칸은 그 파일에만
  assert.deepEqual(V.SECRET_FILES.filter((n) => V.sealedFieldsOf(n).records), ['users.json']);
  assert.deepEqual([...V.sealedFieldsOf('users.json').fields].sort(), [...V.USER_SECRET_FIELDS].sort());
  assert.equal(V.sealedFieldsOf('alerts.json').fields.has('url'), true);
  assert.equal(V.sealedFieldsOf('remote-access.json').fields.has('url'), false, 'url 은 alerts.json 한정');
  assert.equal(V.sealedFieldsOf('collectors.json').fields.has('key'), false, 'key 는 cvp-cfgbak-key.json 한정');
  for (const n of Object.keys(V.FILE_EXTRA_SECRET_FIELDS)) assert.ok(V.SECRET_FILES.includes(n), `${n}: 파일 한정 칸이 있는 파일은 SECRET_FILES 에 있다`);
});

const REMOTE = (extra = {}) => ({ dataplane: { url: 'https://dp.example.local:5555', username: 'admin', password: 'dp-plain-pw' }, mappings: [], ...extra });

test('G6 재현 [7] — 평문 설치(정책 파일 없음)에서 operator 의 quick-connect 와 같은 매핑 이름 \'enc$1$aes-256-gcm$15$x\' → 재시작 뒤에도 정책 plain · 새 비밀 · 기존 평문 비밀 저장 · 매핑 삭제 저장 · OTP 새 키 발급 · 암호화 켜기 성공', () => {
  const dir = tmpDir();
  put(dir, 'vcenters.json', { vcenters: [{ id: 'vc1', name: 'vc1', host: 'https://10.0.0.1', username: 'u', password: 'vc-plain-pw' }] });
  put(dir, 'remote-access.json', REMOTE());
  put(dir, 'users.json', baseUsers());
  const a = child(async (c) => {
    const R = await c.imp('proxy/registry.js');
    const r = R.addMapping({ name: process.env.G2_FAKE, protocol: 'ssh', targetHost: '10.1.2.3', targetPort: 22, owner: 'op1', ephemeral: true });
    return { ok: r.ok, same: R.mappingNameText(process.env.G2_FAKE) === process.env.G2_FAKE, names: (c.json('remote-access.json')?.mappings || []).map((m) => m.name) };
  }, dir, { G2_FAKE: FAKE });
  assert.deepEqual(a, { ok: true, same: true, names: [FAKE] }, '라우트(quick-connect)가 넘기는 이름이 그대로 저장된다(전제)');
  const b = child(async (c) => {
    const V = await c.imp('security/secretVault.js'); const R = await c.imp('proxy/registry.js'); const A = await c.imp('auth/auth.js');
    const pol = V.loadSecretsPolicy();
    const issue = V.newSecretSealIssue();
    let fresh; try { fresh = V.sealSecretsDeep({ password: 'new-pw' }).password; } catch (e) { fresh = e.code || e.message; }
    let again; try { again = V.sealSecretsDeep(V.openSecretsDeep(c.json('vcenters.json'))).vcenters[0].password; } catch (e) { again = e.code || e.message; }
    const id = R.listMappings()[0]?.id;
    let rm; try { rm = R.removeMapping(id).ok; } catch (e) { rm = e.code || e.message; }   // 수정 전: persist 가 SECRETS_POLICY_UNAVAILABLE 로 던졌다(디스크에는 이름이 남음)
    A.loadUsers();
    const begin = A.beginTotpEnroll('adm', '', { trusted: true });
    return { mode: pol.mode, locked: !!pol.locked, evidence: pol.evidence || [], issue, fresh, again, rm, left: (c.json('remote-access.json')?.mappings || []).length, begin: begin.ok, code: begin.code || null };
  }, dir);
  assert.deepEqual(b, { mode: 'plain', locked: false, evidence: [], issue: null, fresh: 'new-pw', again: 'vc-plain-pw', rm: true, left: 0, begin: true, code: null });
  // 같은 이름이 남아 있는 채로 소유자가 암호화를 켠다 — 흔적(키 분실)으로 거절되지 않는다
  const dir2 = tmpDir();
  put(dir2, 'remote-access.json', REMOTE({ mappings: [{ id: 'm1', name: FAKE, protocol: 'ssh', targetHost: '10.1.2.3', targetPort: 22, publicPort: 20022, owner: 'op1', proxyId: 'default' }] }));
  const e = child(async (c) => {
    const V = await c.imp('security/secretVault.js');
    try { V.saveSecretsPolicy({ mode: 'encrypted', level: 1 }); } catch (err) { return { enc: err.code || err.message }; }
    return { enc: 'ok', key: c.fs.existsSync(c.path.join(c.DIR, 'secrets-key')) };
  }, dir2);
  assert.deepEqual(e, { enc: 'ok', key: true });
});

test('G6b 모든 SECRET_FILES 에 봉인 모양 표시 칸(이름 · 메모 · 다른 파일 한정 칸 이름)을 둔 평문 설치 — 재시작 뒤 정책 plain(어느 파일도 잠그지 못한다)', async () => {
  const V = await vaultInProc();
  const dir = tmpDir();
  const allExtra = new Set(Object.values(V.FILE_EXTRA_SECRET_FIELDS).flatMap((s) => [...s]));
  for (const name of V.SECRET_FILES) {
    const spec = V.sealedFieldsOf(name);
    const keys = [...DECOY_KEYS, ...allExtra].filter((k) => !spec.fields.has(k));
    const rec = Object.fromEntries(keys.map((k) => [k, FAKE]));
    put(dir, name, spec.records ? { users: [{ username: 'u1', role: 'viewer', passwordHash: PH, tokenVersion: 1, ...rec }] } : { items: [rec], meta: rec });
  }
  const r = child(async (c) => { const Vv = await c.imp('security/secretVault.js'); const p = Vv.loadSecretsPolicy(); let s; try { s = Vv.sealSecretsDeep({ password: 'x' }).password; } catch (e) { s = e.code; } return { mode: p.mode, ev: p.evidence || [], s }; }, dir);
  assert.deepEqual(r, { mode: 'plain', ev: [], s: 'x' });
});

/** 한 파일만 둔 설치(정책 · 키 없음)의 정책 판정. */
function lockOf(files, extraEnv = {}) {
  const dir = tmpDir();
  for (const [n, v] of Object.entries(files)) put(dir, n, v);
  return child(async (c) => {
    const V = await c.imp('security/secretVault.js');
    const p = V.loadSecretsPolicy();
    let s; try { s = V.sealSecretsDeep({ password: 'n' }).password; } catch (e) { s = e.code; }
    return { mode: p.mode, locked: !!p.locked, ev: p.evidence || [], s, issue: V.newSecretSealIssue()?.code || null };
  }, dir, extraEnv);
}
const LOCKED = { mode: 'unavailable', locked: true, ev: ['sealed-values'], s: 'SECRETS_POLICY_UNAVAILABLE', issue: 'SECRETS_POLICY_UNAVAILABLE' };

test('G7 회귀 — 진짜 봉인 값이 봉인 칸에 있는데 정책 · 키가 없으면(키 분실 · 정책 유실) 여전히 잠근다: vCenter password · alerts url · bm-events secret · cvp key · remote-access dataplane(가짜 이름과 함께) · users 시드', () => {
  const cases = {
    'vcenters.json': { vcenters: [{ id: 'vc1', name: 'vc1', password: S_PW }] },
    'alerts.json': { channels: { slack: { enabled: true, url: S_URL } } },
    'bm-events.json': { v: 1, enabled: false, base: '', secret: S_KEY, ctxKey: '', prevCtxKey: '' },
    'cvp-cfgbak-key.json': { version: 1, gen: 'g', key: S_KEY },
    'remote-access.json': REMOTE({ dataplane: { url: 'https://dp', username: 'admin', password: S_DP }, mappings: [{ id: 'm1', name: FAKE }] }),
    'users.json': baseUsers([{ username: 'a1', name: 'A1', role: 'admin', totpEnabled: true, totpSecret: S_SEED, tokenVersion: 1 }]),
    'onboard-prev/idrac.json': { servers: [{ ip: '10.0.0.9', password: S_PW }] },
  };
  for (const [n, v] of Object.entries(cases)) assert.deepEqual(lockOf({ [n]: v }), LOCKED, `${n}: 봉인 흔적 → 잠금`);
  // 대조: 같은 파일에 봉인 모양 이름만(봉인 칸은 평문) — 잠그지 않는다
  assert.deepEqual(lockOf({ 'remote-access.json': REMOTE({ mappings: [{ id: 'm1', name: FAKE }] }) }), { mode: 'plain', locked: false, ev: [], s: 'n', issue: null });
});

test('G7b 회귀 — 암호화 정책인데 키가 없고(secrets-key 삭제) 봉인 칸에 진짜 봉인 값 → 새 키를 만들지 않는다(SECRETS_KEY_MISSING) · 봉인 모양 이름만 있으면 키를 준비한다', () => {
  const pol = { mode: 'encrypted', level: 1 };
  const run = (files) => {
    const dir = tmpDir();
    put(dir, 'secrets-policy.json', pol); put(dir, 'secrets-policy.trusted.json', pol);
    for (const [n, v] of Object.entries(files)) put(dir, n, v);
    return child(async (c) => {
      const V = await c.imp('security/secretVault.js');
      let s; try { s = V.sealSecretsDeep({ password: 'n' }).password; s = V.isSealed(s) ? 'sealed' : s; } catch (e) { s = e.code; }
      return { s, key: c.fs.existsSync(c.path.join(c.DIR, 'secrets-key')) };
    }, dir);
  };
  assert.deepEqual(run({ 'vcenters.json': { vcenters: [{ id: 'vc1', password: S_PW }] } }), { s: 'SECRETS_KEY_MISSING', key: false }, '진짜 봉인 → 키를 만들지 않는다');
  assert.deepEqual(run({ 'alerts.json': { channels: { webhook: { url: S_URL } } } }), { s: 'SECRETS_KEY_MISSING', key: false }, '파일 한정 칸(url)의 진짜 봉인');
  assert.deepEqual(run({ 'remote-access.json': REMOTE({ mappings: [{ id: 'm1', name: FAKE }] }) }), { s: 'sealed', key: true }, '봉인 모양 이름은 키 분실 흔적이 아니다');
});

/* ── G8 봉인 칸 대조 — 판정 칸 = 저장 경로가 실제로 봉인하는 칸 ─────────────────────────────────────────────── */
/** src 글자에서 `name(` 호출마다 괄호 안 인자 글자(최상위 쉼표로 나눔). 주석 제거본에 쓴다. */
function callArgs(src, name) {
  const out = []; const re = new RegExp(`(?<![\\w.$])${name}\\(`, 'g'); let m;
  while ((m = re.exec(src))) {
    if (/function\s+$/.test(src.slice(Math.max(0, m.index - 12), m.index))) continue;   // 정의
    let i = m.index + m[0].length; let depth = 1; let q = null; const args = []; let cur = '';
    for (; i < src.length && depth > 0; i++) {
      const ch = src[i];
      if (q) { cur += ch; if (ch === '\\') { cur += src[++i]; continue; } if (ch === q) q = null; continue; }
      if (ch === '"' || ch === "'" || ch === '`') { q = ch; cur += ch; continue; }
      if ('([{'.includes(ch)) depth++;
      if (')]}'.includes(ch)) { depth--; if (depth === 0) break; }
      if (ch === ',' && depth === 1) { args.push(cur.trim()); cur = ''; continue; }
      cur += ch;
    }
    if (cur.trim()) args.push(cur.trim());
    out.push({ args, line: src.slice(0, m.index).split('\n').length, stmt: /(^|[;{}\n])\s*$/.test(src.slice(Math.max(0, m.index - 40), m.index)) });
  }
  return out;
}
/** 인자 글자가 FILE_EXTRA_SECRET_FIELDS['<파일>'] 이거나 같은 파일의 const X = FILE_EXTRA_SECRET_FIELDS['<파일>'] 인 X 면 그 파일 이름. */
function extraFileOf(arg, src) {
  const direct = /^FILE_EXTRA_SECRET_FIELDS\[\s*'([^']+)'\s*\]$/.exec(arg);
  if (direct) return direct[1];
  if (/^[A-Za-z_$][\w$]*$/.test(arg)) {
    const m = new RegExp(`const\\s+${arg.replace(/\$/g, '\\$')}\\s*=\\s*FILE_EXTRA_SECRET_FIELDS\\[\\s*'([^']+)'\\s*\\]`).exec(src);
    if (m) return m[1];
  }
  return null;
}
// 값 하나를 직접 봉인하는 곳(sealSecret) — 모듈 → 파일 · 칸. 새 호출처는 여기 등록해야 한다(판정 칸에 그 칸이 있는지 이 시험이 본다).
const DIRECT_SEAL = {
  'idrac/eventSub.js': { file: 'bm-events.json', fields: ['secret', 'ctxKey', 'prevCtxKey'], calls: 3 },
  'cvp/cfgbak/key.js': { file: 'cvp-cfgbak-key.json', fields: ['key'], calls: 1 },
  // v3.92 서버 관리자 비밀번호 일괄 변경 — JSON 파일이 아니라 pwrotate.db 의 칸에 봉인한다(SECRET_FILES · 판정 칸 대상이 아니다). 키 분실 · 교체는 그 DB 의
  //   확인 값(`ledger.keyCheck` — meta.keyCheck)이 잡는다: 아래 G8 이 그 함수와 라우트 배선을 소스로 대조한다. 암호화 정책이 아니면 쓰지 않는다(`vault.keyReady`).
  'pwrotate/vault.js': { file: null, fields: [], calls: 1, db: 'pwrotate.db' },
  'bareos/settings.js': { file: null, fields: [], calls: 1, probe: true },   // 정책 잠금 확인용 — 결과를 버린다(파일에 쓰지 않음)
};
// 봉인 함수를 값으로 꺼내 쓰는 곳(반증 N-6) — 모듈 → 건수. config.js: 동적 import 로 openSecretsDeep 를 꺼내 vcenters 배열 하나만 연다(추가 칸 없음).
const PROP_READ = { 'config.js': 1 };

test('G8 소스 대조 — sealSecretsDeep · openSecretsDeep 가 넘기는 추가 칸은 FILE_EXTRA_SECRET_FIELDS[파일] 뿐 · sealSecret 직접 호출처의 칸은 그 파일의 판정 칸 안 · sealRecordFields 는 users.json 칸 · 봉인 함수를 다른 이름으로 들여오지 않는다(이름공간 · 멤버 호출 · 구조 분해 별칭 · 값으로 꺼내기 — 반증 N-6)', async () => {
  const V = await vaultInProc();
  const bad = []; const seen = {};
  for (const f of jsFiles(SRC)) {
    const rel = path.relative(SRC, f).split(path.sep).join('/');
    if (rel === 'security/secretVault.js') continue;
    const src = stripComments(fs.readFileSync(f, 'utf8'));
    if (/import\s*\{[^}]*\b(sealSecret|sealSecretsDeep|sealRecordFields|openSecretsDeep)\s+as\s+/.test(src)) bad.push(`${rel}: 봉인 함수를 다른 이름으로 들여온다(이 대조를 우회)`);
    // 반증 N-6: 이름공간 들여오기(import * as V · 동적 import 의 모듈 객체)로 V.sealSecret(…) 처럼 부르면 아래 callArgs 가 보지 못한다 · 구조 분해 별칭({ sealSecret: s })도 같다.
    //   봉인 함수를 값으로 꺼내 쓰는 곳은 등록표(PROP_READ)에만 — config.js 는 openSecretsDeep 를 추가 칸 없이(인자 하나) 부른다.
    if (/import\s*\*\s*as\s+[\w$]+\s+from\s*['"][^'"]*secretVault\.js['"]/.test(src)) bad.push(`${rel}: secretVault 를 이름공간으로 들여온다(봉인 호출 대조를 우회)`);
    const member = src.match(/\.\s*(sealSecret|sealSecretsDeep|sealRecordFields|openSecretsDeep)\s*\(/g) || [];
    if (member.length) bad.push(`${rel}: 봉인 함수를 멤버로 부른다(${member.join(' · ')}) — 이름으로 들여와 부를 것`);
    if (/[{,]\s*(sealSecret|sealSecretsDeep|sealRecordFields|openSecretsDeep)\s*:\s*[A-Za-z_$]/.test(src)) bad.push(`${rel}: 봉인 함수를 구조 분해 별칭으로 꺼낸다`);
    const propRead = (src.match(/\.\s*(sealSecret|sealSecretsDeep|sealRecordFields|openSecretsDeep)\b(?!\s*\()/g) || []).length;
    if (propRead !== (PROP_READ[rel] || 0)) bad.push(`${rel}: 봉인 함수를 값으로 꺼낸다 ${propRead}건(등록 ${PROP_READ[rel] || 0}건) — 그 값을 어떤 칸으로 부르는지 확인하고 PROP_READ 에 등록`);
    for (const [fn, idx] of [['sealSecretsDeep', 2], ['openSecretsDeep', 1]]) {
      for (const c of callArgs(src, fn)) {
        if (c.args.length <= idx || /^(null|undefined)$/.test(c.args[idx])) continue;
        const file = extraFileOf(c.args[idx], src);
        if (!file || !V.SECRET_FILES.includes(file)) { bad.push(`${rel}:${c.line} ${fn} 의 추가 칸 '${c.args[idx]}' 이 FILE_EXTRA_SECRET_FIELDS[<SECRET_FILES>] 가 아니다`); continue; }
        const fields = V.sealedFieldsOf(file).fields;
        for (const k of V.FILE_EXTRA_SECRET_FIELDS[file]) if (!fields.has(k)) bad.push(`${rel}:${c.line} ${file}.${k} 가 판정 칸에 없다`);
        (seen[fn] ||= new Set()).add(file);
      }
    }
    const direct = callArgs(src, 'sealSecret');
    if (direct.length) {
      const d = DIRECT_SEAL[rel];
      if (!d) { bad.push(`${rel}: sealSecret 직접 호출 ${direct.length}건 — DIRECT_SEAL 에 파일 · 칸을 등록하고 판정 칸(sealedFieldsOf)에 넣을 것`); continue; }
      if (direct.length !== d.calls) bad.push(`${rel}: sealSecret 호출 ${direct.length}건(등록 ${d.calls}건) — 새 호출의 칸을 확인할 것`);
      if (d.db) {   // DB 칸 봉인 — 판정 칸 대신 그 DB 의 키 확인이 있어야 한다
        const led = stripComments(fs.readFileSync(path.join(SRC, 'pwrotate/ledger.js'), 'utf8'));
        const rt = stripComments(fs.readFileSync(path.join(SRC, 'routes/admin/pwrotate.js'), 'utf8'));
        // 판정은 ledger.vaultOk 하나 — 새 값을 쓰는 길(planValues)이 그것을 부르고, 라우트(회차 만들기 · 상태)도 같은 함수를 쓴다
        if (!/export async function keyCheck\b/.test(led) || !/export async function vaultOk\b[\s\S]{0,300}keyCheck\(\{\s*write\s*\}\)/.test(led)
          || !/export async function planValues\b[\s\S]{0,400}await vaultOk\(true\)/.test(led) || !/vaultOk\(write\)/.test(rt)) bad.push(`${rel}: ${d.db} 의 키 확인(ledger.keyCheck → vaultOk)이 없거나 새 값 기록 경로 · 라우트에 배선되지 않았다`);
        if (!/loadSecretsPolicy\(\)/.test(src) || !/mode\s*!==\s*'encrypted'/.test(src)) bad.push(`${rel}: 암호화 정책 확인 없이 직접 봉인한다(평문 설치에 키 파일을 만든다)`);
        continue;
      }
      if (d.probe) { if (!direct.every((c) => c.stmt)) bad.push(`${rel}: 확인용 sealSecret 의 결과를 쓰고 있다(파일에 들어가면 칸을 등록할 것)`); continue; }
      const fields = V.sealedFieldsOf(d.file).fields;
      for (const k of d.fields) if (!fields.has(k)) bad.push(`${rel}: ${d.file}.${k} 를 봉인하는데 판정 칸에 없다(키 분실을 못 잡는다)`);
    }
    for (const c of callArgs(src, 'sealRecordFields')) {
      if (c.args[1] !== 'USER_SECRET_FIELDS') bad.push(`${rel}:${c.line} sealRecordFields 칸 '${c.args[1]}'(USER_SECRET_FIELDS 만 — 다른 레코드 파일이면 RECORD_SEALED_FILES 에 등록)`);
    }
  }
  for (const rel of Object.keys(DIRECT_SEAL)) assert.ok(fs.existsSync(path.join(SRC, rel)), `${rel} 가 있다(등록표 낡음)`);
  assert.deepEqual(bad, [], bad.join('\n'));
  assert.deepEqual([...(seen.sealSecretsDeep || [])].sort(), ['alerts.json'], '추가 칸을 넘기는 일반 봉인은 alerts.json(url) — 바뀌면 이 기대도 함께');
});

test('G8b 실제 저장 대조 — 암호화 정책으로 쓴 파일(bm-events · cvp-cfgbak-key · alerts · remote-access · users)의 봉인 값이 모두 그 파일의 판정 칸에 있고, 키 · 정책 없이 그 파일만 두면 잠근다', async () => {
  const V = await vaultInProc();
  const dir = tmpDir();
  const pol = { mode: 'encrypted', level: 1 };
  put(dir, 'secrets-policy.json', pol); put(dir, 'secrets-policy.trusted.json', pol);
  put(dir, 'remote-access.json', REMOTE());
  put(dir, 'users.json', baseUsers());
  const r = child(async (c) => {
    const E = await c.imp('idrac/eventSub.js'); const K = await c.imp('cvp/cfgbak/key.js'); const AL = await c.imp('alerts.js');
    const R = await c.imp('proxy/registry.js'); const A = await c.imp('auth/auth.js');
    const out = {};
    out.ev = E.eventSubStore.save({ enabled: true, base: 'https://events.example.local' }, { by: 't' }).ok;
    out.cvp = !!K.ensureCentralKey();
    try { AL.saveAlertConfig({ channels: { slack: { enabled: true, url: 'https://hooks.slack.example/T0/B0/zz' }, webhook: { enabled: true, url: 'https://hook.example.local/x' } } }); out.al = true; } catch (e) { out.al = e.code || e.message; }
    out.rm = R.addMapping({ name: 'SSH 10.1.2.3', protocol: 'ssh', targetHost: '10.1.2.3', targetPort: 22, owner: 'op1', ephemeral: true }).ok;
    A.loadUsers(); out.otp = A.beginTotpEnroll('adm', '', { trusted: true }).ok;
    return out;
  }, dir, { SECRETS_KEY: KEY_A });
  assert.deepEqual(r, { ev: true, cvp: true, al: true, rm: true, otp: true }, '전제: 각 모듈이 암호화 정책으로 저장');
  const sealedKeys = (v, k = null, acc = []) => {
    if (typeof v === 'string') { if (/^enc\$1\$/.test(v)) acc.push(k); return acc; }
    if (Array.isArray(v)) { for (const x of v) sealedKeys(x, null, acc); return acc; }
    if (v && typeof v === 'object') for (const [kk, x] of Object.entries(v)) sealedKeys(x, kk, acc);
    return acc;
  };
  for (const name of ['bm-events.json', 'cvp-cfgbak-key.json', 'alerts.json', 'remote-access.json', 'users.json']) {
    const text = raw(dir, name);
    assert.ok(text, `${name} 를 썼다`);
    const keys = sealedKeys(JSON.parse(text));
    assert.ok(keys.length >= 1, `${name}: 봉인 값이 있다(전제) ${text.slice(0, 200)}`);
    const fields = V.sealedFieldsOf(name).fields;
    for (const k of keys) assert.ok(k != null && fields.has(k), `${name}: 봉인된 칸 '${k}' 가 판정 칸에 있다`);
    assert.equal(V.fileTextHasSealed(name, text), true, `${name}: 판정이 실제 저장본의 봉인을 본다`);
    assert.deepEqual(lockOf({ [name]: text }), LOCKED, `${name}: 키 · 정책 없이 이 파일만 → 잠금`);
  }
});
