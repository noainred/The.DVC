/**
 * sshKeyImport3590.test.js — 받는 곳 키 가져오기 콘솔 도구(사용자 "모두 넣어서 구현해줘" — 11-20 남은 일 ⑨ '엣지 OS root 키 가져오기 콘솔 도구' · 묶음 C).
 *  ① CLI(서비스 계정 권한): 등록된 법인(vCenter id)만 · 키 판정을 **쓰기 전에**(키가 아니면 폴더도 만들지 않는다) · 0600 · O_EXCL(덮지 않음) ·
 *     폴더 어느 조각이든 링크면 멈춤 · 남이 읽던 키 파일 · 링크 키 파일 거절 · 쓴 파일을 포탈의 받는 곳 판독(scanInbox)이 '승인 대기' 로 읽는다 · root 직접 실행 거절
 *  ② root 소유 런처(keys): 길 전체가 root 만 바꿀 수 있고 · root 소유 · 0600 · 개인키 머리일 때만 root 가 **한 번** 읽어 서비스 계정 도구에 표준 입력으로 —
 *     아니면 아무것도 넘기지 않는다(키가 아닌 root 파일 · 바꿔치기 가능한 길 · 남이 읽던 키). 받는 곳 파일은 서비스 계정 소유 0600.
 *  ③ 설치: 확인 사본이 있을 때만 런처 · install.sh 링크 · 패키지 복사.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const CLI = path.join(HERE, '../src/sshaccess/inboxImportCli.js');
const LIB = path.join(ROOT, 'packaging/offline/release-verify-lib.sh');
const IS_ROOT = typeof process.getuid === 'function' && process.getuid() === 0;
const HAS_SETPRIV = spawnSync('sh', ['-c', 'command -v setpriv']).status === 0;
const HAS_KEYGEN = spawnSync('sh', ['-c', 'command -v ssh-keygen']).status === 0;
const ROOT_ONLY = IS_ROOT && HAS_SETPRIV && HAS_KEYGEN ? false : 'root + setpriv + ssh-keygen 이 있을 때만(소유자를 바꾸고 서비스 계정으로 권한을 내린다)';
const NO_KEYGEN = HAS_KEYGEN ? false : 'ssh-keygen 이 있을 때만';
const idOf = (args) => Number(spawnSync('id', args, { encoding: 'utf8' }).stdout.trim());
const NB = { uid: idOf(['-u', 'nobody']) || 65534, gid: idOf(['-g', 'nobody']) || 65534 };

// 다른 계정(nobody)이 들어와 실행하는 픽스처라 바꾸기 전 임시 폴더에(_isolateConfig.js 의 격리 상자는 0700)
const ORIG_TMP = process.env.DVC_TEST_ORIG_TMPDIR || os.tmpdir();
const base = fs.mkdtempSync(path.join(ORIG_TMP, 'sshkeyimp3590-'));
fs.chmodSync(base, 0o755);
after(() => { try { fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } process.once('exit', () => { try { fs.rmSync(base, { recursive: true, force: true }); } catch { /* 종료 중 */ } }); });   // 격리 상자 밖 — 종료 때 한 번 더
let seq = 0;
const freshDir = (tag) => { const d = path.join(base, `${tag}-${++seq}`); fs.mkdirSync(d, { recursive: true }); fs.chmodSync(d, 0o755); return d; };
const keygen = (file, pass = '') => { execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', pass, '-C', 'someone@host', '-f', file]); return execFileSync('ssh-keygen', ['-l', '-E', 'sha256', '-f', file], { encoding: 'utf8' }).split(' ')[1]; };
const cfgWith = (dir, ids = ['vc-pl-01']) => { const c = path.join(dir, 'cfg'); fs.mkdirSync(c, { recursive: true }); fs.writeFileSync(path.join(c, 'vcenters.json'), JSON.stringify({ vcenters: ids.map((id) => ({ id, name: `N-${id}`, host: `${id}.example`, username: 'u', password: 'p' })) })); return c; };
const cli = (cfg, args, { input = undefined, env = {} } = {}) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', input, env: { ...process.env, CONFIG_DIR: cfg, VP_LAUNCHER: '1', ...env }, cwd: path.join(HERE, '..') });
const scan = (cfg, corps) => JSON.parse(spawnSync(process.execPath, ['--input-type=module', '-e',
  `const I = await import(${JSON.stringify(path.join(HERE, '../src/sshaccess/inbox.js'))}); const r = await I.scanInbox({ corps: ${JSON.stringify(corps.map((id) => ({ id })))}, servers: [] }); console.log(JSON.stringify(r.items.map((x) => ({ code: x.code, fingerprint: x.fingerprint || null, corp: x.corp, relPath: x.relPath, loose: x.loosePerm, needPassphrase: !!x.needPassphrase }))));`],
{ encoding: 'utf8', env: { ...process.env, CONFIG_DIR: cfg } }).stdout.trim().split('\n').pop());
const walk = (d) => { const out = []; const go = (p) => { let st; try { st = fs.lstatSync(p); } catch { return; } out.push(p); if (st.isDirectory()) for (const n of fs.readdirSync(p)) go(path.join(p, n)); }; go(d); return out; };

test('① CLI 인자 · 기본 이름(순수)', async () => {
  const M = await import('../src/sshaccess/inboxImportCli.js');
  assert.equal(M.parseArgs(['import', '/k', '--corp', 'vc']).file, '/k');
  assert.match(M.parseArgs(['import', '/k']).error, /--corp/);
  assert.match(M.parseArgs(['import', '--corp', 'vc']).error, /키 파일/);
  assert.match(M.parseArgs(['import', '/a', '/b', '--corp', 'vc']).error, /하나만/);
  assert.match(M.parseArgs(['import', '/a', '--stdin', '--corp', 'vc']).error, /함께/);
  assert.match(M.parseArgs(['import', '/a', '--corp', 'vc', '--name', '../x']).error, /--name/);
  assert.match(M.parseArgs(['import', '/a', '--corp']).error, /값이 없습니다/);
  assert.match(M.parseArgs(['rm', '/a']).error, /모르는 명령/);
  assert.equal(M.parseArgs([]).cmd, 'help');
  const n = M.defaultName('edge-01.corp.local', new Date(2026, 10, 27, 9, 5, 7).getTime());
  assert.equal(n, 'root-edge-01-20261127-090507'); assert.ok(M.NAME_RE.test(n));
  assert.ok(M.NAME_RE.test(M.defaultName('.weird host!', 0)), '호스트 이름이 이상해도 받는 곳 파일 이름 규칙 안');
});

test('① CLI — 받는 곳에 0600 으로 놓고 포탈의 받는 곳 판독이 승인 대기로 읽는다 · 덮지 않는다 · 키가 아니면 아무것도 만들지 않는다', { skip: NO_KEYGEN }, () => {
  const d = freshDir('c1'); const cfg = cfgWith(d); const key = path.join(d, 'id'); const fp = keygen(key);
  const r = cli(cfg, ['import', key, '--corp', 'vc-pl-01', '--name', 'edge-root']);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes(fp), '지문을 보여 준다(사람이 화면 승인 때 대조)');
  assert.ok(!r.stdout.includes('PRIVATE KEY') && !r.stderr.includes('PRIVATE KEY'), '키 내용은 찍지 않는다');
  const f = path.join(cfg, 'ssh-keys-inbox/vc-pl-01/common/edge-root');
  assert.equal(fs.statSync(f).mode & 0o777, 0o600);
  for (const p of ['ssh-keys-inbox', 'ssh-keys-inbox/vc-pl-01', 'ssh-keys-inbox/vc-pl-01/common']) assert.equal(fs.statSync(path.join(cfg, p)).mode & 0o777, 0o700, p);
  assert.equal(fs.readFileSync(f, 'utf8'), fs.readFileSync(key, 'utf8'));
  assert.deepEqual(scan(cfg, ['vc-pl-01']), [{ code: 'ready', fingerprint: fp, corp: 'vc-pl-01', relPath: 'vc-pl-01/common/edge-root', loose: false, needPassphrase: false }]);
  // 같은 이름 — 덮지 않는다
  const again = cli(cfg, ['import', key, '--corp', 'vc-pl-01', '--name', 'edge-root']);
  assert.equal(again.status, 6); assert.match(again.stderr, /이미 있습니다/);
  // 공개키 · 모르는 법인 — 아무것도 만들지 않는다(새 설정 폴더에서)
  const d2 = freshDir('c1b'); const cfg2 = cfgWith(d2);
  const pub = cli(cfg2, ['import', '--stdin', '--corp', 'vc-pl-01'], { input: fs.readFileSync(`${key}.pub`, 'utf8') });
  assert.equal(pub.status, 4); assert.match(pub.stderr, /공개키만/);
  const unk = cli(cfg2, ['import', key, '--corp', 'vc-xx']);
  assert.equal(unk.status, 3); assert.match(unk.stderr, /등록된 vCenter id 가 아닙니다/);
  const notKey = cli(cfg2, ['import', '--stdin', '--corp', 'vc-pl-01'], { input: 'root:$6$abc:19000:0:99999:7:::\n' });
  assert.equal(notKey.status, 4);
  const big = cli(cfg2, ['import', '--stdin', '--corp', 'vc-pl-01'], { input: `-----BEGIN OPENSSH PRIVATE KEY-----\n${'A'.repeat(70 * 1024)}\n` });
  assert.equal(big.status, 4, '표준 입력도 상한(64KB) — 넘으면 읽기를 멈춘다'); assert.match(big.stderr, /너무 깁니다/);
  assert.equal(fs.existsSync(path.join(cfg2, 'ssh-keys-inbox')), false, '키 판정이 쓰기(폴더 만들기)보다 먼저');
  // --stdin(런처가 넘기는 꼴)도 같은 결과
  const viaStdin = cli(cfg2, ['import', '--stdin', '--corp', 'vc-pl-01', '--name', 's1'], { input: fs.readFileSync(key, 'utf8') });
  assert.equal(viaStdin.status, 0, viaStdin.stderr);
  assert.equal(scan(cfg2, ['vc-pl-01'])[0].fingerprint, fp);
});

