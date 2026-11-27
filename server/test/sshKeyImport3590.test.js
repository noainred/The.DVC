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
after(() => fs.rmSync(base, { recursive: true, force: true }));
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
