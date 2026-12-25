/**
 * dbg10 I — 오프라인 설치 · 제거 · 서비스 단위(반증 10회차 I 영역 낮음 L1 ~ L5 · L7 ~ L11 · L13 · 실기 목록 3 · 6 · 사용자 결정 D1 · D2).
 *
 *  D1  설치 폴더의 위 길을 root 말고 다른 계정도 바꿀 수 있으면 install.sh · uninstall.sh 는 **기본으로 아무것도 바꾸지 않고 멈춘다** — --allow-shared-parent 면 알리고 계속.
 *      판정은 release-verify-lib.sh 의 vp_prefix_parent_ok 하나(두 스크립트 공용 · 첫 설치라 위 폴더가 없으면 가장 가까운 조상 · ACL 이면 판정 못 함).
 *  D2  install.sh · uninstall.sh **통째 실행**(아래 ⚠) — 첫 설치 · 재설치(업그레이드) · 제거 · purge · 각 결함의 재현.
 *  L1  설치 · 제거는 한 번에 하나(flock) · 5) 소유 변경은 작업 폴더(.vp-install.*)를 넘기지 않는다.
 *  L2  uninstall 은 자리를 고정(vp_enter_child)한 뒤 그 자리에서 확인 · 삭제한다.
 *  L3  uninstall 이 vmware-portal-keys 링크 · 빈 도구 폴더를 지우고 '유지' · '제거' 를 함께 알리지 않는다.
 *  L4  uninstall 의 설치본 확인을 맨 앞으로(아니면 아무것도 바꾸지 않고 1) · --force · 문서 한 줄.   L5  링크 --prefix 는 멈춘다.
 *  L7  단위 자리가 링크(mask)면 쓰지 않는다 · 링크를 '지난 설치가 깐 단위' 라며 지우지 않는다.   L8  단위는 임시 파일 + mv -T(실패하면 이전 단위 그대로).
 *  L9  설치 끝에 보안 단위 is-active 를 보고 알린다.   L10 vp_sec_can_run 실패 때 처음 막힌 마디를 알린다.   L11 살아남은 변이 4개(m3 · m4 · m5 · m14)를 잡는다.
 *  L13 교체 ④ 도중 신호로 끊기면 지금 상태와 다시 실행 안내.   실기 3  단위의 ProtectHome · PrivateTmp 가 가리는 --prefix 를 받지 않는다.
 *  실기 6  --purge 뒤 이 설치가 만든 계정의 그룹만 남으면(USERGROUPS_ENAB no) 구성원 없을 때만 지운다.
 *  L6  (2026-12-12 사용자 결정 '만든 계정만 지움') install.sh 가 포탈 계정을 새로 만들 때 설명 칸 표지를 달고, --purge 는 표지 · 로그인 셸 없음이 맞는 계정만 지운다
 *      — 보안 서비스 계정과 같은 판정(vp_account_made_here → vp_purge_marked_user · 남은 그룹 정리 포함). 표지 없는 계정은 지우지 않고 알린다.
 *
 *  반증 11회차 I(아래 '반증 11회차' 절):
 *  M1 · N1  (정정 — 반증 12회차 I: 이 둘의 잠금 구조(/run 바로 아래 root 0600 파일 · 옛 0644 파일을 쥔 쪽만 지움 · 쥔 root 찾기 · 경로 대조 세 번)는
 *      12회차 L-1 · L-2 · L-3 을 낳아 사용자 결정 2 로 걷어 냈다 — 새 구조(root 전용 폴더 안 · 잡은 셸만 fd · 자식 다시 실행)의 시험은 ossecDbg12I '잠금' · 이 파일 ⑥).
 *  L1  첫 설치의 가장 가까운 조상이 root 링크면 링크를 푼 대상의 ACL 을 본다(ls -ldL).
 *  L2  포탈 계정에 같은 이름의 그룹이 없으면 아무것도 바꾸기 전에 멈춘다 · 새 계정은 useradd --user-group(USERGROUPS_ENAB no 서버의 첫 설치 — 통째 실행 ① s07 이 그 서버로 돈다).
 *  L3  --purge 의 uid 0 보호를 표지 판정보다 먼저(vp_purge_keep_uid0).   L4  꾸러미 설치 파일 전부를 맨 앞에서 확인(VP_PKG_FILES — build-package.sh 와 대조).
 *  L5  살아남은 변이 m3 · m4 · m6 · m10 · m14 · m17 · m18 · m21 · m22 · m23(+ m24)를 잡는다 · 하네스가 결함 값을 고정하던 곳(USERGROUPS_ENAB 되돌림)을 걷었다.
 *  L6  문서 · 주석 정정.   L7  단위 임시 파일 정리(vp_unit_tmp_sweep) · semanage 규칙의 '.'(vp_sel_spec).
 *
 * ⚠ D2 통째 실행은 ossecDbg6I 와 같은 격리 **안에서만** 한다 — 사설 마운트 이름공간 + tmpfs 임시 루트(mode 0755) + chroot, 안쪽은 임시 루트의 표지 파일이 없으면
 *   아무것도 하지 않고 끝난다. 호스트 /usr 는 읽기 전용 바인드, /usr/local 은 tmpfs(콘솔 도구 · 래퍼 자리), node 는 이 프로세스의 node 폴더를 읽기 전용으로 바인드한다.
 *   계정 · 서비스 명령(useradd · userdel · groupadd · groupdel · systemctl · visudo · firewall-cmd · semanage · restorecon · runuser)은 임시 루트 /shim 의 대역이다 —
 *   계정 대역은 임시 루트의 passwd · group **사본**만 고치고(실제 useradd · userdel 을 부르지 않는다), runuser 대역은 setpriv 로 실제 권한을 판정한다.
 *   안쪽은 시작 전에 그 이름이 모두 /shim 으로 풀리는지 확인하고 아니면 끝난다. 매 격리 실행 뒤 호스트 / 목록 · 마운트 수 · /etc · /etc/passwd mtime 이 그대로인지 단언한다.
 *   서명 확인은 --skip-signature-check 로 건너뛴다(시험 키로 서명한 꾸러미가 없다 — 서명 확인 구간은 rvK_releaseSigning · upgradeSig* 가 따로 본다).
 *   systemd 가 단위를 실제로 받아들이는지는 이 방식으로 보지 못한다(실기 — systemd 252).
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
import { nsRootBaseLines, devState } from './_nsDev.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const OFF = path.join(ROOT, 'packaging/offline');
const rd = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const INSTALL = rd('packaging/offline/install.sh');
const UNINSTALL = rd('packaging/offline/uninstall.sh');
const LIBTXT = rd('packaging/offline/release-verify-lib.sh');
const LIB = path.join(OFF, 'release-verify-lib.sh');
const IS_ROOT = typeof process.getuid === 'function' && process.getuid() === 0;
const BASE = fs.mkdtempSync(path.join(process.env.DVC_TEST_ORIG_TMPDIR || os.tmpdir(), 'ossec-dbg10i-'));
fs.chmodSync(BASE, 0o755);
/** 지금 프로세스(호스트 이름공간)에서 BASE 아래에 걸린 마운트 — 남아 있으면 지우지 않는다(바인드된 /usr 안을 지우지 않게) */
const mountsUnder = (dir) => fs.readFileSync('/proc/self/mounts', 'utf8').split('\n').map((l) => l.split(' ')[1]).filter((m) => m && (m === dir || m.startsWith(`${dir}/`)));
after(() => {
  const left = mountsUnder(BASE);
  if (left.length) { console.error(`[ossecDbg10I] ${BASE} 아래에 마운트가 남아 지우지 않습니다: ${left.join(' ')}`); return; }
  try { fs.rmSync(BASE, { recursive: true, force: true }); } catch { /* */ }
});
let seq = 0;
const tmp = (p) => { const d = path.join(BASE, `${p}${++seq}`); fs.mkdirSync(d, { recursive: true }); fs.chmodSync(d, 0o755); return d; };
function shellFn(text, name) {
  const a = text.indexOf(`\n${name}() {`);
  if (a < 0) return null;
  const b = text.indexOf('\n}\n', a + 1);
  return b < 0 ? null : text.slice(a + 1, b + 2);
}
function region(from, to) {
  const a = INSTALL.indexOf(`\n${from}`);
  const b = INSTALL.indexOf(`\n${to}`, a + 1);
  assert.ok(a >= 0 && b > a, `install.sh 구간을 찾지 못했다: ${from} ~ ${to}`);
  return INSTALL.slice(a + 1, b + 1);
}
const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
const strip = (t) => t.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
const SECTION = (() => { const a = INSTALL.indexOf('# 6) systemd service'); const b = INSTALL.indexOf('# 6-0) RMA'); assert.ok(a > 0 && b > a); return INSTALL.slice(a, b); })();