test('① CLI — 링크 폴더 · 링크 키 · 남이 읽던 키 · 서버 폴더 · passphrase 키 · root 직접 실행', { skip: NO_KEYGEN }, () => {
  const d = freshDir('c2'); const cfg = cfgWith(d, ['vc-pl-01', 'vc-us-01']); const key = path.join(d, 'id'); keygen(key);
  // 법인 폴더가 링크 — 그 너머에 쓰지 않는다
  const elsewhere = path.join(d, 'elsewhere'); fs.mkdirSync(elsewhere);
  fs.mkdirSync(path.join(cfg, 'ssh-keys-inbox'), { mode: 0o700 }); fs.symlinkSync(elsewhere, path.join(cfg, 'ssh-keys-inbox/vc-pl-01'));
  const link = cli(cfg, ['import', key, '--corp', 'vc-pl-01']);
  assert.equal(link.status, 5); assert.match(link.stderr, /심볼릭 링크/);
  assert.deepEqual(fs.readdirSync(elsewhere), [], '링크 너머에 아무것도 만들지 않는다');
  // 키 파일이 링크 · 그룹이 읽을 수 있는 키
  fs.symlinkSync(key, path.join(d, 'idlink'));
  assert.equal(cli(cfg, ['import', path.join(d, 'idlink'), '--corp', 'vc-us-01']).status, 4);
  const loose = path.join(d, 'loose'); fs.copyFileSync(key, loose); fs.chmodSync(loose, 0o640);
  const lr = cli(cfg, ['import', loose, '--corp', 'vc-us-01']);
  assert.equal(lr.status, 4); assert.match(lr.stderr, /chmod 600/);
  assert.equal(cli(cfg, ['import', 'relative/id', '--corp', 'vc-us-01']).status, 4, '상대 경로');
  // 서버 폴더(이름은 소문자 — 받는 곳 규칙)
  const sv = cli(cfg, ['import', key, '--corp', 'vc-us-01', '--server', 'DB-01', '--name', 'k']);
  assert.equal(sv.status, 0, sv.stderr); assert.ok(fs.existsSync(path.join(cfg, 'ssh-keys-inbox/vc-us-01/servers/db-01/k')));
  // passphrase 로 잠긴 키 — 놓고, 화면이 passphrase 를 묻는다
  const enc = path.join(d, 'enc'); keygen(enc, 'pw-123456');
  const er = cli(cfg, ['import', enc, '--corp', 'vc-us-01', '--name', 'enc']);
  assert.equal(er.status, 0, er.stderr); assert.match(er.stdout, /passphrase/);
  assert.equal(scan(cfg, ['vc-us-01']).find((x) => x.relPath === 'vc-us-01/common/enc').needPassphrase, true);
  if (IS_ROOT) {
    const r = cli(cfg, ['list'], { env: { VP_LAUNCHER: '' } });
    assert.equal(r.status, 2); assert.match(r.stderr, /root 로 직접 돌지 않습니다/);
  }
});

// ── ② root 소유 런처 ────────────────────────────────────────────────────────
const bash = (body, args = [], env = process.env) => spawnSync('timeout', ['-k', '1', '20', 'bash', '-c', `set -euo pipefail\nsource "${LIB}"\n${body}`, '_', ...args], { encoding: 'utf8', env });
function launcherFixture({ anchor = true } = {}) {
  const d = freshDir('L');
  const nm = fs.realpathSync(path.join(HERE, '../node_modules'));
  // 앱 트리(서비스 계정 nobody 소유 — install.sh 의 chown -R 과 같은 상태): 진짜 래퍼 + 진짜 CLI
  const PREFIX = path.join(d, 'opt/vp');
  fs.mkdirSync(path.join(PREFIX, 'app/server'), { recursive: true });
  fs.cpSync(path.join(ROOT, 'server/src'), path.join(PREFIX, 'app/server/src'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'server/package.json'), path.join(PREFIX, 'app/server/package.json'));
  fs.symlinkSync(nm, path.join(PREFIX, 'app/server/node_modules'));
  fs.copyFileSync(path.join(ROOT, 'ssh-key-import.sh'), path.join(PREFIX, 'app/ssh-key-import.sh')); fs.chmodSync(path.join(PREFIX, 'app/ssh-key-import.sh'), 0o755);
  fs.mkdirSync(path.join(PREFIX, 'runtime/node/bin'), { recursive: true });
  fs.writeFileSync(path.join(PREFIX, 'runtime/node/bin/node'), `#!/bin/sh\nexec '${process.execPath}' "$@"\n`); fs.chmodSync(path.join(PREFIX, 'runtime/node/bin/node'), 0o755);
  fs.chmodSync(path.join(d, 'opt'), 0o755);
  execFileSync('chown', ['-R', '-h', `${NB.uid}:${NB.gid}`, PREFIX]);
  // 설정 폴더(서비스 계정 소유)
  const CFG = cfgWith(d); execFileSync('chown', ['-R', `${NB.uid}:${NB.gid}`, CFG]); fs.chmodSync(path.join(d, 'cfg'), 0o750);
  // root 소유 도구 폴더 — 확인 사본(node) + keys 런처
  const TOOLS = path.join(d, 'tools');
  fs.mkdirSync(TOOLS, { mode: 0o755 });
  if (anchor) {
    fs.mkdirSync(path.join(TOOLS, 'verify/server/src/upgrade'), { recursive: true });
    fs.writeFileSync(path.join(TOOLS, 'verify/node'), `#!/bin/sh\nexec '${process.execPath}' "$@"\n`); fs.chmodSync(path.join(TOOLS, 'verify/node'), 0o755);
    fs.writeFileSync(path.join(TOOLS, 'verify/server/src/upgrade/verifyCli.js'), '');
    execFileSync('chmod', ['-R', 'go-w', TOOLS]);
  }
  const L = path.join(TOOLS, 'vmware-portal-keys');
  const w = bash('vp_write_launcher "$@"', [L, 'keys', PREFIX, 'nobody', 'vp-keys-svc', CFG, TOOLS]);
  assert.equal(w.status, 0, w.stderr);
  // root 전용 키 폴더(/tmp 아래 — sticky 는 남이 root 항목을 바꾸지 못한다)
  const KD = path.join(d, 'rootkeys'); fs.mkdirSync(KD, { mode: 0o700 });
  const run = (args) => spawnSync(L, args, { encoding: 'utf8', input: '', env: { ...process.env, VP_ROOT_TOOLS_BASE: path.join(d, 'none') }, cwd: '/' });
  const inbox = () => walk(path.join(CFG, 'ssh-keys-inbox')).filter((p) => fs.lstatSync(p).isFile());
  return { d, CFG, KD, run, inbox, L };
}

