/**
 * dbg6 I — install.sh 교체 구간의 두 가정을 구조에서 없앤 것(반증 5회차 M-1 · L-1 ~ L-5).
 *
 *  구조 1  '들어간 곳이 맞는가' 를 경로 **글자**(pwd -P · readlink)로 견주지 않는다 — 이름을 lstat(링크 아님) · 들어간 곳의 장치:inode · '..' 의 장치:inode
 *          (vp_enter_child — 설치 폴더 · 작업 폴더 · 설정 이전이 같은 함수). 글자 대조는 모양마다 어긋났다: 위 폴더가 '/' 면 '//이름'(4회차 M-1),
 *          길에 '/' 로 가는 링크가 있으면 bash pwd -P 가 '//portal'(5회차 L-3).
 *  구조 2  '( umask 077; mkdir ) 이 0700 을 만든다' 고 보지 않는다 — 만든 뒤 들어가 소유를 확인하고 권한을 **직접** 0700 으로 닫은(특수 비트 · ACL 지움) 다음
 *          확인하고, **그 뒤에** 비었는지 본다. setgid(4회차 M-2) · 기본 ACL(5회차 M-1 — 커널이 umask 를 무시)에서 늘 멈추던 것.
 *
 * ⚠ install.sh 는 통째로 실행하지 않는다. 경로 모양은 호스트의 / 를 건드리지 않게 **사설 마운트 이름공간 + tmpfs 임시 루트 + chroot** 안에서 교체 구간 줄을
 *   그대로 돌린다(root 만). 안전장치(반증 5회차 L-5): 안쪽은 임시 루트의 표지 파일을 확인하고 아니면 아무것도 하지 않고 실패 · 호스트 /usr 등은 읽기 전용 바인드 ·
 *   시험 전후 호스트 '/' 목록과 마운트 수가 같다는 단언 · 정리 전에 임시 폴더 아래에 남은 마운트가 없는지 확인(있으면 지우지 않는다).
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { nsDevMountLines, devState } from './_nsDev.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const INSTALL = fs.readFileSync(path.join(ROOT, 'packaging/offline/install.sh'), 'utf8');
const LIB = path.join(ROOT, 'packaging/offline/release-verify-lib.sh');
const IS_ROOT = typeof process.getuid === 'function' && process.getuid() === 0;
const BASE = fs.mkdtempSync(path.join(process.env.DVC_TEST_ORIG_TMPDIR || os.tmpdir(), 'ossec-dbg6i-'));
fs.chmodSync(BASE, 0o755);
/** 지금 프로세스(호스트 이름공간)에서 BASE 아래에 걸린 마운트 — 남아 있으면 지우지 않는다(바인드된 /usr 안을 지우지 않게) */
const mountsUnder = (dir) => fs.readFileSync('/proc/self/mounts', 'utf8').split('\n').map((l) => l.split(' ')[1]).filter((m) => m && (m === dir || m.startsWith(`${dir}/`)));
after(() => {
  const left = mountsUnder(BASE);
  if (left.length) { console.error(`[ossecDbg6I] ${BASE} 아래에 마운트가 남아 지우지 않습니다: ${left.join(' ')}`); return; }
  try { fs.rmSync(BASE, { recursive: true, force: true }); } catch { /* */ }
});
let seq = 0;
const tmp = (p) => { const d = path.join(BASE, `${p}${++seq}`); fs.mkdirSync(d, { recursive: true }); fs.chmodSync(d, 0o755); return d; };
function mk(dir, files) {
  for (const f of files) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), 'x'); }
  return dir;
}
function region(from, to) {
  const a = INSTALL.indexOf(`\n${from}`);
  const b = INSTALL.indexOf(`\n${to}`, a + 1);
  assert.ok(a >= 0 && b > a, `install.sh 구간을 찾지 못했다: ${from} ~ ${to}`);
  return INSTALL.slice(a + 1, b + 1);
}
function shellFn(text, name) {
  const a = text.indexOf(`\n${name}() {`);
  if (a < 0) return null;
  const b = text.indexOf('\n}\n', a + 1);
  return b < 0 ? null : text.slice(a + 1, b + 2);
}
const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
const SWAP = region('# 2) Runtime', '# 4) Config');
// dbg10 I: vp_prefix_parent_ok · vp_enter_child 는 release-verify-lib.sh 에 있다(구간 실행은 그 파일을 source 한다 · uninstall.sh 와 같은 함수 하나)
const LIBTXT = fs.readFileSync(LIB, 'utf8');
const DEPS = ['vp_check_prefix', 'vp_prefix_dir_ok'].map((n) => shellFn(INSTALL, n)).join('\n');
// 사용자 결정 D1(dbg10 I): 위 길 판정은 install.sh 맨 앞(서명 확인 · 계정 단계 전)으로 옮겼다 — 그 블록을 그대로 꺼내 구간 앞에 붙인다(--allow-shared-parent 로 계속하는 갈래)
const GATE = (() => { const a = INSTALL.indexOf('\nVP_E=0; vp_prefix_parent_ok "$PREFIX" || VP_E=$?\n'); assert.ok(a > 0, '위 길 판정 블록'); return INSTALL.slice(a + 1, INSTALL.indexOf('\nfi\n', a + 1) + 4); })();
const T = 1764900000;
const works = (dir) => fs.readdirSync(dir).filter((n) => n.startsWith('.vp-install.'));
const strip = (t) => t.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');

