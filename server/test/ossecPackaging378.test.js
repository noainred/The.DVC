/**
 * v3.78 OS 보안 점검 — 보안 서비스의 설치 단위(packaging/offline/vmware-portal-sec.service · install.sh 6-00 · uninstall.sh · build-package.sh).
 *
 * 고정하는 것:
 *  ① 단위 격리 — 포탈과 다른 OS 계정(vmportal-sec) · 포탈 프로세스를 보지 못함(ProtectProc) · 설정 폴더를 가림(TemporaryFileSystem :ro) ·
 *     보안 서비스 폴더는 systemd 가 만드는 StateDirectory(/var/lib/vmware-portal-sec) · 파일 시스템 읽기 전용(strict) ·
 *     네트워크 없음 · portal.env 를 읽지 않음(EnvironmentFile 없음) · 끝 코드 3 은 다시 띄우지 않음 · 포탈과 함께(PartOf) ·
 *     진입점이 없는 앱(옛 판으로 되돌림)이면 시작을 건너뜀(ConditionPathExists — dbg1 I8).
 *     이 성질은 2026-12-04 이 컨테이너의 systemd 255 에서 단위를 실제로 돌려 확인했다(서비스 안에서 portal.env · users.json 이 안 보임 ·
 *     설정 폴더 · 앱 코드 쓰기 거부 · 보안 폴더만 쓰기 · 네트워크 장치 lo 하나 · 판 바뀜 → 스스로 끝내고 새 판으로 응답 · 폴더가 없으면
 *     다시 시도하다 폴더가 생기면 회복). 이 시험은 그 줄들이 빠지지 않게 글로 고정한다.
 *  ② 포탈 단위 — Wants= 로 함께 띄우고 OSSEC_SERVICE=systemd(포탈이 자식을 띄우지 않음) · SupplementaryGroups 로 보안 서비스 그룹에만.
 *  ③ install.sh 6-00 을 꺼내 임시 폴더에서 돌린다 — 두 단위의 자리표시가 다 바뀐다 · 보안 서비스 계정을 만든다 · root 는 보안 폴더를 만들지 않는다
 *     (StateDirectory 가 만든다) · 그 계정으로는 root 소유 /usr/bin/test 만 돌린다 · 단위를 못 깔면 포탈 단위에서 보안 서비스 네 줄을 뺀다
 *     (OSSEC_SERVICE · OSSEC_DIR · SupplementaryGroups · Wants — 아무도 띄우지 않는 상태 · 없는 그룹 방지).
 *     이미 있는 계정 · 그룹의 세부 판정(dbg1 I3 ~ I9)은 test/ossecDbg1I.test.js.
 *  ④ uninstall.sh 가 멈추고 지운다 · build-package.sh 가 꾸러미에 넣는다.
 *  ⑤ (있으면) systemd-analyze verify 로 렌더한 단위의 문법.
 *
 * ⚠ install.sh 는 통째로 실행하지 않는다(시스템 서비스를 바꾼다) — 해당 구간만 꺼내 경로를 임시 폴더로 바꿔 돌린다(packagingAudit109 와 같은 방식).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const rd = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const SEC = rd('packaging/offline/vmware-portal-sec.service');
const PORTAL = rd('packaging/offline/vmware-portal.service');
const INSTALL = rd('packaging/offline/install.sh');
const cleanup = [];
after(() => { for (const d of cleanup) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* */ } } });
const lines = (t) => t.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));