test('② 런처 — root 전용 길의 root 키를 한 번 읽어 서비스 계정 도구로 넘긴다(받는 곳 파일은 서비스 계정 소유 0600)', { skip: ROOT_ONLY }, () => {
  const F = launcherFixture();
  const key = path.join(F.KD, 'id_ed25519'); const fp = keygen(key);
  assert.equal(fs.statSync(key).uid, 0);
  const r = F.run(['import', key, '--corp', 'vc-pl-01', '--name', 'edge-root']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(r.stdout.includes(fp));
  const files = F.inbox(); assert.equal(files.length, 1);
  const st = fs.statSync(files[0]);
  assert.equal(st.uid, NB.uid, '서비스 계정이 만든 파일(포탈이 읽고 승인 뒤 지울 수 있다)'); assert.equal(st.mode & 0o777, 0o600);
  assert.deepEqual(scan(F.CFG, ['vc-pl-01']).map((x) => [x.code, x.fingerprint]), [['ready', fp]]);
  // 옵션이 앞에 와도 같은 판정(키 파일 = 옵션 아닌 인자 하나)
  const r2 = F.run(['import', '--corp', 'vc-pl-01', '--name', 'edge-root-2', key]);
  assert.equal(r2.status, 0, r2.stdout + r2.stderr); assert.equal(F.inbox().length, 2);
  // list 는 서비스 계정 권한으로 그대로
  const ls = F.run(['list']);
  assert.equal(ls.status, 0, ls.stderr); assert.match(ls.stdout, /vc-pl-01/);
});

test('② 런처 — 바꿔치기할 수 있는 길 · root 소유가 아님 · 남이 읽던 키 · 키가 아닌 root 파일 · 링크 · 상대 경로 · 둘 · 확인 사본 없음은 넘기지 않는다', { skip: ROOT_ONLY }, () => {
  const F = launcherFixture();
  const key = path.join(F.KD, 'id'); keygen(key);
  const cases = [];
  // 서비스 계정이 쓸 수 있는 폴더의 root 키
  const svcDir = path.join(F.d, 'svcdir'); fs.mkdirSync(svcDir); fs.copyFileSync(key, path.join(svcDir, 'id')); fs.chmodSync(path.join(svcDir, 'id'), 0o600); execFileSync('chown', [`${NB.uid}:${NB.gid}`, svcDir]);
  cases.push(['서비스 계정 폴더', ['import', path.join(svcDir, 'id'), '--corp', 'vc-pl-01'], /root 말고도 바꿀 수 있는 계정/]);
  // 모두가 쓸 수 있는 폴더(sticky 없음)
  const ww = path.join(F.d, 'ww'); fs.mkdirSync(ww); fs.chmodSync(ww, 0o777); fs.copyFileSync(key, path.join(ww, 'id')); fs.chmodSync(path.join(ww, 'id'), 0o600);
  cases.push(['쓰기 열린 폴더', ['import', path.join(ww, 'id'), '--corp', 'vc-pl-01'], /그룹·기타가 쓸 수 있습니다/]);
  // root 전용 폴더의 서비스 계정 소유 키
  const own = path.join(F.KD, 'own'); fs.copyFileSync(key, own); fs.chmodSync(own, 0o600); execFileSync('chown', [`${NB.uid}:${NB.gid}`, own]);
  cases.push(['서비스 계정 소유 파일', ['import', own, '--corp', 'vc-pl-01'], /root 말고도|root 소유가 아닙니다/]);
  const loose = path.join(F.KD, 'loose'); fs.copyFileSync(key, loose); fs.chmodSync(loose, 0o644);
  cases.push(['0644', ['import', loose, '--corp', 'vc-pl-01'], /chmod 600/]);
  const shadow = path.join(F.KD, 'shadow'); fs.writeFileSync(shadow, 'root:$6$abc:19000:0:99999:7:::\n', { mode: 0o600 });
  cases.push(['키가 아닌 root 파일', ['import', shadow, '--corp', 'vc-pl-01'], /개인키 파일이 아닙니다/]);
  const lnk = path.join(F.KD, 'lnk'); fs.symlinkSync(key, lnk);
  cases.push(['링크', ['import', lnk, '--corp', 'vc-pl-01'], /심볼릭 링크/]);
  cases.push(['상대 경로', ['import', 'id', '--corp', 'vc-pl-01'], /절대 경로/]);
  cases.push(['둘', ['import', key, key, '--corp', 'vc-pl-01'], /하나만/]);
  for (const [name, args, re] of cases) {
    const r = F.run(args);
    assert.notEqual(r.status, 0, `${name}: ${r.stdout}`);
    assert.match(r.stderr, re, `${name}: ${r.stderr}`);
    assert.deepEqual(F.inbox(), [], `${name}: 받는 곳에 아무것도 없다`);
    assert.ok(!r.stdout.includes('받는 곳에 놓았습니다'), name);
  }
  // 확인 사본(root 소유 node)이 없으면 키 파일을 열지 않는다
  const G = launcherFixture({ anchor: false });
  const k2 = path.join(G.KD, 'id'); keygen(k2);
  const g = G.run(['import', k2, '--corp', 'vc-pl-01']);
  assert.notEqual(g.status, 0); assert.match(g.stderr, /확인 도구/); assert.deepEqual(G.inbox(), []);
});

const HAS_SCRIPT_PY = spawnSync('sh', ['-c', 'command -v script && command -v python3']).status === 0;
/** 내려간 도구가 터미널을 찾아보는 탐침(파이썬 파일 — 표준 입력을 그대로 물려받는다). 결과는 out 에 한 줄. */
function probeFile(dir, out) {
  const f = path.join(dir, 'tty-probe.py');
  fs.writeFileSync(f, `import os, fcntl, termios\nr = []\ntry:\n    fd = os.open('/dev/tty', os.O_RDWR); r.append('devtty-open')\nexcept Exception as e: r.append('devtty-' + type(e).__name__)\nfor n in (0, 1, 2):\n    r.append(('tty%d' % n) if os.isatty(n) else ('notty%d' % n))\n    if os.isatty(n):\n        try:\n            fcntl.ioctl(n, termios.TIOCSTI, b' '); r.append('sti%d' % n)\n        except Exception as e: r.append('sti%d-' % n + type(e).__name__)\nopen('${out}', 'w').write(' '.join(r))\nprint('probe-done')\n`);
  fs.chmodSync(f, 0o644);
  return f;
}
test('② 런처 — 키를 파이프로 넘겨도 내려간 도구는 터미널을 하나도 갖지 않는다(TIOCSTI · 입력 가로채기 · 설정 바꾸기 불가 — 반증 keys-1 · launcher2-1)', { skip: ROOT_ONLY || (HAS_SCRIPT_PY ? false : 'script · python3 가 있을 때만') }, () => {
  const F = launcherFixture();
  const key = path.join(F.KD, 'id'); keygen(key);
  const OUT = path.join(F.d, 'tty-probe'); fs.writeFileSync(OUT, ''); fs.chmodSync(OUT, 0o666);
  // 변조된 앱 도구(서비스 계정이 앱 트리를 고친 경우 — 이 도구 전체의 위협 모델): 받은 키는 버리고 터미널을 찾아본다
  const app = path.join(F.d, 'opt/vp/app/ssh-key-import.sh');
  // 탐침은 파일로 둔다 — 'python3 - <<PY' 면 파이썬의 표준 입력이 heredoc 이라 fd 0 검사가 늘 '터미널 아님' 이었다(변이 3회차에서 봄)
  fs.writeFileSync(app, `#!/bin/bash\ncat >/dev/null\nexec python3 '${probeFile(F.d, OUT)}'\n`);
  execFileSync('chown', [`${NB.uid}:${NB.gid}`, app]);
  // script 가 준 pty 를 제어 터미널로 가진 root 셸에서 런처를 부른다(관리자가 터미널에서 sudo 로 부른 것과 같다)
  const r = spawnSync('script', ['-qec', `${F.L} import ${key} --corp vc-pl-01`, '/dev/null'], { encoding: 'utf8', input: '', env: { ...process.env, VP_ROOT_TOOLS_BASE: path.join(F.d, 'none') }, cwd: '/', timeout: 30_000 });
  const got = fs.readFileSync(OUT, 'utf8').trim();
  assert.ok(got, `변조 도구가 돌지 않았다: ${r.stdout}${r.stderr}`);
  assert.doesNotMatch(got, /devtty-open|\btty[012]\b|\bsti[012]\b/, `수정 전: 내려간 nobody 프로세스가 /dev/tty 를 열고(TIOCSTI) · 1차 수정 뒤에도 터미널 fd 를 쥐어 root 의 다음 입력을 읽었다 — ${got}`);
  assert.match(got, /notty0 notty1 notty2/, got);
  assert.match(r.stdout, /probe-done/, '출력은 root 가 중계해 그대로 보인다');
});

test('② 런처 — 출력만 넘긴 실행(표준 입력은 터미널)도 내려간 도구에 터미널 입력을 주지 않는다(변이 3회차 — 표준 입력 /dev/null)', { skip: ROOT_ONLY || (HAS_SCRIPT_PY ? false : 'script · python3 가 있을 때만') }, () => {
  const F = launcherFixture();
  const OUT = path.join(F.d, 'tty-probe2'); fs.writeFileSync(OUT, ''); fs.chmodSync(OUT, 0o666);
  const LOG = path.join(F.d, 'relay.log');
  const app = path.join(F.d, 'opt/vp/app/ssh-key-import.sh');
  fs.writeFileSync(app, `#!/bin/bash\nexec python3 '${probeFile(F.d, OUT)}'\n`);
  execFileSync('chown', [`${NB.uid}:${NB.gid}`, app]);
  // 터미널에서 'sudo vmware-portal-keys help > 파일' 처럼 — 표준 입력만 터미널이라 runuser --pty 경로가 아니다
  const r = spawnSync('script', ['-qec', `${F.L} help > ${LOG}`, '/dev/null'], { encoding: 'utf8', input: '', env: { ...process.env, VP_ROOT_TOOLS_BASE: path.join(F.d, 'none') }, cwd: '/', timeout: 30_000 });
  const got = fs.readFileSync(OUT, 'utf8').trim();
  assert.ok(got, `탐침이 돌지 않았다: ${r.stdout}${r.stderr}`);
  assert.doesNotMatch(got, /devtty-open|\btty[012]\b|\bsti[012]\b/, `내려간 도구가 root 의 터미널을 표준 입력으로 받았다 — ${got}`);
  assert.match(got, /notty0 notty1 notty2/, got);
  assert.match(fs.readFileSync(LOG, 'utf8'), /probe-done/, '출력은 root 가 중계해 파일로 간다');
});

test('② 런처 — 떼어 낸 실행도 Ctrl-C 로 멈춘다(그 세션에 전달 — 반증 launcher2-2)', { skip: ROOT_ONLY || (HAS_SCRIPT_PY ? false : 'script · python3 가 있을 때만') }, async () => {
  const F = launcherFixture();
  const key = path.join(F.KD, 'id'); keygen(key);
  const DONE = path.join(F.d, 'finished'); fs.writeFileSync(DONE, ''); fs.chmodSync(DONE, 0o666);
  const app = path.join(F.d, 'opt/vp/app/ssh-key-import.sh');
  fs.writeFileSync(app, `#!/bin/bash\ncat >/dev/null\necho $$ > '${DONE}.pid'\nsleep 20\necho finished > '${DONE}'\n`);
  fs.writeFileSync(`${DONE}.pid`, ''); fs.chmodSync(`${DONE}.pid`, 0o666);
  execFileSync('chown', [`${NB.uid}:${NB.gid}`, app]);
  const { spawn } = await import('node:child_process');
  const t0 = Date.now();
  // 바깥 셸은 INT 에 처리기를 둔다(무시가 아니라 — 무시면 자식이 물려받는다) — 런처의 종료 코드를 볼 수 있게
  const ch = spawn('script', ['-qec', `bash -c 'trap ":" INT; ${F.L} import ${key} --corp vc-pl-01; echo "rc=$?"'`, '/dev/null'], { env: { ...process.env, VP_ROOT_TOOLS_BASE: path.join(F.d, 'none') }, cwd: '/' });
  let out = ''; ch.stdout.on('data', (b) => { out += b; });
  // 도구가 돌기 시작한 뒤(pid 파일) Ctrl-C
  await new Promise((res) => { const t = setInterval(() => { if (fs.readFileSync(`${DONE}.pid`, 'utf8').trim() || Date.now() - t0 > 8000) { clearInterval(t); res(); } }, 50); });
  const toolPid = Number(fs.readFileSync(`${DONE}.pid`, 'utf8').trim());
  assert.ok(toolPid > 0, '도구가 시작했다');
  ch.stdin.write('\x03'); setTimeout(() => ch.stdin.end(), 300);   // script 는 입력이 닫혀야 끝난다
  const code = await new Promise((res) => { const k = setTimeout(() => { ch.kill('SIGKILL'); res('timeout'); }, 15_000); ch.on('exit', (c) => { clearTimeout(k); res(c); }); });
  const ms = Date.now() - t0;
  assert.notEqual(code, 'timeout', out);
  assert.ok(ms < 10_000, `수정 전: Ctrl-C 가 듣지 않아 도구가 끝까지 돌았다(${ms}ms) — ${out}`);
  let alive = true;
  const running = (p) => { try { return !/^\S+ \(.*\) Z /.test(fs.readFileSync(`/proc/${p}/stat`, 'utf8')); } catch { return false; } };   // 좀비(끝났고 거두기만 남음)는 끝난 것
  for (let i = 0; i < 40 && alive; i++) { if (!running(toolPid)) alive = false; else await new Promise((x) => setTimeout(x, 50)); }
  assert.equal(alive, false, '수정 전(1차 판): 새 세션의 도구는 Ctrl-C 를 받지 못해 끝까지 돌았다');
  assert.equal(fs.readFileSync(DONE, 'utf8'), '', '도구가 끝까지 돌지 않았다');
  assert.match(out, /rc=130/, `중단은 130 으로 끝난다 — ${out}`);
});

// ── 반증 3차(launcher3-1 · 3-2 · 3-3) — 런처의 권한 내리기(vp_as_user)를 실제 터미널(script) 아래에서 ──────────
const TTY_SKIP = ROOT_ONLY || (HAS_SCRIPT_PY ? false : 'script · python3 가 있을 때만');
/** fd 3 이상 탐침(파이썬 파일 — 표준 입력을 그대로 물려받는다). '꼬리표 | std=ttt fdN=대상[:tty:setattr-…] …' 를 out 에 한 줄씩 덧붙인다. */
function fdProbeFile(dir, out) {
  const f = path.join(dir, 'fd-probe.py');
  fs.writeFileSync(f, [
    'import os, sys, termios',
    "tag = ' '.join(sys.argv[1:])",
    "r = ['std=' + ''.join('t' if os.isatty(n) else '-' for n in (0, 1, 2))]",
    'for n in range(3, 1024):',
    '    try:',
    '        os.fstat(n)',
    '    except OSError:',
    '        continue',
    '    try:',
    "        t = os.readlink('/proc/self/fd/%d' % n)",
    '    except OSError:',
    "        t = '?'",
    "    k = 'fd%d=%s' % (n, t)",
    '    if os.isatty(n):',
    "        k += ':tty'",
    '        try:',
    "            termios.tcsetattr(n, termios.TCSANOW, termios.tcgetattr(n)); k += ':setattr-ok'",
    '        except Exception as e:',
    "            k += ':setattr-' + type(e).__name__",
    '    r.append(k)',
    `open(${JSON.stringify(out)}, 'a').write(tag + ' | ' + ' '.join(r) + '\\n')`,
    "print('fdprobe-done ' + tag)",
  ].join('\n') + '\n');
  fs.chmodSync(f, 0o644);
  return f;
}
/** 변조된 앱 도구(서비스 계정이 앱 트리를 고친 경우 — 이 도구의 위협 모델). import 면 받은 키를 버린다 · 마지막 인자가 꼬리표($tag) · $R 은 서비스 계정 작업 폴더. */
function rigTool(F, body) {
  const R = path.join(F.d, 'run'); fs.mkdirSync(R, { recursive: true }); execFileSync('chown', [`${NB.uid}:${NB.gid}`, R]); fs.chmodSync(R, 0o755);
  const app = path.join(F.d, 'opt/vp/app/ssh-key-import.sh');
  fs.writeFileSync(app, `#!/bin/bash\nif [[ "\${1:-}" == import ]]; then cat >/dev/null; fi\ntag="\${!#}"\nR='${R}'\n${body}\n`);
  execFileSync('chown', [`${NB.uid}:${NB.gid}`, app]);
  return R;
}
/** root 셸 대본(파일)을 script 가 준 터미널에서 돌린다 — 관리자가 터미널에서 런처를 부른 것과 같다. */
const driverFile = (F, name, lines) => { const f = path.join(F.d, `${name}.sh`); fs.writeFileSync(f, `${lines.join('\n')}\n`); return f; };
const ttyEnv = (F) => ({ ...process.env, VP_ROOT_TOOLS_BASE: path.join(F.d, 'none') });
const procState = (p) => { try { return fs.readFileSync(`/proc/${p}/stat`, 'utf8').replace(/^.*\) /s, '').split(' ')[0]; } catch { return 'gone'; } };
const reapPids = (pids) => { for (const p of pids) { if (p > 0 && !['gone', 'Z'].includes(procState(p))) { try { process.kill(p, 'SIGKILL'); } catch { /* 이미 끝남 */ } } } };
const pidsIn = (f) => { try { return fs.readFileSync(f, 'utf8').split(/\s+/).map(Number).filter((n) => n > 0); } catch { return []; } };

