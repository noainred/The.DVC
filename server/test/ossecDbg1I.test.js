/**
 * dbg1 점검(설치 · 제거 · 단위) — install.sh 2) 3) 5) 6) 와 보안 서비스 단위의 결함 I1 ~ I9.
 *
 *  I1 $PREFIX/runtime(· app)이 링크면 root 가 링크 대상의 node 를 지우고 바꿨다 → 처음부터 링크면 멈춘다(조기 안내) · 도는 동안의 맞바꾸기는
 *     dbg2 구조(root 전용 작업 폴더 · rename 교체)가 막는다 — 세부 시험은 ossecDbg2I.
 *  I2 앱 백업 이름(app.bak.<초>)을 미리 알아 링크를 심어 둘 수 있었다(폴더 링크면 옛 앱이 그 안으로 · 매달린 링크면 런타임만 바뀐 채 끝남) →
 *     이름은 런타임을 바꾸기 전에 겹치지 않게 고르고 · 백업 mv 는 -T 로 런타임 교체 **앞에**(실패하면 아무것도 바뀌지 않음).
 *  I3 같은 gid 의 다른 그룹 구성원 · 같은 uid 의 다른 계정을 보지 않았다.  I4 구성원이 계정 자신뿐이면 받는다 · 그 밖은 사유에 맞는 안내(gpasswd -d).
 *  I5 --user vmportal-sec 면 포탈 계정을 지우라고 안내했다.  I6 5) chown -R 이 사라진 파일 하나로 설치를 반쪽으로 끝냈다.
 *  I7 UID_MIN 의 앞자리 0 이 산술 오류로 uid 검사를 통과시켰다.  I8 옛 판으로 되돌리면 보안 단위가 5초마다 뜨다 죽었다(ConditionPathExists).
 *  I9 계정은 없고 그룹만 남았을 때 안내가 없었다.
 *
 * ⚠ install.sh 는 통째로 실행하지 않는다 — 구간만 꺼내 임시 폴더에서 돌리고 계정 · systemctl · runuser · date 는 흉내 낸다(이 기계를 바꾸지 않는다).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { libSigText } from './_libSigs.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const rd = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const INSTALL = rd('packaging/offline/install.sh');
// dbg10 I: vp_enter_child · vp_prefix_parent_ok 는 release-verify-lib.sh 로 옮겼다(uninstall.sh 와 같은 함수 하나) — 구간만 떼어 돌릴 때 그 정의를 붙인다
const LIB_ENTER = (() => { const t = rd('packaging/offline/release-verify-lib.sh'); const a = t.indexOf('\nvp_enter_child() {'); return t.slice(a + 1, t.indexOf('\n}\n', a + 1) + 2); })();
const SEC_UNIT = rd('packaging/offline/vmware-portal-sec.service');
const IS_ROOT = typeof process.getuid === 'function' && process.getuid() === 0;
const BASE = fs.mkdtempSync(path.join(os.tmpdir(), 'ossec-dbg1i-'));
after(() => { try { fs.rmSync(BASE, { recursive: true, force: true }); } catch { /* */ } });
let seq = 0;
const tmp = (p) => { const d = path.join(BASE, `${p}${++seq}`); fs.mkdirSync(d, { recursive: true }); return d; };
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
const allFns = (text) => [...text.matchAll(/^([a-z_][a-z0-9_]*)\(\) \{$/gm)].map((m) => shellFn(text, m[1])).filter(Boolean).join('\n');
const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
const isLink = (p) => { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } };

/* ── 2) 3) 런타임 · 앱 교체 ─────────────────────────────────────────────────────────────────────────── */
// dbg4: 구간이 부르는 위쪽 함수(들어간 설치 폴더 다시 보기 · 위 길 판정)를 앞에 붙여 실행한다 — 구간 텍스트 자체는 그대로(정적 검사용)
const SWAP = `${shellFn(INSTALL, 'vp_prefix_dir_ok')}\n${LIB_ENTER}\n${libSigText(rd('packaging/offline/release-verify-lib.sh'))}${region('# 2) Runtime', '# 4) Config')}`;   // 반증 13회차 I: 교체 구간은 lib 의 신호 표를 쓴다(_libSigs.js)
const T = 1764900000;
/** 옛 런타임 · 앱이 있는 설치 폴더 + 새 꾸러미. shim 은 구간 앞에 끼우는 셸(흉내). */
function swapEnv() {
  const d = tmp('swap');
  const pkg = mk(path.join(d, 'pkg'), ['runtime/node/bin/node', 'app/server/src/index.js', 'app/package.json']);
  fs.writeFileSync(path.join(pkg, 'runtime/node/bin/node'), 'NEW-NODE');
  fs.writeFileSync(path.join(pkg, 'app/package.json'), 'NEW-APP');
  const prefix = mk(path.join(d, 'p'), ['runtime/node/bin/node', 'app/package.json', 'app/server/src/index.js']);
  fs.writeFileSync(path.join(prefix, 'runtime/node/bin/node'), 'OLD-NODE');
  fs.writeFileSync(path.join(prefix, 'app/package.json'), 'OLD-APP');
  const victim = path.join(d, 'victim'); fs.mkdirSync(victim);
  return { d, pkg, prefix, victim };
}
function runSwap(env, shim = '') {
  const dateShim = `date() { if [[ "\${1-}" == "+%s" ]]; then echo ${T}; else command date "$@"; fi; }`;
  const script = `set -euo pipefail\n${dateShim}\n${shim}\nSCRIPT_DIR="$1"; PREFIX="$2"; VICTIM="$3"\n${SWAP}\necho "BAK=$BAK"`;
  return spawnSync('bash', ['-c', script, '_', env.pkg, env.prefix, env.victim], { encoding: 'utf8' });
}
const unchanged = (env, label) => {
  assert.equal(read(path.join(env.prefix, 'app/package.json')), 'OLD-APP', `${label} — 기존 앱 그대로`);
  assert.deepEqual(fs.readdirSync(env.prefix).filter((n) => n.startsWith('app.new') || (n.startsWith('app.bak.') && !isLink(path.join(env.prefix, n)))), [], `${label} — 백업 · 임시 폴더를 남기지 않음`);
};

test('I1 runtime 이 링크면 — 링크 대상의 node 를 지우지 않고 아무것도 바꾸지 않은 채 멈춘다', () => {
  const env = swapEnv();
  fs.writeFileSync(path.join(env.victim, 'node'), 'VICTIM-NODE');
  fs.rmSync(path.join(env.prefix, 'runtime'), { recursive: true });
  fs.symlinkSync(env.victim, path.join(env.prefix, 'runtime'));
  const r = runSwap(env);
  assert.notEqual(r.status, 0, '멈춘다');
  assert.match(r.stderr, /런타임 폴더.*심볼릭 링크입니다/);
  assert.equal(read(path.join(env.victim, 'node')), 'VICTIM-NODE', '링크 대상의 node 를 지우지 않는다(재현 dbg1 C/rt — 예전에는 지우고 폴더로 바꿨다)');
  assert.deepEqual(fs.readdirSync(env.victim), ['node'], '링크 대상에 node.new 도 만들지 않는다');
  unchanged(env, 'runtime 링크');
});

test('I1 app 이 링크 · runtime 이 파일이면 — 멈춘다(링크 대상 무변경)', () => {
  const a = swapEnv();
  mk(a.victim, ['keep.txt']);
  fs.renameSync(path.join(a.prefix, 'app'), path.join(a.d, 'realapp'));
  fs.symlinkSync(a.victim, path.join(a.prefix, 'app'));
  const ra = runSwap(a);
  assert.notEqual(ra.status, 0);
  assert.match(ra.stderr, /앱 폴더.*심볼릭 링크입니다/);
  assert.deepEqual(fs.readdirSync(a.victim), ['keep.txt']);
  assert.equal(read(path.join(a.prefix, 'runtime/node/bin/node')), 'OLD-NODE', '런타임도 바꾸지 않는다');
  const b = swapEnv();
  fs.rmSync(path.join(b.prefix, 'runtime'), { recursive: true });
  fs.writeFileSync(path.join(b.prefix, 'runtime'), 'file');
  const rb = runSwap(b);
  assert.notEqual(rb.status, 0);
  assert.match(rb.stderr, /런타임 폴더.*폴더가 아닙니다/);
  unchanged(b, 'runtime 파일');
});