test('① 보안 서비스 단위 — 격리 줄 · portal.env 없음 · 끝 코드 3 · 포탈과 함께', () => {
  const L = lines(SEC);
  for (const want of [
    'TemporaryFileSystem=@CONFIG_DIR@:ro', 'ProtectSystem=strict', 'ProtectHome=true',
    'PrivateNetwork=true', 'RestrictAddressFamilies=AF_UNIX', 'IPAddressDeny=any', 'NoNewPrivileges=true', 'CapabilityBoundingSet=',
    'PrivateTmp=true', 'PrivateDevices=true', 'RestartPreventExitStatus=3', 'SuccessExitStatus=3', 'Restart=always',
    'PartOf=vmware-portal.service', 'Environment=CONFIG_DIR=@CONFIG_DIR@', 'WantedBy=multi-user.target',
    // 포탈과 다른 OS 계정 · 포탈 프로세스를 보지 못함(5축 2-1 — 같은 계정이면 /proc/<포탈 pid>/environ 으로 AUTH_SECRET 을 읽었다 · 시험장에서 재현)
    'User=@SEC_USER@', 'Group=@SEC_USER@', 'ProtectProc=invisible', 'ProcSubset=pid',
    'StateDirectory=vmware-portal-sec', 'StateDirectoryMode=0750', 'Environment=OSSEC_DIR=/var/lib/vmware-portal-sec', 'Environment=OSSEC_SHARE_GROUP=1',
    // 옛 판으로 되돌려 진입점이 없으면 시작을 건너뛴다(Restart=always · RestartSec=5 라 기동 제한에 걸리지 않고 끝없이 뜨다 죽었다 — dbg1 I8)
    'ConditionPathExists=@PREFIX@/app/server/src/ossec/service/main.js',
  ]) assert.ok(L.includes(want), `빠짐: ${want}`);
  assert.equal(L.some((l) => /^(User|Group)=@USER@$/.test(l)), false, '포탈 계정으로 돌지 않는다');
  assert.equal(L.some((l) => l.startsWith('BindPaths=')), false, '설정 폴더 안을 다시 보이게 하지 않는다(보안 폴더는 StateDirectory)');
  assert.equal(L.some((l) => l.startsWith('EnvironmentFile=')), false, 'portal.env 를 읽지 않는다(비밀이 환경에 실리지 않게)');
  assert.equal(L.some((l) => /^ReadWritePaths=/.test(l)), false, '쓸 수 있는 곳은 StateDirectory 의 보안 폴더뿐');
  assert.equal(L.some((l) => /^MemoryDenyWriteExecute=true/.test(l)), false, 'Node JIT 는 W+X 가 필요하다 — 켜면 뜨지 않는다');
  const exec = L.find((l) => l.startsWith('ExecStart='));
  assert.match(exec, /--experimental-sqlite .*@PREFIX@\/app\/server\/src\/ossec\/service\/main\.js$/);
  assert.ok(fs.existsSync(path.join(ROOT, 'server/src/ossec/service/main.js')), 'ExecStart 의 파일이 있다');
  assert.equal(/^[\x00-\x7F]*$/.test(L.join('\n')), true, '지시 줄은 ASCII(주석만 한글)');
});

test('② 포탈 단위 — 보안 서비스를 함께 띄우고 자식은 띄우지 않는다', () => {
  const L = lines(PORTAL);
  assert.ok(L.includes('Wants=vmware-portal-sec.service'));
  assert.ok(L.includes('Environment=OSSEC_SERVICE=systemd'));
  assert.ok(L.includes('Environment=OSSEC_DIR=/var/lib/vmware-portal-sec'), '두 단위가 같은 폴더(portal.env 가 아니라 단위 파일에)');
  assert.ok(L.includes('SupplementaryGroups=@SEC_USER@'), '포탈은 보안 서비스 계정의 그룹에만 들어간다');
});