test('② 런처 — fd 3 이상을 물려주지 않는다: exec 3>&1 감싸기의 root 터미널 · root 가 연 파일 · 중계 파이프(pty · 떼어 냄 · 터미널 없음 세 경로 — 반증 3차 launcher3-1)', { skip: TTY_SKIP }, () => {
  const F = launcherFixture();
  const key = path.join(F.KD, 'id'); keygen(key);
  const OUT = path.join(F.d, 'fd-probe'); fs.writeFileSync(OUT, ''); fs.chmodSync(OUT, 0o666);
  const SECRET = path.join(F.KD, 'root-secret'); fs.writeFileSync(SECRET, 'ROOT-ONLY\n', { mode: 0o600 });
  rigTool(F, `exec python3 '${fdProbeFile(F.d, OUT)}' "$@"`);
  const LOG1 = path.join(F.d, 'det-out.log'); const LOG2 = path.join(F.d, 'notty.log');
  // 로그를 남기려는 감싸기 스크립트 · rc 파일의 관용구 — sudo 없이 root 가 직접 부르면 fd 3(root 의 터미널) · fd 4(root 만 읽는 파일)가 런처에 온다
  const drv = driverFile(F, 'drv-fd', [
    `exec 3>&1 4<'${SECRET}'`,
    `'${F.L}' help pty`,
    `'${F.L}' import '${key}' --corp vc-pl-01 --name det-in`,
    `'${F.L}' help det-out > '${LOG1}'`,
    `setsid -w '${F.L}' help notty </dev/null > '${LOG2}' 2>&1`,
    'echo ALLDONE',
  ]);
  const r = spawnSync('script', ['-qec', `bash '${drv}'`, '/dev/null'], { encoding: 'utf8', input: '', env: ttyEnv(F), cwd: '/', timeout: 60_000 });
  assert.match(r.stdout, /ALLDONE/, r.stdout + r.stderr);
  const lines = new Map(fs.readFileSync(OUT, 'utf8').split('\n').filter(Boolean).map((l) => { const i = l.indexOf(' | '); return [l.slice(0, i), l.slice(i + 3)]; }));
  const want = [
    ['pty(runuser --pty — 입출력 모두 터미널)', 'help pty', 'std=ttt'],
    ['떼어 냄(키를 표준 입력 파이프로)', 'import --stdin --corp vc-pl-01 --name det-in', 'std=---'],
    ['떼어 냄(출력만 넘김)', 'help det-out', 'std=---'],
    ['터미널 없음(cron · systemd 꼴)', 'help notty', 'std=---'],
  ];
  for (const [name, tag, std] of want) {
    const got = lines.get(tag);
    assert.ok(got, `${name}: 탐침이 돌지 않았다 — ${r.stdout}`);
    assert.equal(got.split(' ')[0], std, `${name}: 그 경로로 돌지 않았다 — ${got}`);
    assert.doesNotMatch(got, /:tty/, `수정 전: ${name} — 내려간 nobody 도구가 fd 3 의 root 터미널을 쥐었다(읽기 · tcsetattr 가능) — ${got}`);
    assert.ok(!got.includes(SECRET), `수정 전: ${name} — root 가 연 파일 fd 가 서비스 계정에 넘어갔다 — ${got}`);
    assert.equal(got, std, `${name}: fd 3 이상이 하나도 없어야 한다(중계 파이프 {vpo}·{vpe} 포함) — ${got}`);
  }
  assert.match(r.stdout, /fdprobe-done help pty/, 'pty 경로 출력은 화면으로');
  assert.match(r.stdout, /fdprobe-done import /, '떼어 낸 실행 출력은 root 가 중계해 화면으로');
  assert.match(fs.readFileSync(LOG1, 'utf8'), /fdprobe-done help det-out/);
  assert.match(fs.readFileSync(LOG2, 'utf8'), /fdprobe-done help notty/);
});

test('② 런처 — Ctrl-C · Ctrl-\\ 뒤에도 도구의 TERM 정리 출력이 보이고(중계는 INT · QUIT 무시) Ctrl-\\ 도 그 세션에 전해 131 로 끝난다(반증 3차 launcher3-2)', { skip: TTY_SKIP }, async () => {
  const F = launcherFixture();
  const key = path.join(F.KD, 'id'); keygen(key);
  const R = rigTool(F, [
    `trap 'echo "tool: got TERM, cleaning up"; echo "cleanup msg (stderr)" >&2; sleep 0.3; echo "cleanup done"; echo after-cleanup >> "$R/$tag.log"; exit 3' TERM`,
    'echo $$ > "$R/$tag.pid"',
    'echo "tool: started"',
    'while :; do sleep 0.1; done',
  ].join('\n'));
  const { spawn } = await import('node:child_process');
  const FILE = path.join(F.d, 'quit-out.log');
  const cases = [
    // [이름, 꼬리표, 보낼 글자, 런처 명령, 기대 종료 코드, 표준 출력이 가는 곳]
    ['Ctrl-C · 키 가져오기(키는 파이프)', 'cint', '\x03', `'${F.L}' import '${key}' --corp vc-pl-01 --name cint`, 130, null],
    ['Ctrl-\\ · 키 가져오기(키는 파이프)', 'cquit', '\x1c', `'${F.L}' import '${key}' --corp vc-pl-01 --name cquit`, 131, null],
    ['Ctrl-\\ · 출력만 넘김(런처 본 셸 — users · otp 꼴)', 'cquit-out', '\x1c', `'${F.L}' help cquit-out > '${FILE}'`, 131, FILE],
  ];
  for (const [name, tag, ch, cmd, want, file] of cases) {
    const pidFile = path.join(R, `${tag}.pid`);
    // 바깥 셸은 INT 에 처리기를 둔다(무시가 아니라 — 무시면 자식이 물려받는다) · QUIT 은 bash 가 늘 무시한다 — 런처의 종료 코드를 볼 수 있게
    const drv = driverFile(F, `drv-${tag}`, ['trap ":" INT', cmd, 'echo "rc=$?"']);
    const ch2 = spawn('script', ['-qec', `bash '${drv}'`, '/dev/null'], { env: ttyEnv(F), cwd: '/' });
    let out = ''; ch2.stdout.on('data', (b) => { out += b; });
    let toolPid = 0;
    try {
      const t0 = Date.now();
      while (!(toolPid = pidsIn(pidFile)[0]) && Date.now() - t0 < 10_000) await new Promise((x) => setTimeout(x, 50));
      assert.ok(toolPid > 0, `${name}: 도구가 시작하지 않았다 — ${out}`);
      await new Promise((x) => setTimeout(x, 300));
      ch2.stdin.write(ch); setTimeout(() => ch2.stdin.end(), 300);   // script 는 입력이 닫혀야 끝난다
      const code = await new Promise((res) => { const k = setTimeout(() => { ch2.kill('SIGKILL'); res('timeout'); }, 15_000); ch2.on('exit', (c) => { clearTimeout(k); res(c); }); });
      const shown = out + (file ? fs.readFileSync(file, 'utf8') : '');
      assert.notEqual(code, 'timeout', `수정 전: ${name} — 런처가 끝나지 않았다(중계만 죽고 도구는 그대로) — ${shown}`);
      assert.match(shown, /tool: got TERM, cleaning up/, `수정 전: ${name} — 중계 cat 이 먼저 죽어 도구의 정리 출력이 사라졌다 — ${shown}`);
      assert.match(shown, /cleanup done/, `${name}: 정리 중 SIGPIPE 로 죽지 않고 끝까지 — ${shown}`);
      assert.match(out, /cleanup msg \(stderr\)/, `${name}: 표준 오류 중계도 — ${out}`);
      assert.match(fs.readFileSync(path.join(R, `${tag}.log`), 'utf8'), /after-cleanup/, `${name}: 도구의 정리가 끝까지 돌았다`);
      assert.match(out, new RegExp(`rc=${want}\\b`), `${name}: 종료 코드 ${want} — ${out}`);
      assert.ok(['gone', 'Z'].includes(procState(toolPid)), `${name}: 도구가 끝났다`);
    } finally {
      reapPids([toolPid]);
      if (ch2.exitCode === null) ch2.kill('SIGKILL');
    }
  }
});