test('I1 지난 판의 임시 이름(node.new)을 폴더 링크로 심어 두어도 그 안으로 복사하지 않는다(dbg2: 복사는 root 전용 작업 폴더 안 — 세부는 ossecDbg2I)', () => {
  const env = swapEnv();
  fs.symlinkSync(env.victim, path.join(env.prefix, 'runtime/node.new'));
  const r = runSwap(env);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(fs.readdirSync(env.victim), [], '링크 대상에 아무것도 쓰지 않는다(예전 cp -a 는 victim/node 를 만들었다)');
  assert.equal(read(path.join(env.prefix, 'runtime/node/bin/node')), 'NEW-NODE');
  assert.deepEqual(fs.readdirSync(path.join(env.prefix, 'runtime')), ['node'], '찌꺼기 링크는 옛 런타임과 함께 치운다');
});

test('I1 복사하는 동안 runtime 이 링크로 바뀌어도 — 링크를 따라가지 않는다(dbg2: rename 이 링크 자체만 옮긴다 · 1회차의 재확인은 경합으로 뚫렸다)', () => {
  const env = swapEnv();
  fs.writeFileSync(path.join(env.victim, 'node'), 'VICTIM-NODE');
  // 앱 백업(mv) 직후에 runtime 을 링크로 바꾼다
  const shim = `mv() { command mv "$@"; local rc=$?; if [[ "$*" == *"/app.bak."* && ! -e "$PREFIX/.swapped" ]]; then touch "$PREFIX/.swapped"; command mv "$PREFIX/runtime" "$PREFIX/runtime.real"; ln -s "$VICTIM" "$PREFIX/runtime"; fi; return $rc; }`;
  const r = runSwap(env, shim);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(read(path.join(env.victim, 'node')), 'VICTIM-NODE', '링크 대상의 node 를 지우지 않는다');
  assert.deepEqual(fs.readdirSync(env.victim), ['node']);
  assert.equal(isLink(path.join(env.prefix, 'runtime')), false, '링크는 치우고 새 런타임 폴더를 놓는다');
  assert.equal(read(path.join(env.prefix, 'runtime/node/bin/node')), 'NEW-NODE');
  assert.equal(read(path.join(env.prefix, 'app/package.json')), 'NEW-APP');
});

test('I2 app.bak.<초> 에 폴더 링크를 심어 두어도 — 겹치지 않는 이름을 골라 옛 앱을 링크 대상 안으로 옮기지 않는다', () => {
  const env = swapEnv();
  fs.symlinkSync(env.victim, path.join(env.prefix, `app.bak.${T}`));
  const r = runSwap(env);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(fs.readdirSync(env.victim), [], '예전에는 victim/app 으로 옮겨졌다(재현 dbg1 C/bak)');
  assert.match(r.stdout, new RegExp(`BAK=.*app\\.bak\\.${T + 1}$`, 'm'));
  assert.equal(read(path.join(env.prefix, `app.bak.${T + 1}/package.json`)), 'OLD-APP');
  assert.equal(read(path.join(env.prefix, 'app/package.json')), 'NEW-APP');
  assert.equal(read(path.join(env.prefix, 'runtime/node/bin/node')), 'NEW-NODE');
});

test('I2 매달린 링크를 심어 두어도 — 런타임만 바뀐 채 끝나지 않는다(다음 이름으로 정상 교체)', () => {
  const env = swapEnv();
  fs.symlinkSync('/nonexistent-target-dbg1', path.join(env.prefix, `app.bak.${T}`));
  const r = runSwap(env);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(read(path.join(env.prefix, 'runtime/node/bin/node')), 'NEW-NODE');
  assert.equal(read(path.join(env.prefix, 'app/package.json')), 'NEW-APP');
  assert.equal(read(path.join(env.prefix, `app.bak.${T + 1}/package.json`)), 'OLD-APP');
});

test('I2 백업 이름 후보가 모두 있으면 — 아무것도 바꾸지 않고 멈춘다', () => {
  const env = swapEnv();
  for (let i = 0; i <= 50; i++) fs.symlinkSync('/nonexistent-target-dbg1', path.join(env.prefix, `app.bak.${T + i}`));
  const r = runSwap(env);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /모두 이미 있습니다/);
  assert.equal(read(path.join(env.prefix, 'runtime/node/bin/node')), 'OLD-NODE', '런타임 무변경');
  unchanged(env, '후보 소진');
});