/** install.sh 의 '# 6) systemd service' ~ '# 6-0) RMA' 구간 + 끝의 enable 줄 판정. */
function installSection() {
  const a = INSTALL.indexOf('# 6) systemd service');
  const b = INSTALL.indexOf('# 6-0) RMA');
  assert.ok(a > 0 && b > a, 'install.sh 구간을 찾지 못함');
  return INSTALL.slice(a, b);
}
const q = (v) => `'${String(v).replace(/'/g, `'\\''`)}'`;
/**
 * install.sh 6-00 구간을 임시 폴더에서 — 계정 · systemctl · runuser 는 흉내(이 기계를 바꾸지 않는다).
 *  existing: 이미 있는 vmportal-sec 의 passwd 줄(null 이면 없음 → useradd) · group: 그 그룹 줄 · more: 다른 passwd 줄 ·
 *  runRc: 보안 계정으로 돌린 /usr/bin/test 의 결과 · oldUnit: 지난 설치가 깐 보안 단위 파일이 있다 ·
 *  portalUid: id -u <포탈 계정> 이 돌려줄 값(없으면 '없는 계정') · noRunuser: runuser 가 없다(command -v 흉내 — 이 기계의 PATH 에 기대지 않는다).
 */
function runSection({ withSecUnit, useraddFails = false, existing = null, group = null, more = [], runRc = 0, oldUnit = false, noRunuser = false, portalUid = null }) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ossec-pkg-')); cleanup.push(d);
  const pkg = path.join(d, 'pkg'); const unitDir = path.join(d, 'units'); const cfg = path.join(d, 'etc');
  fs.mkdirSync(pkg); fs.mkdirSync(unitDir); fs.mkdirSync(cfg);
  fs.copyFileSync(path.join(ROOT, 'packaging/offline/vmware-portal.service'), path.join(pkg, 'vmware-portal.service'));
  if (withSecUnit) fs.copyFileSync(path.join(ROOT, 'packaging/offline/vmware-portal-sec.service'), path.join(pkg, 'vmware-portal-sec.service'));
  if (oldUnit) fs.writeFileSync(path.join(unitDir, 'vmware-portal-sec.service'), '[Service]\nUser=old-install\n');
  const body = installSection().replaceAll('/etc/systemd/system', unitDir);
  const calls = JSON.stringify(path.join(d, 'calls'));
  const pw = existing ? [existing, ...more] : more;
  const script = [
    'set -euo pipefail',
    // install.sh 는 이 구간 전에 release-verify-lib.sh 를 source 한다(vp_unit_render → vp_unit_tmp_sweep — 반증 11회차 I L7)
    `source ${JSON.stringify(path.join(ROOT, 'packaging/offline/release-verify-lib.sh'))}`,
    `SCRIPT_DIR=${JSON.stringify(pkg)}; PREFIX=/opt/vmware-portal; SERVICE_USER=vmportal; CONFIG_DIR=${JSON.stringify(cfg)}; SERVICE_NAME=vmware-portal`,
    // 계정 흉내 — useradd · id · getent 를 적기만 한다(이 기계의 계정을 만들지 않는다)
    `useradd() { echo "useradd $*" >> ${calls}; return ${useraddFails ? 1 : 0}; }`,
    `id() { if [[ "$1" == "vmportal-sec" ]]; then return ${existing ? 0 : 1}; fi; if [[ "$1" == "-u" && "\${2-}" == "vmportal" ]]; then ${portalUid ? `echo ${q(portalUid)}; return 0` : 'return 1'}; fi; command id "$@"; }`,
    `getent() { case "$1:\${2-}" in passwd:vmportal-sec) ${existing ? `echo ${q(existing)}` : 'return 2'} ;; group:vmportal-sec) ${group ? `echo ${q(group)}` : 'return 2'} ;; passwd:) printf '%s\\n' ${pw.map(q).join(' ') || "''"} ;; *) return 2 ;; esac; }`,
    noRunuser
      ? `command() { if [[ "$1" == "-v" && "\${2-}" == "runuser" ]]; then return 1; fi; builtin command "$@"; }\nrunuser() { echo "runuser $*" >> ${calls}; return 0; }`
      : `runuser() { echo "runuser $*" >> ${calls}; return ${runRc}; }`,
    `systemctl() { echo "systemctl $*" >> ${calls}; return 0; }`,
    body,
  ].join('\n');
  const r = spawnSync('bash', ['-c', script], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const callsTxt = fs.existsSync(path.join(d, 'calls')) ? fs.readFileSync(path.join(d, 'calls'), 'utf8') : '';
  const read = (f) => (fs.existsSync(path.join(unitDir, f)) ? fs.readFileSync(path.join(unitDir, f), 'utf8') : null);
  return { portal: read('vmware-portal.service'), sec: read('vmware-portal-sec.service'), calls: callsTxt, out: r.stdout, cfg, unitDir };
}
const NO_SEC_LINES = /OSSEC_SERVICE|OSSEC_DIR|SupplementaryGroups|vmware-portal-sec/;

test('③ install.sh 6-00 — 자리표시 · 보안 서비스 계정 · root 는 보안 폴더를 만들지 않음 · 단위 파일이 없으면 포탈 단위에서 네 줄을 뺀다', () => {
  const a = runSection({ withSecUnit: true });
  assert.ok(a.sec, '보안 서비스 단위를 깐다');
  assert.equal(/@[A-Z_]+@/.test(a.sec + a.portal), false, '남은 자리표시 없음');
  assert.match(a.sec, new RegExp(`^TemporaryFileSystem=${a.cfg.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}:ro$`, 'm'));
  assert.match(a.portal, /^Environment=OSSEC_SERVICE=systemd$/m);
  assert.match(a.calls, /^useradd --system --no-create-home --home-dir \/nonexistent --shell \/sbin\/nologin --user-group .* vmportal-sec$/m, '보안 서비스 계정을 만든다');
  assert.match(a.sec, /^User=vmportal-sec$/m); assert.match(a.portal, /^SupplementaryGroups=vmportal-sec$/m);
  assert.equal(fs.existsSync(path.join(a.cfg, 'ossec')), false, 'root 가 설정 폴더 안에 보안 폴더를 만들지 않는다(StateDirectory)');
  // 보안 서비스 계정으로 root 소유 /usr/bin/test 만 돌려 권한을 본다 — $PREFIX 의 파일은 실행하지 않는다(반증 3-2 · audit2744va PKG-01)
  assert.deepEqual(a.calls.split('\n').filter((l) => l.startsWith('runuser ')), [
    'runuser -u vmportal-sec -- /usr/bin/test -x /opt/vmware-portal/runtime/node/bin/node',
    'runuser -u vmportal-sec -- /usr/bin/test -r /opt/vmware-portal/app/server/src/ossec/service/main.js',
    'runuser -u vmportal-sec -- /usr/bin/test -r /opt/vmware-portal/app/server/package.json',
  ]);
  const canRun = INSTALL.slice(INSTALL.indexOf('vp_sec_can_run() {'), INSTALL.indexOf('\n}\n', INSTALL.indexOf('vp_sec_can_run() {')));
  assert.doesNotMatch(canRun, /runuser[^\n]*--\s+"\$PREFIX/, 'runuser 뒤 명령 자리에 $PREFIX 의 파일이 오지 않는다');
  assert.match(canRun, /<\/dev\/null/, '입력을 넘기지 않는다');
  const b = runSection({ withSecUnit: false });
  assert.equal(b.sec, null);
  assert.doesNotMatch(lines(b.portal).join('\n'), NO_SEC_LINES, '단위가 없으면 포탈 단위에서 보안 서비스 줄을 뺀다(주석 밖 줄 — 화면은 설치 필요)');
  assert.match(lines(a.portal).join('\n'), /^Wants=vmware-portal-sec\.service$/m);
  assert.equal(b.calls, '');
  // 계정을 만들지 못하면 — 단위를 깔지 않고 포탈 단위에서 네 줄을 뺀다(없는 그룹을 SupplementaryGroups 에 두면 포탈이 뜨지 않는다)
  const c = runSection({ withSecUnit: true, useraddFails: true });
  assert.equal(c.sec, null);
  assert.doesNotMatch(lines(c.portal).join('\n'), /OSSEC_SERVICE|OSSEC_DIR|SupplementaryGroups|vmware-portal-sec/);
  const sec = installSection();
  assert.doesNotMatch(sec, /install -d[^\n]*ossec|mkdir[^\n]*ossec/, 'root 가 보안 폴더를 만들지 않는다');
  assert.match(INSTALL, /if \[\[ \$VP_SEC_UNIT -eq 1 \]\]; then systemctl enable vmware-portal-sec/);
});

test('③-2 이미 있는 계정 · 읽기 권한 · 지난 단위(재점검 N3 · N9 · N5) — 못 쓰면 깔지 않고 네 줄을 빼고 지난 단위를 끈다', () => {
  const GOOD = 'vmportal-sec:x:991:991:VMware Portal security service:/nonexistent:/sbin/nologin';
  const GRP = 'vmportal-sec:x:991:';
  // 이 설치가 만든 계정(시스템 · 로그인 없음 · 같은 이름의 빈 그룹) — 그대로 쓴다(useradd 없음)
  const ok = runSection({ withSecUnit: true, existing: GOOD, group: GRP });
  assert.ok(ok.sec, '조건에 맞는 기존 계정은 쓴다'); assert.doesNotMatch(ok.calls, /useradd/);
  assert.match(lines(ok.portal).join('\n'), /^SupplementaryGroups=vmportal-sec$/m);
  const refused = [
    [{ existing: 'vmportal-sec:x:1001:1001::/home/vmportal-sec:/bin/bash', group: 'vmportal-sec:x:1001:' }, /시스템 계정이 아님\(uid 1001\)/, '사람 계정(uid ≥ UID_MIN)'],
    [{ existing: 'vmportal-sec:x:0:0::/root:/sbin/nologin', group: 'vmportal-sec:x:0:' }, /시스템 계정이 아님\(uid 0\)/, 'root uid'],
    [{ existing: 'vmportal-sec:x:991:991::/nonexistent:/bin/bash', group: GRP }, /로그인 셸이 있음\(\/bin\/bash\)/, '로그인 셸'],
    [{ existing: GOOD, group: null }, /같은 이름의 그룹이 없음/, '그룹 없음'],
    [{ existing: GOOD, group: 'vmportal-sec:x:991:alice,bob' }, /그룹에 구성원이 있음\(alice,bob\)/, '그룹 구성원 — 그 사람이 토큰 · 소켓에 닿는다'],
    [{ existing: GOOD, group: GRP, more: ['carol:x:1005:991::/home/carol:/bin/bash'] }, /기본 그룹으로 쓰는 다른 계정이 있음\(carol\)/, '그룹을 기본 그룹으로 쓰는 다른 계정'],
    [{ existing: 'vmportal-sec:x:991:990::/nonexistent:/sbin/nologin', group: GRP }, /기본 그룹이 같은 이름의 그룹이 아님/, '기본 그룹 불일치'],
    [{ runRc: 1 }, /런타임 · 앱을 실행 · 읽지 못합니다/, '보안 계정이 앱을 읽지 못함(설치 폴더 0750 등)'],
    [{ existing: GOOD, group: GRP, portalUid: '991' }, /포탈 계정\(vmportal\)과 uid 가 같음/, '포탈 계정과 uid 가 같음(이름이 다른 두 계정이 uid 를 함께 씀)'],
  ];
  for (const [opt, why, label] of refused) {
    const r = runSection({ withSecUnit: true, ...opt });
    assert.equal(r.sec, null, `${label} — 단위를 깔지 않는다`);
    assert.doesNotMatch(lines(r.portal).join('\n'), NO_SEC_LINES, `${label} — 포탈 단위에서 네 줄을 뺀다(없는 그룹 · 못 뜨는 단위를 기다리지 않게)`);
    assert.match(r.out, why, label);
    if (opt.existing) assert.doesNotMatch(r.calls, /useradd/, `${label} — 남의 계정을 고치지 않는다`);
  }
  // runuser 가 없으면 확인하지 못했다고 알리고 깐다(단위가 실패하면 화면이 systemctl status 를 안내)
  const nr = runSection({ withSecUnit: true, noRunuser: true });
  assert.ok(nr.sec); assert.match(nr.out, /확인하지 못했습니다/);
  assert.doesNotMatch(nr.calls, /^runuser /m, 'runuser 가 없다고 본 뒤 부르지 않는다');
  // 포탈 계정의 uid 가 보안 계정과 다르면 그 갈래를 지나 쓴다
  assert.ok(runSection({ withSecUnit: true, existing: GOOD, group: GRP, portalUid: '1500' }).sec);
  // umask 027 서버 — install.sh 가 새로 만드는 $PREFIX · runtime 은 0755(반증 3-3: 0750 이라 보안 계정이 들어가지 못해 단위가 영영 안 깔렸다)
  //   dbg2: runtime 은 root 전용 작업 폴더 안에서 만들어(umask 022 · 옛 runtime 권한 승계) rename 으로 놓는다 — 끝 상태는 ossecDbg2I '정상 첫 설치'(umask 027 → 0755)가 실제 줄로 본다.
  assert.match(INSTALL, /^\( umask 022; mkdir -p -- "\$PREFIX" \)$/m);
  assert.match(INSTALL, /\( umask 022; mkdir -- \.\/runtime \)/);
  {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ossec-umask-')); cleanup.push(d);
    const r = spawnSync('bash', ['-c', `umask 027; PREFIX=${JSON.stringify(path.join(d, 'p'))}; ( umask 022; mkdir -p -- "$PREFIX" ); cd "$PREFIX"; ( umask 022; mkdir -- ./runtime ); stat -c %a "$PREFIX" "$PREFIX/runtime"`], { encoding: 'utf8' });
    assert.deepEqual(r.stdout.trim().split('\n'), ['755', '755']);
  }
  // 지난 설치의 단위가 남아 있는데 이번에 못 깔면 — 끄고 지운다(N5)
  const stale = runSection({ withSecUnit: true, useraddFails: true, oldUnit: true });
  assert.equal(stale.sec, null, '지난 단위 파일을 지웠다');
  assert.match(stale.calls, /^systemctl disable --now vmware-portal-sec\.service$/m);
  assert.match(stale.out, /지난 설치가 깐 보안 서비스 단위를 끄고 지웠습니다/);
  const stale2 = runSection({ withSecUnit: false, oldUnit: true });
  assert.equal(stale2.sec, null, '꾸러미에 단위가 없어도 지난 단위를 남기지 않는다');
  // 깔 수 있으면 지난 단위는 새 것으로 바꾸고 끄지 않는다
  const fresh = runSection({ withSecUnit: true, oldUnit: true });
  assert.match(fresh.sec, /^User=vmportal-sec$/m); assert.doesNotMatch(fresh.calls, /systemctl disable/);
});

test('④ uninstall.sh 가 멈추고 지우고 · build-package.sh 가 꾸러미에 넣는다', () => {
  const un = rd('packaging/offline/uninstall.sh');
  assert.match(un, /systemctl disable --now vmware-portal-sec/);
  assert.match(un, /rm -f \/etc\/systemd\/system\/vmware-portal-sec\.service/);
  assert.match(un, /rm -rf \/var\/lib\/vmware-portal-sec\n  vp_purge_sec_user/, '보안 기록 · 계정은 --purge 일 때만');
  // 이 설치가 만든 계정(설명 · nologin)만 지운다 — install.sh 가 남의 것이라 쓰지 않은 같은 이름의 계정을 지우지 않는다(반증 3-9)
  const fnOf = (n) => un.slice(un.indexOf(`${n}() {`), un.indexOf('\n}\n', un.indexOf(`${n}() {`)) + 2);
  // dbg10 I: 판정은 vp_account_made_here 하나(설명 · 셸) · 남은 그룹 정리는 vp_purge_own_group(여기서는 흉내 — 이 기계의 그룹을 건드리지 않는다)
  const purge = (pw) => spawnSync('bash', ['-c', [
    'set -euo pipefail',
    `getent() { if [[ "$1" == passwd ]]; then ${pw ? `echo ${JSON.stringify(pw)}` : 'return 2'}; else return 2; fi; }`,
    'vp_purge_user() { echo "DEL $1"; }',
    'vp_purge_own_group() { echo "GROUP $1 $2"; }',
    // dbg10 I L6: 판정 · 지우기는 vp_purge_marked_user 하나(포탈 계정과 같은 함수) · 표지는 VP_SEC_MARK
    /^VP_SEC_MARK=.*$/m.exec(un)[0],
    fnOf('vp_account_made_here'), fnOf('vp_purge_marked_user'), /^vp_purge_sec_user\(\) \{.*\}$/m.exec(un)[0], 'vp_purge_sec_user',
  ].join('\n')], { encoding: 'utf8' });
  const own = purge('vmportal-sec:x:991:991:VMware Portal security service:/nonexistent:/sbin/nologin');
  assert.match(own.stdout, /^DEL vmportal-sec$/m);
  assert.match(own.stdout, /^GROUP vmportal-sec 991$/m, '지운 계정의 기본 그룹(gid)을 넘겨 남은 그룹을 본다');
  assert.match(purge('vmportal-sec:x:991:991:VMware Portal security service:/nonexistent:/usr/sbin/nologin').stdout, /^DEL vmportal-sec$/m);
  assert.doesNotMatch(purge('vmportal-sec:x:1001:1001:Alice:/home/a:/bin/bash').stdout, /DEL/);
  assert.doesNotMatch(purge('vmportal-sec:x:991:991:someone else:/nonexistent:/sbin/nologin').stdout, /DEL/);
  // 반증 10회차 L11(m14 생존): 설명은 같고 셸만 다른 계정 — 셸 조건이 없으면 지운다
  const shell = purge('vmportal-sec:x:991:991:VMware Portal security service:/nonexistent:/bin/bash');
  assert.doesNotMatch(shell.stdout, /DEL|GROUP/, '설명이 같아도 로그인 셸이 있으면 지우지 않는다');
  assert.match(shell.stdout, /이 설치가 만든 계정인지 알 수 없어/);
  assert.equal(purge(null).status, 0, '계정이 없으면 조용히');
  assert.equal(purge(null).stdout, '');
  assert.match(rd('packaging/offline/build-package.sh'), /cp "\$SCRIPT_DIR\/vmware-portal-sec\.service" "\$STAGE\/"/);
});

test('⑤ 렌더한 단위 문법(systemd-analyze 가 있으면)', (t) => {
  const has = spawnSync('systemd-analyze', ['--version'], { encoding: 'utf8' });
  if (has.status !== 0) { t.skip('systemd-analyze 없음'); return; }
  const a = runSection({ withSecUnit: true });
  // 렌더한 경로가 실제로 있어야 verify 가 ExecStart 를 본다 — 노드 · main.js 를 가리키게 바꾼다
  const f = path.join(a.unitDir, 'vmware-portal-sec.service');
  const txt = fs.readFileSync(f, 'utf8').replace(/^ExecStart=\S+ /m, `ExecStart=${process.execPath} `).replace(/\/opt\/vmware-portal\/app\/server\/src\/ossec\/service\/main\.js/g, path.join(ROOT, 'server/src/ossec/service/main.js')).replace(/^User=.*$/m, 'User=root').replace(/^Group=.*$/m, 'Group=root');
  fs.writeFileSync(f, txt);
  const r = spawnSync('systemd-analyze', ['verify', '--man=no', f], { encoding: 'utf8' });
  // 러너 OS 의 **다른 단위 파일** 경고는 이 단위의 결함이 아니다 — 다른 경로의 '<파일>:<줄>:' 줄은 뺀다
  // (2026-12-04 CI 실측: 새 판 systemd 가 /usr/lib/systemd/system/xfs_scrub_all.service 등의 'CPUAccounting= has been removed' 를 같이 냈다 · 렌더한 단위는 깨끗).
  const foreign = (l) => /^\/\S+?:\d+:/.test(l) && !l.startsWith(`${f}:`);
  // IPv6 를 끈 커널(샌드박스)에서 systemd 가 내는 환경 경고도 단위의 결함이 아니다 — 2026-12-05 A/B: main 에서도 같은 줄로 실패 · CI(IPv6 있음)는 통과.
  const envWarn = (l) => /^Binding to IPv6 address not available since kernel does not support IPv6\.$/.test(l.trim());
  const bad = `${r.stdout}\n${r.stderr}`.split('\n').filter((l) => l.trim() && !/Special user|is not executable|WorkingDirectory/.test(l) && !foreign(l) && !envWarn(l));
  assert.equal(r.status, 0, bad.join('\n'));
  assert.deepEqual(bad, [], bad.join('\n'));
});