test('② 런처 — 도구가 남긴 자식은 런처가 끝날 때 거두고, 세션을 빠져나간 것도 런처가 끝난 뒤 root 터미널에 쓰지 못한다(반증 3차 launcher3-3)', { skip: TTY_SKIP }, () => {
  const F = launcherFixture();
  const key = path.join(F.KD, 'id'); keygen(key);
  // 남은 자식은 런처가 돌아온 뒤(대본이 표지 파일을 만든 뒤)에 쓴다 — 시각 경주 없이 '런처가 끝난 뒤' 를 본다(20초 넘게 기다리지는 않는다)
  const AFTER = 'for i in $(seq 400); do [ -e "$R/launcher-done" ] && break; sleep 0.05; done';
  const R = rigTool(F, [
    `( ${AFTER}; echo LATE-A-FROM-NOBODY; echo a >> "$R/mark" ) &`,
    'echo $! >> "$R/spids"',
    `( trap '' TERM; ${AFTER}; echo LATE-B-FROM-NOBODY; echo b >> "$R/mark" ) &`,
    'echo $! >> "$R/spids"',
    // 세션을 또 빠져나간 자식 — pkill -s 로 찾지 못한다. 중계 파이프(표준 출력 · 오류)를 쥔 채 런처가 끝난 뒤에 가짜 프롬프트를 쓴다
    `setsid bash -c 'trap "" TERM HUP PIPE; R=$1; echo $$ > "$R/esc"; ${AFTER}; printf "\\n[fake] root@host:~# LATE-C-FROM-NOBODY\\n"; echo c-after-write >> "$R/mark"' _ "$R" &`,
    'echo tool-exit',
  ].join('\n'));
  const drv = driverFile(F, 'drv-strag', [
    't0=$(date +%s%N)',
    `'${F.L}' import '${key}' --corp vc-pl-01 --name strag`,
    'rc=$?; t1=$(date +%s%N)',
    'echo "LRC=$rc MS=$(( (t1 - t0) / 1000000 ))"',
    `for p in $(cat '${R}/spids'); do s=$(awk '{print $3}' /proc/$p/stat 2>/dev/null); echo "SP $p \${s:-gone}"; done`,
    `touch '${R}/launcher-done'`,
    `for i in $(seq 200); do grep -q c-after-write '${R}/mark' 2>/dev/null && break; sleep 0.05; done`,
    'sleep 0.5',
    'echo ROOTEND',
  ]);
  let r;
  try {
    r = spawnSync('script', ['-qec', `bash '${drv}'`, '/dev/null'], { encoding: 'utf8', input: '', env: ttyEnv(F), cwd: '/', timeout: 60_000 });
    const out = r.stdout;
    assert.match(out, /ROOTEND/, out + r.stderr);
    assert.match(out, /tool-exit/, '도구의 출력은 중계된다');
    const m = /LRC=(\d+) MS=(\d+)/.exec(out);
    assert.ok(m, out); assert.equal(m[1], '0', out);
    assert.ok(Number(m[2]) < 6000, `남은 자식을 거두는 유예는 짧다(${m[2]}ms)`);
    const sp = [...out.matchAll(/SP (\d+) (\S+)/g)];
    assert.equal(sp.length, 2, out);
    for (const [, p, st] of sp) assert.ok(['gone', 'Z'].includes(st), `수정 전: 도구가 남긴 자식(${p})이 런처가 끝난 뒤에도 살아 있었다(${st}) — ${out}`);
    assert.doesNotMatch(out, /LATE-[ABC]-FROM-NOBODY/, `수정 전: 런처가 끝난 뒤 서비스 계정 프로세스의 출력이 root 터미널에 찍혔다 — ${out}`);
    const mark = fs.existsSync(path.join(R, 'mark')) ? fs.readFileSync(path.join(R, 'mark'), 'utf8') : '';
    assert.doesNotMatch(mark, /^[ab]$/m, `거둔 자식은 늦은 일을 하지 못했다 — ${mark}`);
    assert.match(mark, /c-after-write/, `세션을 빠져나간 자식은 살아서 쓰기를 시도했다(그래도 화면에 오지 않았다) — ${mark}`);
    assert.match(out, /도구가 끝난 뒤에도 남은 프로세스/, '남은 프로세스를 끝낸 사실을 알린다');
    const held = /세션을 빠져나간 프로세스\(pid ([\d ]+)\)가 출력 파이프를 쥐고 있어 출력 중계를 끝냈습니다/.exec(out);
    assert.ok(held, `중계를 끊은 사실과 쥔 프로세스를 알린다 — ${out}`);
    assert.ok(held[1].split(' ').map(Number).includes(pidsIn(path.join(R, 'esc'))[0]), `쥔 쪽은 세션을 빠져나간 그 자식 — ${held[1]}`);
  } finally {
    reapPids([...pidsIn(path.join(R, 'spids')), ...pidsIn(path.join(R, 'esc'))]);
  }
});

test('② 런처 — 이름(comm)에 \') Z\' · 줄바꿈을 넣어 좀비 흉내를 내는 남은 자식도 거둔다(stat 을 통째로 읽는다 — 반증 3차 launcher3-3 고침의 회귀 방지)', { skip: TTY_SKIP }, () => {
  const F = launcherFixture();
  const spoof = path.join(F.d, 'spoof.py');
  // 출력을 /dev/null 로 돌려 중계는 놓아 주고(런처는 곧 돌아온다) · TERM 을 무시하고 · 이름을 'x) Z\n' 으로 — stat 첫 줄이 '… (x) Z' 가 된다
  fs.writeFileSync(spoof, [
    'import os, signal, sys, time',
    'signal.signal(signal.SIGTERM, signal.SIG_IGN)',
    "n = os.open('/dev/null', os.O_RDWR); os.dup2(n, 1); os.dup2(n, 2)",
    "open('/proc/self/comm', 'w').write('x) Z\\n')",
    'R = sys.argv[1]',
    'for i in range(400):',
    "    if os.path.exists(R + '/launcher-done'): break",
    '    time.sleep(0.05)',
    "open(R + '/mark', 'a').write('d\\n')",
  ].join('\n') + '\n');
  fs.chmodSync(spoof, 0o644);
  const R = rigTool(F, [`python3 -I '${spoof}' "$R" &`, 'echo $! >> "$R/spids"', 'echo tool-exit'].join('\n'));
  const LOG = path.join(F.d, 'spoof.log');
  // 출력만 넘긴 실행(떼어 냄 경로 — pty 경로는 세션을 runuser --pty 가 맡는다)
  const drv = driverFile(F, 'drv-spoof', [
    `'${F.L}' help spoof > '${LOG}'; echo "LRC=$?"`,
    `for p in $(cat '${R}/spids'); do s=$(tr -d '\\n' < /proc/$p/stat 2>/dev/null | sed 's/.*) //' | cut -d' ' -f1); echo "SP $p \${s:-gone}"; done`,
    `touch '${R}/launcher-done'`,
    'sleep 0.5',
    'echo ROOTEND',
  ]);
  try {
    const r = spawnSync('script', ['-qec', `bash '${drv}'`, '/dev/null'], { encoding: 'utf8', input: '', env: ttyEnv(F), cwd: '/', timeout: 60_000 });
    assert.match(r.stdout, /ROOTEND/, r.stdout + r.stderr);
    assert.match(r.stdout, /LRC=0/, r.stdout);
    assert.match(fs.readFileSync(LOG, 'utf8'), /tool-exit/);
    const sp = [...r.stdout.matchAll(/SP (\d+) (\S+)/g)];
    assert.equal(sp.length, 1, r.stdout);
    assert.ok(['gone', 'Z'].includes(sp[0][2]), `stat 첫 줄만 읽으면 이 자식이 좀비로 보여 거두지 않았다 — ${r.stdout}`);
    const mark = fs.existsSync(path.join(R, 'mark')) ? fs.readFileSync(path.join(R, 'mark'), 'utf8') : '';
    assert.equal(mark, '', `거둔 자식은 런처가 끝난 뒤 일을 하지 못했다 — ${mark}`);
  } finally {
    reapPids(pidsIn(path.join(R, 'spids')));
  }
});

test('② 런처 — 중계는 받은 출력을 마저 쓴다: 느린 소비자(| less 꼴)에 넘긴 출력을 시한으로 끊지 않고 · 그 기다림은 Ctrl-C 로 끊긴다(반증 3차 launcher3-3 고침의 회귀 방지)', { skip: TTY_SKIP }, async () => {
  const F = launcherFixture();
  // 도구는 12만 바이트를 쓰고 바로 끝난다 — 소비자가 읽지 않는 동안 그 일부(파이프 · cat 버퍼)는 아직 root 중계에 있다
  rigTool(F, 'head -c 120000 /dev/zero | tr "\\0" x; echo; echo "tool-done $tag" >&2');
  const slow = driverFile(F, 'drv-slow', [`'${F.L}' help slow | ( sleep 2.5; wc -c ); echo "rc=\${PIPESTATUS[0]}"`]);
  const r = spawnSync('script', ['-qec', `bash '${slow}'`, '/dev/null'], { encoding: 'utf8', input: '', env: ttyEnv(F), cwd: '/', timeout: 60_000 });
  assert.match(r.stdout, /^\s*120001\s*$/m, `1초 시한으로 중계를 끊던 판은 65536 바이트만 닿았다 — ${r.stdout}`);
  assert.match(r.stdout, /rc=0/, r.stdout);
  assert.doesNotMatch(r.stdout, /출력 중계를 끝냈습니다/, r.stdout);
  // 소비자가 끝내 읽지 않으면(멈춘 터미널 · 안 넘기는 less) 런처는 기다린다 — Ctrl-C 면 중계를 끊고 130 으로 돌아온다(소비자보다 먼저)
  const { spawn } = await import('node:child_process');
  const stuck = driverFile(F, 'drv-stuck', [
    'trap ":" INT',
    `( '${F.L}' help stuck; echo "rc=$? at $(date +%s%N)" >&2 ) | ( trap '' INT; sleep 4; echo "consumer at $(date +%s%N) got $(wc -c) bytes" >&2 )`,
  ]);
  const ch = spawn('script', ['-qec', `bash '${stuck}'`, '/dev/null'], { env: ttyEnv(F), cwd: '/' });
  let out = ''; ch.stdout.on('data', (b) => { out += b; });
  try {
    const t0 = Date.now();
    while (!/tool-done stuck/.test(out) && Date.now() - t0 < 10_000) await new Promise((x) => setTimeout(x, 50));
    assert.match(out, /tool-done stuck/, out);
    await new Promise((x) => setTimeout(x, 500));
    ch.stdin.write('\x03'); setTimeout(() => ch.stdin.end(), 300);
    const code = await new Promise((res) => { const k = setTimeout(() => { ch.kill('SIGKILL'); res('timeout'); }, 15_000); ch.on('exit', (c) => { clearTimeout(k); res(c); }); });
    assert.notEqual(code, 'timeout', out);
    const rc = /rc=(\d+) at (\d+)/.exec(out); const cons = /consumer at (\d+) got\s+(\d+) bytes/.exec(out);
    assert.ok(rc && cons, out);
    assert.equal(rc[1], '130', out);
    assert.ok(BigInt(rc[2]) < BigInt(cons[1]), `런처는 소비자보다 먼저 돌아왔다(중단으로 기다림을 끊음) — ${out}`);
    assert.match(out, /중단해 출력 중계를 끝냈습니다/, out);
    assert.ok(Number(cons[2]) < 120001, `중단했으니 못 쓴 출력은 버렸다 — ${out}`);
  } finally {
    if (ch.exitCode === null) ch.kill('SIGKILL');
  }
});