test('I2 이름을 고른 뒤 백업 직전에 그 이름의 링크가 생겨도 — 옮기지 않고(-T) 런타임 · 앱 모두 무변경으로 멈춘다', () => {
  for (const target of ['victim', '/nonexistent-target-dbg1']) {
    const env = swapEnv();
    const to = target === 'victim' ? env.victim : target;
    const shim = `mv() { if [[ "$*" == *"/app.bak."* ]]; then ln -s ${JSON.stringify(to)} "\${*: -1}"; fi; command mv "$@"; }`;
    const r = runSwap(env, shim);
    assert.notEqual(r.status, 0, target);
    assert.match(r.stderr, /백업.*옮기지 못했습니다/);
    assert.deepEqual(fs.readdirSync(env.victim), [], `${target} — 링크 대상 안으로 옮기지 않는다`);
    assert.equal(read(path.join(env.prefix, 'runtime/node/bin/node')), 'OLD-NODE', `${target} — 런타임도 무변경(백업이 런타임 교체 앞)`);
    assert.deepEqual(fs.readdirSync(path.join(env.prefix, 'runtime')), ['node'], `${target} — node.new 를 남기지 않는다`);
    unchanged(env, target);
  }
});

/* ── 5) chown -R 재시도 ─────────────────────────────────────────────────────────────────────────────── */
const PERM = region('# 5) Permissions', '# SELinux 라벨 처리');
const FNS = `${allFns(INSTALL)}\n${LIB_ENTER}`;
const SVC = 'daemon';
const SVC_OK = IS_ROOT && spawnSync('getent', ['passwd', SVC]).status === 0 && spawnSync('getent', ['group', SVC]).status === 0;
const SVC_UID = SVC_OK ? Number(spawnSync('id', ['-u', SVC], { encoding: 'utf8' }).stdout) : null;
/**
 * mode: once = 첫 chown 만 '사라진 파일' 로 실패(실제 소유는 바꾼다) · always = 매번 실패하지만 실제로는 바꾼다 ·
 *       stuck = 매번 실패하고 한 파일은 root 로 남는다(변경 불가 흉내).
 */
function runPerm({ mode, hostkeys = false }) {
  const d = tmp('perm');
  const cfg = mk(path.join(d, 'etc', 'cfg'), ['portal.env', 'users.json']);
  const prefix = mk(path.join(d, 'prefix'), ['app/package.json', 'runtime/node/bin/node']);
  if (hostkeys) fs.writeFileSync(path.join(cfg, 'release-signing-keys.conf'), '{"keys":[]}', { mode: 0o644 });
  const stuck = path.join(prefix, 'app/package.json');
  // 실패는 트리를 훑는 호출(chown -R · find -exec chown)에만 — 폴더 하나만 바꾸는 chown -h 는 사라질 파일이 없다
  const shim = `sleep() { :; }
vp_fail_now() {
  if [[ "$MODE" == stuck ]]; then command chown 0:0 "$STUCK"; fi
  if [[ "$MODE" != once || ! -e "$CNT" ]]; then : > "$CNT"; echo "chown: cannot access 'x/.state.json.tmp-37': No such file or directory" >&2; return 1; fi
  return 0; }
chown() { if [[ " $* " != *" -R "* ]]; then command chown "$@"; return; fi; command chown "$@" 2>/dev/null || true; vp_fail_now; }
find() { if [[ "$*" != *"-exec chown"* ]]; then command find "$@"; return; fi; command find "$@" 2>/dev/null || true; vp_fail_now; }`;
  const script = `set -euo pipefail\n${FNS}\n${shim}\nCONFIG_DIR="$1"; SERVICE_USER="$2"; PREFIX="$3"\nVP_PREFIX_REAL="$(cd -P -- "$PREFIX" && pwd -P)"; VP_PREFIX_ID="$(stat -c %d:%i -- "$VP_PREFIX_REAL")"   # install.sh 2) 가 고정하는 설치 폴더(dbg4 vp_cd_prefix)\n${PERM}\necho END`;
  const r = spawnSync('bash', ['-c', script, '_', cfg, SVC, prefix], { encoding: 'utf8', env: { ...process.env, MODE: mode, CNT: path.join(d, 'cnt'), STUCK: stuck } });
  return { r, cfg, prefix, stuck };
}