test('L6 — install.sh 가 새 계정에 다는 표지(useradd --comment)와 uninstall.sh 가 지울 때 보는 표지가 글자 그대로 같다 · purge 는 두 계정 모두 같은 판정(vp_purge_marked_user)', () => {
  const portal = /useradd --system --no-create-home --shell \/sbin\/nologin --user-group --comment "([^"]+)" "\$SERVICE_USER"/.exec(INSTALL);
  const sec = /useradd --system --no-create-home --home-dir \/nonexistent --shell \/sbin\/nologin --user-group --comment "([^"]+)" "\$VP_SEC_USER"/.exec(INSTALL);
  assert.ok(portal && sec, 'install.sh 의 두 useradd');
  assert.equal(/^VP_PORTAL_MARK="([^"]+)"$/m.exec(UNINSTALL)?.[1], portal[1]);
  assert.equal(/^VP_SEC_MARK="([^"]+)"$/m.exec(UNINSTALL)?.[1], sec[1]);
  assert.notEqual(portal[1], sec[1], '두 표지는 서로 다르다(한쪽 계정을 다른 쪽 표지로 지우지 않게)');
  const u = strip(UNINSTALL);
  assert.match(u, /\n {2}vp_purge_marked_user "\$SERVICE_USER" "\$VP_PORTAL_MARK"\n/, '포탈 계정 — 표지 판정 뒤에만');
  assert.match(u, /vp_purge_sec_user\(\) \{ vp_purge_marked_user vmportal-sec "\$VP_SEC_MARK"; \}/, '보안 서비스 계정 — 같은 함수');
  assert.equal((u.match(/\bvp_purge_user "/g) || []).length, 1, 'userdel 로 가는 길은 vp_purge_marked_user 안 한 곳뿐');
});

/* ── 공용 판정 함수 · 정적 ──────────────────────────────────────────────────────────────────────────── */
test('D1 · L2 공용 판정 — vp_prefix_parent_ok · vp_enter_child · vp_install_lock 은 release-verify-lib.sh 하나에만 있고 두 스크립트가 그것을 source 해 쓴다(복제 없음)', () => {
  for (const n of ['vp_prefix_parent_ok', 'vp_enter_child', 'vp_install_lock']) {
    assert.ok(shellFn(LIBTXT, n), `lib ${n}`);
    assert.equal(shellFn(INSTALL, n), null, `install.sh 에 ${n} 두 번째 정의 없음`);
    assert.equal(shellFn(UNINSTALL, n), null, `uninstall.sh 에 ${n} 두 번째 정의 없음`);
  }
  const u = strip(UNINSTALL);
  const at = (needle) => { const i = u.indexOf(needle); assert.ok(i > 0, needle); return i; };
  const src = at('source "$SCRIPT_DIR/release-verify-lib.sh"');
  const link = at('if [[ -L "$PREFIX" ]]; then');
  const inst = at('if vp_prefix_is_install "$PREFIX"; then');
  const gate = at('VP_E=0; vp_prefix_parent_ok "$PREFIX" || VP_E=$?');
  const lock = at('vp_install_lock "$VP_SELF" "${VP_ARGV[@]}" || exit 1');
  const stop = at('systemctl disable --now "$SERVICE_NAME"');
  // 반증 12회차 I: 잠금을 lib 를 읽자마자로 옮겼다(예전: 위 길 판정 뒤) — 잡은 셸은 자식을 다시 실행하고 기다리기만 하고, 확인(링크 · 설치본 · 위 길)은 자식이 잠금 아래에서 한 번 한다
  //   (확인 뒤 잠금 전에 다른 실행이 끼어들 틈이 없고, 확인 경고가 두 번 나오지 않는다). 확인이 서비스 중지보다 앞인 것은 그대로.
  assert.ok(src < lock && lock < link && link < inst && inst < gate && gate < stop, `uninstall 순서 ${src} < ${lock} < ${link} < ${inst} < ${gate} < ${stop} — 잠금 아래에서 바꾸기 전에 모두 본다`);
  assert.match(u, /--allow-shared-parent\) ALLOW_SHARED_PARENT=1; shift ;;/);
  assert.match(u, /--force\) FORCE=1; shift ;;/);
  // L2: 지우기는 자리를 고정한 뒤 그 자리에서(상대 경로) — 경로 rm -rf 없음
  assert.doesNotMatch(u, /rm -rf "\$PREFIX"/);
  assert.match(u, /cd -P -- "\$\(dirname -- "\$PREFIX"\)" 2>\/dev\/null && vp_enter_child "\$\{PREFIX##\*\/\}" \|\| exit 10\n {4}vp_prefix_is_install \. \|\| exit 11/);
  assert.match(u, /\[\[ "\$\(stat -c '%d:%i' -- "\.\/\$\{PREFIX##\*\/\}" 2>\/dev\/null\)" == "\$VP_ID" \]\] \|\| exit 13\n {4}rmdir -- "\.\/\$\{PREFIX##\*\/\}" \|\| exit 13/, '빈 설치 폴더는 같은 폴더(장치:inode)일 때만 rmdir');
});

test('D1 — 자동 업그레이드 · 관리자 화면 업그레이드는 install.sh 를 거치지 않는다(영향 없음의 코드 근거) · 엣지 배포는 기본 --prefix 로만 부른다', () => {
  const dir = path.join(ROOT, 'server/src/upgrade');
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.js'))) {
    // 안내 문구에 이름이 나오는 것은 괜찮다 — 실행(spawn · exec 류) 줄에 install.sh 가 없어야 한다
    const lines = fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter((l) => /\b(spawn|spawnSync|exec|execSync|execFile|execFileSync|fork)\s*\(/.test(l) && /install\.sh/.test(l));
    assert.deepEqual(lines, [], `server/src/upgrade/${f} 가 install.sh 를 실행하지 않는다`);
  }
  const deploy = fs.readFileSync(path.join(ROOT, 'server/src/agent/deploy.js'), 'utf8');
  const calls = [...deploy.matchAll(/\.\/install\.sh[^`'"]*/g)].map((m) => m[0]);
  assert.ok(calls.length >= 1);
  for (const c of calls) assert.doesNotMatch(c, /--prefix/, `엣지 배포는 기본 /opt/vmware-portal 로 설치한다: ${c}`);
});

test('L3 — uninstall.sh 가 지우는 콘솔 도구 링크 이름 = install.sh 의 vp_link 이름 = 런처 종류(otp · users · verify · keys)', () => {
  const inst = [...strip(INSTALL).matchAll(/\bvp_link (vmware-portal-[a-z]+) /g)].map((m) => m[1]).sort();
  assert.deepEqual(inst, ['vmware-portal-keys', 'vmware-portal-otp', 'vmware-portal-users', 'vmware-portal-verify']);
  const m = /for name in ((?:vmware-portal-[a-z]+ ?)+); do\n {2}link="\/usr\/local\/bin\/\$name"/.exec(UNINSTALL);
  assert.ok(m, 'uninstall.sh 의 링크 목록');
  assert.deepEqual(m[1].trim().split(/\s+/).sort(), inst, 'install.sh 가 거는 링크를 모두 지운다');
  const kinds = [...LIBTXT.matchAll(/vp_write_launcher "\$tmp\/(vmware-portal-[a-z]+)" ([a-z]+) /g)].map((x) => x[1]).sort();
  assert.deepEqual(kinds, inst, '런처 파일 이름과 같다');
  // '유지' 블록(옛 판 링크)보다 새 도구 폴더 링크를 먼저 지운다 — 같은 링크에 '유지' 와 '제거' 를 함께 알리지 않게
  assert.ok(UNINSTALL.indexOf('for name in vmware-portal-otp') < UNINSTALL.indexOf('OTP_LINK="/usr/local/bin/vmware-portal-otp"'));
});

test('L11 m4 — vp_sec_can_run · vp_sec_first_block 의 runuser 줄은 모두 입력을 /dev/null 로 끊는다(반증 3-2 TIOCSTI) · runuser 뒤 명령 자리는 root 소유 /usr/bin/test 뿐', () => {
  for (const n of ['vp_sec_can_run', 'vp_sec_first_block']) {
    const fn = shellFn(INSTALL, n);
    assert.ok(fn, n);
    const lines = strip(fn).split('\n').filter((l) => /\brunuser -u\b/.test(l));
    assert.ok(lines.length >= 2, `${n} — runuser 줄`);
    for (const l of lines) {
      assert.match(l, /runuser -u "\$u" -- \/usr\/bin\/test /, `${n}: ${l.trim()}`);
      assert.match(l, /<\/dev\/null/, `${n} — 입력을 끊는다: ${l.trim()}`);
    }
  }
});

test('실기 3 — vp_prefix_unit_visible: 단위의 ProtectHome · PrivateTmp 가 가리는 자리(/home · /root · /run/user · /tmp · /var/tmp 아래 · 링크로 그곳을 가리킴)는 거부', () => {
  const fn = shellFn(INSTALL, 'vp_prefix_unit_visible');
  assert.ok(fn);
  const d = tmp('vis');
  fs.symlinkSync('/home', path.join(d, 'tohome'));
  fs.symlinkSync('/var/tmp', path.join(d, 'tovartmp'));
  const run = (p, shim = '') => spawnSync('bash', ['-c', `${fn}\n${shim}\nvp_prefix_unit_visible "$1"`, '_', p], { encoding: 'utf8' });
  for (const p of ['/home/admin/portal', '/home/a/b/c', '/root/portal', '/run/user/0/portal', '/tmp/portal', '/tmp/a/b', '/var/tmp/portal']) {
    const r = run(p);
    assert.equal(r.status, 1, `거부: ${p}`);
    assert.match(r.stderr, /서비스 단위가 보지 못하는 자리입니다/, p);
    assert.match(r.stderr, /ProtectHome=true · PrivateTmp=true/, p);
  }
  for (const p of ['/opt/vmware-portal', '/data/vmware-portal', '/srv/vp', '/var/lib/vmware-portal', '/usr/local/vmware-portal', '/vmware-portal', '/homes/x', '/tmpx/y', '/var/tmpx/y']) {
    assert.equal(run(p).status, 0, `받음: ${p}`);
  }
  // 위 길의 링크가 그 자리를 가리키면(호스트 밖에 링크를 만들지 않으려고 readlink 를 흉내) — 링크를 푼 경로로도 본다
  for (const target of ['/home/ops/portal', '/var/tmp/x/portal']) {
    const r = run('/data/lnk/portal', `readlink() { [[ "$1" == -m ]] && echo ${JSON.stringify(target)}; }`);
    assert.equal(r.status, 1, `링크로 ${target}`);
    assert.ok(r.stderr.includes(`(${target} —`), r.stderr);
  }
  assert.equal(run('/data/lnk/portal', 'readlink() { [[ "$1" == -m ]] && echo /data/real/portal; }').status, 0);
  // 실제 readlink -m 은 없는 마디도 잇는다(첫 설치) — 이 기계의 /tmp 아래 링크는 그대로 /tmp 라 거부
  assert.equal(run(path.join(d, 'tohome', 'u', 'portal')).status, 1);
  // 호출 자리 — vp_check_prefix 바로 뒤(root 확인 · 무엇이든 바꾸기 전)
  const s = strip(INSTALL);
  assert.ok(s.indexOf('vp_prefix_unit_visible "$PREFIX" || exit 1') > s.indexOf('PREFIX="$VP_PREFIX"'));
  assert.ok(s.indexOf('vp_prefix_unit_visible "$PREFIX" || exit 1') < s.indexOf('[[ $EUID -eq 0 ]]'));
  assert.equal(shellFn(UNINSTALL, 'vp_prefix_unit_visible'), null, '제거는 예전에 그 자리에 깐 설치본도 지울 수 있어야 한다 — 설치에만');
  // 근거 — 두 단위 모두 그 두 줄을 가진다
  for (const u of ['vmware-portal.service', 'vmware-portal-sec.service']) {
    const t = rd(`packaging/offline/${u}`);
    assert.match(t, /^ProtectHome=true$/m, u); assert.match(t, /^PrivateTmp=true$/m, u);
  }
});

/* ── D1 판정 — 첫 설치라 위 폴더가 없을 때(가장 가까운 조상) ─────────────────────────────────────────── */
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
const judge = (p) => spawnSync('bash', ['-c', `source ${JSON.stringify(LIB)}\nvp_prefix_parent_ok "$1"; echo "rc=$? why=$VP_PARENT_WHY"`, '_', p], { encoding: 'utf8' }).stdout.trim();
const baseRootOnly = IS_ROOT && judge(path.join(BASE, 'x')).startsWith('rc=0');
test('D1 판정 — 위 폴더가 아직 없으면 있는 가장 가까운 조상을 같은 규칙으로 본다(그룹 · 기타 쓰기 · sticky 면 1 · ACL 이면 판정 못 함 · root 0755 면 0)', { skip: !baseRootOnly && 'root 이고 임시 폴더의 위 길이 root 전용이어야 한다' }, () => {
  const d = tmp('anc');
  assert.match(judge(path.join(d, 'new', 'deeper', 'portal')), /^rc=0/, 'root 0755 조상 아래 새 길');
  fs.chmodSync(d, 0o775);
  assert.match(judge(path.join(d, 'new', 'portal')), /^rc=1 why=.*(를 그룹·기타가 쓸 수 있습니다|를 다른 계정도 쓸 수 있습니다)/, '조상 그룹 쓰기');
  fs.chmodSync(d, 0o1777);
  assert.match(judge(path.join(d, 'new', 'portal')), /^rc=1 why=.*권한 1777/, '조상이 sticky(/tmp 꼴) — 그 안의 다음 마디를 누구나 먼저 만들 수 있다');
  fs.chmodSync(d, 0o755);
  assert.match(judge(path.join(d, 'portal')), /^rc=0/, '바로 위 폴더가 있으면 예전 판정 그대로');
  if (spawnSync('python3', ['--version']).status === 0 && setAcl(d, 'u::rwx', 'g::r-x', 'g:34:rwx', 'm::rwx', 'o::r-x').status === 0) {
    assert.match(judge(path.join(d, 'new', 'portal')), /^rc=1 why=.*ACL 이 있어/, '기본 ACL — umask 를 무시하고 새 폴더에 남의 쓰기를 줄 수 있다');
    // 있는 위 폴더의 **기본** ACL 은 그 폴더 자체의 쓰기 권한이 아니다(이름을 바꿀 수 있는가는 그 폴더의 권한 비트 · 마스크) — 예전 판정 그대로 0
    assert.match(judge(path.join(d, 'portal')), /^rc=0/, '있는 위 폴더는 권한 비트로 본다');
  }
});

/* ── L1 잠금 ─────────────────────────────────────────────────────────────────────────────────────────── */
// 반증 12회차 I(사용자 결정 2 — 구조를 다시 설계): 잠금 함수 단위 시험(L1 · I-M1 · m6 · N1 다섯)은 옛 구조(/run 바로 아래 파일 · 옛 0644 파일을 지우고 새로 ·
//   쥔 root 찾기 · 경로 대조 재시도)를 고정하던 것이라 걷어 내고, 새 구조의 불변식 시험으로 바꿨다 — ossecDbg12I.test.js '잠금'. 통째 실행의 잠금은 이 파일 ④ · ⑥.

/* ── L13 교체 도중 신호 ───────────────────────────────────────────────────────────────────────────────── */
const T = 1764900000;
function swapEnv() {
  const d = tmp('sw');
  const pkg = path.join(d, 'pkg');
  for (const f of ['runtime/node/bin/node', 'app/package.json']) { fs.mkdirSync(path.dirname(path.join(pkg, f)), { recursive: true }); fs.writeFileSync(path.join(pkg, f), `NEW-${f}`); }
  const prefix = path.join(d, 'p');
  for (const f of ['runtime/node/bin/node', 'app/package.json']) { fs.mkdirSync(path.dirname(path.join(prefix, f)), { recursive: true }); fs.writeFileSync(path.join(prefix, f), `OLD-${f}`); }
  return { d, pkg, prefix };
}
function runSwap(e, shim = '') {
  const dateShim = `date() { if [[ "\${1-}" == "+%s" ]]; then echo "${T}"; else command date "$@"; fi; }`;
  const script = `set -euo pipefail\numask 022\nsource ${JSON.stringify(LIB)}\n${shellFn(INSTALL, 'vp_prefix_dir_ok')}\n${dateShim}\n${shim}\nSCRIPT_DIR="$1"; PREFIX="$2"\n${region('# 2) Runtime', '# 4) Config')}\necho "SWAP-END"`;
  return spawnSync('bash', ['-c', script, '_', e.pkg, e.prefix], { encoding: 'utf8' });
}
test('L13 — 교체 ④ 도중 TERM(셋째 rename 직전)이면 설치 폴더 · 작업 폴더에 지금 있는 것과 다시 실행 안내를 내고 143 으로 끝난다 · 다시 실행하면 새 판', () => {
  const e = swapEnv();
  const r = runSwap(e, 'VP_N=0; mv() { VP_N=$((VP_N+1)); if (( VP_N == 3 )); then kill -TERM $BASHPID; fi; command mv "$@"; }');
  assert.equal(r.status, 143, r.stderr);
  assert.match(r.stderr, /런타임 · 앱을 바꾸는 도중 신호\(TERM\)로 멈췄습니다/);
  assert.match(r.stderr, new RegExp(`설치 폴더 ${e.prefix.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}: · runtime 없음 · app 없음 · 옛 앱 백업 app\\.bak\\.${T} 있음`));
  assert.match(r.stderr, /작업 폴더 .*\(root 전용\): · runtime\.old\(옛 런타임\) · runtime\(새 꾸러미의 런타임 복사본\) · app\(새 꾸러미의 앱 복사본\)/);
  assert.match(r.stderr, /install\.sh 를 다시 실행하세요/);
  assert.doesNotMatch(r.stdout, /SWAP-END/);
  // 다시 실행 — 새 판이 놓인다(지난 작업 폴더는 건드리지 않고 알린다)
  const r2 = runSwap(e);
  assert.equal(r2.status, 0, r2.stderr);
  assert.equal(read(path.join(e.prefix, 'runtime/node/bin/node')), 'NEW-runtime/node/bin/node');
  assert.equal(read(path.join(e.prefix, 'app/package.json')), 'NEW-app/package.json');
  assert.match(r2.stdout, /지난 설치가 남긴 임시 폴더가 있습니다/);
  // 반증 13회차 I L13-1 · L13-2: 예전 셋(INT · TERM · HUP) 밖의 끝내는 신호(USR1)도 같은 안내 · 128+10(예전: 안내 없이 끝났다)
  const e3 = swapEnv();
  const r3 = runSwap(e3, 'VP_N=0; mv() { VP_N=$((VP_N+1)); if (( VP_N == 3 )); then kill -USR1 $BASHPID; fi; command mv "$@"; }');
  assert.equal(r3.status, 138, r3.stderr);
  assert.match(r3.stderr, /런타임 · 앱을 바꾸는 도중 신호\(USR1\)로 멈췄습니다/);
  assert.doesNotMatch(r3.stdout, /SWAP-END/);
  // 반증 13회차 I: 안내를 쓸 표준 오류가 끊겨 있어도(읽는 쪽이 끝남) 보낸 신호의 꼴(143)로 끝난다 — 안내 처리가 뒤 신호(PIPE)를 버린다
  const e4 = swapEnv();
  const r4 = runSwap(e4, 'exec 2> >(exec true); sleep 0.3; VP_N=0; mv() { VP_N=$((VP_N+1)); if (( VP_N == 3 )); then kill -TERM $BASHPID; fi; command mv "$@"; }');
  assert.deepEqual([r4.status, r4.signal], [143, null], `PIPE 로 바뀌지 않는다: ${r4.status} ${r4.signal}`);
  // 신호 안내는 교체 구간에만 — 구간 끝에서 푼다
  const swap = strip(region('# 2) Runtime', '# 4) Config'));
  // 반증 13회차 I L13-2: 교체 구간도 lib 의 끝내는 신호 표 전부(예전 INT · TERM · HUP 셋) · 구간 끝에서는 자식의 처리(vp_sig_stop)로 되돌린다(예전 'trap -' 는 그 처리까지 지웠을 것)
  const set = swap.indexOf('\nvp_trap_term_sigs vp_swap_trap\n');
  assert.ok(set > swap.indexOf('vp_stage_tree "$SCRIPT_DIR/app" ./app "앱"') && set < swap.indexOf('mv -T -- ../app "../$VP_BAK_NAME"'), '복사가 끝난 뒤 · ④ 첫 rename 앞에서 건다');
  assert.ok(swap.indexOf('\nvp_trap_term_sigs vp_sig_stop   ') > swap.indexOf('VP_APP_AT=new'), '④ 뒤에 자식의 처리로 되돌린다');
  assert.doesNotMatch(swap, /\btrap (-|'vp_swap_trap)/, '신호 처리는 표 하나로만(vp_trap_term_sigs) — 낱낱의 trap 줄이 없다');
  assert.match(shellFn(INSTALL, 'vp_swap_trap'), /^vp_swap_trap\(\) \{\n  local sig="\$1" n="\$2" here="" there=""\n  vp_trap_term_sigs ':'   #[^\n]*\n  set \+e   /, '안내 처리는 먼저 표 전부를 버림(\':\')으로 — 겹쳐 들어오지 않고 이 처리를 시작한 신호의 꼴로 끝난다(함께 쌓인 신호면 번호가 낮은 쪽 — 반증 14회차 I L14-5)');
});

/* ── L7 · L8 단위 렌더 ───────────────────────────────────────────────────────────────────────────────── */
test('L7 · L8 vp_unit_render — 렌더는 같은 폴더의 임시 파일 + rename · 원본이 없거나 실패하면 이전 단위 그대로(1) · 자리가 링크면 쓰지도 갈아끼우지도 않음(2)', () => {
  const fn = shellFn(INSTALL, 'vp_unit_render');
  assert.ok(fn);
  const d = tmp('unit');
  const units = path.join(d, 'units'); fs.mkdirSync(units);
  const src = path.join(d, 'src.service');
  fs.writeFileSync(src, '[Service]\nUser=@USER@\nExecStart=@PREFIX@/runtime/node/bin/node\nEnvironment=OSSEC_SERVICE=systemd\nEnvironment=OSSEC_DIR=/x\nSupplementaryGroups=@SEC_USER@\nWants=vmware-portal-sec.service\n');
  const dst = path.join(units, 'vmware-portal.service');
  const run = (s, drop = 0) => spawnSync('bash', ['-c', `set -euo pipefail\nsource ${JSON.stringify(LIB)}\nPREFIX=/opt/vp; SERVICE_USER=vmportal; VP_SEC_USER=vmportal-sec; CONFIG_DIR=/etc/vp\n${fn}\nvp_unit_render "$1" "$2" "$3" && echo rc=0 || echo "rc=$?"`, '_', s, dst, String(drop)], { encoding: 'utf8' });
  assert.match(run(src).stdout, /rc=0/);
  assert.equal(read(dst), '[Service]\nUser=vmportal\nExecStart=/opt/vp/runtime/node/bin/node\nEnvironment=OSSEC_SERVICE=systemd\nEnvironment=OSSEC_DIR=/x\nSupplementaryGroups=vmportal-sec\nWants=vmware-portal-sec.service\n');
  assert.equal((fs.statSync(dst).mode & 0o777).toString(8), '644');
  assert.match(run(src, 1).stdout, /rc=0/);
  assert.equal(read(dst), '[Service]\nUser=vmportal\nExecStart=/opt/vp/runtime/node/bin/node\n', '보안 서비스 네 줄을 뺀다');
  const before = read(dst);
  // L8: 원본이 없으면(꾸러미 손상) 이전 단위를 0바이트로 만들지 않는다
  assert.match(run(path.join(d, 'none.service')).stdout, /rc=1/);
  assert.equal(read(dst), before, '이전 단위 그대로');
  // 빈 원본도 놓지 않는다
  fs.writeFileSync(path.join(d, 'empty.service'), '');
  assert.match(run(path.join(d, 'empty.service')).stdout, /rc=1/);
  assert.equal(read(dst), before);
  assert.deepEqual(fs.readdirSync(units), ['vmware-portal.service'], '임시 파일을 남기지 않는다');
  // L7: 자리가 링크(mask → /dev/null 흉내로 파일)면 따라가 쓰지 않고 갈아끼우지도 않는다
  fs.rmSync(dst);
  const masked = path.join(d, 'masked'); fs.writeFileSync(masked, '');
  fs.symlinkSync(masked, dst);
  assert.match(run(src).stdout, /rc=2/);
  assert.equal(fs.lstatSync(dst).isSymbolicLink(), true, '링크 그대로');
  assert.equal(read(masked), '', '링크 대상에 쓰지 않는다');
  // 정적 — 포탈 · 보안 · RMA 단위 모두 이 함수로(제자리 덮어쓰기 'sed … > /etc/systemd/system/…' 없음)
  assert.doesNotMatch(strip(INSTALL), /> "?\/etc\/systemd\/system\//, '단위 파일을 제자리 덮어쓰지 않는다');
  for (const u of ['"$SCRIPT_DIR/vmware-portal-sec.service" "$VP_SEC_UNIT_FILE" 0', '"$SCRIPT_DIR/vmware-portal.service" "/etc/systemd/system/${SERVICE_NAME}.service"', '"$SCRIPT_DIR/vmware-portal-rma@.service" "/etc/systemd/system/vmware-portal-rma@.service" 0']) {
    assert.ok(INSTALL.includes(`vp_unit_render ${u}`), u);
  }
});

/** install.sh 6) 구간(계정 · 단위)을 임시 폴더에서 — 계정 · systemctl · runuser 는 흉내(ossecPackaging378 runSection 과 같은 방식 · 이 기계를 바꾸지 않는다) */
function runSection({ oldUnit = null, withSecUnit = true, runuserFn = null, extra = '' } = {}) {
  const d = tmp('sec');
  const pkg = path.join(d, 'pkg'); const unitDir = path.join(d, 'units'); const cfg = path.join(d, 'etc');
  for (const x of [pkg, unitDir, cfg]) fs.mkdirSync(x);
  fs.copyFileSync(path.join(OFF, 'vmware-portal.service'), path.join(pkg, 'vmware-portal.service'));
  if (withSecUnit) fs.copyFileSync(path.join(OFF, 'vmware-portal-sec.service'), path.join(pkg, 'vmware-portal-sec.service'));
  const secUnit = path.join(unitDir, 'vmware-portal-sec.service');
  if (oldUnit === 'file') fs.writeFileSync(secUnit, '[Service]\nUser=old-install\n');
  if (oldUnit === 'dangling') fs.symlinkSync(path.join(d, 'gone.service'), secUnit);
  if (oldUnit === 'mask') { fs.writeFileSync(path.join(d, 'masked'), ''); fs.symlinkSync(path.join(d, 'masked'), secUnit); }
  const calls = JSON.stringify(path.join(d, 'calls'));
  const script = [
    'set -euo pipefail',
    // install.sh 는 이 구간 전에 release-verify-lib.sh 를 source 한다(vp_unit_render → vp_unit_tmp_sweep — 반증 11회차 L7)
    `source ${JSON.stringify(LIB)}`,
    `SCRIPT_DIR=${JSON.stringify(pkg)}; PREFIX=/opt/vmware-portal; SERVICE_USER=vmportal; CONFIG_DIR=${JSON.stringify(cfg)}; SERVICE_NAME=vmware-portal`,
    `useradd() { echo "useradd $*" >> ${calls}; return 0; }`,
    'id() { if [[ "$1" == "vmportal-sec" ]]; then return 1; fi; if [[ "$1" == "-u" ]]; then return 1; fi; command id "$@"; }',
    'getent() { return 2; }',
    runuserFn || `runuser() { echo "runuser $*" >> ${calls}; return 0; }`,
    `systemctl() { echo "systemctl $*" >> ${calls}; return 0; }`,
    extra,
    SECTION.replaceAll('/etc/systemd/system', unitDir),
  ].join('\n');
  const r = spawnSync('bash', ['-c', script], { encoding: 'utf8', env: { ...process.env, CALLS: path.join(d, 'calls') } });
  return { r, d, secUnit, portal: read(path.join(unitDir, 'vmware-portal.service')), calls: read(path.join(d, 'calls')) || '' };
}
const NO_SEC = /^(Environment=OSSEC_SERVICE|Environment=OSSEC_DIR|SupplementaryGroups|Wants=vmware-portal-sec)/m;
test('L7 · L11 m5 — 보안 단위 자리가 링크(mask · 매달린 링크)면 깔지 않고(포탈 단위 네 줄 뺌) 링크를 끄거나 지우지 않는다 · 일반 파일인 지난 단위만 끄고 지운다', () => {
  for (const kind of ['mask', 'dangling']) {
    for (const withSecUnit of [true, false]) {
      const s = runSection({ oldUnit: kind, withSecUnit });
      const label = `${kind} · 꾸러미 단위 ${withSecUnit ? '있음' : '없음'}`;
      assert.equal(s.r.status, 0, `${label}: ${s.r.stderr}`);
      assert.equal(fs.lstatSync(s.secUnit).isSymbolicLink(), true, `${label} — 링크 그대로(관리자가 건 mask 를 풀지 않는다)`);
      if (kind === 'mask') assert.equal(read(path.join(s.d, 'masked')), '', `${label} — 링크 대상에 쓰지 않는다`);
      assert.doesNotMatch(s.calls, /systemctl disable/, `${label} — 끄지 않는다`);
      assert.doesNotMatch(s.r.stdout, /지난 설치가 깐 보안 서비스 단위를 끄고 지웠습니다/, label);
      assert.match(s.r.stdout, /보안 서비스 단위 자리\(.*\)가 링크입니다/, label);
      assert.match(s.r.stdout, /systemctl unmask vmware-portal-sec/, label);
      assert.doesNotMatch(s.r.stdout, /보안 서비스 단위\(.*\)를 쓰지 못했습니다/, `${label} — 링크(2)는 '쓰지 못했습니다(공간 · 권한)' 가 아니다(반증 11회차 L5 m23)`);
      assert.doesNotMatch(s.portal, NO_SEC, `${label} — 포탈 단위에서 네 줄을 뺀다`);
    }
  }
  const f = runSection({ oldUnit: 'file', withSecUnit: false });
  assert.equal(fs.existsSync(f.secUnit), false, '일반 파일인 지난 단위는 지운다(N5)');
  assert.match(f.calls, /^systemctl disable --now vmware-portal-sec\.service$/m);
  const ok = runSection({ oldUnit: 'file' });
  assert.match(read(ok.secUnit), /^User=vmportal-sec$/m, '깔 수 있으면 지난 단위를 새 것으로(rename)');
  assert.match(ok.portal, /^SupplementaryGroups=vmportal-sec$/m);
});

test('L10 · L11 m3 — vp_sec_can_run: 실행은 되는데 보안 서비스 코드를 못 읽으면 깔지 않고 · 처음 막힌 곳을 알린다(위 폴더면 그 폴더 · chmod o+x)', () => {
  // runuser 흉내: 인자(-x / -r · 경로)마다 다른 값 — 반증 10회차 L11: 예전 대역은 호출마다 같은 값이라 '읽기 실패' 갈래(m3)를 몰랐다
  const fnRead = 'runuser() { echo "runuser $*" >> "$CALLS"; local op="${@: -2:1}" p="${@: -1}"; if [[ "$op" == -r && "$p" == */main.js ]]; then return 1; fi; return 0; }';
  const a = runSection({ runuserFn: fnRead });
  assert.equal(a.r.status, 0, a.r.stderr);
  assert.equal(fs.existsSync(a.secUnit), false, '읽지 못하면 깔지 않는다');
  assert.doesNotMatch(a.portal, NO_SEC);
  assert.match(a.r.stdout, /처음 막힌 곳: \/opt\/vmware-portal\/app\/server\/src\/ossec\/service\/main\.js 파일/);
  assert.match(a.r.stdout, /umask 022/);
  // 위 폴더가 닫힘 — /opt 를 지나지 못한다
  const fnDir = 'runuser() { echo "runuser $*" >> "$CALLS"; local op="${@: -2:1}" p="${@: -1}"; if [[ "$p" == /opt || "$p" == /opt/* ]]; then return 1; fi; return 0; }';
  const b = runSection({ runuserFn: fnDir });
  assert.equal(fs.existsSync(b.secUnit), false);
  assert.match(b.r.stdout, /처음 막힌 곳: \/opt 폴더\(.*\) — 그 계정\(기타 사용자\)이 지나가지 못합니다\. 통과만 여세요: chmod o\+x \/opt$/m);
  assert.doesNotMatch(b.r.stdout, /chmod o\+x \/opt\/vmware-portal \/opt\/vmware-portal\/app/, '설치 폴더 안 세 곳을 가리키는 옛 안내를 내지 않는다');
  assert.doesNotMatch(b.r.stdout, /umask 022/, '설치 폴더 밖이 막혔으면 꾸러미 umask 안내를 내지 않는다');
  // 모두 되면 세 번만 부른다(예전과 같은 호출 — 처음 막힌 곳 찾기는 실패할 때만)
  const c = runSection();
  assert.ok(fs.existsSync(c.secUnit));
  assert.equal(c.calls.split('\n').filter((l) => l.startsWith('runuser ')).length, 3);
});

/* ── 실기 6 · L11 m14 — purge 의 계정 · 남은 그룹 ──────────────────────────────────────────────────── */
test('실기 6 vp_purge_own_group — 지운 계정의 기본 그룹(이름 · gid 같음)이 남았고 구성원 · 그 그룹을 쓰는 계정이 없을 때만 groupdel', () => {
  const fn = shellFn(UNINSTALL, 'vp_purge_own_group');
  assert.ok(fn);
  const run = ({ pw = [], gr = '', gid = '991' }) => spawnSync('bash', ['-c', [
    'set -euo pipefail',
    `getent() { case "$1" in passwd) if [[ $# -eq 1 ]]; then printf '%s\\n' ${pw.map((x) => `'${x}'`).join(' ') || "''"}; return 0; fi; local l; for l in ${pw.map((x) => `'${x}'`).join(' ')}; do [[ "\${l%%:*}" == "$2" ]] && { echo "$l"; return 0; }; done; return 2 ;; group) ${gr ? `echo '${gr}'` : 'return 2'} ;; esac; }`,
    'groupdel() { echo "GROUPDEL $*"; }',
    fn, `vp_purge_own_group vmportal-sec '${gid}'`,
  ].join('\n')], { encoding: 'utf8' });
  assert.match(run({ gr: 'vmportal-sec:x:991:' }).stdout, /^GROUPDEL vmportal-sec$/m, '남은 빈 그룹은 지운다');
  assert.match(run({ gr: 'vmportal-sec:x:991:' }).stdout, /남은 그룹 제거: vmportal-sec/);
  assert.doesNotMatch(run({ gr: 'vmportal-sec:x:991:bob' }).stdout, /GROUPDEL/, '구성원이 있으면 지우지 않는다');
  assert.match(run({ gr: 'vmportal-sec:x:991:bob' }).stdout, /구성원\(bob\)이 있어 지우지 않습니다/);
  assert.doesNotMatch(run({ gr: 'vmportal-sec:x:992:' }).stdout, /GROUPDEL/, '지운 계정의 기본 그룹이 아니면(gid 다름) 지우지 않는다');
  assert.doesNotMatch(run({ gr: 'vmportal-sec:x:991:', pw: ['carol:x:1005:991::/home/carol:/bin/bash'] }).stdout, /GROUPDEL/, '그 그룹을 기본 그룹으로 쓰는 계정이 있으면');
  // 계정이 남았으면(userdel 실패 — vp_purge_user 가 이미 알렸다) 그룹은 보지도 않는다(조용히) — 기본 그룹 판정이 막아 주는 것에 기대지 않는다(변이 실기6-d)
  assert.equal(run({ gr: 'vmportal-sec:x:991:', pw: ['vmportal-sec:x:991:991::/:/sbin/nologin'] }).stdout, '', '계정이 남았으면(userdel 실패) 그룹을 건드리지 않는다');
  assert.equal(run({ gr: '' }).stdout, '', '그룹도 지워졌으면(USERGROUPS_ENAB yes) 조용히');
  assert.equal(run({ gr: 'vmportal-sec:x:991:', gid: '' }).stdout, '', 'gid 를 모르면 아무것도 하지 않는다');
});

test('vp_purge_user — userdel 이 실패해 계정이 남으면 조용히 넘어가지 않고 알린다(uid 0 은 예전처럼 지우지 않음)', () => {
  // 반증 11회차 L3: uid 0 판정 · 문구는 vp_purge_keep_uid0 하나(vp_purge_marked_user 맨 앞 · vp_purge_user 방어가 함께 쓴다) — 떼어 돌릴 때 그 정의를 붙인다
  const keep = shellFn(UNINSTALL, 'vp_purge_keep_uid0'); const purge = shellFn(UNINSTALL, 'vp_purge_user');
  assert.ok(keep && purge);
  const fn = `${keep}\n${purge}`;
  const me = spawnSync('id', ['-un'], { encoding: 'utf8' }).stdout.trim();
  // userdel 흉내는 아무것도 지우지 않는다(이 기계의 계정을 건드리지 않는다) — 계정이 그대로 남은 경우
  const r = spawnSync('bash', ['-c', `userdel() { echo "USERDEL $*"; return 0; }\n${fn}\nvp_purge_user "$1"`, '_', me], { encoding: 'utf8' });
  if (me === 'root') {
    assert.match(r.stdout, /uid 0 이라 지우지 않습니다/);
    assert.doesNotMatch(r.stdout, /USERDEL/);
  } else {
    assert.match(r.stdout, new RegExp(`USERDEL ${me}`));
    assert.match(r.stdout, new RegExp(`⚠ 계정 '${me}' 을 지우지 못했습니다\\(그 계정의 프로세스가 남았을 수 있다\\) — 확인한 뒤 userdel ${me}`));
  }
  const nb = spawnSync('bash', ['-c', `userdel() { echo "USERDEL $*"; return 0; }\n${fn}\nvp_purge_user nobody`], { encoding: 'utf8' });
  if (spawnSync('id', ['-u', 'nobody']).status === 0) assert.match(nb.stdout, /⚠ 계정 'nobody' 을 지우지 못했습니다/);
});

/* ── D2 통째 실행(격리) ─────────────────────────────────────────────────────────────────────────────── */
const CAN_NS = IS_ROOT && spawnSync('unshare', ['-m', '--propagation', 'private', 'true']).status === 0 && spawnSync('chroot', ['--help']).status === 0
  && spawnSync('setpriv', ['--help']).status === 0 && spawnSync('flock', ['--help']).status === 0;
const hostRoot = () => fs.readdirSync('/').sort().join(' ');
const mountCount = () => fs.readFileSync('/proc/self/mounts', 'utf8').trim().split('\n').length;
const NODE_DIR = path.dirname(fs.realpathSync(process.execPath));
const NODE_BIN = path.basename(fs.realpathSync(process.execPath));
const SHIMS = {
  useradd: `#!/bin/bash
# 대역 — 임시 루트의 passwd · group 사본에 줄을 붙인다(실제 useradd 를 부르지 않는다). shadow-utils 처럼 --user-group 이나 USERGROUPS_ENAB yes 면 같은 이름의 그룹을 만든다.
echo "useradd $*" >> /work/calls
home=""; shell=/bin/bash; comment=""; ug=0
while [[ $# -gt 1 ]]; do case "$1" in --system|--no-create-home) shift ;; --home-dir) home="$2"; shift 2 ;; --shell) shell="$2"; shift 2 ;; --comment) comment="$2"; shift 2 ;; --user-group) ug=1; shift ;; *) echo "useradd(대역): 모르는 인자 $1" >&2; exit 2 ;; esac; done
n="$1"
getent passwd "$n" >/dev/null && { echo "useradd: user '$n' already exists" >&2; exit 9; }
ue="$(awk '$1=="USERGROUPS_ENAB"{print $2}' /etc/login.defs)"
mk=0; if (( ug )) || [[ "$ue" == yes ]]; then mk=1; fi
if (( mk )) && getent group "$n" >/dev/null; then echo "useradd: group $n exists" >&2; exit 9; fi
for id in $(seq 999 -1 900); do getent passwd "$id" >/dev/null || getent group "$id" >/dev/null || break; done
gid=100; if (( mk )); then gid=$id; echo "$n:x:$id:" >> /etc/group; fi
echo "$n:x:$id:$gid:$comment:\${home:-/home/$n}:$shell" >> /etc/passwd
`,
  userdel: `#!/bin/bash
# 대역 — passwd 사본에서 줄을 지운다. USERGROUPS_ENAB yes 면 같은 이름 · 같은 gid · 구성원 없는 그룹도(shadow-utils 동작).
echo "userdel $*" >> /work/calls
n="\${@: -1}"; ent="$(getent passwd "$n")" || exit 6
gid="$(cut -d: -f4 <<<"$ent")"
sed -i "/^$n:/d" /etc/passwd
if [[ "$(awk '$1=="USERGROUPS_ENAB"{print $2}' /etc/login.defs)" == yes ]] && g="$(getent group "$n")" && [[ "$(cut -d: -f3 <<<"$g")" == "$gid" && -z "$(cut -d: -f4 <<<"$g")" ]]; then sed -i "/^$n:/d" /etc/group; fi
exit 0
`,
  groupdel: `#!/bin/bash
echo "groupdel $*" >> /work/calls
n="\${@: -1}"; getent group "$n" >/dev/null || exit 6
sed -i "/^$n:/d" /etc/group
`,
  groupadd: '#!/bin/bash\necho "groupadd $*" >> /work/calls\nexit 1\n',
  systemctl: `#!/bin/bash
echo "systemctl $*" >> /work/calls
case "$1" in
  is-active) u="\${@: -1}"; u="\${u%.service}"; grep -qx -- "$u" /work/active 2>/dev/null && exit 0; exit 3 ;;
  enable) u="\${@: -1}"; u="\${u%.service}"; grep -qx -- "$u" /work/fail-enable 2>/dev/null && exit 1; exit 0 ;;   # 반증 11회차 L5 m14 — 실패를 흉내 낼 단위 목록
  list-units) exit 0 ;;
esac
exit 0
`,
  visudo: '#!/bin/bash\necho "visudo $*" >> /work/calls\nexit 0\n',
  'firewall-cmd': '#!/bin/bash\necho "firewall-cmd $*" >> /work/calls\nexit 0\n',
  semanage: '#!/bin/bash\necho "semanage $*" >> /work/calls\nexit 0\n',
  restorecon: '#!/bin/bash\necho "restorecon $*" >> /work/calls\nexit 0\n',
  runuser: `#!/bin/bash
# 대역 — PAM 이 없는 임시 루트라 setpriv 로 같은 일(그 계정 · 그 계정의 그룹들)을 한다. 실제 권한으로 판정된다.
[[ "$1" == -u ]] || exit 99
u="$2"; shift 2; [[ "$1" == -- ]] && shift
exec setpriv --reuid "$u" --regid "$(id -g "$u")" --init-groups -- "$@"
`,
};
/**
 * 반증 12회차 I L-3: 대역마다 맨 앞에서 제 fd 표를 본다 — 설치 · 제거 잠금 파일(/run/vmware-portal-install/install.lock)을 가리키는 fd 가 있으면 /w/out/lockfd 에 적는다.
 * 대역은 모두 install.sh · uninstall.sh 의 자식(runuser 대역은 setpriv 로 보안 서비스 계정에 내려가기 직전)이라, 잠금 fd 를 물려받은 자식이 하나라도 있으면 드러난다(nsRun 이 단언).
 * 자식 표지(VP_INSTALL_LOCK_HELD — 잡은 셸이 자식에게 둔 값)가 대역의 환경에 남아 있어도 적는다(스크립트가 맨 앞에서 지워야 한다 — vp_install_lock ⑤).
 * fdchecked 는 본 횟수(본 것이 있어야 '없음' 이 뜻이 있다).
 */
const LOCKFD_PROBE = `for _vpfd in /proc/$$/fd/*; do _vpt="$(readlink "$_vpfd" 2>/dev/null || true)"; case "$_vpt" in *vmware-portal-install*) echo "LOCKFD \${0##*/} \${_vpfd##*/} -> $_vpt" >> /w/out/lockfd ;; esac; done
if [[ -n "\${VP_INSTALL_LOCK_HELD+x}" ]]; then echo "MARKER \${0##*/} VP_INSTALL_LOCK_HELD=\${VP_INSTALL_LOCK_HELD}" >> /w/out/lockfd; fi
echo "\${0##*/}" >> /w/out/fdchecked
`;
for (const n of Object.keys(SHIMS)) SHIMS[n] = SHIMS[n].replace(/^#!\/bin\/bash\n/, () => `#!/bin/bash\n${LOCKFD_PROBE}`);   // 함수로 — 바꿀 글의 '$$' 를 특수 꼴로 읽지 않게
const INNER_LIB = `set -uo pipefail
for c in useradd userdel groupadd groupdel systemctl visudo firewall-cmd semanage restorecon runuser; do
  [[ "$(command -v "$c")" == "/shim/$c" ]] || { echo "SHIM-MISSING $c → $(command -v "$c")"; exit 96; }
done
mkdir -p /w/out
printf 'vmware-portal\\nvmware-portal-sec\\n' > /work/active
: > /work/calls
mkpkg() { # <폴더> <판> — 설치 패키지 꼴(런타임 node 는 이 시험 node 로 넘기는 래퍼 · 앱은 빈 껍데기)
  mkdir -p "$1/runtime/node/bin" "$1/app/server/src/ossec/service" "$1/app/server/src/upgrade"
  printf '#!/bin/sh\\nexec /hostnode/${NODE_BIN} "$@"\\n' > "$1/runtime/node/bin/node"; chmod 755 "$1/runtime/node/bin/node"
  echo "{\\"version\\":\\"$2\\"}" > "$1/app/server/package.json"; echo '{"name":"vp"}' > "$1/app/package.json"
  echo "// index $2" > "$1/app/server/src/index.js"; echo "// main $2" > "$1/app/server/src/ossec/service/main.js"; echo "// verify stub" > "$1/app/server/src/upgrade/verifyCli.js"
  for f in otp-enroll.sh release-verify.sh user-admin.sh ssh-key-import.sh; do printf '#!/bin/bash\\n' > "$1/app/$f"; chmod 755 "$1/app/$f"; done
  cp /w/pkgsrc/* "$1/"; chmod 755 "$1/install.sh" "$1/uninstall.sh"; echo "$2" > "$1/VERSION"
}
snap() { # <이름> — 바꾼 것이 있는지 견줄 수 있게(종류 · 권한 · 소유 · 경로 · 링크 대상 · 내용 해시)
  find / -xdev \\( -path /proc -o -path /dev -o -path /usr -o -path /w -o -path /work -o -path /hostnode -o -path /shim -o -path /bin -o -path /lib -o -path /lib64 -o -path /sbin \\) -prune -o -mindepth 1 -printf '%M %u:%g %p -> %l\\n' 2>/dev/null | LC_ALL=C sort -k3 > "/w/out/$1.tree"
  find /usr/local -mindepth 1 -printf '%M %u:%g %p -> %l\\n' 2>/dev/null | LC_ALL=C sort -k3 >> "/w/out/$1.tree"
  find / -xdev \\( -path /proc -o -path /dev -o -path /usr -o -path /w -o -path /work -o -path /hostnode -o -path /shim \\) -prune -o -type f -print0 2>/dev/null | LC_ALL=C sort -z | xargs -0 -r md5sum > "/w/out/$1.sums" 2>/dev/null
  find /usr/local -type f -print0 2>/dev/null | LC_ALL=C sort -z | xargs -0 -r md5sum >> "/w/out/$1.sums" 2>/dev/null
  for f in /etc/systemd/system/vmware-portal.service /etc/systemd/system/vmware-portal-sec.service; do if [[ -f "$f" && ! -L "$f" ]]; then cp "$f" "/w/out/$1.\${f##*/}"; fi; done
  cp /etc/passwd "/w/out/$1.passwd"; cp /etc/group "/w/out/$1.group"
}
step() { # <이름> <명령…> — 끝 코드 · 출력 · 부른 대역 · 그 뒤의 모습을 /w/out 에
  local n="$1"; shift
  : > /work/calls
  ( cd / && "$@" ) > "/w/out/$n.out" 2> "/w/out/$n.err" < /dev/null
  echo $? > "/w/out/$n.rc"
  cp /work/calls "/w/out/$n.calls"
  snap "$n"
}
`;
/** 격리 안에서 inner(본문) 를 돈다. 돌아오는 o(이름, 꼬리) 로 /w/out/<이름>.<꼬리> 를 읽는다. */
function nsRun(inner) {
  const w = tmp('ns');
  const mark = `.dvc-ns-root-${crypto.randomBytes(8).toString('hex')}`;
  fs.mkdirSync(path.join(w, 'pkgsrc'));
  for (const f of ['install.sh', 'uninstall.sh', 'release-verify-lib.sh', 'vmware-portal.service', 'vmware-portal-sec.service', 'vmware-portal-rma@.service', 'vmware-portal-firewall-cmd', 'portal.env.example', 'release-verify.sh',
    'vmware-portal-collector.service', 'local-collector.sh']) {   // v3.91 로컬 수집 프로세스 — 꾸러미 확인 목록(VP_PKG_FILES)에 들었다
    fs.copyFileSync(path.join(OFF, f), path.join(w, 'pkgsrc', f));
  }
  fs.mkdirSync(path.join(w, 'shim'));
  for (const [n, body] of Object.entries(SHIMS)) fs.writeFileSync(path.join(w, 'shim', n), body, { mode: 0o755 });
  // 안전장치: 임시 루트 안이 아니면(표지 파일이 없으면) 아무것도 하지 않고 끝난다 — 그 다음 줄부터가 설치 · 제거
  fs.writeFileSync(path.join(w, 'inner.sh'), `[[ -f "/${mark}" ]] || { echo "NOT-IN-NS-ROOT"; exit 97; }\n${INNER_LIB}\n${inner}\n`);
  const outer = `set -euo pipefail
W="$1"; MARK="$2"; NODEDIR="$3"
mount --make-rprivate / 2>/dev/null || true
RT="$(mktemp -d "$W/root.XXXX")"; mount -t tmpfs -o mode=0755 tmpfs "$RT"
mkdir -p "$RT/usr" "$RT/dev" "$RT/w" "$RT/work" "$RT/proc" "$RT/tmp" "$RT/run" "$RT/opt" "$RT/srv" "$RT/data" "$RT/var/lib" "$RT/var/tmp" "$RT/hostnode" "$RT/shim" "$RT/root" "$RT/etc/systemd/system" "$RT/etc/sudoers.d"
chmod 1777 "$RT/tmp" "$RT/var/tmp"
: > "$RT/$MARK"
# 호스트 /usr 는 읽기 전용 · /usr/local 은 tmpfs(콘솔 도구 · 방화벽 래퍼 자리) · node 폴더는 읽기 전용 · /w(시험 폴더) · /proc · lib 폴더(읽기 전용)
# /dev 는 통째로 묶지 않는다(반증 11회차 뒤 메인 — rbind 면 안쪽 스크립트의 rm · mv 가 호스트 /dev 를 바꾼다: 변이 실행 중 호스트 /dev/null 이
# 보통 파일로 바뀌어 nobody 로 도는 다른 시험이 깨졌다). 쓰는 장치 다섯만 하나씩 묶고 읽기 전용으로 다시 단다(12회차 L-5 — chmod · chown 도 막는다).
# 반증 16회차 I16-4: 묶기 줄은 공용 헬퍼(_nsDev.js nsRootBaseLines — 줄은 그대로 옮겼다)에만 둔다(저장소 스윕이 헬퍼 밖의 묶기 mount 를 모두 막는다)
${nsRootBaseLines({ usrLocal: true, hostNode: true })}
cp /etc/passwd /etc/group "$RT/etc/"
if [[ -f /etc/nsswitch.conf ]]; then cp /etc/nsswitch.conf "$RT/etc/"; fi
if [[ -d /etc/alternatives ]]; then cp -a /etc/alternatives "$RT/etc/"; fi   # /usr/bin/awk 등이 그쪽 링크인 배포판
printf 'UID_MIN 1000\\nUSERGROUPS_ENAB yes\\n' > "$RT/etc/login.defs"
cp -a "$W/shim/." "$RT/shim/"
# 안쪽 환경은 깨끗하게(시험 격리가 정한 TMPDIR 등 호스트 경로를 넘기지 않는다)
env -i PATH="/shim:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin" HOME=/root LANG=C.UTF-8 chroot "$RT" /bin/bash /w/inner.sh`;
  const b = { root: hostRoot(), mounts: mountCount(), etc: fs.statSync('/etc').mtimeMs, passwd: fs.statSync('/etc/passwd').mtimeMs, dev: devState() };
  const r = spawnSync('unshare', ['-m', '--propagation', 'private', 'bash', '-c', outer, '_', w, mark, NODE_DIR], { encoding: 'utf8', timeout: 300000 });
  assert.equal(hostRoot(), b.root, '호스트 / 목록이 그대로');
  assert.equal(mountCount(), b.mounts, '호스트 마운트 수가 그대로');
  assert.deepEqual(devState(), b.dev, '호스트 /dev 장치(null · zero · random · urandom · tty)가 그대로 — 같은 장치 · 권한 · 소유(uid:gid · 12회차 L-5) · inode');
  assert.equal(fs.statSync('/etc').mtimeMs, b.etc, '호스트 /etc 가 그대로');
  assert.equal(fs.statSync('/etc/passwd').mtimeMs, b.passwd, '호스트 /etc/passwd 가 그대로');
  assert.deepEqual(mountsUnder(BASE), [], '임시 폴더 아래 마운트가 남지 않는다');
  assert.doesNotMatch(r.stdout, /NOT-IN-NS-ROOT|SHIM-MISSING/, r.stdout);
  assert.equal(r.status, 0, `격리 실행: ${r.stdout}\n${r.stderr}`);
  // 반증 12회차 I L-3 — 설치 · 제거가 부른 프로그램(대역 전부)은 잠금 fd 를 갖지 않는다(잠금은 잡은 셸만 쥔다 — vp_install_lock ③)
  assert.equal(read(path.join(w, 'out', 'lockfd')), null, `잠금 fd 를 물려받은 자식이 있다:\n${read(path.join(w, 'out', 'lockfd'))}`);
  const o = (n, ext) => read(path.join(w, 'out', `${n}.${ext}`));
  o.fdchecked = () => (read(path.join(w, 'out', 'fdchecked')) || '').split('\n').filter(Boolean);
  o.rc = (n) => Number(o(n, 'rc'));
  o.all = (n) => `${o(n, 'out')}\n${o(n, 'err')}`;
  /** 앞 단계와 견줘 바뀐 것이 없다(트리 · 내용 해시 · 계정) · 대역을 하나도 부르지 않았다 */
  o.unchanged = (prev, n, label) => {
    for (const ext of ['tree', 'sums', 'passwd', 'group']) {
      const a = (o(prev, ext) || '').split('\n'); const c = (o(n, ext) || '').split('\n');
      // 반증 12회차 I: 잠금은 lib 를 읽자마자 잡는다(확인부터 끝까지 잠금 아래) — 첫 실행이면 그 확인에서 멈춰도 잠금 자리(root 0700 폴더 · 빈 root 0600 파일)가 생기고 남는다.
      //   그 두 줄만, 정확히 그 꼴일 때만 '새로 생긴 것' 에서 뺀다(문서 OFFLINE-INSTALL.md '잠금 자리').
      assert.deepEqual(c.filter((l) => !a.includes(l) && !LOCK_SPOT.includes(l)), [], `${label} — ${ext} 에 새로 생긴 것 없음`);
      assert.deepEqual(a.filter((l) => !c.includes(l)), [], `${label} — ${ext} 에서 사라진 것 없음`);
    }
    assert.equal(o(n, 'calls'), '', `${label} — 계정 · 서비스 명령을 부르지 않았다`);
  };
  return o;
}
const has = (o, n, re) => (o(n, 'tree') || '').split('\n').some((l) => re.test(l));
/** 잠금 자리의 정확한 꼴(snap 의 tree · sums 줄) — o.unchanged 가 이것만 '새로 생긴 것' 에서 뺀다 */
const LOCK_SPOT = ['drwx------ root:root /run/vmware-portal-install -> ', '-rw------- root:root /run/vmware-portal-install/install.lock -> ',
  'd41d8cd98f00b204e9800998ecf8427e  /run/vmware-portal-install/install.lock'];
const INST = (pkg, args = '') => `bash /work/${pkg}/install.sh --skip-signature-check ${args}`;
const UNINST = (pkg, args = '') => `bash /work/${pkg}/uninstall.sh ${args}`;
const pw = (o, n, user) => (o(n, 'passwd') || '').split('\n').find((l) => l.startsWith(`${user}:`)) || null;
const gr = (o, n, g) => (o(n, 'group') || '').split('\n').find((l) => l.startsWith(`${g}:`)) || null;

test('D2 통째 실행 ① 첫 설치 · 재설치(업그레이드 · 지난 작업 폴더 root 0700 유지 L1) · 보안 단위 상태 알림(L9) · 제거(L3) · 다시 설치 · purge(남은 그룹 실기 6) · purge 뒤 다시 설치', { skip: !CAN_NS && 'root · unshare -m · chroot · setpriv · flock 필요' }, () => {
  const o = nsRun(`
mkpkg /work/pkg1 1.0.0; mkpkg /work/pkg2 2.0.0
snap s00
step s01 ${INST('pkg1')}
mkdir -m 700 /opt/vmware-portal/.vp-install.1.left && echo LEFT > /opt/vmware-portal/.vp-install.1.left/f
step s02 ${INST('pkg2')}
sed -i '/^vmware-portal-sec$/d' /work/active
step s03 ${INST('pkg2')}
printf 'vmware-portal\\nvmware-portal-sec\\n' > /work/active
# 반증 16회차 I16-1: 로컬 수집 프로세스를 켠 중앙(local-collector.sh enable 이 만드는 꼴 — 폴더 0750 서비스 계정 · portal.env 0640 root:서비스 계정 · 표지 · 공유 토큰 · 봉인 키)
install -d -m 0750 -o vmportal -g vmportal /etc/vmware-portal-collector
printf 'LOCAL_COLLECTOR=1\\nEDGE_MODE=all\\nEDGE_TOKEN=tok-not-real\\nSECRETS_KEY=key-not-real\\n' > /etc/vmware-portal-collector/portal.env
chown root:vmportal /etc/vmware-portal-collector/portal.env; chmod 0640 /etc/vmware-portal-collector/portal.env
printf 'k' > /etc/vmware-portal-collector/secrets-key; printf '{"vcenters":[]}' > /etc/vmware-portal-collector/vcenters.json
chown vmportal:vmportal /etc/vmware-portal-collector/secrets-key /etc/vmware-portal-collector/vcenters.json; chmod 0600 /etc/vmware-portal-collector/secrets-key /etc/vmware-portal-collector/vcenters.json
step s04 ${UNINST('pkg2')}
step s05 ${INST('pkg2')}
mkdir -p /var/lib/vmware-portal-sec && echo db > /var/lib/vmware-portal-sec/ossec.db
sed -i 's/^USERGROUPS_ENAB yes$/USERGROUPS_ENAB no/' /etc/login.defs
step s06 ${UNINST('pkg2', '--purge')}
# 반증 11회차 L5 · L2: 예전 하네스는 여기서 USERGROUPS_ENAB 를 yes 로 되돌려(그 서버의 첫 설치가 5) 에서 멈추는 결함을 비켜 갔다) — 이제 no 그대로 첫 설치를 돈다
step s07 ${INST('pkg2')}
`);
  // s01 첫 설치
  assert.equal(o.rc('s01'), 0, o.all('s01'));
  assert.match(o('s01', 'out'), /✅ 설치 완료/);
  assert.doesNotMatch(o.all('s01'), /위 길|unbound variable|⚠ 보안 서비스\(vmware-portal-sec\)가 실행 중이 아닙니다/, '기본 /opt/vmware-portal 은 위 길 판정에 걸리지 않는다(D1 영향 없음)');
  assert.match(o('s01', 'calls'), /^useradd --system --no-create-home --shell \/sbin\/nologin --user-group --comment VMware Portal service vmportal$/m, 'L6 — 새 포탈 계정에 표지 · 반증 11회차 L2 — 같은 이름의 그룹을 함께(--user-group)');
  assert.match(pw(o, 's01', 'vmportal'), /^vmportal:x:\d+:\d+:VMware Portal service:\/home\/vmportal:\/sbin\/nologin$/);
  assert.match(o('s01', 'calls'), /^useradd --system --no-create-home --home-dir \/nonexistent --shell \/sbin\/nologin --user-group --comment VMware Portal security service vmportal-sec$/m);
  assert.match(o('s01', 'calls'), /^systemctl enable vmware-portal-sec$/m);
  assert.match(o('s01', 'calls'), /^systemctl is-active --quiet vmware-portal-sec$/m, 'L9 — 보안 단위 상태를 본다');
  assert.match(o('s01', 'vmware-portal-sec.service'), /^User=vmportal-sec$/m);
  assert.match(o('s01', 'vmware-portal.service'), /^SupplementaryGroups=vmportal-sec$/m);
  for (const n of ['otp', 'users', 'verify', 'keys']) assert.ok(has(o, 's01', new RegExp(`^l\\S+ root:root /usr/local/bin/vmware-portal-${n} -> /usr/local/libexec/vmware-portal/opt/vmware-portal/vmware-portal-${n}$`)), `콘솔 도구 링크 ${n}`);
  assert.ok(has(o, 's01', /^-rwxr-xr-x root:root \/usr\/local\/libexec\/vmware-portal-firewall-cmd -> $/), '방화벽 래퍼');
  assert.ok(has(o, 's01', /^drwx------ root:root \/run\/vmware-portal-install -> $/), '반증 12회차 I — 잠금 폴더(root 전용 /run 아래 root 0700)');
  assert.ok(has(o, 's01', /^-rw------- root:root \/run\/vmware-portal-install\/install\.lock -> $/), 'L1 잠금 파일(그 폴더 안)');
  assert.ok(!has(o, 's01', /\/run\/vmware-portal-install\.lock /), '옛 자리(/run/vmware-portal-install.lock)는 만들지 않는다');
  assert.ok(has(o, 's01', /^drwxr-xr-x vmportal:vmportal \/opt\/vmware-portal -> $/));
  assert.ok(!has(o, 's01', /\/opt\/vmware-portal\/\.vp-install\./), '작업 폴더를 남기지 않는다');
  assert.ok(!has(o, 's01', /\/etc\/systemd\/system\/\.vmware-portal/), '단위 임시 파일을 남기지 않는다');
  // s02 재설치 — 지난 작업 폴더는 알리고 root 0700 그대로(L1: 5) 의 소유 변경이 넘기지 않는다)
  assert.equal(o.rc('s02'), 0, o.all('s02'));
  assert.match(o('s02', 'out'), /지난 설치가 남긴 임시 폴더가 있습니다\(\/opt\/vmware-portal\/\.vp-install\.1\.left\) — 이 설치는 건드리지 않습니다/);
  assert.ok(has(o, 's02', /^drwx------ root:root \/opt\/vmware-portal\/\.vp-install\.1\.left -> $/), 'L1 — 지난 작업 폴더는 root 0700 그대로(예전: 서비스 계정 소유)');
  assert.ok(has(o, 's02', /^-rw-r--r-- root:root \/opt\/vmware-portal\/\.vp-install\.1\.left\/f -> $/));
  assert.ok(has(o, 's02', /^-rw-r--r-- vmportal:vmportal \/opt\/vmware-portal\/app\/server\/package\.json -> $/), '나머지는 서비스 계정 소유');
  assert.match(o('s02', 'sums'), /\/opt\/vmware-portal\/app\.bak\.\d+\/server\/package\.json/, '옛 앱 백업');
  assert.match(o('s02', 'err') + o('s02', 'out'), /--skip-signature-check/, '재설치는 서명 확인을 건너뛴다고 알린다');
  assert.doesNotMatch(o('s02', 'out'), /⚠ 보안 서비스\(vmware-portal-sec\)가 실행 중이 아닙니다/);
  // s03 보안 단위가 뜨지 않으면 알린다(L9)
  assert.equal(o.rc('s03'), 0);
  assert.match(o('s03', 'out'), /⚠ 보안 서비스\(vmware-portal-sec\)가 실행 중이 아닙니다 — .*systemctl status vmware-portal-sec/);
  assert.match(o('s03', 'out'), /✅ 설치 완료/, '설치는 끝난다(알리기만)');
  // s04 제거(설정 유지) — L3: keys 링크 · 도구 폴더 · 빈 위 폴더 · '유지' 문구 없음
  assert.equal(o.rc('s04'), 0, o.all('s04'));
  assert.match(o('s04', 'out'), /✅ 제거 완료\.$/m);
  assert.doesNotMatch(o('s04', 'out'), /링크 유지/, '같은 링크에 유지 · 제거를 함께 알리지 않는다');
  for (const n of ['otp', 'users', 'verify', 'keys']) assert.match(o('s04', 'out'), new RegExp(`콘솔 도구 링크 제거: /usr/local/bin/vmware-portal-${n}$`, 'm'));
  assert.ok(!has(o, 's04', /\/usr\/local\/bin\/vmware-portal/), '링크가 남지 않는다(매달린 keys 링크 포함)');
  assert.ok(!has(o, 's04', /\/usr\/local\/libexec\/vmware-portal(\/| )/), '도구 폴더와 빈 위 폴더(opt · 기준 폴더)를 지운다');
  assert.ok(has(o, 's04', /^d\S+ root:root \/usr\/local\/libexec -> $/), '그 위(/usr/local/libexec)는 남긴다');
  assert.ok(!has(o, 's04', /\/opt\/vmware-portal/), '설치 폴더(지난 작업 폴더 · 백업 포함)를 지운다');
  assert.ok(has(o, 's04', /\/etc\/vmware-portal\/portal\.env/), '설정은 남긴다');
  assert.ok(pw(o, 's04', 'vmportal-sec') && pw(o, 's04', 'vmportal'), '계정은 남긴다');
  // 반증 16회차 I16-1 — 퍼지가 아니면 로컬 수집 프로세스 설정 폴더(공유 토큰 · 봉인 키)도 남기고, 남긴다고 알린다
  assert.ok(has(o, 's04', /^-rw-r----- root:vmportal \/etc\/vmware-portal-collector\/portal\.env -> $/), '수집 폴더는 남긴다(퍼지 아님)');
  assert.match(o('s04', 'out'), /==> 로컬 수집 프로세스 설정 유지: \/etc\/vmware-portal-collector {2}\(중앙 공유 토큰 · 봉인 키가 든다 — 완전 삭제는 --purge\)/);
  assert.ok(!has(o, 's04', /\/etc\/systemd\/system\/vmware-portal/));
  // s05 다시 설치
  assert.equal(o.rc('s05'), 0, o.all('s05'));
  assert.match(o('s05', 'out'), /기존 환경설정 유지/);
  // s06 purge — 남은 그룹(USERGROUPS_ENAB no) 정리 · 보안 기록 · 설정
  assert.equal(o.rc('s06'), 0, o.all('s06'));
  assert.equal(pw(o, 's06', 'vmportal-sec'), null, '보안 서비스 계정(이 설치가 만든 것)을 지운다');
  assert.equal(gr(o, 's06', 'vmportal-sec'), null, '실기 6 — 남은 같은 이름의 그룹도 지운다');
  assert.match(o('s06', 'out'), /남은 그룹 제거: vmportal-sec/);
  assert.match(o('s06', 'calls'), /^groupdel vmportal-sec$/m);
  // L6 — 이 설치가 만든 포탈 계정(표지)은 지우고, 남은 같은 이름의 그룹도 같은 판정으로 정리한다
  assert.equal(pw(o, 's06', 'vmportal'), null, 'L6 — 새로 만든 포탈 계정은 지운다');
  assert.equal(gr(o, 's06', 'vmportal'), null, 'L6 · 실기 6 — 포탈 계정의 남은 그룹도');
  assert.match(o('s06', 'out'), /남은 그룹 제거: vmportal$/m);
  assert.doesNotMatch(o('s06', 'out'), /이 설치가 만든 계정인지 알 수 없어/);
  assert.ok(!has(o, 's06', /\/var\/lib\/vmware-portal-sec/) && !has(o, 's06', /\/etc\/vmware-portal/));
  // 반증 16회차 I16-1 — 퍼지는 로컬 수집 프로세스 설정 폴더(공유 토큰 · 봉인 키 · vCenter 자격증명)도 지운다 · 계정보다 먼저(소유 확인이 그 계정 uid 를 본다)
  assert.ok(has(o, 's05', /^drwxr-x--- vmportal:vmportal \/etc\/vmware-portal-collector -> $/), '다시 설치해도 수집 폴더는 그대로(퍼지 앞)');
  assert.ok(!has(o, 's06', /\/etc\/vmware-portal-collector/), '퍼지 뒤 수집 폴더가 없다');
  assert.doesNotMatch(o('s06', 'sums'), /vmware-portal-collector/, '그 안의 비밀 파일도 없다');
  {
    const out = o('s06', 'out');
    const at = out.indexOf('==> 로컬 수집 프로세스 설정 제거: /etc/vmware-portal-collector (중앙 공유 토큰 · 봉인 키 · 넘긴 vCenter 자격증명 포함)');
    assert.ok(at > 0 && at < out.indexOf('남은 그룹 제거: vmportal\n'), `제거를 알리고 · 포탈 계정 정리보다 먼저:\n${out}`);
  }
  // s07 purge 뒤 다시 설치 — '그룹만 남음' 갈래로 빠지지 않고 보안 단위를 깐다 · USERGROUPS_ENAB no 서버의 첫 설치(반증 11회차 L2)
  assert.equal(o.rc('s07'), 0, o.all('s07'));
  assert.match(o('s07', 'out'), /✅ 설치 완료/);
  assert.doesNotMatch(o.all('s07'), /invalid group|남은 것을 확인할 수도 없습니다/, '반증 11회차 L2 — 예전에는 5) 에서 chown: invalid group 으로 멈췄다');
  {
    const p = pw(o, 's07', 'vmportal'); const g = gr(o, 's07', 'vmportal');
    assert.ok(p && g, `포탈 계정과 같은 이름의 그룹이 함께 생겼다: ${p} · ${g}`);
    assert.equal(p.split(':')[3], g.split(':')[2], '그 그룹이 기본 그룹');
    assert.ok(has(o, 's07', /^drwxr-xr-x vmportal:vmportal \/opt\/vmware-portal -> $/));
    assert.match(o('s07', 'vmware-portal.service'), /^Group=vmportal$/m);
  }
  assert.doesNotMatch(o('s07', 'out'), /그룹만 남아/);
  assert.match(o('s07', 'vmware-portal-sec.service'), /^User=vmportal-sec$/m);
});

test('D2 통째 실행 ② D1 — 위 폴더를 다른 계정이 쓸 수 있으면 설치 · 제거 모두 기본은 아무것도 바꾸지 않고 멈추고(끝 코드 1) · --allow-shared-parent 면 알리고 계속 · 제거의 자리 고정(L2)', { skip: !CAN_NS && 'root · unshare -m · chroot · setpriv · flock 필요' }, () => {
  const o = nsRun(`
mkpkg /work/pkg1 1.0.0
mkdir -p /data/shared; chmod 0777 /data/shared
snap s10
step s11 ${INST('pkg1', '--prefix /data/shared/portal')}
step s12 ${INST('pkg1', '--prefix /data/shared/portal --allow-shared-parent')}
step s13 ${UNINST('pkg1', '--prefix /data/shared/portal')}
# L2 — 제거가 자리를 고정해 다시 확인한 뒤(그 줄을 알리는 때) 서비스 계정이 이름을 맞바꾼다: 진짜 설치본 → portal.x · 남의 root 폴더(설치본 꼴) → portal
mkdir -p /data/shared/otherapp/app/server/src && echo PRECIOUS > /data/shared/otherapp/app/server/src/index.js && chmod -R go-w /data/shared/otherapp
printf 'cd /data/shared && mv portal portal.x && mv otherapp portal\\n' > /work/swap.sh
echo() { builtin echo "$@"; if [[ "\${1-}" == "==> 앱/런타임 제거:"* ]]; then runuser -u vmportal -- /bin/bash /work/swap.sh && builtin echo "   (서비스 계정이 이름을 맞바꿈)"; fi; }
export -f echo
step s14 ${UNINST('pkg1', '--prefix /data/shared/portal --allow-shared-parent')}
unset -f echo
# L2 — 자리를 고정하기 **전**(서비스 중지 줄) 맞바꿈: 이름 자리에 설치본이 아닌 root 폴더 → 들어간 그 자리에서 다시 보고 지우지 않는다
step s15i ${INST('pkg1', '--prefix /data/shared/p2 --allow-shared-parent')}
mkdir -p /data/shared/plain/data && echo KEEP > /data/shared/plain/data/db && chmod -R go-w /data/shared/plain
printf 'cd /data/shared && mv p2 p2.x && mv plain p2\n' > /work/swap2.sh
echo() { builtin echo "$@"; if [[ "\${1-}" == "==> 서비스 중지/비활성화:"* ]]; then runuser -u vmportal -- /bin/bash /work/swap2.sh && builtin echo "   (서비스 계정이 이름을 맞바꿈)"; fi; }
export -f echo
step s15 ${UNINST('pkg1', '--prefix /data/shared/p2 --allow-shared-parent')}
unset -f echo
# L2 — 자리를 고정한 뒤 맞바꿈 · 이름 자리에 **빈** root 폴더: 같은 폴더(장치:inode)가 아니면 rmdir 하지 않는다
step s16i ${INST('pkg1', '--prefix /data/shared/p3 --allow-shared-parent')}
mkdir -p /data/shared/empty; chmod 0755 /data/shared/empty
printf 'cd /data/shared && mv p3 p3.x && mv empty p3\n' > /work/swap3.sh
echo() { builtin echo "$@"; if [[ "\${1-}" == "==> 앱/런타임 제거:"* ]]; then runuser -u vmportal -- /bin/bash /work/swap3.sh && builtin echo "   (서비스 계정이 이름을 맞바꿈)"; fi; }
export -f echo
step s16 ${UNINST('pkg1', '--prefix /data/shared/p3 --allow-shared-parent')}
unset -f echo
`);
  assert.equal(o.rc('s11'), 1, o.all('s11'));
  assert.match(o('s11', 'err'), /✖ 설치 폴더의 위 길\(\/data\/shared 쪽\)을 root 말고 다른 계정도 바꿀 수 있어 설치를 멈춥니다 — \/data\/shared 를 그룹·기타가 쓸 수 있습니다.*아무것도 바꾸지 않았습니다\./);
  assert.match(o('s11', 'err'), /--allow-shared-parent 를 더해 다시 실행하세요/);
  o.unchanged('s10', 's11', '설치 — 기본은 멈춤');
  assert.equal(o.rc('s12'), 0, o.all('s12'));
  assert.match(o('s12', 'out'), /⚠ 설치 폴더의 위 길\(\/data\/shared 쪽\)을 root 말고 다른 계정도 바꿀 수 있습니다 — .*--allow-shared-parent 로 알리고 계속합니다/);
  assert.match(o('s12', 'out'), /✅ 설치 완료/);
  assert.equal(o.rc('s13'), 1, o.all('s13'));
  assert.match(o('s13', 'err'), /✖ 설치 폴더의 위 길\(\/data\/shared 쪽\)을 root 말고 다른 계정도 바꿀 수 있어 제거를 멈춥니다 — .*아무것도 바꾸지 않았습니다\./);
  o.unchanged('s12', 's13', '제거 — 기본은 멈춤');
  // s14: 자리를 고정한 뒤의 맞바꿈 — 고정한 그 폴더(진짜 설치본) 안만 지우고 남의 폴더는 그대로 · 빈 폴더를 못 지웠다고 알린다
  assert.match(o('s14', 'out'), /서비스 계정이 이름을 맞바꿈/, '맞바꿈이 실제로 일어났다');
  assert.match(o('s14', 'sums'), /\/data\/shared\/portal\/app\/server\/src\/index\.js/, '남의 폴더(지금 이름 portal) 그대로');
  assert.ok(has(o, 's14', /^d\S+ vmportal:vmportal \/data\/shared\/portal\.x -> $/), '진짜 설치 폴더는 비운 채 남음');
  assert.ok(!has(o, 's14', /\/data\/shared\/portal\.x\//), '진짜 설치 폴더 안은 지웠다');
  assert.match(o('s14', 'err'), /빈 폴더를 지우지 못했습니다/);
  assert.match(o('s14', 'out'), /✅ 제거 완료\(설치 폴더는 지우지 않았습니다 — 위 안내\)/);
  // s15: 고정 전 맞바꿈 — 들어간 자리가 설치본이 아니면 지우지 않는다(남의 폴더 · 진짜 설치본 모두 그대로)
  assert.equal(o.rc('s15i'), 0, o.all('s15i'));
  assert.match(o('s15', 'out'), /서비스 계정이 이름을 맞바꿈/);
  assert.match(o('s15', 'err'), /들어간 설치 폴더\(\/data\/shared\/p2\)가 포탈 설치본이 아닙니다\(그사이 바뀌었을 수 있다\) — 지우지 않았습니다/);
  assert.match(o('s15', 'sums'), /\/data\/shared\/p2\/data\/db/, '남의 폴더 그대로');
  assert.match(o('s15', 'sums'), /\/data\/shared\/p2\.x\/app\/server\/src\/index\.js/, '옮겨진 진짜 설치본도 그대로(경로로 따라가 지우지 않는다)');
  // s16: 고정 뒤 맞바꿈 · 빈 폴더 — 그 이름이 고정한 폴더가 아니면 rmdir 하지 않는다
  assert.equal(o.rc('s16i'), 0, o.all('s16i'));
  assert.match(o('s16', 'out'), /서비스 계정이 이름을 맞바꿈/);
  assert.ok(has(o, 's16', /^drwxr-xr-x root:root \/data\/shared\/p3 -> $/), '남의 빈 폴더는 지우지 않는다(장치:inode 대조)');
  assert.ok(has(o, 's16', /^d\S+ vmportal:vmportal \/data\/shared\/p3\.x -> $/) && !has(o, 's16', /\/data\/shared\/p3\.x\//), '고정한 진짜 설치 폴더 안만 비웠다');
});

test('D2 통째 실행 ③ 제거 L4 · L5 — 틀린 --prefix 면 아무것도 바꾸지 않고 1 · 링크 --prefix 면 1 · --force 면 설치 폴더 없이 나머지만', { skip: !CAN_NS && 'root · unshare -m · chroot · setpriv · flock 필요' }, () => {
  const o = nsRun(`
mkpkg /work/pkg1 1.0.0
step s21 ${INST('pkg1')}
step s22 ${UNINST('pkg1', '--purge --prefix /opt/vmware-portl')}
ln -s /opt/vmware-portal /opt/plink
snap s22b
step s23 ${UNINST('pkg1', '--purge --prefix /opt/plink')}
step s24 ${UNINST('pkg1', '--purge --force --prefix /opt/vmware-portl')}
# L6 — 이미 있는 계정으로 설치(표지 없음 — 공용 계정 · 예전 판이 만든 계정 흉내) → purge 는 그 계정을 지우지 않는다
/shim/useradd --system --no-create-home --shell /sbin/nologin ops
step s25 ${INST('pkg1', '--user ops')}
step s26 ${UNINST('pkg1', '--purge --user ops')}
`);
  assert.equal(o.rc('s21'), 0, o.all('s21'));
  assert.equal(o.rc('s22'), 1, o.all('s22'));
  assert.match(o('s22', 'err'), /✖ \/opt\/vmware-portl 에 포탈 설치본.*아무것도 바꾸지 않고 멈춥니다/);
  assert.match(o('s22', 'err'), /--prefix 로 다른 곳에 설치했으면 같은 값을 주세요/);
  assert.match(o('s22', 'err'), /--force 를 더하세요/);
  o.unchanged('s21', 's22', '틀린 --prefix');
  assert.equal(o.rc('s23'), 1, o.all('s23'));
  assert.match(o('s23', 'err'), /✖ --prefix '\/opt\/plink' 는 심볼릭 링크입니다\(→ \/opt\/vmware-portal\)/);
  o.unchanged('s22b', 's23', '링크 --prefix');
  assert.equal(o.rc('s24'), 0, o.all('s24'));
  assert.match(o('s24', 'out'), /⚠ --force: \/opt\/vmware-portl 에 포탈 설치본이 없어 설치 폴더는 지우지 않고 나머지만 정리합니다/);
  assert.ok(has(o, 's24', /\/opt\/vmware-portal\/app\/server\/src\/index\.js/), '설치본은 그대로(--prefix 가 가리키는 곳이 아니다)');
  assert.ok(!has(o, 's24', /\/etc\/systemd\/system\/vmware-portal/) && !has(o, 's24', /\/etc\/vmware-portal/), '단위 · 설정은 지운다');
  assert.match(o('s24', 'out'), /✅ 제거 완료\(설치 폴더는 지우지 않았습니다 — 위 안내\)/);
  // s25 · s26 — 이미 있는 계정(표지 없음)은 install.sh 가 표지를 달지 않고 · purge 가 지우지 않는다(L6)
  assert.equal(o.rc('s25'), 0, o.all('s25'));
  assert.doesNotMatch(o('s25', 'calls'), /^useradd [^\n]* ops$/m, '이미 있는 계정은 만들지 않는다');
  assert.match(pw(o, 's25', 'ops'), /^ops:x:\d+:\d+::/, '표지를 달지 않는다(설명 칸 그대로)');
  assert.equal(o.rc('s26'), 0, o.all('s26'));
  assert.ok(pw(o, 's26', 'ops'), 'L6 — 이 설치가 만들지 않은 계정은 남는다');
  assert.doesNotMatch(o('s26', 'calls'), /^userdel ops$/m, 'userdel 을 부르지 않는다');
  assert.match(o('s26', 'out'), /⚠ 계정 ops 은 이 설치가 만든 계정인지 알 수 없어\(.*\) 지우지 않았습니다 — 필요하면 확인한 뒤 직접 userdel ops$/m);
  assert.equal(pw(o, 's26', 'vmportal-sec'), null, '보안 서비스 계정(이 설치가 만든 것)은 지운다');
  assert.match(rd('packaging/offline/OFFLINE-INSTALL.md'), /\*\*`--purge` 는 이 설치가 만든 계정만 지운다\*\*/, 'L6 문서 한 줄');
  const doc = rd('packaging/offline/OFFLINE-INSTALL.md');
  assert.match(doc, /\*\*`--prefix` 를 바꿔 설치했으면 같은 값을 준다\.\*\*/, 'L4 문서 한 줄');
  assert.match(doc, /sudo \.\/uninstall\.sh --prefix \/data\/vmware-portal/);
});

test('D2 통째 실행 ④ 단위 링크(L7) · 손상 꾸러미(L8) · 잠금(L1) · 가려지는 자리(실기 3) · 없는 위 폴더(D1 ③) · 처음 막힌 곳(L10)', { skip: !CAN_NS && 'root · unshare -m · chroot · setpriv · flock 필요' }, () => {
  const o = nsRun(`
mkpkg /work/pkg1 1.0.0
: > /work/masked; ln -s /work/masked /etc/systemd/system/vmware-portal-sec.service
step s31 ${INST('pkg1')}
rm /etc/systemd/system/vmware-portal-sec.service /etc/systemd/system/vmware-portal.service; ln -s /dev/null /etc/systemd/system/vmware-portal.service
snap s32
step s33 ${INST('pkg1')}
rm /etc/systemd/system/vmware-portal.service
mkpkg /work/nounit 1.0.1; rm /work/nounit/vmware-portal.service
mkpkg /work/nolib 1.0.1; rm /work/nolib/release-verify-lib.sh
snap s34
step s35 ${INST('nounit')}
step s36 ${INST('nolib')}
( umask 077; mkdir -p /run/vmware-portal-install; exec 9>>/run/vmware-portal-install/install.lock; flock -n 9 || exit 1; : > /work/held; for i in $(seq 1 300); do [[ -e /work/release ]] && break; sleep 0.1; done ) &
HOLD=$!
for i in $(seq 1 100); do [[ -e /work/held ]] && break; sleep 0.1; done
snap s37
step s38 ${INST('pkg1')}
step s39 ${UNINST('pkg1')}
: > /work/release; wait $HOLD 2>/dev/null
snap s40
step s41 ${INST('pkg1', '--prefix /home/ops/portal')}
step s42 ${INST('pkg1', '--prefix /data/new/deep/portal')}
mkdir -p /srv/priv; chmod 0750 /srv/priv
step s43 ${INST('pkg1', '--prefix /srv/priv/portal')}
`);
  // s31 보안 단위 자리가 링크(mask 흉내) — 쓰지 않고 · 지우지 않고 · 포탈은 설치
  assert.equal(o.rc('s31'), 0, o.all('s31'));
  assert.ok(has(o, 's31', /^l\S+ root:root \/etc\/systemd\/system\/vmware-portal-sec\.service -> \/work\/masked$/), '링크 그대로');
  assert.match(o('s31', 'out'), /보안 서비스 단위 자리\(\/etc\/systemd\/system\/vmware-portal-sec\.service\)가 링크입니다\(→ \/work\/masked\)/);
  assert.match(o('s31', 'out'), /systemctl unmask vmware-portal-sec/);
  assert.doesNotMatch(o('s31', 'vmware-portal.service'), NO_SEC, '포탈 단위에서 네 줄을 뺀다');
  assert.doesNotMatch(o('s31', 'calls'), /systemctl (enable|disable)[^\n]*vmware-portal-sec/);
  // s33 포탈 단위 자리가 링크 — 아무것도 바꾸기 전에 멈춘다
  assert.equal(o.rc('s33'), 1, o.all('s33'));
  assert.match(o('s33', 'err'), /✖ 포탈 서비스 단위 자리\(\/etc\/systemd\/system\/vmware-portal\.service\)가 링크입니다\(→ \/dev\/null\).*아무것도 바꾸지 않았습니다/);
  o.unchanged('s32', 's33', '포탈 단위 mask');
  // s35 · s36 손상 꾸러미 — 아무것도 바꾸기 전에 멈춘다(예전: 앱을 바꾼 뒤 단위를 0바이트로)
  assert.equal(o.rc('s35'), 1, o.all('s35'));
  assert.match(o('s35', 'err'), /vmware-portal\.service 가 없습니다\(손상된 꾸러미\)\. 아무것도 바꾸지 않고 멈춥니다/);
  o.unchanged('s34', 's35', '단위 원본 없음');
  assert.equal(o.rc('s36'), 1, o.all('s36'));
  assert.match(o('s36', 'err'), /release-verify-lib\.sh 가 없습니다\(손상된 꾸러미\)/);
  o.unchanged('s34', 's36', '공용 판정 함수 없음');
  // s38 · s39 다른 실행이 잠금을 쥐고 있으면 설치 · 제거 모두 멈춘다
  assert.equal(o.rc('s38'), 1, o.all('s38'));
  assert.match(o('s38', 'err'), /다른 install\.sh 또는 uninstall\.sh 가 지금 돌고 있습니다/);
  o.unchanged('s37', 's38', '잠금 — 설치');
  assert.equal(o.rc('s39'), 1, o.all('s39'));
  assert.match(o('s39', 'err'), /다른 install\.sh 또는 uninstall\.sh 가 지금 돌고 있습니다/);
  o.unchanged('s37', 's39', '잠금 — 제거');
  // s41 단위가 보지 못하는 자리
  assert.equal(o.rc('s41'), 1);
  assert.match(o('s41', 'err'), /서비스 단위가 보지 못하는 자리입니다/);
  o.unchanged('s40', 's41', '/home 아래');
  // s42 없는 위 폴더 — root 0755 조상 아래면 만든다(root 0755)
  assert.equal(o.rc('s42'), 0, o.all('s42'));
  assert.doesNotMatch(o.all('s42'), /위 길/);
  assert.ok(has(o, 's42', /^drwxr-xr-x root:root \/data\/new\/deep -> $/));
  // s43 위 폴더가 닫힘(/srv/priv 0750) — 처음 막힌 곳을 가리킨다(L10)
  assert.equal(o.rc('s43'), 0, o.all('s43'));
  assert.match(o('s43', 'out'), /처음 막힌 곳: \/srv\/priv 폴더\(root:root 750\) — 그 계정\(기타 사용자\)이 지나가지 못합니다\. 통과만 여세요: chmod o\+x \/srv\/priv$/m);
  assert.doesNotMatch(o('s43', 'out'), /chmod o\+x \/srv\/priv\/portal \/srv\/priv\/portal\/app/, '설치 폴더 안 세 곳을 가리키던 옛 안내가 아니다');
});

test('L11 · CI — root 단계 목록에 이 파일이 있다(건너뜀 0 요구)', () => {
  const ci = rd('.github/workflows/ci.yml');
  const a = ci.indexOf('- name: 설치 스크립트 시험 — root 로');
  const step = ci.slice(a, ci.indexOf('\n      - ', a + 1));
  assert.match(step, /test\/ossecDbg10I\.test\.js/);
  assert.match(step, /if \[ "\$skipped" != 0 \]; then/);
});

/* ── 반증 11회차 I(L1 ~ L7) ──────────────────────────────────────────────────────────────────────────── */
test('반증 11회차 L1 — 첫 설치의 가장 가까운 조상이 root 링크면 링크를 푼 대상을 본다(root 0755 · ACL 없음이면 0) · 매달린 링크 · 대상의 그룹 쓰기 · 대상의 ACL 은 그대로 1', { skip: !baseRootOnly && 'root 이고 임시 폴더의 위 길이 root 전용이어야 한다' }, () => {
  const d = tmp('lnkanc');
  const real = path.join(d, 'real');
  fs.mkdirSync(real); fs.chmodSync(real, 0o755);
  fs.symlinkSync('real', path.join(d, 'lnk'));
  assert.match(judge(path.join(d, 'real', 'new', 'portal')), /^rc=0/);
  assert.match(judge(path.join(d, 'lnk', 'new', 'portal')), /^rc=0/, "조상이 root 링크(→ root 0755) — 예전: 'ACL 이 있어(… 첫 칸 lrwxrwxrwx)' 로 1");
  assert.match(judge(path.join(d, 'lnk', 'new', 'deeper', 'portal')), /^rc=0/);
  assert.match(judge(path.join(d, 'lnk', 'portal')), /^rc=0/, '바로 위 폴더가 있는 링크 — 예전 그대로');
  fs.symlinkSync('gone', path.join(d, 'dangle'));
  assert.match(judge(path.join(d, 'dangle', 'new', 'portal')), /^rc=1 why=./, '매달린 링크 — 판정 못 함(닫히는 쪽)');
  fs.chmodSync(real, 0o775);
  assert.match(judge(path.join(d, 'lnk', 'new', 'portal')), /^rc=1 why=.*(를 그룹·기타가 쓸 수 있습니다|를 다른 계정도 쓸 수 있습니다)/, '링크를 지나도 대상의 그룹 쓰기는 1');
  fs.chmodSync(real, 0o755);
  if (spawnSync('python3', ['--version']).status === 0 && setAcl(real, 'u::rwx', 'g::r-x', 'g:34:rwx', 'm::rwx', 'o::r-x').status === 0) {
    assert.match(judge(path.join(d, 'lnk', 'new', 'portal')), /^rc=1 why=.*ACL 이 있어.*첫 칸 'drwxr-xr-x\+'/, '링크를 푼 대상의 ACL(첫 칸은 대상의 것 — 링크의 lrwxrwxrwx 가 아니다)');
  }
  assert.match(strip(LIBTXT), /acl="\$\(LC_ALL=C ls -ldL -- "\$a" 2>\/dev\/null\)" \|\| acl="\?"/);
});

test('반증 11회차 L2 — 포탈 계정 판정(vp_portal_account_ok): 계정이 있으면 같은 이름의 그룹 필요 · 계정이 없으면 같은 이름의 그룹도 없어야 함 · 아무것도 바꾸기 전 · 새 계정은 --user-group', () => {
  const fn = shellFn(INSTALL, 'vp_portal_account_ok');
  assert.ok(fn);
  const run = (pwl, grl, user) => spawnSync('bash', ['-c', [
    'set -euo pipefail',
    `getent() { local l; case "$1" in passwd) for l in ${pwl.map((x) => `'${x}'`).join(' ')}; do [[ "\${l%%:*}" == "$2" ]] && { echo "$l"; return 0; }; done; return 2 ;;
      group) for l in ${grl.map((x) => `'${x}'`).join(' ')}; do IFS=: read -r n _ g _ <<<"$l"; [[ "$n" == "$2" || "$g" == "$2" ]] && { echo "$l"; return 0; }; done; return 2 ;; esac; }`,
    fn, `if vp_portal_account_ok "$1"; then echo rc=0; else echo "rc=1 why=$VP_ACCT_WHY fix=$VP_ACCT_FIX"; fi`,
  ].join('\n'), '_', user], { encoding: 'utf8' });
  assert.match(run(['vmportal:x:995:995::/:/sbin/nologin'], ['vmportal:x:995:'], 'vmportal').stdout, /^rc=0$/m, '계정 · 같은 이름의 그룹');
  assert.match(run([], [], 'vmportal').stdout, /^rc=0$/m, '둘 다 없음 — useradd --user-group 이 함께 만든다');
  const a = run(['ops:x:950:100:Ops:/home/ops:/sbin/nologin'], ['users:x:100:'], 'ops').stdout;
  assert.match(a, /^rc=1 why=계정 ops 은 있는데 같은 이름의 그룹이 없습니다\(그 계정의 기본 그룹: users\(gid 100\)\) fix=같은 이름의 그룹을 만든 뒤\(groupadd ops/m, a);
  const b = run([], ['vmx:x:951:alice'], 'vmx').stdout;
  assert.match(b, /^rc=1 why=계정 vmx 은 없는데 같은 이름의 그룹만 있습니다\(vmx:x:951:alice\) fix=install\.sh 는 그 그룹을 쓰거나 지우지 않습니다.*groupdel vmx/m, b);
  // 실제 계정 — root(같은 이름의 그룹 root)는 받는다(--user root 는 지원하는 설치)
  assert.match(spawnSync('bash', ['-c', `${fn}\nvp_portal_account_ok root && echo rc=0`], { encoding: 'utf8' }).stdout, /rc=0/);
  // 순서 — 잠금(반증 12회차 I: lib 를 읽자마자 — 이 확인도 잠금 아래) · 포탈 단위 링크 확인 뒤 · 서명 확인 · 계정 만들기 · 교체 전
  const s = strip(INSTALL);
  const at = (needle) => { const i = s.indexOf(needle); assert.ok(i > 0, needle); return i; };
  const unitLink = at('if [[ -L "/etc/systemd/system/${SERVICE_NAME}.service" ]]; then');
  const gate = at('if ! vp_portal_account_ok "$SERVICE_USER"; then');
  const lock = at('vp_install_lock "$VP_SELF" "${VP_ARGV[@]}" || exit 1');
  const sig = at('if ! verify_release_package "$PREFIX"');
  const mk = at('useradd --system --no-create-home --shell /sbin/nologin --user-group --comment "VMware Portal service" "$SERVICE_USER"');
  const swap = at('( umask 022; mkdir -p -- "$PREFIX" )');
  assert.ok(lock < unitLink && unitLink < gate && gate < sig && sig < mk && mk < swap, `순서 ${lock} < ${unitLink} < ${gate} < ${sig} < ${mk} < ${swap}`);
  assert.match(s, /if ! vp_portal_account_ok "\$SERVICE_USER"; then\n[^\n]*아무것도 바꾸지 않았습니다\." >&2\n[^\n]*\n {2}exit 1\nfi/);
  assert.match(s, /if ! getent passwd "\$SERVICE_USER" >\/dev\/null 2>&1; then\n[^\n]*\n {2}useradd /, '계정 만들기 판단도 같은 getent');
});

test('반증 11회차 L2 — vp_chown_retry 가 확인하지 못한 것(계정 · 그룹 · 폴더)을 사유에 싣는다', () => {
  const fns = ['vp_chown_install_tree', 'vp_chown_retry'].map((n) => shellFn(INSTALL, n)).join('\n');
  const d = tmp('chg');
  const run = (owner) => spawnSync('bash', ['-c', `${fns}\nsleep() { :; }\nvp_chown_install_tree() { return 1; }\ncd "$1" && vp_chown_retry . "$2" "" /opt/vp; echo "rc=$?"`, '_', d, owner], { encoding: 'utf8' });
  const g = run('root:no-such-grp-11');
  assert.match(g.stdout, /rc=1/); assert.match(g.stderr, /남은 것을 확인할 수도 없습니다\(그룹 no-such-grp-11 이 없습니다\)/);
  const u = run('no-such-usr-11:root');
  assert.match(u.stderr, /\(계정 no-such-usr-11 이 없습니다\)/);
});

test('반증 11회차 L3 — --purge 의 uid 0 보호가 표지 판정보다 먼저(userdel 을 부르지도 권하지도 않는다) · uid 0 을 쓰는 다른 이름도 · 표지 있는 계정은 예전처럼 지운다', () => {
  const fns = ['vp_purge_keep_uid0', 'vp_purge_user', 'vp_account_made_here', 'vp_purge_own_group', 'vp_purge_marked_user'].map((n) => { const f = shellFn(UNINSTALL, n); assert.ok(f, n); return f; }).join('\n');
  const marks = UNINSTALL.split('\n').filter((l) => /^VP_(PORTAL|SEC)_MARK=/.test(l)).join('\n');
  const run = (body, shim = '') => spawnSync('bash', ['-c', `set -euo pipefail\nuserdel() { echo "CALL userdel $*"; }\ngroupdel() { echo "CALL groupdel $*"; }\n${fns}\n${marks}\n${shim}\n${body}`], { encoding: 'utf8' });
  const r = run('vp_purge_marked_user root "$VP_PORTAL_MARK"');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^⚠ 계정 'root' 은 uid 0 이라 지우지 않습니다\(서비스를 root 로 돌린 설치 — 시스템 관리자 계정\)\.$/m);
  assert.doesNotMatch(r.stdout, /userdel|이 설치가 만든 계정인지 알 수 없어/, "예전: '직접 userdel root' 를 권했다");
  // uid 0 을 쓰는 다른 이름 — 표지 · 로그인 셸까지 맞아도 지우지 않는다
  const alias = `id() { if [[ "$1" == -u && "\${2-}" == toor ]]; then echo 0; return 0; fi; command id "$@"; }
getent() { if [[ "$1" == passwd && "\${2-}" == toor ]]; then echo 'toor:x:0:0:VMware Portal service:/root:/sbin/nologin'; return 0; fi; command getent "$@"; }`;
  const t = run('vp_purge_marked_user toor "$VP_PORTAL_MARK"', alias);
  assert.match(t.stdout, /⚠ 계정 'toor' 은 uid 0 이라 지우지 않습니다/); assert.doesNotMatch(t.stdout, /CALL userdel/);
  // 표지 있는 보통 계정은 그대로 지운다(순서를 바꿔 정상 길이 막히지 않는다)
  const ok = `id() { if [[ "$1" == -u && "\${2-}" == vp11 ]]; then [[ -e "$T" ]] && return 1; echo 995; return 0; fi; command id "$@"; }
getent() { if [[ "$1" == passwd && "\${2-}" == vp11 ]]; then [[ -e "$T" ]] && return 2; echo 'vp11:x:995:995:VMware Portal service:/:/sbin/nologin'; return 0; fi; if [[ "$1" == group && "\${2-}" == vp11 ]]; then return 2; fi; command getent "$@"; }
userdel() { echo "CALL userdel $*"; : > "$T"; }`;
  const T = path.join(tmp('purge'), 'gone');
  const m = spawnSync('bash', ['-c', `set -euo pipefail\nT=${JSON.stringify(T)}\ngroupdel() { echo "CALL groupdel $*"; }\n${fns}\n${marks}\n${ok}\nvp_purge_marked_user vp11 "$VP_PORTAL_MARK"`], { encoding: 'utf8' });
  assert.match(m.stdout, /^CALL userdel vp11$/m, m.stdout + m.stderr);
  assert.doesNotMatch(m.stdout, /uid 0/);
  // 판정 · 문구는 함수 하나 — vp_purge_marked_user 의 첫 줄 · vp_purge_user(방어)
  const u = strip(UNINSTALL);
  assert.equal((u.match(/uid 0 이라 지우지 않습니다/g) || []).length, 1, '문구는 vp_purge_keep_uid0 한 곳');
  assert.match(shellFn(UNINSTALL, 'vp_purge_marked_user'), /local u="\$1" mark="\$2" rc=0 gid\n {2}if vp_purge_keep_uid0 "\$u"; then return 0; fi\n {2}vp_account_made_here /, '표지 판정 앞');
  assert.match(shellFn(UNINSTALL, 'vp_purge_user'), /if vp_purge_keep_uid0 "\$u"; then return 0; fi\n {2}userdel /);
});

test('반증 11회차 L4 — 꾸러미 확인 목록(VP_PKG_FILES)은 build-package.sh 가 넣는 설치 파일 전부 · install.sh 가 쓰는 꾸러미 파일을 모두 덮고 · 아무것도 바꾸기 전에 본다', () => {
  const m = /^VP_PKG_FILES=\(([^)]*)\)$/m.exec(INSTALL);
  assert.ok(m, 'VP_PKG_FILES');
  const list = m[1].trim().split(/\s+/).sort();
  const build = rd('packaging/offline/build-package.sh');
  const a = build.indexOf('# 4) Installer assets'); const b = build.indexOf('# 5) Pack', a);
  assert.ok(a > 0 && b > a);
  const names = new Set();
  for (const line of build.slice(a, b).split('\n')) {
    const c = /^cp (.+) "\$STAGE\/(README\.md)?"/.exec(line.trim());
    if (!c || c[2]) continue;
    for (const src of c[1].match(/"\$SCRIPT_DIR\/[^"]+"/g) || []) names.add(src.slice('"$SCRIPT_DIR/'.length, -1));
  }
  const assets = [...names].filter((n) => n !== 'install.sh' && n !== 'uninstall.sh' && n !== 'OFFLINE-INSTALL.md').sort();
  assert.ok(assets.includes('vmware-portal-sec.service') && assets.length >= 6, assets.join(','));
  assert.deepEqual(list, assets, 'build-package.sh 가 늘 넣는 설치 파일 = install.sh 가 맨 앞에서 보는 목록');
  // install.sh 가 쓰는 "$SCRIPT_DIR/<이름>" 은 모두 목록 안(런타임 · 앱 · VERSION 은 앞의 구조 확인 · 없어도 되는 값)
  const used = new Set([...strip(INSTALL).matchAll(/"\$SCRIPT_DIR\/([A-Za-z0-9@._-]+)/g)].map((x) => x[1]).filter((n) => !['runtime', 'app', 'VERSION'].includes(n)));
  for (const n of used) assert.ok(list.includes(n), `install.sh 가 쓰는 꾸러미 파일 ${n} 이 맨 앞 확인 목록에 있다`);
  const s = strip(INSTALL);
  assert.ok(s.indexOf('for VP_E in "${VP_PKG_FILES[@]}"; do') < s.indexOf('source "$SCRIPT_DIR/release-verify-lib.sh"'), 'lib 를 읽기 전 · 아무것도 바꾸기 전');
  // 6) 의 방어 갈래 — 그 뒤 사라졌으면 사유 없이 빼지 않는다
  const sec = runSection({ withSecUnit: false });
  assert.match(sec.r.stdout, /⚠ 꾸러미에 보안 서비스 단위 원본\(.*vmware-portal-sec\.service\)이 없어 보안 서비스 단위를 깔지 않습니다/);
  assert.doesNotMatch(sec.portal, NO_SEC);
});

const DAEMON_OK = IS_ROOT && spawnSync('getent', ['passwd', 'daemon']).status === 0 && spawnSync('getent', ['group', 'daemon']).status === 0;
test('반증 11회차 L5 m3 · m4 — vp_chown_retry(설치 폴더 \'.\')는 다시 할 때도 · 남은 것을 볼 때도 작업 폴더(.vp-install.*)를 넘기지 · 세지 않는다', { skip: !DAEMON_OK && 'root · daemon 계정 · 그룹 필요' }, () => {
  const fns = ['vp_chown_install_tree', 'vp_chown_retry'].map((n) => shellFn(INSTALL, n)).join('\n');
  const mk = () => {
    const d = tmp('chr');
    fs.mkdirSync(path.join(d, 'app/server'), { recursive: true }); fs.writeFileSync(path.join(d, 'app/server/f'), 'x');
    fs.mkdirSync(path.join(d, '.vp-install.left'), { mode: 0o700 }); fs.chmodSync(path.join(d, '.vp-install.left'), 0o700); fs.writeFileSync(path.join(d, '.vp-install.left/g'), 'y');
    return d;
  };
  const run = (d, shim = '') => spawnSync('bash', ['-c', `${fns}\nsleep() { :; }\n${shim}\ncd "$1" && vp_chown_retry . daemon:daemon "" /opt/vp; echo "rc=$?"`, '_', d], { encoding: 'utf8' });
  const uidOf = (p) => fs.lstatSync(p).uid;
  // m4: 다시 하기가 되는 경우 — 넘기되 작업 폴더는 root 0700 그대로
  const a = mk();
  const ra = run(a);
  assert.match(ra.stdout, /rc=0/, ra.stderr);
  assert.notEqual(uidOf(path.join(a, 'app/server/f')), 0, '설치 폴더 안은 daemon 소유');
  assert.notEqual(uidOf(a), 0);
  assert.equal(uidOf(path.join(a, '.vp-install.left')), 0, '작업 폴더는 root 그대로(예전 변이 m4: chown -R . 이 넘겼다)');
  assert.equal(uidOf(path.join(a, '.vp-install.left/g')), 0);
  assert.equal((fs.statSync(path.join(a, '.vp-install.left')).mode & 0o777).toString(8), '700');
  // m3: 다시 하기도 오류(지워진 파일 흉내)인데 나머지는 이미 daemon 소유 — 작업 폴더의 root 소유를 '남은 것' 으로 세지 않고 계속(0)
  const b = mk();
  spawnSync('chown', ['-h', 'daemon:daemon', b, path.join(b, 'app'), path.join(b, 'app/server'), path.join(b, 'app/server/f')]);
  const rb = run(b, 'vp_chown_install_tree() { return 1; }');
  assert.match(rb.stdout, /rc=0/, rb.stdout + rb.stderr);
  assert.match(rb.stdout, /남은 파일은 모두 daemon:daemon 소유입니다 — 설치를 계속합니다/);
  // 대조 — 작업 폴더 밖에 root 소유가 남으면 멈춘다(1)
  const c = mk();
  const rc = run(c, 'vp_chown_install_tree() { return 1; }');
  assert.match(rc.stdout, /rc=1/); assert.match(rc.stderr, /소유자를 daemon:daemon 로 바꾸지 못한 것이 남았습니다\(예: \.(\/[^)]*)?\)/);
  assert.doesNotMatch(rc.stderr, /\.vp-install\.left/, '남은 것의 예로 작업 폴더를 들지 않는다');
});

test('반증 11회차 L5 m23 · m24 — 보안 단위 렌더 실패(1)는 사유를 알리고 깔지 않는다 · 처음 막힌 곳이 / 이면 / 를 가리킨다', () => {
  const f = runSection({ extra: 'mktemp() { if [[ "$*" == *vmware-portal-sec* ]]; then return 1; fi; command mktemp "$@"; }' });
  assert.equal(f.r.status, 0, f.r.stderr);
  assert.match(f.r.stdout, /⚠ 보안 서비스 단위\(.*vmware-portal-sec\.service\)를 쓰지 못했습니다\(공간 · 권한\) — 이번에는 깔지 않은 것으로 칩니다/);
  assert.equal(fs.existsSync(f.secUnit), false);
  assert.doesNotMatch(f.portal, NO_SEC, '포탈 단위에서 네 줄을 뺀다');
  const root = runSection({ runuserFn: 'runuser() { echo "runuser $*" >> "$CALLS"; local p="${@: -1}"; if [[ "$p" == / ]]; then return 1; fi; [[ "$p" == /opt/vmware-portal/runtime/node/bin/node ]] && return 1; return 0; }' });
  assert.match(root.r.stdout, /처음 막힌 곳: \/ 폴더\(/, root.r.stdout);
});

test('반증 11회차 L7 · 12회차 L-6 — 단위 임시 파일 정리(vp_unit_tmp_sweep): 우리 임시 파일의 정확한 꼴(.<단위>.vp-tmp.<영숫자 6>)인 일반 파일만 지우고 알린다 · 지난 판의 꼴은 알리기만 · 관리자 숨김 사본은 그대로 · install(렌더 직전) · uninstall(같은 세 단위)이 같은 함수', () => {
  const d = tmp('sweep');
  const u = path.join(d, 'vmware-portal.service');
  fs.writeFileSync(u, 'unit');
  // 12회차 L-6: 예전 글롭(.<단위>.?????? — 아무 6자)은 관리자의 .backup · .rpmnew 를 지웠다(재현) — 이제 그런 이름은 지우지도 알리지도 않는다
  for (const n of ['.vmware-portal.service.vp-tmp.AbC123', '.vmware-portal.service.vp-tmp.ab-123', '.vmware-portal.service.vp-tmp.AbC1234', '.vmware-portal-sec.service.vp-tmp.AbC123',
    '.vmware-portal.service.AbC123', '.vmware-portal.service.backup', '.vmware-portal.service.rpmnew', '.vmware-portal.service.toolong9', 'vmware-portal.service.bak', '.vmware-portal.service.Zz']) fs.writeFileSync(path.join(d, n), '');
  fs.symlinkSync(path.join(d, 'vmware-portal.service.bak'), path.join(d, '.vmware-portal.service.vp-tmp.LnK123'));
  fs.symlinkSync(path.join(d, 'vmware-portal.service.bak'), path.join(d, '.vmware-portal.service.LnK123'));
  const r = spawnSync('bash', ['-c', `source ${JSON.stringify(LIB)}\nvp_unit_tmp_sweep "$1"`, '_', u], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, `==> 지난 실행이 남긴 단위 임시 파일을 지웠습니다: ${path.join(d, '.vmware-portal.service.vp-tmp.AbC123')}\n`
    + `⚠ 지난 판이 단위를 쓰다 남겼을 수 있는 임시 파일이 있습니다: ${path.join(d, '.vmware-portal.service.AbC123')} — 이름만으로는 관리자 사본과 가를 수 없어 지우지 않았습니다(systemd 는 숨김 파일을 단위로 읽지 않습니다). 필요 없으면 확인한 뒤 직접 지우세요.\n`);
  assert.deepEqual(fs.readdirSync(d).sort(), ['.vmware-portal.service.vp-tmp.ab-123', '.vmware-portal.service.vp-tmp.AbC1234', '.vmware-portal-sec.service.vp-tmp.AbC123', '.vmware-portal.service.AbC123',
    '.vmware-portal.service.backup', '.vmware-portal.service.rpmnew', '.vmware-portal.service.toolong9', 'vmware-portal.service.bak', '.vmware-portal.service.Zz',
    '.vmware-portal.service.vp-tmp.LnK123', '.vmware-portal.service.LnK123', 'vmware-portal.service'].sort());
  // install: vp_unit_render 가 mktemp 전에 · 이름 틀은 lib 의 vp_unit_tmp_name 하나(만드는 쪽 · 치우는 쪽이 같은 꼴)
  assert.match(shellFn(INSTALL, 'vp_unit_render'), /vp_unit_tmp_sweep "\$dst"\n {2}t="\$\(mktemp -- "\$\(vp_unit_tmp_name "\$dst"\)" 2>\/dev\/null\)" \|\| return 1/);
  assert.equal(spawnSync('bash', ['-c', `source ${JSON.stringify(LIB)}\nvp_unit_tmp_name /etc/systemd/system/vmware-portal-rma@.service`], { encoding: 'utf8' }).stdout,
    '/etc/systemd/system/.vmware-portal-rma@.service.vp-tmp.XXXXXX');
  const rendered = [...strip(INSTALL).matchAll(/vp_unit_render "\$SCRIPT_DIR\/[^"]+" "([^"]+)"/g)].map((x) => x[1].replace('$VP_SEC_UNIT_FILE', '/etc/systemd/system/vmware-portal-sec.service').replace('${SERVICE_NAME}', 'vmware-portal')).sort();
  const um = /for VP_E in ([^;]+); do vp_unit_tmp_sweep "\/etc\/systemd\/system\/\$VP_E"; done/.exec(UNINSTALL);
  assert.ok(um, 'uninstall.sh 의 정리 줄');
  const swept = um[1].trim().split(/\s+/).map((x) => `/etc/systemd/system/${x.replace(/"/g, '').replace('${SERVICE_NAME}', 'vmware-portal')}`).sort();
  assert.deepEqual(swept, rendered, 'install.sh 가 렌더하는 단위 = uninstall.sh 가 임시 파일을 치우는 단위');
  assert.ok(UNINSTALL.indexOf('vp_unit_tmp_sweep') > UNINSTALL.indexOf('source "$SCRIPT_DIR/release-verify-lib.sh"'));
});

test('반증 11회차 L7 — semanage 규칙은 vp_sel_spec(\'.\' → \'\\.\') · 설치 · 안내 · 제거가 같은 글자 · 예전 판의 \'.\' 그대로 규칙은 지운다', () => {
  const spec = (p) => spawnSync('bash', ['-c', `source ${JSON.stringify(LIB)}\nvp_sel_spec "$1"`, '_', p], { encoding: 'utf8' }).stdout;
  assert.equal(spec('/data/my.portal'), '/data/my\\.portal(/.*)?');
  assert.equal(spec('/data/plain'), '/data/plain(/.*)?');
  assert.equal(spec('/a.b/c.d'), '/a\\.b/c\\.d(/.*)?');
  // 정규식 뜻 — 이웃 경로(/data/myXportal)는 맞지 않고 그 폴더 · 그 아래는 맞는다
  const m = (p) => spawnSync('bash', ['-c', `source ${JSON.stringify(LIB)}\ns="$(vp_sel_spec /data/my.portal)"; [[ "$1" =~ ^\${s}$ ]] && echo y || echo n`, '_', p], { encoding: 'utf8' }).stdout.trim();
  assert.deepEqual(['/data/my.portal', '/data/my.portal/app/x', '/data/myXportal', '/data/my.portalx'].map(m), ['y', 'y', 'n', 'n']);
  // install.sh SELinux 구간 — 흉내(getenforce · semanage · restorecon) 로 부른 인자를 본다
  const SEL = region('# SELinux 라벨 처리', '# 6) systemd service');
  const runSel = (prefix, withSemanage) => {
    const d = tmp('sel'); const log = path.join(d, 'log');
    const shim = [
      `getenforce() { echo Enforcing; }`, `restorecon() { echo "restorecon $*" >> ${JSON.stringify(log)}; }`, `chcon() { :; }`,
      withSemanage ? `semanage() { echo "semanage $*" >> ${JSON.stringify(log)}; return 1; }` : 'command() { if [[ "$1" == -v && "${2-}" == semanage ]]; then return 1; fi; builtin command "$@"; }',
      'vp_cd_prefix() { cd /; }', 'stat() { if [[ "${2-}" == %C ]]; then echo "system_u:object_r:default_t:s0"; return 0; fi; command stat "$@"; }',
    ].join('\n');
    const r = spawnSync('bash', ['-c', `set -euo pipefail\nsource ${JSON.stringify(LIB)}\n${shim}\nPREFIX="$1"; CONFIG_DIR=/etc/vp\n${SEL}`, '_', prefix], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return { out: r.stdout, log: read(log) || '' };
  };
  const a = runSel('/data/my.portal', true);
  assert.equal(a.log.split('\n').filter((l) => l.startsWith('semanage')).join('\n'),
    'semanage fcontext -d /data/my.portal(/.*)?\nsemanage fcontext -a -t usr_t /data/my\\.portal(/.*)?\nsemanage fcontext -m -t usr_t /data/my\\.portal(/.*)?', '예전 규칙 지우기 → 새 규칙 등록(있으면 고치기)');
  const b = runSel('/data/plain', true);
  assert.doesNotMatch(b.log, /fcontext -d/, "'.' 이 없으면 지울 예전 규칙이 따로 없다");
  assert.match(b.log, /^semanage fcontext -a -t usr_t \/data\/plain\(\/\.\*\)\?$/m);
  const h = runSel('/data/my.portal', false);
  assert.match(h.out, /semanage fcontext -a -t usr_t '\/data\/my\\\.portal\(\/\.\*\)\?' && restorecon -R '\/data\/my\.portal'/, '안내도 같은 글자');
  // uninstall.sh 구간
  const u0 = UNINSTALL.indexOf('# 설치가 /opt·/usr 밖 prefix 에 등록한 SELinux');
  const u1 = UNINSTALL.indexOf('if [[ "$PURGE" -eq 1 ]]; then', u0);
  assert.ok(u0 > 0 && u1 > u0);
  const d = tmp('usel'); const log = path.join(d, 'log');
  const ur = spawnSync('bash', ['-c', `set -euo pipefail\nsource ${JSON.stringify(LIB)}\nsemanage() { echo "semanage $*" >> ${JSON.stringify(log)}; return 1; }\nPREFIX="$1"\n${UNINSTALL.slice(u0, u1)}`, '_', '/data/my.portal'], { encoding: 'utf8' });
  assert.equal(ur.status, 0, ur.stderr);
  assert.equal(read(log), 'semanage fcontext -d /data/my\\.portal(/.*)?\nsemanage fcontext -d /data/my.portal(/.*)?\n', '새 규칙 · 예전 규칙 모두 지운다');
});

test('반증 11회차 L6 — 문서 · 주석이 동작과 같다(장치:inode 만 · 포탈 계정 그룹 정리 · 잠금 root 0600 · 단위 실패 코드는 추정) · CI 건너뜀 안내가 setpriv · flock 도 말한다', () => {
  const doc = rd('packaging/offline/OFFLINE-INSTALL.md');
  assert.doesNotMatch(doc, /실제 경로와 장치:inode/, '경로 글자 대조는 6회차에 없앴다(vp_cd_prefix 는 장치:inode 만)');
  assert.match(doc, /처음 들어간 그 설치 폴더\(장치:inode — 경로 글자는 대조하지 않는다\)/);
  assert.match(doc, /`--purge` 로 이 설치가 만든 계정\(포탈 계정 · 보안 서비스 계정\)을 지운 뒤 같은 이름의 그룹이 남으면/);
  // 반증 12회차 I L-7: '잠금 파일은 root 소유 0600 이라 다른 계정은 열어 쥘 수 없다' 는 물려받기(L-3)를 빠뜨린 말이었다 — 새 구조의 문구는 ossecDbg12I '문서' 가 본다
  // 반증 14회차 I L14-2: 예전 안내(lslocks | grep …)는 아무것도 보여 주지 않았다 — 잠금을 쥔 셸을 fd 표에서 찾는다(실제로 돌려 보는 시험은 ossecDbg12I '잠금 ②')
  // 반증 16회차 I16-2: 그 명령도 root 셸에서만 맞았다(글롭을 부르는 셸이 펼침 · 오류를 숨김) — sudo · 따옴표 안의 -path(글 고정은 ossecDbg16I · 17I)
  assert.match(doc, /멈췄을 때 잠금을 쥔 프로세스는 \*\*root 로\*\* `sudo find \/proc -ignore_readdir_race -mindepth 3 -maxdepth 3 -path '\/proc\/\[0-9\]\*\/fd\/\*' -lname '\/run\/vmware-portal-install\/install\.lock\*'`\n {2}로 본다/);
  assert.doesNotMatch(doc, /lslocks \| grep/, '보여 주지 않는 안내를 남기지 않는다');
  assert.match(doc, /계정과 같은 이름의 그룹\*\*을 쓴다/);
  assert.match(doc, /손상된 꾸러미로 보고 \*\*아무것도 바꾸지 않고 멈춘다\*\*/);
  assert.doesNotMatch(INSTALL, /203\/EXEC 로 추정/, '실패 코드는 단정하지 않는다(WorkingDirectory · ReadWritePaths 가 먼저)');
  assert.match(INSTALL, /200\/CHDIR[\s\S]{0,80}226\/NAMESPACE/);
  assert.doesNotMatch(LIBTXT, /root 만 쓸 수 있는 \/run 의 잠금 파일을/);
  assert.match(LIBTXT, /잠금을 쥔 프로세스는 root 로 찾습니다 — sudo find \/proc -ignore_readdir_race -mindepth 3 -maxdepth 3 -path '\/proc\/\[0-9\]\*\/fd\/\*' -lname '\$f\*' — /, '못 잡았을 때 잠금을 쥔 프로세스를 찾는 법(반증 14회차 I L14-2 · 16회차 I16-2 — sudo · 따옴표 안의 -path · 오류를 숨기지 않음)');
  const ci = rd('.github/workflows/ci.yml');
  const a = ci.indexOf('- name: 설치 스크립트 시험 — root 로');
  const step = ci.slice(a, ci.indexOf('\n      - ', a + 1));
  assert.match(step, /setpriv/); assert.match(step, /flock/);
});

test('D2 통째 실행 ⑤ 반증 11회차 — 포탈 계정 그룹(L2) · 손상 꾸러미(L4) · 링크 조상 첫 설치(L1) · enable 실패(m14) · 단위 임시 파일(L7) · purge --user root(L3) · 다른 설치본 링크 · 도구 폴더(m10 · m17) · 도구 자리 링크(m18) · 지울 수 없는 것(m21) · --force 위 길(m22)', { skip: !CAN_NS && 'root · unshare -m · chroot · setpriv · flock 필요' }, () => {
  const o = nsRun(`
mkpkg /work/pkg1 1.0.0
echo 'ops2:x:950:100:Ops:/home/ops2:/sbin/nologin' >> /etc/passwd
getent group 100 >/dev/null || echo 'users:x:100:' >> /etc/group
echo 'vmx:x:951:' >> /etc/group
snap t00
step t01 ${INST('pkg1', '--user ops2')}
step t02 ${INST('pkg1', '--user vmx')}
k=0
for vpf in vmware-portal-sec.service vmware-portal-rma@.service vmware-portal-firewall-cmd portal.env.example; do   # mkpkg 가 전역 f 를 쓴다 — 다른 이름으로
  k=$((k + 1)); mkpkg "/work/no$k" 1.0.1; rm "/work/no$k/$vpf"; echo "$vpf" > "/w/out/t03_$k.name"
  step "t03_$k" bash "/work/no$k/install.sh" --skip-signature-check
done
ln -s /data /srv/disk
step t04 ${INST('pkg1', '--prefix /srv/disk/apps/portal')}
echo vmware-portal-sec > /work/fail-enable
: > /etc/systemd/system/.vmware-portal.service.vp-tmp.AbC123
: > /etc/systemd/system/.vmware-portal.service.AbC123; echo ADMIN > /etc/systemd/system/.vmware-portal.service.backup; echo ADMIN > /etc/systemd/system/.vmware-portal.service.rpmnew
ln -s /work/fail-enable /etc/systemd/system/.vmware-portal-sec.service.vp-tmp.LnK123
step t05 ${INST('pkg1')}
rm -f /work/fail-enable
step t06 ${UNINST('pkg1', '--prefix /srv/disk/apps/portal --purge --user root')}
mv /usr/local/libexec/vmware-portal/opt/vmware-portal /usr/local/libexec/vmware-portal/opt/vp.real
ln -s vp.real /usr/local/libexec/vmware-portal/opt/vmware-portal
mkdir /opt/vmware-portal/keep && mount -t tmpfs -o mode=0755 tmpfs /opt/vmware-portal/keep && echo x > /opt/vmware-portal/keep/f && echo MOUNTED > /w/out/t07.pre
: > '/etc/systemd/system/.vmware-portal-rma@.service.vp-tmp.Zz9999'
step t07 ${UNINST('pkg1')}
umount /opt/vmware-portal/keep 2>/dev/null || true
mkdir -p /data/shared && chmod 0777 /data/shared
step t08 ${UNINST('pkg1', '--force --prefix /data/shared/none')}
`);
  // L2 — 아무것도 바꾸기 전에 멈춘다(예전: 런타임 · 앱을 바꾼 뒤 5) 에서 chown: invalid group)
  assert.equal(o.rc('t01'), 1, o.all('t01'));
  assert.match(o('t01', 'err'), /✖ 포탈 계정을 쓸 수 없어 설치를 멈춥니다 — 계정 ops2 은 있는데 같은 이름의 그룹이 없습니다\(그 계정의 기본 그룹: [^(]+\(gid 100\)\)\..*아무것도 바꾸지 않았습니다\./);
  assert.match(o('t01', 'err'), /groupadd ops2/);
  assert.doesNotMatch(o.all('t01'), /invalid group/);
  o.unchanged('t00', 't01', '같은 이름의 그룹이 없는 계정');
  assert.equal(o.rc('t02'), 1, o.all('t02'));
  assert.match(o('t02', 'err'), /계정 vmx 은 없는데 같은 이름의 그룹만 있습니다\(vmx:x:951:\)/);
  assert.match(o('t02', 'err'), /groupdel vmx/);
  o.unchanged('t00', 't02', '그룹만 남은 이름');
  // L4 — 꾸러미의 설치 파일 하나라도 없으면 아무것도 바꾸기 전에 멈춘다
  for (let i = 1; i <= 4; i += 1) {
    const f = o(`t03_${i}`, 'name').trim();
    assert.equal(o.rc(`t03_${i}`), 1, `${f}: ${o.all(`t03_${i}`)}`);
    assert.ok(o(`t03_${i}`, 'err').includes(`${f} 가 없습니다(손상된 꾸러미). 아무것도 바꾸지 않고 멈춥니다`), f);
    o.unchanged('t00', `t03_${i}`, `꾸러미에 ${f} 없음`);
  }
  // L1 — 링크 조상 아래 첫 설치
  assert.equal(o.rc('t04'), 0, o.all('t04'));
  assert.doesNotMatch(o.all('t04'), /ACL 이 있어|위 길/);
  assert.match(o('t04', 'out'), /✅ 설치 완료/);
  assert.ok(has(o, 't04', /^drwxr-xr-x root:root \/data\/apps -> $/) && has(o, 't04', /^-rw-r--r-- vmportal:vmportal \/data\/apps\/portal\/app\/server\/package\.json -> $/));
  // m14 · L7 — enable 실패 알림 · 지난 실행의 단위 임시 파일(일반 파일만) 정리
  assert.equal(o.rc('t05'), 0, o.all('t05'));
  assert.match(o('t05', 'out'), /⚠ 보안 서비스 단위를 부팅 때 켜도록 두지 못했습니다\(systemctl enable vmware-portal-sec 종료 코드 1\)/);
  assert.match(o('t05', 'out'), /^==> 지난 실행이 남긴 단위 임시 파일을 지웠습니다: \/etc\/systemd\/system\/\.vmware-portal\.service\.vp-tmp\.AbC123$/m);
  assert.ok(!has(o, 't05', /\/etc\/systemd\/system\/\.vmware-portal\.service\.vp-tmp\.AbC123 /));
  assert.ok(has(o, 't05', /^l\S+ root:root \/etc\/systemd\/system\/\.vmware-portal-sec\.service\.vp-tmp\.LnK123 -> \/work\/fail-enable$/), '링크는 이 스크립트가 만든 임시 파일이 아니다 — 그대로');
  assert.ok(!has(o, 't05', /\/etc\/systemd\/system\/\.vmware-portal[^ ]*\.vp-tmp\.[A-Za-z0-9]{6} -> $/), '새 임시 파일을 남기지 않는다');
  // 12회차 L-6 — 관리자 숨김 사본(.backup · .rpmnew)은 지우지도 알리지도 않는다 · 지난 판 꼴(.AbC123)은 알리기만
  assert.match(o('t05', 'sums'), /\/etc\/systemd\/system\/\.vmware-portal\.service\.backup/);
  assert.match(o('t05', 'sums'), /\/etc\/systemd\/system\/\.vmware-portal\.service\.rpmnew/);
  assert.doesNotMatch(o.all('t05'), /\.vmware-portal\.service\.(backup|rpmnew)/, '관리자 사본을 말하지 않는다');
  assert.ok(has(o, 't05', /^-\S+ root:root \/etc\/systemd\/system\/\.vmware-portal\.service\.AbC123 -> $/), '지난 판 꼴은 지우지 않는다');
  assert.match(o('t05', 'out'), /^⚠ 지난 판이 단위를 쓰다 남겼을 수 있는 임시 파일이 있습니다: \/etc\/systemd\/system\/\.vmware-portal\.service\.AbC123 — /m);
  // L3 · m10 · m17 — 다른 설치본을 --purge --user root 로 지운다
  assert.equal(o.rc('t06'), 0, o.all('t06'));
  assert.match(o('t06', 'out'), /^⚠ 계정 'root' 은 uid 0 이라 지우지 않습니다/m);
  assert.doesNotMatch(o.all('t06'), /userdel root|이 설치가 만든 계정인지 알 수 없어/, "예전: '직접 userdel root' 를 권했다");
  assert.doesNotMatch(o('t06', 'calls'), /^userdel root$/m);
  assert.ok(pw(o, 't06', 'root'));
  assert.equal(pw(o, 't06', 'vmportal-sec'), null, '보안 서비스 계정(이 설치가 만든 것)은 지운다');
  for (const n of ['otp', 'users', 'verify', 'keys']) {
    assert.ok(has(o, 't06', new RegExp(`^l\\S+ root:root /usr/local/bin/vmware-portal-${n} -> /usr/local/libexec/vmware-portal/opt/vmware-portal/vmware-portal-${n}$`)), `m17 — 다른 설치본(/opt)의 도구를 가리키는 링크 ${n} 는 지우지 않는다`);
  }
  assert.ok(has(o, 't06', /^\S+ root:root \/usr\/local\/libexec\/vmware-portal\/opt\/vmware-portal\/vmware-portal-otp -> $/), 'm10 — 다른 설치본의 도구 폴더는 그대로(빈 위 폴더만 rmdir)');
  assert.ok(!has(o, 't06', /\/usr\/local\/libexec\/vmware-portal\/srv/), '지운 설치본의 도구 폴더와 빈 위 폴더는 지운다');
  assert.ok(!has(o, 't06', /\/data\/apps\/portal/), '링크 조상 아래 설치 폴더를 지운다');
  // m18 · m21 · L7 — 기본 설치본 제거
  assert.equal(o('t07', 'pre').trim(), 'MOUNTED', '시험 준비(설치 폴더 안 마운트)');
  assert.equal(o.rc('t07'), 0, o.all('t07'));
  assert.match(o('t07', 'err'), /⚠ 설치 폴더\(\/opt\/vmware-portal\) 안의 일부를 지우지 못했습니다\(위 오류\)/, 'm21 — 안을 다 지우지 못하면 12 갈래');
  assert.doesNotMatch(o('t07', 'err'), /빈 폴더를 지우지 못했습니다/, '안을 지웠다고 말하지 않는다');
  assert.match(o('t07', 'out'), /✅ 제거 완료\(설치 폴더는 지우지 않았습니다 — 위 안내\)/);
  assert.ok(!has(o, 't07', /\/opt\/vmware-portal\/app/), '지울 수 있는 것은 지웠다');
  assert.match(o('t07', 'out'), /⚠ root 소유 콘솔 도구 자리\(\/usr\/local\/libexec\/vmware-portal\/opt\/vmware-portal\)가 링크입니다\(→ vp\.real\) — 이 설치가 둔 것이 아니라 지우지 않았습니다/);
  assert.ok(has(o, 't07', /^l\S+ root:root \/usr\/local\/libexec\/vmware-portal\/opt\/vmware-portal -> vp\.real$/), 'm18 — 도구 자리 링크는 지우지 않는다');
  assert.ok(has(o, 't07', /^\S+ root:root \/usr\/local\/libexec\/vmware-portal\/opt\/vp\.real\/vmware-portal-otp -> $/), '링크 대상도 그대로');
  assert.match(o('t07', 'out'), /^==> 지난 실행이 남긴 단위 임시 파일을 지웠습니다: \/etc\/systemd\/system\/\.vmware-portal-rma@\.service\.vp-tmp\.Zz9999$/m);
  assert.ok(!has(o, 't07', /Zz9999/));
  // m22 — --force · 설치본 없음이면 위 길 판정을 하지 않는다(지울 설치 폴더가 없다)
  assert.equal(o.rc('t08'), 0, o.all('t08'));
  assert.match(o('t08', 'out'), /⚠ --force: \/data\/shared\/none 에 포탈 설치본이 없어 설치 폴더는 지우지 않고 나머지만 정리합니다/);
  assert.doesNotMatch(o.all('t08'), /위 길/);
});

/* ── 반증 12회차 I — 잠금 구조 재설계 · L-6 · L-7 의 통째 실행 ───────────────────────────────────────── */
test('D2 통째 실행 ⑥ 반증 12회차 — 옛 잠금 자리를 남이 쥐어도 열지도 지우지도 않고 설치 · 관리자 환경에 남은 자식 표지는 멈춤 · 확인 경고는 한 번(잠금 아래 자식만) · 끝 코드는 자식의 것 · 위 경로가 일반 파일(L-7) · 대역 모두 잠금 fd 없음(L-3)', { skip: !CAN_NS && 'root · unshare -m · chroot · setpriv · flock 필요' }, () => {
  const o = nsRun(`
mkpkg /work/pkg1 1.0.0
# ⑥ 옛 자리(v3.87.4 · 10회차 판 0644)의 잠금 파일을 권한 없는 계정이 쥐고 있다 — 새 판은 그 파일을 열지도 지우지도 않는다(옛 I-M1 · L-1 · L-2 의 갈래가 없다)
: > /run/vmware-portal-install.lock; chmod 644 /run/vmware-portal-install.lock
setpriv --reuid=65534 --regid=65534 --clear-groups -- flock -x /run/vmware-portal-install.lock sleep 120 >/dev/null 2>&1 &
NB=$!
for i in $(seq 1 200); do flock -n /run/vmware-portal-install.lock true 2>/dev/null || break; sleep 0.05; done
stat -c '%i %a %u' /run/vmware-portal-install.lock > /w/out/u00.old
step u01 ${INST('pkg1')}
stat -c '%i %a %u' /run/vmware-portal-install.lock > /w/out/u01.old
if flock -n /run/vmware-portal-install.lock true 2>/dev/null; then echo FREE; else echo HELD; fi > /w/out/u01.oldheld
pkill -P $NB 2>/dev/null; kill $NB 2>/dev/null; wait $NB 2>/dev/null   # flock 이 띄운 sleep 까지
# ⑤ 관리자 환경에 자식 표지가 남아 있으면(부모가 잠금을 쥔 자식이 아님) 아무것도 바꾸지 않고 멈춘다
step u02 env VP_INSTALL_LOCK_HELD=1:3 bash /work/pkg1/install.sh --skip-signature-check
step u02b env VP_INSTALL_LOCK_HELD=1:3 bash /work/pkg1/uninstall.sh
# 확인 경고(--allow-shared-parent · --force)는 한 번 — 잡은 셸은 확인 전에 자식을 다시 실행한다
mkdir -p /data/shared && chmod 0777 /data/shared
step u03 ${INST('pkg1', '--prefix /data/shared/portal --allow-shared-parent')}
step u04 ${UNINST('pkg1', '--prefix /data/shared/portal --allow-shared-parent')}
step u05 ${UNINST('pkg1', '--force --prefix /opt/vmware-portl')}
# 끝 코드는 자식의 것 — 잠금 아래 확인에서 멈춘 제거(틀린 --prefix)는 1
step u06 ${INST('pkg1')}
step u07 ${UNINST('pkg1', '--prefix /opt/vmware-portl')}
# L-7 — 위 경로가 일반 파일이면 맨 앞에서 사유대로 멈춘다(예전: 위 길 판정이 'ACL 이 있어')
: > /data/afile
snap u07b
step u08 ${INST('pkg1', '--prefix /data/afile/new/portal')}
step u09 ${INST('pkg1', '--prefix /data/afile/portal')}
`);
  // ⑥ 옛 자리
  assert.equal(o.rc('u01'), 0, o.all('u01'));
  assert.match(o('u01', 'out'), /✅ 설치 완료/);
  assert.equal(o('u01', 'old'), o('u00', 'old'), '옛 잠금 파일 그대로(같은 inode · 0644 · 소유)');
  assert.match(o('u00', 'old'), / 644 0\n$/);
  assert.equal(o('u01', 'oldheld').trim(), 'HELD', '남이 쥔 옛 잠금도 그대로(끊거나 지우지 않는다)');
  assert.doesNotMatch(o.all('u01'), /다른 install\.sh|이 판 이전의 판/, '옛 자리를 남이 쥐었다고 멈추지 않는다(옛 L-1 · I-M1)');
  assert.ok(has(o, 'u01', /^-rw------- root:root \/run\/vmware-portal-install\/install\.lock -> $/));
  // ⑤ 남은 표지
  for (const n of ['u02', 'u02b']) {
    assert.equal(o.rc(n), 1, o.all(n));
    assert.match(o(n, 'err'), /✖ 잠금을 쥔 부모 실행을 확인하지 못했습니다\(환경 VP_INSTALL_LOCK_HELD · 부모 pid \d+\) — 아무것도 바꾸지 않고 멈춥니다/);
    o.unchanged('u01', n, `${n} 남은 표지`);
  }
  // 경고는 한 번
  assert.equal(o.rc('u03'), 0, o.all('u03'));
  assert.equal((o('u03', 'out').match(/^⚠ 설치 폴더의 위 길/gm) || []).length, 1, `install 경고 한 번:\n${o('u03', 'out')}`);
  assert.equal(o.rc('u04'), 0, o.all('u04'));
  assert.equal((o('u04', 'out').match(/^⚠ 설치 폴더의 위 길/gm) || []).length, 1, 'uninstall 경고 한 번');
  assert.equal(o.rc('u05'), 0, o.all('u05'));
  assert.equal((o('u05', 'out').match(/^⚠ --force:/gm) || []).length, 1, '--force 알림 한 번');
  // 끝 코드
  assert.equal(o.rc('u06'), 0, o.all('u06'));
  assert.equal(o.rc('u07'), 1, o.all('u07'));
  assert.match(o('u07', 'err'), /✖ \/opt\/vmware-portl 에 포탈 설치본.*아무것도 바꾸지 않고 멈춥니다/);
  assert.equal((o('u07', 'err').match(/에 포탈 설치본/g) || []).length, 1, '오류도 한 번(자식만)');
  o.unchanged('u06', 'u07', '틀린 --prefix(잠금 아래 확인)');
  // L-7
  for (const n of ['u08', 'u09']) {
    assert.equal(o.rc(n), 1, o.all(n));
    assert.match(o(n, 'err'), /의 위 경로 \/data\/afile 가 폴더가 아니어서\(일반 파일 · 매달린 링크 등\) 설치 폴더를 만들 수 없습니다 — 아무것도 바꾸지 않고 멈춥니다/);
    assert.doesNotMatch(o.all(n), /ACL|위 길/);
    o.unchanged('u07b', n, `${n} 위 경로가 일반 파일`);
  }
  // L-3 — 대역이 실제로 fd 표를 봤다(본 것이 있어야 nsRun 의 '잠금 fd 없음' 이 뜻이 있다) · 보안 서비스 계정으로 내려가는 runuser 포함
  const seen = o.fdchecked();
  for (const n of ['runuser', 'systemctl', 'useradd']) assert.ok(seen.includes(n), `${n} 대역이 fd 표를 봤다: ${[...new Set(seen)].join(' ')}`);
});