// ── 반증 4차(launcher4-1 · 4-2) — 런처 본 셸이 신호로 끝날 때 · 내려간 쪽의 신호 처리 ──────────
test('② 런처 — 런처 본 셸이 TERM · HUP · KILL 로 끝나도 중계를 남기지 않는다: 돌아온 뒤 root 터미널에 서비스 계정 출력이 오지 않는다(키 가져오기 · 출력만 넘김 · pty — 반증 4차 launcher4-1)', { skip: TTY_SKIP }, () => {
  const F = launcherFixture();
  const key = path.join(F.KD, 'id'); keygen(key);
  // 끝없이 찍는 도구(TERM · HUP 은 기본 처리 — 받으면 끝난다). 멈춘 명령을 관리자가 kill 로 끝내는 꼴
  const R = rigTool(F, ['echo $$ > "$R/$tag.pid"', 'i=0; while :; do i=$((i + 1)); echo "nobody-tick-$tag-$i"; sleep 0.2; done'].join('\n'));
  const cases = [
    // [이름, 꼬리표, 신호, 런처 명령, 기대 종료 코드, 지켜보는 초]
    ['키 가져오기(키는 파이프 — 예전 판은 파이프라인 하위 셸) · TERM', 'k-term', 'TERM', `'${F.L}' import '${key}' --corp vc-pl-01 --name k-term`, 143, 1.2],
    ['키 가져오기 · HUP', 'k-hup', 'HUP', `'${F.L}' import '${key}' --corp vc-pl-01 --name k-hup`, 129, 1.2],
    ['출력만 터미널(본 셸 — users · otp 꼴) · TERM', 'o-term', 'TERM', `'${F.L}' help o-term`, 143, 1.2],
    ['pty(runuser --pty — 입출력 모두 터미널) · TERM', 'p-term', 'TERM', `'${F.L}' help p-term <&0`, 143, 1.2],
    // trap 이 돌지 않는 SIGKILL — 중계 · runuser --pty 는 부모(본 셸)가 죽으면 함께 끝난다(PR_SET_PDEATHSIG). runuser 는 TERM 을 받아 자식을 끝내고 2초 뒤 스스로 끝난다
    ['키 가져오기 · KILL', 'k-kill', 'KILL', `'${F.L}' import '${key}' --corp vc-pl-01 --name k-kill`, 137, 1.2],
    ['출력만 터미널 · KILL', 'o-kill', 'KILL', `'${F.L}' help o-kill`, 137, 1.2],
    ['pty · KILL', 'p-kill', 'KILL', `'${F.L}' help p-kill <&0`, 137, 2.8],
  ];
  const lines = [];
  for (const [, tag, sig, cmd, , watch] of cases) {
    lines.push(
      // 뒤에 띄워 그 pid(런처 본 셸)에만 신호를 보낸다 — 다른 터미널에서 'kill <런처 pid>' 한 것과 같다
      `${cmd} &`, 'lp=$!',
      `for i in $(seq 200); do [ -s '${R}/${tag}.pid' ] && break; sleep 0.05; done`,
      'sleep 0.6',
      `kill -${sig} "$lp"`,
      'wait "$lp"; lrc=$?',
      `echo "LRC ${tag} $lrc"`,
      `echo "AFTER ${tag}"`,
      `sleep ${watch}`,
      `t=$(cat '${R}/${tag}.pid'); s=$(awk '{print $3}' "/proc/$t/stat" 2>/dev/null); echo "TOOL ${tag} \${s:-gone}"`,
      // 이 터미널 세션에 남은 살아 있는 프로세스(대본 자신 · 좀비 말고 — 부모가 죽은 좀비는 init 이 거둔다: 이 컨테이너의 1번은 거두지 않는다) —
      //   예전 판은 keys 하위 셸 · 중계 cat · runuser(--pty)가 남았다
      `for p in $(pgrep -s 0); do [ "$p" = "$$" ] && continue; st=$(sed 's/.*) //' "/proc/$p/stat" 2>/dev/null | cut -d' ' -f1); [ -n "$st" ] && [ "$st" != Z ] && echo "$p $st $(tr '\\0' ' ' < "/proc/$p/cmdline" 2>/dev/null)"; done > '${R}/${tag}.sess'`,
      `echo "END ${tag}"`,
      // 수정 전 판에서 남은 것은 다음 경우를 흐리지 않게 끝낸다
      `for p in $(cut -d' ' -f1 '${R}/${tag}.sess'); do kill -KILL "$p" 2>/dev/null; done; kill -KILL "$t" 2>/dev/null; sleep 0.3`,
    );
  }
  lines.push('echo ROOTEND');
  const drv = driverFile(F, 'drv-mainterm', lines);
  const tools = () => cases.map(([, tag]) => pidsIn(path.join(R, `${tag}.pid`))[0]).filter(Boolean);
  try {
    const r = spawnSync('script', ['-qec', `bash '${drv}'`, '/dev/null'], { encoding: 'utf8', input: '', env: ttyEnv(F), cwd: '/', timeout: 90_000 });
    const out = r.stdout;
    assert.match(out, /ROOTEND/, out + r.stderr);
    for (const [name, tag, , , want] of cases) {
      const a = out.indexOf(`AFTER ${tag}`); const e = out.indexOf(`END ${tag}`, a);
      assert.ok(a >= 0 && e > a, `${name}: 표지가 없다 — ${out}`);
      assert.match(out.slice(0, a), new RegExp(`nobody-tick-${tag}-1\\b`), `${name}: 도구가 돌았고 출력이 중계됐다 — ${out}`);
      const win = out.slice(a, e);
      assert.doesNotMatch(win, /nobody-tick-/, `수정 전: ${name} — 런처 본 셸이 끝난(root 가 돌아온) 뒤에도 서비스 계정 출력이 root 터미널에 왔다 — ${win}`);
      const left = fs.readFileSync(path.join(R, `${tag}.sess`), 'utf8').trim();
      assert.equal(left, '', `수정 전: ${name} — 런처가 끝난 뒤 이 터미널 세션에 root 프로세스(하위 셸 · 중계 · runuser)가 남았다 — ${left}`);
      assert.match(out, new RegExp(`TOOL ${tag} (gone|Z)\\b`), `${name}: 도구가 끝났다 — ${out}`);
      assert.match(out, new RegExp(`LRC ${tag} ${want}\\b`), `${name}: 종료 코드 ${want} — ${out}`);
    }
  } finally {
    reapPids(tools());
  }
});