test('I6 chown -R 이 사라진 파일로 한 번 실패해도 — 다시 해서 설치를 이어 간다', { skip: !SVC_OK && 'root · daemon 계정 필요' }, () => {
  const { r, prefix } = runPerm({ mode: 'once' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^END$/m, '5) 끝까지 간다(예전에는 그 줄에서 set -e 로 끝났다 — 재현 dbg1 fable C-4)');
  assert.equal(fs.statSync(path.join(prefix, 'app/package.json')).uid, SVC_UID);
});

test('I6 계속 실패해도 남은 것이 없으면 계속 · 바뀌지 않은 것이 남으면 사유와 함께 멈춘다', { skip: !SVC_OK && 'root · daemon 계정 필요' }, () => {
  const a = runPerm({ mode: 'always' });
  assert.equal(a.r.status, 0, a.r.stderr);
  assert.match(a.r.stdout, /남은 파일은 모두 daemon:daemon 소유입니다 — 설치를 계속합니다/);
  assert.match(a.r.stdout, /^END$/m);
  const b = runPerm({ mode: 'stuck' });
  assert.notEqual(b.r.status, 0);
  assert.match(b.r.stderr, /바꾸지 못한 것이 남았습니다\(예: .*package\.json\)/);
  assert.doesNotMatch(b.r.stdout, /^END$/m);
});

test('I6 root 소유 호스트 키 파일이 있어도 — 다시 할 때 넘기지 않고(INJPKG-01) 남은 것 확인에서 뺀다', { skip: !SVC_OK && 'root · daemon 계정 필요' }, () => {
  const { r, cfg } = runPerm({ mode: 'always', hostkeys: true });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^END$/m);
  assert.equal(fs.statSync(path.join(cfg, 'release-signing-keys.conf')).uid, 0, 'root 소유 유지');
  assert.equal(fs.statSync(path.join(cfg, 'users.json')).uid, SVC_UID);
  // 소스: 재시도는 같은 함수(vp_chown_tree_except)로 · 링크를 따라가는 옵션(-L · -H · --dereference)을 쓰지 않는다
  const fn = shellFn(INSTALL, 'vp_chown_retry');
  assert.ok(fn);
  assert.match(fn, /vp_chown_tree_except "\$dir" "\$owner" "\$keep"/);
  assert.doesNotMatch(fn, /chown[^\n]*(\s-[A-Za-z]*[LH]\b|--dereference)|find\s+-L/);
});