function env({ withOld = true, owner = null } = {}) {
  const d = tmp('e');
  const pkg = mk(path.join(d, 'pkg'), ['runtime/node/bin/node', 'app/package.json', 'app/server/src/index.js']);
  fs.writeFileSync(path.join(pkg, 'runtime/node/bin/node'), 'NEW-NODE');
  fs.writeFileSync(path.join(pkg, 'app/package.json'), 'NEW-APP');
  const par = path.join(d, 'par'); fs.mkdirSync(par); fs.chmodSync(par, 0o755);
  const prefix = path.join(par, 'p');
  if (withOld) {
    mk(prefix, ['runtime/node/bin/node', 'app/package.json']);
    fs.chmodSync(prefix, 0o755);
    fs.writeFileSync(path.join(prefix, 'runtime/node/bin/node'), 'OLD-NODE');
    fs.writeFileSync(path.join(prefix, 'app/package.json'), 'OLD-APP');
    if (owner != null) spawnSync('chown', ['-R', `${owner}:${owner}`, prefix]);
  }
  return { d, pkg, par, prefix, log: path.join(d, 'log') };
}
function run(e, shim = '', pre = '') {
  const dateShim = `date() { if [[ "\${1-}" == "+%s" ]]; then echo "${T}"; else command date "$@"; fi; }`;
  const script = `set -euo pipefail\numask 022\nsource ${JSON.stringify(LIB)}\n${DEPS}\n${dateShim}\n${shim}\nSCRIPT_DIR="$1"; PREFIX="$2"; LOG="$3"\nVP_PREFIX=""; vp_check_prefix "$PREFIX" || exit 9; PREFIX="$VP_PREFIX"\n${pre}\n${SWAP}\necho "BAK=$BAK"`;
  return spawnSync('bash', ['-c', script, '_', e.pkg, e.prefix, e.log], { encoding: 'utf8' });
}
function newPlaced(prefix, label) {
  assert.equal(read(path.join(prefix, 'runtime/node/bin/node')), 'NEW-NODE', `${label} — 새 런타임`);
  assert.equal(read(path.join(prefix, 'app/package.json')), 'NEW-APP', `${label} — 새 앱`);
  assert.deepEqual(works(prefix), [], `${label} — 작업 폴더를 남기지 않음`);
}