test('② 런처 — 내려간 쪽은 INT · QUIT 을 무시로 물려받지 않는다(vp_drop_exec 의 exec 가 되돌린다 — 그래서 런처는 SIGTERM 으로 전한다: 주석 · 근거 정정, 반증 4차 launcher4-2)', { skip: TTY_SKIP }, () => {
  const F = launcherFixture();
  const key = path.join(F.KD, 'id'); keygen(key);
  // bash 는 스스로 SIGQUIT 을 무시한다(SigIgn 4 — 실측) — 그래서 bash 자신이 아니라 exec 한 awk 로 본다(exec 는 bash 가 시작할 때 물려받은 처리로 되돌린다)
  const R = rigTool(F, `exec awk '/^SigIgn:/ { print $2 }' /proc/self/status > "$R/$tag.sig"`);
  const LOG = path.join(F.d, 'sig-out.log'); const LOG2 = path.join(F.d, 'sig-notty.log');
  const drv = driverFile(F, 'drv-sig', [
    `'${F.L}' import '${key}' --corp vc-pl-01 --name s-keys`,
    `'${F.L}' help s-out > '${LOG}'`,
    `'${F.L}' help s-pty`,
    `setsid -w '${F.L}' help s-notty </dev/null > '${LOG2}' 2>&1`,
    'echo ALLDONE',
  ]);
  const r = spawnSync('script', ['-qec', `bash '${drv}'`, '/dev/null'], { encoding: 'utf8', input: '', env: ttyEnv(F), cwd: '/', timeout: 60_000 });
  assert.match(r.stdout, /ALLDONE/, r.stdout + r.stderr);
  const want = [
    ['떼어 냄(키를 표준 입력 파이프로)', 's-keys'],
    ['떼어 냄(출력만 넘김)', 's-out'],
    ['pty', 's-pty'],
    ['터미널 없음', 's-notty'],
  ];
  for (const [name, tag] of want) {
    const f = path.join(R, `${tag}.sig`);
    assert.ok(fs.existsSync(f), `${name}: 도구가 돌지 않았다 — ${r.stdout}`);
    const ign = BigInt(`0x${fs.readFileSync(f, 'utf8').trim()}`);
    assert.equal(ign & (1n << 1n), 0n, `수정 전: ${name} — 도구가 SIGINT 를 무시로 물려받았다(SigIgn ${ign.toString(16)})`);
    assert.equal(ign & (1n << 2n), 0n, `수정 전: ${name} — 도구가 SIGQUIT 을 무시로 물려받았다(SigIgn ${ign.toString(16)})`);
  }
  // 주석이 동작과 맞는다 — '무시로 물려받는다' 를 근거로 적지 않는다
  const fn = fs.readFileSync(LIB, 'utf8');
  const body = fn.slice(fn.indexOf('vp_as_user() {'), fn.indexOf('\n}\n', fn.indexOf('vp_as_user() {')));
  assert.doesNotMatch(body, /^\s*# 뒤에 띄운 명령은 SIGINT · SIGQUIT 을 무시로 물려받는다/m, '반증 4차 launcher4-2 — 사실이 아닌 근거 주석');
});

test('② 설치 — 확인 사본이 있을 때만 vmware-portal-keys 를 만든다(vp_install_root_tools 를 실제로)', { skip: ROOT_ONLY }, () => {
  const mk = (anchor) => {
    const d = freshDir('inst');
    const sdir = path.join(d, 'pkg'); fs.mkdirSync(path.join(sdir, 'runtime/node/bin'), { recursive: true });
    fs.writeFileSync(path.join(sdir, 'runtime/node/bin/node'), `#!/bin/sh\nexec '${process.execPath}' "$@"\n`); fs.chmodSync(path.join(sdir, 'runtime/node/bin/node'), 0o755);
    fs.mkdirSync(path.join(sdir, 'app/server/src/upgrade'), { recursive: true });
    if (anchor) fs.writeFileSync(path.join(sdir, 'app/server/src/upgrade/verifyCli.js'), '');
    fs.writeFileSync(path.join(sdir, 'app/server/package.json'), '{}');
    const prefix = path.join(d, 'opt/vp'); fs.mkdirSync(prefix, { recursive: true });
    const env = { ...process.env, VP_ROOT_TOOLS_BASE: path.join(d, 'tb') };
    const r = bash('vp_install_root_tools "$@"', [prefix, sdir, 'nobody', 'vp-keys-svc', path.join(d, 'cfg')], env);
    const tools = path.join(d, 'tb', prefix);
    return { rc: r.status, err: r.stderr, has: (n) => fs.existsSync(path.join(tools, n)), owner: (n) => fs.statSync(path.join(tools, n)).uid };
  };
  const a = mk(true);
  assert.equal(a.rc, 0, a.err); assert.ok(a.has('vmware-portal-keys')); assert.equal(a.owner('vmware-portal-keys'), 0, 'root 소유 사본');
  const b = mk(false);
  assert.equal(b.has('vmware-portal-keys'), false, '확인 사본(root 소유 node)이 없으면 키 파일을 열 길이 없어 걸지 않는다'); assert.ok(b.has('vmware-portal-users'));
});

test('② 런처 — 생성물: keys 런처만 이 분기를 갖고 · 함수는 라이브러리 정의 그대로(declare -f)', () => {
  const lib = fs.readFileSync(LIB, 'utf8');
  assert.match(lib, /keys\) tool=ssh-key-import\.sh ;;/);
  assert.match(lib, /declare -f [^\n]*vp_path_controllers vp_path_controllers_text/);
  // 확인 사본이 있을 때만 keys 런처를 만든다(anchor 블록 안)
  const blk = lib.slice(lib.indexOf('vp_install_root_tools() {'));
  const anchorIf = blk.indexOf('if [[ $anchor_rc -eq 0 ]]; then');
  const keysAt = blk.indexOf('vmware-portal-keys" keys');
  const fi = blk.indexOf('\n  fi\n', blk.indexOf('vmware-portal-verify" verify'));
  assert.ok(anchorIf > 0 && keysAt > anchorIf && keysAt < fi, 'keys 런처는 확인 사본 블록 안');
  // 반증 3차: 권한 내리기 도우미도 싣는다 — 생성된 런처의 정의가 라이브러리 정의와 글자 그대로 같다(사본 두 벌 금지)
  const HELPERS = ['vp_drop_exec', 'vp_own_child', 'vp_sess_left', 'vp_sess_kill', 'vp_pipe_holders', 'vp_fwd_sig', 'vp_abs_tool', 'vp_as_user'];   // 반증 11k Q1: 도구 찾기 판정 하나도 싣는다
  assert.match(lib, new RegExp(`declare -f ${HELPERS.join(' ')} `));
  const out = path.join(freshDir('gen'), 'vmware-portal-keys');
  const g = bash(`vp_write_launcher "$@"; for f in ${HELPERS.join(' ')}; do declare -f "$f"; done > "$1.lib"`, [out, 'keys', '/opt/vp', 'nobody', 'vp-svc', '/etc/vp', '/usr/local/libexec/vp/opt/vp']);
  assert.equal(g.status, 0, g.stderr);
  const gen = fs.readFileSync(out, 'utf8');
  const defs = fs.readFileSync(`${out}.lib`, 'utf8').split(/(?=^vp_[a-z_]+ \(\) $)/m).filter((x) => x.trim());
  assert.equal(defs.length, HELPERS.length);
  for (const d of defs) assert.ok(gen.includes(d.trimEnd()), `런처가 라이브러리 정의를 그대로 싣지 않았다 — ${d.split('\n')[0]}`);
  assert.equal(spawnSync('bash', ['-n', out]).status, 0, '생성된 런처는 문법이 맞다');
  // 세 경로 모두 fd 3 이상을 닫고 내려간다 · 중계는 INT · QUIT 무시 — 예전 꼴(그대로 runuser · "${drop[@]}" 실행 · 맨 cat 중계)이 남지 않는다
  const fn = lib.slice(lib.indexOf('vp_as_user() {'), lib.indexOf('\n}\n', lib.indexOf('vp_as_user() {')));
  // v3.84.0 병합: 권한을 내리는 명령 앞에 환경 이름 떼기(envx — 보안 잔여 11-27 G2 후속 T-3)가 붙는다 — pty 경로는 env → pdeathsig → runuser 순
  // v3.84.0 CI(G2c rc=127): runuser · setpriv 는 확인한 절대 경로("$vpru" · "$vpsp")로 부른다 — 맨 이름은 env 가 내보낸 PATH 로 다시 찾는다
  assert.match(fn, /\n\s*vp_drop_exec "\$\{envx\[@\]\}" "\$\{pdt\[@\]\}" "\$vpru" -u "\$u" --pty -- "\$@" <&0 &\n\s*pid=\$!\n/, 'pty 경로 — 뒤에 띄워 본 셸이 기다리고 신호를 전한다(반증 4차 launcher4-1 — 예전 \'( … )\' 전경 실행은 본 셸이 TERM 에 바로 끝났다) · 표준 입력은 터미널 그대로');
  assert.match(fn, /\( vp_drop_exec "\$\{drop\[@\]\}" "\$@" \)/, '터미널 없음 경로');
  assert.equal(fn.match(/vp_drop_exec setsid --wait "\$\{drop\[@\]\}" "\$@"/g)?.length, 2, '떼어 냄 경로 둘(표준 입력 /dev/null · 파이프)');
  assert.doesNotMatch(fn.replace(/vp_drop_exec [^\n]*/g, ''), /"\$vpru" -u "\$u" --pty|runuser -u "\$u"|"\$\{drop\[@\]\}" "\$@"/, 'vp_drop_exec 를 거치지 않는 권한 내림이 없다');
  assert.equal(fn.match(/>\(trap '' INT QUIT; /g)?.length, 2, '중계 cat 둘 다 INT · QUIT 무시');
  assert.match(fn, /exec \{vpe\}> >\(trap '' INT QUIT; exec \{vpo\}>&-; exec "\$\{pdk\[@\]\}" cat >&2\)/, '둘째 중계는 첫 중계의 쓰는 끝을 닫는다(쥔 쪽 확인이 중계끼리를 세션 밖 쓰는 쪽으로 오인하지 않게)');
  // 반증 4차 launcher4-1: 신호 trap 은 두 경로 모두 띄우기 전에 · 기다림 고리는 vp_own_child 로 · keys 런처는 vp_as_user 를 본 셸에서 부른다
  const TRAPS = "trap 'vp_fwd_sig INT' INT; trap 'vp_fwd_sig QUIT' QUIT; trap 'vp_fwd_sig TERM' TERM; trap 'vp_fwd_sig HUP' HUP";
  const ptyAt = fn.indexOf('vp_drop_exec "${envx[@]}" "${pdt[@]}" "$vpru" -u "$u" --pty'); const detAt = fn.indexOf('vp_drop_exec setsid --wait');
  const t1 = fn.indexOf(TRAPS); const t2 = fn.indexOf(TRAPS, t1 + 1);
  assert.ok(t1 > 0 && t1 < ptyAt && t2 > ptyAt && t2 < detAt, '두 경로 모두 띄우기 전에 trap 을 건다');
  assert.equal(fn.match(/\[\[ -z "\$vpfwd" \]\] \|\| vp_fwd_sig "\$vpfwd"/g)?.length, 2, '띄우는 사이에 온 신호는 띄운 직후 전한다');
  assert.equal(fn.match(/while :; do wait "\$pid"; rc=\$\?; vp_own_child "\$pid" \|\| break; done/g)?.length, 2, '기다림 고리는 vp_own_child 로 끝을 본다');
  assert.doesNotMatch(fn, /kill -0 "\$pid"/, '거둔 번호를 다른 프로세스가 받으면 끝나지 않던 kill -0 고리');
  const keysBody = lib.slice(lib.indexOf('if [[ "$KIND" == keys && "${1:-}" == import ]]; then'), lib.indexOf('\nBODY\n'));
  assert.doesNotMatch(keysBody.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n'), /\|\s*vp_as_user/, 'keys 런처가 vp_as_user 를 파이프라인 하위 셸에서 부르지 않는다(그 trap 이 본 셸에 없다)');
  assert.match(keysBody, /\n\s*vp_as_user "\$SERVICE_USER" [^\n]* import --stdin "\$\{REST\[@\]\}" < <\(printf '%s\\n' "\$BODY" 2>\/dev\/null\)\n/, 'keys 는 본 셸에서 · 키는 프로세스 대체로');
});

// ── 병합 반증(3.84.0 — merge-refute1 M5 · M6 · 범위 밖 로캘) — keys 런처가 실제로 넘기는 환경 · 키 파일 길 판정의 로캘 ──────────
test('② 런처 — keys 도구는 root 셸의 export 를 받지 않는다: SECRETS_KEY(포탈 키 · root 셸 값 둘 다) · 식별자가 아닌 이름 · 함수 글자 없음 · bash -p 로 돈다(목록 · 키 가져오기 두 길 — 병합 반증 M5 · M6)', { skip: ROOT_ONLY }, () => {
  const F = launcherFixture();
  const PREFIX = path.join(F.d, 'opt/vp');
  // 도구 자리에 받은 환경을 찍는 가짜(서비스 계정 소유 — 앱 트리와 같은 상태). 키 가져오기 길이면 표준 입력의 첫 줄도.
  const tool = path.join(PREFIX, 'app/ssh-key-import.sh');
  fs.writeFileSync(tool, [
    '#!/bin/bash',
    'in=""; if [[ "${1:-}" == import ]]; then IFS= read -r in || true; fi',
    'p=0; [[ $- == *p* ]] && p=1',
    'printf \'@@{"uid":%s,"sk":%s,"p":%s,"odd":%s,"bf":%s,"leak":%s,"args":"%s","in":"%s"}\\n\' "$(id -u)" "$([[ -n "${SECRETS_KEY+x}" ]] && echo 1 || echo 0)" "$p" "$(env | grep -c \'^A-B=\')" "$(env | grep -c \'^BASH_FUNC_\')" "$(env | grep -c \'root-secret\')" "$*" "${in:0:36}"',
  ].join('\n'));
  fs.chmodSync(tool, 0o755); fs.chownSync(tool, NB.uid, NB.gid);
  // 포탈 키(portal.env — root:root 0600 · otp · users 런처라면 넘겼을 값)
  fs.writeFileSync(path.join(F.CFG, 'portal.env'), 'SECRETS_KEY=portal-key-0123456789abcdef0123\n', { mode: 0o600 });
  const env = { ...process.env, VP_ROOT_TOOLS_BASE: path.join(F.d, 'none'), SECRETS_KEY: 'root-shell-key-0123456789abcdef', 'A-B': 'root-secret', 'BASH_FUNC_which%%': '() { echo hi; }' };
  const run = (args) => spawnSync(F.L, args, { encoding: 'utf8', input: '', env, cwd: '/' });
  const out = (r) => { const l = String(r.stdout || '').split('\n').find((x) => x.startsWith('@@{')); assert.ok(l, `도구가 돌았다: ${r.stdout}\n${r.stderr}`); return JSON.parse(l.slice(2)); };
  const ls = out(run(['list']));
  assert.deepEqual([ls.uid, ls.sk, ls.p, ls.odd, ls.bf, ls.leak, ls.args], [NB.uid, 0, 1, 0, 0, 0, 'list'], `목록: ${JSON.stringify(ls)}`);
  const key = path.join(F.KD, 'id_ed25519'); keygen(key);
  const im = out(run(['import', key, '--corp', 'vc-pl-01']));
  assert.deepEqual([im.uid, im.sk, im.p, im.odd, im.bf, im.leak, im.args], [NB.uid, 0, 1, 0, 0, 0, 'import --stdin --corp vc-pl-01'], `키 가져오기: ${JSON.stringify(im)}`);
  assert.match(im.in, /^-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/, '키는 표준 입력으로 넘어간다(대조 — 키 가져오기 길을 실제로 탔다)');
});

// 병합 반증 2 N2(재현): 이 시험은 root 전용으로 건너뛰어, 비 root(CI 조건)에서는 LC_ALL=C 를 지운 변이가 살았다 — root 가 필요 없다(nobody 로 통과 · 변이 검출 확인).
test('② vp_path_controllers — 파일 종류(%F)를 C 로캘로 읽는다: 번역된 stat 이어도 sticky 폴더 · 링크 길 판정이 같다(병합 반증 범위 밖 지적 · root 불필요)', () => {
  const d = freshDir('loc');
  const fake = path.join(d, 'bin'); fs.mkdirSync(fake);
  const real = spawnSync('sh', ['-c', 'command -v stat'], { encoding: 'utf8' }).stdout.trim();
  // C 가 아닌 로캘이면 파일 종류를 번역해 찍는 stat(한글 로캘 + 번역 파일이 깔린 호스트의 모양)
  fs.writeFileSync(path.join(fake, 'stat'), `#!/bin/bash\nout="$('${real}' "$@")" || exit $?\nif [[ "\${LC_ALL:-}" != C ]]; then out="\${out//symbolic link/심볼릭 링크}"; out="\${out//directory/디렉터리}"; fi\nprintf '%s\\n' "$out"\n`);
  fs.chmodSync(path.join(fake, 'stat'), 0o755);
  const st = path.join(d, 'sticky'); fs.mkdirSync(st); fs.chmodSync(st, 0o1777);
  const f = path.join(st, 'k'); fs.writeFileSync(f, 'x', { mode: 0o600 });
  fs.symlinkSync(st, path.join(d, 'ln'));
  const env = { ...process.env, PATH: `${fake}:${process.env.PATH}`, LC_ALL: 'ko_KR.UTF-8', LANG: 'ko_KR.UTF-8' };
  // 대조: 가짜 stat 이 정말 번역한다(헛통과 방지)
  assert.match(spawnSync('bash', ['-c', 'stat -c %F "$1"', '_', st], { encoding: 'utf8', env }).stdout, /디렉터리/);
  for (const p of [f, path.join(d, 'ln', 'k')]) {
    const r = bash('vp_path_controllers "$1"', [p], env);
    assert.equal(r.status, 0, `${p}: sticky 폴더 · 링크 길은 판정한다(번역된 종류로 '쓸 수 있는 폴더' 로 거절하지 않는다) — ${r.stdout}${r.stderr}`);
  }
});

// 병합 반증 2 N2(재현): keys 런처 환경 시험(② 위)은 root · setpriv 가 있어야 돌아, 비 root(CI 조건)에서는 keys 의 'unset SECRETS_KEY' 삭제(Y1) ·
//   무조건 unset(Y3 — otp · users 도구가 봉인된 OTP 키를 못 연다)이 살았다. 런처 본문의 키 전달 구간을 **그대로 떼어 실행**한다(root 불필요 — 권한을 내리는 일 없이
//   구간이 남기는 환경만 본다). 구간 = otp · users 분기부터 내리기 전 정리(vp_env_scrub) 직전까지 — 정리 앞 어디에 unset 을 끼워도 이 구간에 든다.
test('② 런처 키 전달 구간 — otp · users 는 portal.env 키를 넘기고 keys 는 root 셸 값까지 뗀다(구간을 실제로 실행 · root 불필요 — 병합 반증 2 N2)', () => {
  const lib = fs.readFileSync(LIB, 'utf8');
  const segs = lib.match(/\nif \[\[ "\$KIND" == otp \|\| "\$KIND" == users \]\]; then\n[\s\S]*?\n(?=vp_env_scrub \|\| exit 126\n)/g) || [];
  assert.equal(segs.length, 1, '런처 본문에 키 전달 구간이 하나(내리기 전 정리 앞)');
  const seg = segs[0];
  assert.match(seg, /export SECRETS_KEY="\$VP_SKEY"/, '시험 전제: 키를 넘기는 문장이 이 구간에 있다');
  assert.equal((lib.match(/\bunset SECRETS_KEY\b/g) || []).length, 1, "'unset SECRETS_KEY' 는 런처 전체에 하나(이 구간의 keys 분기) — 정리 뒤에 따로 떼는 판은 otp · users 도 막는다");
  assert.ok(seg.includes('unset SECRETS_KEY'), '그 하나는 이 구간 안에 있다');
  const d = freshDir('kseg'); const tool = path.join(d, 'tool.sh'); fs.writeFileSync(tool, '#!/bin/bash\n', { mode: 0o755 });
  const stub = [
    'id() { if [[ "${1:-}" == -u ]]; then echo 4242; else echo "uid=4242(svc)"; fi; }',   // 서비스 계정은 root 가 아니다(내리는 길 — root 서비스 갈래로 빠지지 않게)
    'vp_anchor_ok() { return 1; }',
    'vp_launcher_secrets_key() { printf "portal-key-0123456789abcdef"; }',               // portal.env(root:root)에서 root 가 읽은 값의 자리
    `APP_TOOL=${JSON.stringify(tool)}; SERVICE_USER=svc; SERVICE_NAME=vp; CONFIG_DIR=${JSON.stringify(d)}; TOOLS=${JSON.stringify(path.join(d, 'none'))}`,
  ].join('\n');
  const tail = `if [[ -n "\${SECRETS_KEY+x}" ]]; then printf '@@set:%s\\n' "$SECRETS_KEY"; else printf '@@unset:\\n'; fi`;
  const got = {};
  for (const kind of ['otp', 'users', 'keys']) {
    const r = spawnSync('bash', ['-c', `set -euo pipefail\n${stub}\nKIND=${kind}\n${seg}\n${tail}`], { encoding: 'utf8', cwd: d, env: { ...process.env, SECRETS_KEY: 'root-shell-key-0123456789abcdef' } });
    assert.equal(r.status, 0, `${kind}: 구간이 끝까지 돈다 — ${r.stderr}`);
    got[kind] = (String(r.stdout).split('\n').find((l) => l.startsWith('@@')) || '').slice(2);
  }
  assert.deepEqual(got, { otp: 'set:portal-key-0123456789abcdef', users: 'set:portal-key-0123456789abcdef', keys: 'unset:' },
    'otp · users 는 portal.env 키(root 셸 값이 아니라) · keys 는 아무 키도 받지 않는다(root 셸이 export 한 값까지 — 병합 반증 M6)');
});

test('③ 설치 · 패키지 — install.sh 링크 · build-package 복사 · 래퍼는 root 직접 실행을 런처로 돌린다', () => {
  const inst = fs.readFileSync(path.join(ROOT, 'packaging/offline/install.sh'), 'utf8');
  assert.match(inst, /if \[\[ -x "\$APP_DST\/ssh-key-import\.sh" \]\]; then vp_link vmware-portal-keys vmware-portal-keys /);
  const bp = fs.readFileSync(path.join(ROOT, 'packaging/offline/build-package.sh'), 'utf8');
  assert.match(bp, /cp "\$REPO_ROOT\/ssh-key-import\.sh" "\$APP\/ssh-key-import\.sh" && chmod 0755/);
  const sh = fs.readFileSync(path.join(ROOT, 'ssh-key-import.sh'), 'utf8');
  assert.match(sh, /if \[\[ "\$\(id -u\)" -eq 0 && "\$\{VP_LAUNCHER:-\}" != 1 \]\]; then/);
  assert.match(sh, /exec "\$ROOT_TOOL" "\$@"/);
  assert.ok(!/runuser|setpriv/.test(sh), '앱 트리 래퍼는 권한을 직접 바꾸지 않는다(경계는 root 소유 런처)');
});