/* ── 6) 보안 서비스 계정 ───────────────────────────────────────────────────────────────────────────── */
const SECTION = (() => { const a = INSTALL.indexOf('# 6) systemd service'); const b = INSTALL.indexOf('# 6-0) RMA'); assert.ok(a > 0 && b > a); return INSTALL.slice(a, b); })();
const q = (v) => `'${String(v).replace(/'/g, `'\\''`)}'`;
const GOOD = 'vmportal-sec:x:991:991:VMware Portal security service:/nonexistent:/sbin/nologin';
const GRP = 'vmportal-sec:x:991:';
/**
 * existing · group: vmportal-sec 의 passwd · group 줄 · more: 다른 passwd 줄 · groups: 다른 group 줄(키 없는 열거) ·
 * portalUid: id -u <포탈 계정> 이 돌려줄 값 · user: --user · loginDefs: /etc/login.defs 내용(null 이면 없음).
 */
function runSec({ existing = null, group = null, more = [], groups = [], portalUid = '1500', user = 'vmportal', loginDefs = 'UID_MIN 1000\n', useraddFails = false } = {}) {
  const d = tmp('sec');
  const pkg = path.join(d, 'pkg'); const unitDir = path.join(d, 'units'); const cfg = path.join(d, 'etc');
  for (const x of [pkg, unitDir, cfg]) fs.mkdirSync(x);
  fs.copyFileSync(path.join(ROOT, 'packaging/offline/vmware-portal.service'), path.join(pkg, 'vmware-portal.service'));
  fs.copyFileSync(path.join(ROOT, 'packaging/offline/vmware-portal-sec.service'), path.join(pkg, 'vmware-portal-sec.service'));
  const ld = path.join(d, 'login.defs');
  if (loginDefs != null) fs.writeFileSync(ld, loginDefs);
  const calls = JSON.stringify(path.join(d, 'calls'));
  const pw = [...(existing ? [existing] : []), ...more];
  const grAll = [...(group ? [group] : []), ...groups];
  const body = SECTION.replaceAll('/etc/systemd/system', unitDir).replaceAll('/etc/login.defs', ld);
  const script = [
    'set -euo pipefail',
    // install.sh 는 이 구간 전에 release-verify-lib.sh 를 source 한다(vp_unit_render → vp_unit_tmp_sweep — 반증 11회차 I L7)
    `source ${JSON.stringify(path.join(ROOT, 'packaging/offline/release-verify-lib.sh'))}`,
    `SCRIPT_DIR=${JSON.stringify(pkg)}; PREFIX=/opt/vmware-portal; SERVICE_USER=${q(user)}; CONFIG_DIR=${JSON.stringify(cfg)}; SERVICE_NAME=vmware-portal`,
    `useradd() { echo "useradd $*" >> ${calls}; return ${useraddFails ? 1 : 0}; }`,
    `userdel() { echo "userdel $*" >> ${calls}; }`,
    `groupdel() { echo "groupdel $*" >> ${calls}; }`,
    `id() { if [[ "$1" == "vmportal-sec" ]]; then return ${existing ? 0 : 1}; fi; if [[ "$1" == "-u" ]]; then if [[ "$2" == ${q(user)} ]]; then echo ${q(portalUid)}; return 0; fi; return 1; fi; command id "$@"; }`,
    `getent() { case "$1:\${2-}" in passwd:vmportal-sec) ${existing ? `echo ${q(existing)}` : 'return 2'} ;; group:vmportal-sec) ${group ? `echo ${q(group)}` : 'return 2'} ;; passwd:) printf '%s\\n' ${pw.map(q).join(' ') || "''"} ;; group:) printf '%s\\n' ${grAll.map(q).join(' ') || "''"} ;; *) return 2 ;; esac; }`,
    `runuser() { echo "runuser $*" >> ${calls}; return 0; }`,
    `systemctl() { echo "systemctl $*" >> ${calls}; return 0; }`,
    body,
  ].join('\n');
  const r = spawnSync('bash', ['-c', script], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const callsTxt = read(path.join(d, 'calls')) || '';
  return { sec: read(path.join(unitDir, 'vmware-portal-sec.service')), portal: read(path.join(unitDir, 'vmware-portal.service')), calls: callsTxt, out: r.stdout, err: r.stderr };
}
const NO_SEC = /^(Environment=OSSEC_SERVICE|Environment=OSSEC_DIR|SupplementaryGroups|Wants=vmware-portal-sec)/m;

test('I3 숫자가 겹치는 다른 이름 — 같은 gid 의 다른 그룹에 구성원 · 같은 uid 의 다른 계정이면 거부', () => {
  const g = runSec({ existing: GOOD, group: GRP, groups: ['ops:x:991:alice'] });
  assert.equal(g.sec, null, '재현 dbg1 fable dupGid — 예전에는 깔았다');
  assert.match(g.out, /같은 gid\(991\)를 쓰는 다른 그룹에 구성원이 있음\(ops:alice\)/);
  assert.doesNotMatch(g.portal, NO_SEC);
  const u = runSec({ existing: GOOD, group: GRP, more: ['mallory:x:991:1002::/home/mallory:/bin/bash'] });
  assert.equal(u.sec, null, '재현 dbg1 fable dupUid');
  assert.match(u.out, /같은 uid\(991\)를 쓰는 다른 계정이 있음\(mallory\)/);
  assert.doesNotMatch(u.out + u.calls, /userdel/);
  // 구성원 없는 같은 gid 그룹 · 같은 gid 그룹의 구성원이 계정 자신뿐이면 받는다(노출이 늘지 않는다)
  const ok = runSec({ existing: GOOD, group: GRP, groups: ['legacy:x:991:', 'legacy2:x:991:vmportal-sec', 'other:x:992:alice'] });
  assert.ok(ok.sec, ok.out);
  // dbg2 R-4(A05): 같은 uid 비교는 10진 — 앞자리 0 이 붙은 uid(0991)도 같은 uid 로 본다(글자 비교면 놓친다)
  const z = runSec({ existing: GOOD, group: GRP, more: ['mallory:x:0991:1002::/home/mallory:/bin/bash'] });
  assert.equal(z.sec, null);
  assert.match(z.out, /같은 uid\(991\)를 쓰는 다른 계정이 있음\(mallory\)/);
});

test('I4 그룹 구성원 — 계정 자신뿐이면 받고, 포탈 계정 · 남은 거부하되 gpasswd -d 를 안내한다(userdel 아님)', () => {
  const self = runSec({ existing: GOOD, group: 'vmportal-sec:x:991:vmportal-sec' });
  assert.ok(self.sec, `재현 dbg1 fable selfmember — ${self.out}`);
  assert.match(self.portal, /^SupplementaryGroups=vmportal-sec$/m);
  const portal = runSec({ existing: GOOD, group: 'vmportal-sec:x:991:vmportal' });
  assert.equal(portal.sec, null, '포탈 계정이 /etc/group 구성원이면 포탈 계정의 다른 프로세스(RMA · 콘솔 도구)도 닿는다 — 거부');
  assert.match(portal.out, /그룹에 구성원이 있음\(vmportal\)/);
  assert.match(portal.out, /gpasswd -d vmportal vmportal-sec/);
  assert.doesNotMatch(portal.out, /userdel/, '사유에 맞지 않는 userdel 안내를 하지 않는다');
  const both = runSec({ existing: GOOD, group: 'vmportal-sec:x:991:vmportal-sec,alice' });
  assert.equal(both.sec, null);
  assert.match(both.out, /그룹에 구성원이 있음\(alice\)/);
  assert.match(both.out, /gpasswd -d alice vmportal-sec/);
  // dbg2 R-3: 구성원 칸의 글로브 문자(* ? [)를 현재 폴더의 파일 이름으로 펼치지 않는다(예전 for gm in ${mem//,/ })
  const glob = runSec({ existing: GOOD, group: 'vmportal-sec:x:991:*,a?' });
  assert.equal(glob.sec, null);
  assert.match(glob.out, /gpasswd -d \* vmportal-sec ; gpasswd -d a\? vmportal-sec/);
  assert.doesNotMatch(glob.out, /gpasswd -d (package\.json|test|src) /, '현재 폴더 파일 이름이 들어가지 않는다');
  // 남의 계정(사람 계정)에는 여전히 userdel 안내
  const human = runSec({ existing: 'vmportal-sec:x:1001:1001::/home/x:/bin/bash', group: 'vmportal-sec:x:1001:' });
  assert.match(human.out, /userdel vmportal-sec/);
});

test('I5 --user vmportal-sec — 포탈 계정을 지우라고 하지 않고 사유를 알리며 단위만 깔지 않는다', () => {
  const r = runSec({ user: 'vmportal-sec', existing: GOOD, group: GRP, portalUid: '991' });
  assert.equal(r.sec, null);
  assert.match(r.out, /포탈 계정\(--user vmportal-sec\)이 보안 서비스 계정 이름과 같아/);
  assert.match(r.out, /포탈을 다른 계정으로 설치해야/);
  assert.doesNotMatch(r.out, /userdel/, '재현 dbg1 fable userIsSec — 예전에는 userdel vmportal-sec 를 안내했다');
  assert.match(r.portal, /^User=vmportal-sec$/m, '설치(포탈 단위)는 계속한다');
  assert.doesNotMatch(r.portal, NO_SEC);
  assert.doesNotMatch(r.calls, /useradd/);
});

test('I5 다른 이름의 포탈 계정과 uid 가 같으면 — 그 사유와 uid 정리 안내(포탈 계정을 지우라고 하지 않음)', () => {
  const r = runSec({ existing: GOOD, group: GRP, portalUid: '991' });
  assert.equal(r.sec, null);
  assert.match(r.out, /포탈 계정\(vmportal\)과 uid 가 같음/);
  assert.doesNotMatch(r.out, /userdel/);
});

test('I7 UID_MIN 의 앞자리 0 · 이상한 형식 — 10진으로 읽고 형식이 이상하면 거부', () => {
  const human = 'vmportal-sec:x:5000:5000::/nonexistent:/sbin/nologin';
  const hg = 'vmportal-sec:x:5000:';
  const octal = runSec({ existing: human, group: hg, loginDefs: 'UID_MIN 0800\n' });
  assert.equal(octal.sec, null, '재현 dbg1 fable odd-logindefs — 예전에는 산술 오류로 검사가 통과했다');
  assert.match(octal.out, /시스템 계정이 아님\(uid 5000\)/);
  assert.doesNotMatch(octal.err, /value too great/);
  const odd = runSec({ existing: GOOD, group: GRP, loginDefs: 'UID_MIN 1e3\n' });
  assert.equal(odd.sec, null);
  assert.match(odd.out, /UID_MIN 을 읽지 못함/);
  // 없는 login.defs · CRLF 줄은 예전처럼 1000 / 그 값
  assert.ok(runSec({ existing: GOOD, group: GRP, loginDefs: null }).sec);
  // dbg2 R-4(A04): login.defs 가 없으면 UID_MIN 기본 1000 — uid 5000 은 시스템 계정이 아니다
  const nodefs = runSec({ existing: human, group: hg, loginDefs: null });
  assert.equal(nodefs.sec, null);
  assert.match(nodefs.out, /시스템 계정이 아님\(uid 5000\)/);
  assert.ok(runSec({ existing: GOOD, group: GRP, loginDefs: 'UID_MIN\t1000\r\n' }).sec);
  // passwd 의 uid 가 앞자리 0(0991)이어도 10진
  assert.ok(runSec({ existing: 'vmportal-sec:x:0991:991::/nonexistent:/sbin/nologin', group: GRP }).sec);
});

test('I9 계정은 없고 그룹만 남았으면 — useradd 를 부르지 않고 groupdel 안내(그룹을 지우거나 재사용하지 않음)', () => {
  const r = runSec({ group: 'vmportal-sec:x:991:' });
  assert.equal(r.sec, null);
  assert.match(r.out, /같은 이름의 그룹만 남아 있어/);
  assert.match(r.out, /groupdel vmportal-sec/);
  assert.doesNotMatch(r.calls, /useradd|groupdel|userdel/, '자동으로 지우거나 만들지 않는다');
  assert.doesNotMatch(r.portal, NO_SEC);
  const m = runSec({ group: 'vmportal-sec:x:991:bob' });
  assert.match(m.out, /구성원\(bob\)을 먼저 빼고\(gpasswd -d <구성원> vmportal-sec\)/);
  // 계정 · 그룹 모두 없으면 예전처럼 만든다
  const fresh = runSec({});
  assert.match(fresh.calls, /^useradd .*vmportal-sec$/m);
  assert.ok(fresh.sec);
});

/* ── 보안 단위 ─────────────────────────────────────────────────────────────────────────────────────── */
test('I8 보안 단위 — 진입점이 없으면 시작을 건너뛴다(ConditionPathExists 는 ExecStart 의 main.js 와 같은 경로 · [Unit] 절)', () => {
  const unit = SEC_UNIT.split('[Service]')[0];
  const cond = unit.split('\n').find((l) => l.startsWith('ConditionPathExists='));
  assert.equal(cond, 'ConditionPathExists=@PREFIX@/app/server/src/ossec/service/main.js');
  const exec = SEC_UNIT.split('\n').find((l) => l.startsWith('ExecStart='));
  assert.ok(exec.endsWith(` ${cond.slice('ConditionPathExists='.length)}`), 'ExecStart 의 진입점과 같다');
});

test('install.sh · uninstall.sh 문법(bash -n)', () => {
  for (const f of ['packaging/offline/install.sh', 'packaging/offline/uninstall.sh']) {
    const r = spawnSync('bash', ['-n', path.join(ROOT, f)], { encoding: 'utf8' });
    assert.equal(r.status, 0, `${f}: ${r.stderr}`);
  }
});