/* ── 구조 1 — 경로 글자 대조가 없다(정적) ─────────────────────────────────────────────────────────────── */
test('구조 1 정적 — 교체 구간 · 4) 설정 이전이 pwd -P · readlink 결과를 판정에 쓰지 않는다 · 들어가기는 vp_enter_child 하나', () => {
  const code = strip(SWAP) + strip(region('# 4) Config', '# 5) Permissions'));
  assert.doesNotMatch(code, /\$\(pwd -P\)|readlink -[fm]|VP_PREFIX_REAL/, '경로 글자 계산 · 대조 없음');
  assert.match(code, /cd -P -- "\$\(dirname -- "\$PREFIX"\)" 2>\/dev\/null \|\| ! vp_enter_child "\$\{PREFIX##\*\/\}"/, '설치 폴더 — 위 폴더 · 이름');
  assert.match(code, /if ! vp_enter_child "\$VP_WORK"/, '작업 폴더');
  assert.match(code, /for VP_E in "\$VP_MIG_NAME" server config; do[\s\S]*?vp_enter_child "\$VP_E"/, '설정 이전 — 마디마다');
  const fn = shellFn(LIBTXT, 'vp_enter_child');
  assert.ok(fn);
  assert.equal(shellFn(INSTALL, 'vp_enter_child'), null, 'install.sh 에 두 번째 정의가 없다(dbg10 — uninstall.sh 와 같은 함수 하나)');
  assert.match(fn, /\[\[ -d "\.\/\$n" && ! -L "\.\/\$n" \]\]/, '이름이 링크 아님(lstat)');
  assert.doesNotMatch(fn, /stat -L|stat --dereference/, '이름 stat 은 따라가지 않는다');
  assert.match(fn, /stat -c '%d:%i' -- "\.\/\$n"/);
  assert.match(fn, /"\$\(stat -c '%d:%i' -- \. 2>\/dev\/null\)" == "\$id" && "\$\(stat -c '%d:%i' -- \.\. 2>\/dev\/null\)" == "\$up"/, '들어간 곳 · .. 의 장치:inode');
  assert.doesNotMatch(strip(INSTALL), /\[\[ "\$\(pwd -P\)" [!=]= /, 'install.sh 어디에도 pwd -P 글자 대조가 없다');
});

test('vp_enter_child — 링크 이름 · 파일 · 없는 이름 · . · .. · 슬래시는 거부 · 폴더는 들어간다', () => {
  const fn = shellFn(LIBTXT, 'vp_enter_child');
  const d = tmp('ec');
  fs.mkdirSync(path.join(d, 'dir')); fs.symlinkSync(path.join(d, 'dir'), path.join(d, 'lnk')); fs.writeFileSync(path.join(d, 'file'), 'x');
  const rc = (n) => spawnSync('bash', ['-c', `${fn}\ncd "$1" && vp_enter_child "$2" && pwd -P`, '_', d, n], { encoding: 'utf8' });
  assert.equal(rc('dir').status, 0);
  assert.equal(rc('dir').stdout.trim(), fs.realpathSync(path.join(d, 'dir')));
  for (const n of ['lnk', 'file', 'none', '.', '..', 'dir/', '']) assert.equal(rc(n).status, 1, n);
});

/* ── 구조 1 — 경로 모양(사설 이름공간 · tmpfs 루트 · chroot) ────────────────────────────────────────── */
const CAN_NS = IS_ROOT && spawnSync('unshare', ['-m', '--propagation', 'private', 'true']).status === 0 && spawnSync('chroot', ['--help']).status === 0;
const hostRoot = () => fs.readdirSync('/').sort().join(' ');
const mountCount = () => fs.readFileSync('/proc/self/mounts', 'utf8').trim().split('\n').length;
/**
 * shapes: [[준 --prefix, 실제 설치 폴더(임시 루트 안), kind(old|first), want(ok|stop)]] — 임시 루트 안에 /lnk → / · /srv/l → /data/real · /opt/plink → /opt/preal 을 둔다.
 */
function runShapes(shapes) {
  const w = tmp('ns');
  const mark = `.dvc-ns-root-${crypto.randomBytes(8).toString('hex')}`;
  fs.writeFileSync(path.join(w, 'lib.sh'), fs.readFileSync(LIB));
  fs.writeFileSync(path.join(w, 'deps.sh'), DEPS);
  fs.writeFileSync(path.join(w, 'region.sh'), SWAP);
  fs.writeFileSync(path.join(w, 'shapes.txt'), shapes.map((x) => x.join('\t')).join('\n') + '\n');
  fs.writeFileSync(path.join(w, 'inner.sh'), `set -uo pipefail
# 안전장치: 임시 루트 안이 아니면(표지 파일이 없으면) 아무것도 하지 않고 실패한다
[[ -f "/${mark}" ]] || { echo "NOT-IN-NS-ROOT"; exit 97; }
mkdir -p /data/real /srv /opt/preal; ln -s / /lnk; ln -s /data/real /srv/l; ln -s /opt/preal /opt/plink
while IFS=$'\\t' read -r GIVEN REAL KIND WANT; do
  [[ -n "$GIVEN" ]] || continue
  E=/work/$RANDOM$RANDOM; mkdir -p $E/pkg/runtime/node/bin $E/pkg/app
  echo NEW-NODE > $E/pkg/runtime/node/bin/node; echo NEW-APP > $E/pkg/app/package.json
  if [[ "$KIND" == old ]]; then mkdir -p "$REAL/runtime/node/bin" "$REAL/app"; echo OLD-NODE > "$REAL/runtime/node/bin/node"; echo OLD-APP > "$REAL/app/package.json"; fi
  ( set -euo pipefail
    date() { if [[ "\${1-}" == '+%s' ]]; then echo ${T}; else command date "$@"; fi; }
    SCRIPT_DIR="$E/pkg"; PREFIX="$GIVEN"
    source /w/lib.sh; source /w/deps.sh
    VP_PREFIX=""; vp_check_prefix "$PREFIX" || exit 9; PREFIX="$VP_PREFIX"
    source /w/region.sh ) > $E/out.txt 2>&1
  rc=$?
  echo "RESULT	$GIVEN	$KIND	$WANT	rc=$rc	node=$(cat "$REAL/runtime/node/bin/node" 2>/dev/null || echo 없음)	app=$(cat "$REAL/app/package.json" 2>/dev/null || echo 없음)	bak=$(ls -d "$REAL"/app.bak.* 2>/dev/null | wc -l)	work=$(ls -d "$REAL"/.vp-install.* 2>/dev/null | wc -l)	$(grep -m1 '✖' $E/out.txt | tr '\\t' ' ')"
  # 다음 모양을 위해 이 설치 폴더를 비운다(임시 루트 tmpfs 안 — 호스트 밖)
  if [[ -d "$REAL" && ! -L "$REAL" ]]; then find "$REAL" -mindepth 1 -delete; fi
done < /w/shapes.txt
`);
  const outer = `set -euo pipefail
W="$1"; MARK="$2"
mount --make-rprivate / 2>/dev/null || true
RT="$(mktemp -d "$W/root.XXXX")"; mount -t tmpfs tmpfs "$RT"
mkdir -p "$RT/usr" "$RT/dev" "$RT/w" "$RT/work" "$RT/etc" "$RT/proc" "$RT/tmp"
: > "$RT/$MARK"
# 호스트 /usr 는 읽기 전용으로(바인드 뒤 remount,ro) · /w 는 이 시험의 임시 폴더
mount --bind /usr "$RT/usr"; mount -o remount,bind,ro "$RT/usr"
mount --bind "$W" "$RT/w"; mount --bind /proc "$RT/proc" 2>/dev/null || true
# 반증 12회차 I L-4: /dev 를 통째로 묶지 않는다(예전에는 통째 rbind — 안쪽의 rm · mv · 정리 줄이 호스트 /dev 를 바꿔도 단언이 없었다) —
#   ossecDbg10I 와 같은 공용 헬퍼(_nsDev.js): 장치 다섯을 하나씩 bind + 읽기 전용 · 아래에서 호스트 장치를 단언한다
${nsDevMountLines()}
for l in bin lib lib64 lib32 libx32 sbin; do
  if [[ -L /$l ]]; then ln -s "$(readlink /$l)" "$RT/$l"
  elif [[ -d /$l ]]; then mkdir -p "$RT/$l"; mount --bind "/$l" "$RT/$l"; mount -o remount,bind,ro "$RT/$l"; fi
done
cp /etc/passwd /etc/group "$RT/etc/"
chroot "$RT" /bin/bash /w/inner.sh`;
  const beforeRoot = hostRoot(); const beforeMounts = mountCount(); const beforeDev = devState();
  const r = spawnSync('unshare', ['-m', '--propagation', 'private', 'bash', '-c', outer, '_', w, mark], { encoding: 'utf8' });
  assert.equal(hostRoot(), beforeRoot, '호스트 / 목록이 그대로');
  assert.equal(mountCount(), beforeMounts, '호스트 마운트 수가 그대로');
  assert.deepEqual(devState(), beforeDev, '호스트 /dev 장치(null · zero · random · urandom · tty)가 그대로 — 같은 장치 · 권한 · 소유 · inode(12회차 L-4)');
  assert.deepEqual(mountsUnder(BASE), [], '임시 폴더 아래 마운트가 남지 않는다');
  assert.doesNotMatch(r.stdout, /NOT-IN-NS-ROOT/);
  return r;
}
test('구조 1 경로 모양 — /x · /x/ · //x · /a/b/ · /lnk/portal(/lnk → /) · /lnk/opt/portal · 위 폴더 링크(/srv/l → /data/real) 재설치 · 첫 설치는 끝까지 · 마지막 이름이 링크면 멈춘다', { skip: !CAN_NS && 'root · unshare -m · chroot 필요' }, () => {
  const shapes = [];
  for (const kind of ['old', 'first']) {
    shapes.push(['/x', '/x', kind, 'ok'], ['/x/', '/x', kind, 'ok'], ['//x', '/x', kind, 'ok'], ['/a/b/', '/a/b', kind, 'ok'],
      ['/lnk/portal', '/portal', kind, 'ok'], ['/lnk/opt/portal', '/opt/portal', kind, 'ok'], ['/srv/l/portal', '/data/real/portal', kind, 'ok'],
      ['/vmware-portal', '/vmware-portal', kind, 'ok'], ['/dat', '/dat', kind, 'ok']);
  }
  shapes.push(['/opt/plink', '/opt/preal', 'old', 'stop']);   // 마지막 이름이 링크(/opt/plink → /opt/preal) — 실제 폴더 경로를 주라고 멈춘다
  const r = runShapes(shapes);
  assert.equal(r.status, 0, r.stderr);
  const rows = r.stdout.split('\n').filter((l) => l.startsWith('RESULT\t')).map((l) => l.split('\t'));
  assert.equal(rows.length, shapes.length, r.stdout + r.stderr);
  for (const [, given, kind, want, rc, node, app, bak, work, msg] of rows) {
    const label = `${given} ${kind}`;
    if (want === 'ok') {
      assert.equal(rc, 'rc=0', `${label}: ${msg}`);
      assert.equal(node, 'node=NEW-NODE', label); assert.equal(app, 'app=NEW-APP', label);
      assert.equal(bak, kind === 'old' ? 'bak=1' : 'bak=0', label);
      assert.equal(work, 'work=0', label);
    } else {
      assert.notEqual(rc, 'rc=0', label);
      assert.equal(node, 'node=OLD-NODE', `${label} — 링크 대상의 옛 것 그대로`); assert.equal(app, 'app=OLD-APP', label);
      assert.equal(work, 'work=0', label);
      assert.match(msg, /설치 폴더\(\/opt\/plink\)로 들어가지 못했습니다/, label);
    }
  }
});

/* ── 구조 2 — 기본 ACL · setgid ─────────────────────────────────────────────────────────────────────── */
const ACLPY = path.join(BASE, 'setacl.py');
fs.writeFileSync(ACLPY, `import os, struct, sys
TAG = {'u_obj': 1, 'u': 2, 'g_obj': 4, 'g': 8, 'm': 16, 'o': 32}
def perm(s): return (4 if s[0] == 'r' else 0) | (2 if s[1] == 'w' else 0) | (1 if s[2] == 'x' else 0)
p, kind = sys.argv[1], sys.argv[2]
ents = []
for a in sys.argv[3:]:
    k, i, pm = a.split(':')
    t = {'u': ('u', 'u_obj'), 'g': ('g', 'g_obj')}.get(k)
    if t: ents.append((TAG[t[0]] if i else TAG[t[1]], perm(pm), int(i) if i else 0xFFFFFFFF))
    else: ents.append((TAG[k], perm(pm), 0xFFFFFFFF))
ents.sort(key=lambda e: (e[0], e[2] if e[0] in (2, 8) else 0))
os.setxattr(p, 'system.posix_acl_' + kind, struct.pack('<I', 2) + b''.join(struct.pack('<HHI', *e) for e in ents))
`);
const setAcl = (p, ...ents) => spawnSync('python3', ['-I', ACLPY, p, 'default', ...ents], { encoding: 'utf8' });
const CAN_ACL = (() => {
  if (spawnSync('python3', ['--version']).status !== 0) return false;
  const d = tmp('aclprobe');
  if (setAcl(d, 'u::rwx', 'g::r-x', 'o::r-x').status !== 0) return false;
  fs.mkdirSync(path.join(d, 'x'));
  try { fs.statSync(path.join(d, 'x')); return true; } catch { return false; }
})();
const ACLS = [
  ['u::rwx', 'g::r-x', 'o::r-x'], ['u::rwx', 'g::---', 'o::r-x'], ['u::rwx', 'g::r-x', 'o::---'], ['u::rwx', 'g::---', 'o::--x'],
  ['u::rwx', 'g::---', 'g:34:r-x', 'm::r-x', 'o::---'], ['u::rwx', 'g::r-x', 'g:34:r-x', 'm::r-x', 'o::r-x'], ['u::rwx', 'u:1:r-x', 'g::---', 'm::r-x', 'o::---'],
  ['u::r-x', 'g::---', 'o::---'], ['u::rw-', 'g::---', 'o::---'], ['u::rwx', 'u:1:rwx', 'g::---', 'm::rwx', 'o::---'], ['u::rwx', 'g::---', 'o::---'],
];
test('구조 2 기본 ACL 11가지(반증 5회차 표) — 재설치가 끝까지 · 작업 폴더가 남지 않는다', { skip: !CAN_ACL && 'python3 · ACL(xattr) 되는 임시 폴더 필요' }, () => {
  for (const acl of ACLS) {
    // 비 root 는 주인 x 가 없는 폴더(u::rw-)에 들어갈 수 없다(root 는 들어간다 — 설치는 root) — 그 경우만 root 에서
    if (!IS_ROOT && !/^u::..x$/.test(acl[0])) continue;
    const e = env();
    assert.equal(setAcl(e.prefix, ...acl).status, 0);
    const r = run(e);
    assert.equal(r.status, 0, `${acl.join(',')}: ${r.stderr}`);
    newPlaced(e.prefix, acl.join(','));
  }
});

test('구조 2 첫 설치 — 위 폴더의 기본 ACL 을 설치 폴더 · 작업 폴더가 물려받아도 끝까지 · setgid 와 함께여도', { skip: !CAN_ACL && 'python3 · ACL 필요' }, () => {
  for (const sg of [false, true]) {
    const e = env({ withOld: false });
    if (sg) fs.chmodSync(e.par, 0o2755);
    assert.equal(setAcl(e.par, 'u::rwx', 'g::r-x', 'g:34:r-x', 'm::r-x', 'o::r-x').status, 0);
    const r = run(e);
    assert.equal(r.status, 0, `setgid=${sg}: ${r.stderr}`);
    newPlaced(e.prefix, `첫 설치 setgid=${sg}`);
    assert.equal((fs.statSync(path.join(e.prefix, 'runtime')).mode & 0o7777).toString(8), '755', `setgid=${sg} — 새 runtime 은 0755(특수 비트 없음 · L-2)`);
  }
});

test('구조 2 setgid + 기본 ACL 재설치 · 새 runtime 은 특수 비트 없음(L-2)', { skip: !CAN_ACL && 'python3 · ACL 필요' }, () => {
  const e = env();
  fs.chmodSync(e.prefix, 0o2755);
  assert.equal(setAcl(e.prefix, 'u::rwx', 'g::r-x', 'o::r-x').status, 0);
  const r = run(e);
  assert.equal(r.status, 0, r.stderr);
  newPlaced(e.prefix, 'setgid + ACL');
  assert.equal((fs.statSync(path.join(e.prefix, 'runtime')).mode & 0o7777).toString(8), '755');
});

test('L-2 setgid 설치 폴더 — 새 runtime 이 2755 가 아니라 0755(GNU chmod 숫자 꼴은 폴더 setgid 를 지우지 않아 기호 꼴로 지운다)', () => {
  const e = env();
  fs.chmodSync(e.prefix, 0o2755);
  fs.chmodSync(path.join(e.prefix, 'runtime'), 0o2755);
  const r = run(e);
  assert.equal(r.status, 0, r.stderr);
  assert.equal((fs.statSync(path.join(e.prefix, 'runtime')).mode & 0o7777).toString(8), '755');
});

const SVC = 'daemon';
const SVC_OK = IS_ROOT && spawnSync('getent', ['passwd', SVC]).status === 0 && spawnSync('runuser', ['--help']).status === 0;
const SVC_UID = SVC_OK ? Number(spawnSync('id', ['-u', SVC], { encoding: 'utf8' }).stdout) : null;
test('구조 2 서비스 계정이 건 넓은 기본 ACL(u:<서비스>:rwx) — 만든 직후 넣은 것이 있으면 멈추고 · 닫은 뒤에는 그 계정이 안에 쓰지 못한다', { skip: !(CAN_ACL && SVC_OK) && 'root · daemon · runuser · python3 · ACL 필요' }, () => {
  // ① 만든 직후(닫기 전) 서비스 계정이 안에 파일을 넣는다 → 닫은 뒤 비었는지에서 멈춘다(옛 것 그대로)
  {
    const e = env({ owner: SVC_UID });
    assert.equal(setAcl(e.prefix, 'u::rwx', `u:${SVC_UID}:rwx`, 'g::---', 'm::rwx', 'o::---').status, 0);
    const shim = `mkdir() { command mkdir "$@" || return; local n="\${*: -1}"; if [[ "$n" == ./.vp-install.* ]]; then runuser -u ${SVC} -- touch "$n/planted" && echo PLANTED >> "$LOG"; fi; }`;
    const r = run(e, shim);
    assert.match(read(e.log) || '', /PLANTED/, '닫기 전에는 넣을 수 있었다(기본 ACL)');
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /이 설치가 넣지 않은 것이 있습니다/);
    assert.match(r.stderr, /기본 ACL/);
    assert.equal(read(path.join(e.prefix, 'app/package.json')), 'OLD-APP');
  }
  // ② 닫은 뒤(비었는지 보기 직전) 서비스 계정이 안에 쓰려 하면 실패 → 설치는 끝까지
  {
    const e = env({ owner: SVC_UID });
    assert.equal(setAcl(e.prefix, 'u::rwx', `u:${SVC_UID}:rwx`, 'g::---', 'm::rwx', 'o::---').status, 0);
    const shim = `ls() { if [[ "$*" == *"-A"* && ! -e "$LOG.tried" ]]; then : > "$LOG.tried"; if runuser -u ${SVC} -- touch "$(command pwd -P)/late" 2>/dev/null; then echo LATE-OK >> "$LOG"; else echo LATE-DENIED >> "$LOG"; fi; fi; command ls "$@"; }`;
    const r = run(e, shim);
    assert.match(read(e.log) || '', /LATE-DENIED/, '닫은 뒤에는 서비스 계정이 작업 폴더 안에 쓰지 못한다');
    assert.equal(r.status, 0, r.stderr);
    newPlaced(e.prefix, '닫은 뒤');
  }
});

test('구조 2 정적 — 순서: 들어가기(vp_enter_child) → 소유자 → ACL 지움 · chmod 0700 · 특수 비트 지움 → 권한 확인 → 그 뒤에 비었는지', () => {
  const code = strip(SWAP);
  const i = (re) => { const m = re.exec(code); assert.ok(m, String(re)); return m.index; };
  const enter = i(/if ! vp_enter_child "\$VP_WORK" \|\| \[\[ "\$\(stat -c '%u' -- \. 2>\/dev\/null\)" != "\$EUID" \]\]/);
  const acl = i(/setfacl -b -- \./);
  const chmod = i(/if ! chmod 0700 \. \|\| ! chmod u-s,g-s,o-t \. \|\| ! vp_work_mode_ok; then/);
  const empty = i(/if \[\[ -n "\$\(ls -A -- \. 2>\/dev\/null\)" \]\]; then\n {2}echo "✖ 방금 만든 작업 폴더/);
  assert.ok(enter < acl && acl < chmod && chmod < empty, `${enter} < ${acl} < ${chmod} < ${empty}`);
  assert.match(code, /chmod -- "\$VP_RT_MODE" \.\/runtime \|\| ! chmod u-s,g-s,o-t \.\/runtime/, '새 runtime 특수 비트(L-2)');
});

/* ── 낮음 ──────────────────────────────────────────────────────────────────────────────────────────── */
test('L-1 · L-4 전제 알림 · 문서 문구(자리 고정 전 · sticky 조건 · 결과)', { skip: !IS_ROOT && '다른 계정 소유 위 폴더를 만들어야 한다' }, () => {
  const e = env();
  fs.chownSync(e.par, 65534, 65534);
  // dbg10 D1: 기본은 멈춘다 — 알림 문구는 --allow-shared-parent 로 계속할 때 나온다
  const stop = run(e, '', GATE.replace(/^/, 'ALLOW_SHARED_PARENT=0\n'));
  assert.equal(stop.status, 1, stop.stdout);
  assert.match(stop.stderr, /설치를 멈춥니다 — .*아무것도 바꾸지 않았습니다/);
  const r = run(e, '', `ALLOW_SHARED_PARENT=1\n${GATE}`);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /① 위 폴더를 다른 계정이 쓸 수 있거나\(sticky 아님\)/, 'M17');
  assert.match(r.stdout, /설치가 자리를 고정하기 \*\*전에\*\*\(서명 확인 · 계정 단계 동안 포함\)/, 'L-1');
  assert.match(r.stdout, /② 설치가 자리를 고정한 뒤의 이름 맞바꿈\(위 폴더가 sticky 여도 설치 폴더를 가진 서비스 계정은 할 수 있다\)/, 'M19');
  const doc = fs.readFileSync(path.join(ROOT, 'packaging/offline/OFFLINE-INSTALL.md'), 'utf8');
  assert.match(doc, /install\.sh 가 그 폴더의 `runtime` 을 지우고 `app` 을 `app\.bak\.<초>` 로 바꾼 뒤/, 'M22');
  assert.match(doc, /설치 폴더 밖에 작용하지 않지만 설치를 멈추게 할 수 있고/, 'M24');
  assert.match(doc, /설치가 자리를 고정하기 \*\*전에\*\*\(서명 확인 · 계정 단계 동안 포함\)/, 'L-1 문서');
});

test('L-5 CI root 단계 — 건너뜀 오류 문구가 unshare -m · chroot · python3 도 말한다', () => {
  const ci = fs.readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8');
  const a = ci.indexOf('- name: 설치 스크립트 시험 — root 로');
  const step = ci.slice(a, ci.indexOf('\n      - ', a + 1));
  assert.match(step, /test\/ossecDbg6I\.test\.js/);
  assert.match(step, /unshare -m/);
  assert.match(step, /chroot/);
});
