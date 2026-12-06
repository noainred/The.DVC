/**
 * focusMonUninstall3590.test.js — 디스크 점검 **자동 제거**(v3.82.0 묶음 C ⑨ · 사용자 "모두 넣어서 구현해줘" · 11-20 남은 일 '디스크 점검 제거 단추' · '기존 화면 틀로 바로 구현').
 *  ① 제거 파일 — 문법(sh · dash · bash) · 인자 없음 · root 아님 · 스스로 시한 · 디렉터리는 검사를 지난 것만 · 판본 sha 고정
 *  ② 지우는 함수를 **실제로 돌려서**(임시 파일 — 실제 /etc 를 건드리지 않는다) — 포탈 판본 · 포탈이 쓴 꼴만 지우고 손댄 것 · 심링크 · 다른 종류는 둔다 ·
 *     설치 파일이 쓰는 sudoers 꼴을 그대로 알아본다(설치 파일의 printf 줄을 돌려 만든 파일)
 *  ③ 실행 — sudo 비밀번호 · tty 면 아무것도 올리지 않는다 · 인자 없는 명령 · 표지 해석(경로 → 역할 · 모르는 경로 버림) · 시한 산수 · 실패하면 올린 파일만 지운다
 *  ④ 중앙 — 접수(설치된 곳 · 같은 서버 다른 계정 거절 · 한 서버에 하나) · 엣지 배달은 caps 'uninstall' 에만 · 결과 정제 · 중앙이 준비 줄로 다시 판정(ok · partial · check)
 *  ⑤ 라우트 문(관리자 · 설정 소유자 등급 · 데모 차단 · OTP) · 감사 · 데모 대상 · 웹 글 1:1
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const TMP = [];
const tmpDir = (p) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); TMP.push(d); return d; };
after(() => { for (const d of TMP) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* */ } } });
const DIR = tmpDir('fmun3590-');
process.env.CONFIG_DIR = DIR;
process.env.DATA_SOURCE = 'mock';
process.env.AUTH_ENABLED = 'true';
process.env.SETTINGS_OWNERS = 'own';
process.env.CENTRAL_TOKEN = 'ctok-un-3590';
process.env.FOCUSMON_SSH_KEY = '';
process.env.AUTH_SECRET = 'test-secret-un-3590-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx';
delete process.env.CENTRAL_URL;

const B = await import('../src/focusmon/audit/bundle.js');
const I = await import('../src/focusmon/audit/install.js');
const U = await import('../src/focusmon/audit/uninstall.js');
const A = await import('../src/focusmon/audit/service.js');
const SET = await import('../src/focusmon/audit/settings.js');
const PL = await import('../src/focusmon/audit/places.js');
const Wk = await import('../src/agent/focusMonWorker.js');
const W = await import('../../web/src/views/tools/focusMonAuditInstallText.js');
const { READY_TIMEOUT_MS } = await import('../src/focusmon/collector.js');

const shells = ['sh', 'dash', 'bash'].filter((s) => spawnSync('sh', ['-c', `command -v ${s}`]).status === 0);

test('① 제거 파일 — 문법 · 인자 없음 · root 아님 · 스스로 시한 · 검사를 지난 디렉터리만 · 판본 고정', () => {
  for (const dir of ['', '/opt/dvc/disk-audit']) {
    const s = B.uninstallScript({ dir });
    const f = path.join(tmpDir('fmun-sh-'), 'u.sh'); fs.writeFileSync(f, s);
    for (const sh of shells) assert.equal(spawnSync(sh, ['-n', f]).status, 0, `${sh} 문법 ${dir}`);
    const P = B.pathsFor(dir);
    assert.ok(s.includes(`da_rm ${P.wrapper} ${B.wrapperSha(dir)}`)); assert.ok(s.includes(`da_rm ${P.program} ${B.programSha()}`));
    assert.ok(s.includes(`da_sudoers ${B.SUDOERS_PATH} ${P.wrapper}`));
    assert.ok(s.indexOf('da_sudoers /etc') < s.indexOf(`da_rm ${P.wrapper}`), 'sudoers 를 먼저(규칙이 먼저 사라지게)');
    assert.ok(s.includes(B.selfTimeoutLines(B.UNINSTALL_REMOTE_LIMIT_S, 'uninstall')), '스스로 시한(포탈이 올린 파일 이름일 때만)');
    assert.equal(spawnSync('sh', [f, 'x'], { encoding: 'utf8' }).status, 64, '인자 거절');
    if (process.getuid && process.getuid() !== 0) assert.match(spawnSync('sh', [f], { encoding: 'utf8' }).stdout, /##DU fail not-root/);
  }
  assert.throws(() => B.uninstallScript({ dir: '/tmp/x' }), /규칙/);
  assert.match(B.uninstallScript({ dir: '/opt/dvc/da' }), /\nda_rmdir \/opt\/dvc\/da\n/, '지정 디렉터리는 설치가 만들었고(표지) 비었을 때만 rmdir');
  assert.equal(B.SELF_TIMEOUT_NAMES.uninstall, '.dvc-da-uninstall.*.sh');
});

test('② 지우는 함수를 실제로 돌려서 — 포탈 판본 · 포탈 꼴만 지우고 손댄 것 · 심링크 · 다른 종류는 둔다 · 설치 파일이 쓰는 꼴을 알아본다', () => {
  const d = tmpDir('fmun-run-');
  const W0 = '/opt/dvc/da/dvc-disk-audit';
  // 설치 파일이 sudoers 를 쓰는 printf 줄을 그대로 돌려 만든다(꼴이 바뀌면 이 시험이 잡는다)
  const ins = B.installScript({ dir: '/opt/dvc/da' });
  const a = ins.indexOf("printf '%s\\n' '# 서버 집중 모니터링 디스크 점검"); const b = ins.indexOf('> "$T/sudoers"', a);
  assert.ok(a > 0 && b > a, '설치 파일의 sudoers printf');
  const printf = ins.slice(a, b);
  for (const sh of shells) {
    const run = (cmd) => spawnSync(sh, ['-c', `${B.UNINSTALL_FUNCS}\n${cmd}`], { encoding: 'utf8' }).stdout.trim();
    spawnSync(sh, ['-c', `ACCT=dvcmon; ${printf} > ${d}/s-portal`]);
    fs.copyFileSync(`${d}/s-portal`, `${d}/s-extra`); fs.appendFileSync(`${d}/s-extra`, 'evil ALL=(ALL) NOPASSWD: ALL\n');
    fs.writeFileSync(`${d}/s-space`, `dvcmon ALL=(root) NOPASSWD: ${W0} "" \n`);
    fs.writeFileSync(`${d}/s-other-wrapper`, `dvcmon ALL=(root) NOPASSWD: /usr/local/sbin/dvc-disk-audit ""\n`);
    fs.writeFileSync(`${d}/s-badacct`, `-x ALL=(root) NOPASSWD: ${W0} ""\n`);
    fs.writeFileSync(`${d}/s-comments`, '# only\n');
    fs.rmSync(`${d}/s-link`, { force: true }); fs.symlinkSync(`${d}/s-portal`, `${d}/s-link`);
    assert.equal(run(`da_sudoers ${d}/s-extra ${W0}`), `##DU keep ${d}/s-extra changed`, `${sh} 사람이 더한 규칙`);
    assert.equal(run(`da_sudoers ${d}/s-space ${W0}`), `##DU keep ${d}/s-space changed`);
    assert.equal(run(`da_sudoers ${d}/s-other-wrapper ${W0}`), `##DU keep ${d}/s-other-wrapper changed`, '다른 실행 파일 경로');
    assert.equal(run(`da_sudoers ${d}/s-badacct ${W0}`), `##DU keep ${d}/s-badacct changed`);
    assert.equal(run(`da_sudoers ${d}/s-comments ${W0}`), `##DU keep ${d}/s-comments changed`, '규칙 줄이 없으면 포탈 것이라 단정하지 않는다');
    assert.equal(run(`da_sudoers ${d}/s-link ${W0}`), `##DU keep ${d}/s-link link`);
    assert.equal(run(`da_sudoers ${d}/s-none ${W0}`), `##DU absent ${d}/s-none`);
    assert.ok(fs.existsSync(`${d}/s-portal`) && fs.existsSync(`${d}/s-extra`));
    // 반증 uninstall-1(재현): '#' 뒤에 공백이 없는 줄은 sudoers 지시어 · 규칙이다(#include · #includedir · #<uid>) — 주석으로 건너뛰면 사람이 넣은 규칙째 지웠다
    for (const [n, extra] of [['uid', '#1001 ALL=(ALL) NOPASSWD: ALL'], ['inc', '#include /etc/sudoers.d/extra'], ['incd', '#includedir /etc/sudoers.d/more'], ['at', '@include /x']]) {
      fs.copyFileSync(`${d}/s-portal`, `${d}/s-${n}`); fs.appendFileSync(`${d}/s-${n}`, `${extra}\n`);
      assert.equal(run(`da_sudoers ${d}/s-${n} ${W0}`), `##DU keep ${d}/s-${n} changed`, `${sh} ${extra}`);
    }
    fs.copyFileSync(`${d}/s-portal`, `${d}/s-cmt`); fs.appendFileSync(`${d}/s-cmt`, '# 사람이 적은 메모\n#\n');
    assert.equal(run(`da_sudoers ${d}/s-cmt ${W0}`), `##DU rm ${d}/s-cmt`, `${sh} '# ' 로 시작하는 진짜 주석은 주석`);
    assert.equal(run(`da_sudoers ${d}/s-portal ${W0}`), `##DU rm ${d}/s-portal`, `${sh} 설치 파일이 쓴 꼴은 지운다`);
    assert.ok(!fs.existsSync(`${d}/s-portal`));
    // 파일
    fs.writeFileSync(`${d}/f-same`, 'hello\n'); const sha = spawnSync('sha256sum', [`${d}/f-same`], { encoding: 'utf8' }).stdout.slice(0, 64);
    fs.writeFileSync(`${d}/f-diff`, 'changed\n');
    fs.rmSync(`${d}/f-link`, { force: true }); fs.symlinkSync(`${d}/f-same`, `${d}/f-link`);
    fs.mkdirSync(`${d}/f-dir`, { recursive: true });
    assert.equal(run(`da_rm ${d}/f-diff ${sha}`), `##DU keep ${d}/f-diff changed`);
    assert.equal(run(`da_rm ${d}/f-link ${sha}`), `##DU keep ${d}/f-link link`);
    assert.equal(run(`da_rm ${d}/f-dir ${sha}`), `##DU keep ${d}/f-dir notfile`);
    assert.equal(run(`da_rm ${d}/f-none ${sha}`), `##DU absent ${d}/f-none`);
    assert.equal(run(`da_rm ${d}/f-same ${sha}`), `##DU rm ${d}/f-same`);
    assert.ok(!fs.existsSync(`${d}/f-same`) && fs.existsSync(`${d}/f-diff`) && fs.lstatSync(`${d}/f-link`).isSymbolicLink());
  }
});

test('②-2 디렉터리 — 설치가 만든 폴더(표지)만 지운다 · 미리 있던 폴더 · 다른 파일이 든 폴더 · 링크는 둔다(반증 uninstall-2 재현)', () => {
  const d = tmpDir('fmun-dir-');
  // 설치 파일의 디렉터리 만들기 줄을 그대로 돌린다(이미 있던 폴더에는 표지를 남기지 않는다)
  const ins = B.installScript({ dir: '/opt/dvcmk/da' });   // 디렉터리 규칙을 지나는 경로로 만들고 줄 안의 경로만 시험 폴더로 바꾼다
  // 통합 반증 2차: 만들기 블록은 여러 줄(만들기 전 위쪽 폴더 검사 · '##DI made-dir') — if … fi 를 통째로 돌린다
  const i0 = ins.indexOf('if [ ! -d /opt/dvcmk/da ]; then\n'); const i1 = ins.indexOf('\nfi\n', i0);
  const line = i0 >= 0 && i1 > i0 ? ins.slice(i0, i1 + 3) : null;
  assert.ok(line, '설치 파일의 디렉터리 만들기 블록');
  const mk = (dir, pre = '') => spawnSync('sh', ['-c', `set -eu\n${pre}\n${line.split('/opt/dvcmk/da').join(dir).replace(/-o root -g root /, '')}`], { encoding: 'utf8' });
  fs.mkdirSync(`${d}/pre`);
  const made = mk(`${d}/new`); assert.equal(made.status, 0, made.stderr); assert.equal(mk(`${d}/pre`).status, 0);
  assert.ok(fs.existsSync(`${d}/new/${B.DIR_MARK}`), '새로 만든 폴더에는 표지'); assert.equal(fs.existsSync(`${d}/pre/${B.DIR_MARK}`), false, '미리 있던 폴더에는 표지 없음');
  // 통합 반증 3차 new 10: 표지는 만들기 **앞**(install -d 와 시한 kill 사이에 만든 폴더를 '손대지 않음' 으로 놓치지 않게 — 중앙 touched dir)
  assert.match(made.stdout, /^##DI mkdir$/m, '만들기 전에 알린다'); assert.doesNotMatch(mk(`${d}/pre`).stdout, /##DI mkdir/);
  assert.ok(line.indexOf("echo '##DI mkdir'") > 0 && line.indexOf("echo '##DI mkdir'") < line.indexOf('install -d '), '표지가 install -d 앞');
  assert.equal(I.parseInstallOut(made.stdout).mkDir, true); assert.equal(I.touchedOf(I.parseInstallOut(made.stdout)), 'dir');
  // 통합 반증 2차 new 2-②(재현): NFS · noexec 아래 새 폴더는 만들기 전에 위쪽 폴더로 보고 멈춘다(예전엔 만든 뒤 검사 — '빈 폴더 + 표지' 를 남겼다)
  const nfs = mk(`${d}/onnfs/sub`, 'stat() { if [ "$1" = -f ]; then echo nfs; else command stat "$@"; fi; }');
  assert.equal(nfs.status, 73); assert.match(nfs.stdout, /^##DI fail dir-netfs$/m); assert.equal(fs.existsSync(`${d}/onnfs`), false, 'NFS 아래에는 아무것도 만들지 않는다'); assert.doesNotMatch(nfs.stdout, /##DI mkdir/, '만들지 않았으면 표지도 없다');
  const nx = mk(`${d}/onnx/sub`, 'findmnt() { echo rw,nosuid,noexec; }');
  assert.equal(nx.status, 73); assert.match(nx.stdout, /^##DI fail dir-noexec$/m); assert.equal(fs.existsSync(`${d}/onnx`), false, 'noexec 아래에도');
  fs.mkdirSync(`${d}/full`); fs.writeFileSync(`${d}/full/${B.DIR_MARK}`, 'x'); fs.writeFileSync(`${d}/full/other`, 'y');
  fs.mkdirSync(`${d}/real`); fs.writeFileSync(`${d}/real/${B.DIR_MARK}`, 'x'); fs.symlinkSync(`${d}/real`, `${d}/lnk`);
  for (const sh of shells) {
    const run = (dir) => spawnSync(sh, ['-c', `${B.DA_RMDIR_FUNC}\nda_rmdir ${dir}`], { encoding: 'utf8' }).stdout.trim();
    assert.equal(run(`${d}/pre`), `##DU keepdir ${d}/pre nomark`, `${sh} 미리 있던 폴더`);
    assert.equal(run(`${d}/full`), `##DU keepdir ${d}/full notempty`);
    assert.equal(run(`${d}/lnk`), `##DU keepdir ${d}/lnk link`);
    assert.equal(run(`${d}/none`), '', '없는 폴더는 말없이');
  }
  assert.equal(spawnSync('sh', ['-c', `${B.DA_RMDIR_FUNC}\nda_rmdir ${d}/new`], { encoding: 'utf8' }).stdout.trim(), `##DU rmdir ${d}/new`);
  assert.equal(fs.existsSync(`${d}/new`), false); assert.ok(fs.existsSync(`${d}/pre`) && fs.existsSync(`${d}/full/other`) && fs.existsSync(`${d}/real/${B.DIR_MARK}`));
  // 옛 위치 정리(설치 디렉터리를 바꿔 다시 설치)도 같은 함수 — 미리 있던 옛 지정 폴더를 지우지 않는다(변이 2회차가 찾은 빈 시험)
  const re = B.installScript({ dir: '/opt/dvcnew/da', oldDirs: ['/opt/dvcold/da'] });
  assert.ok(re.includes('da_rmdir /opt/dvcold/da >/dev/null || true') && re.includes('da_rmdir() {'), '옛 위치도 표지가 있을 때만 · 실패해도 설치를 끊지 않는다(set -eu — 반증 2차 uninstall2-2)');
  assert.doesNotMatch(re, /\nrmdir \/opt\/dvcold\/da/);
  // 반증 3차 uninstall3-6: 옛 위치가 기본 경로('')면 포탈 폴더도 제거와 같은 da_rmdir_own(비었을 때만 — 예전 '함수도 싣지 않는다' 는 빈 /usr/local/libexec/dvc 를 영구히 남겼다).
  //   새 프로그램이 그 폴더에 있는 겹침(반증 D1)이 안전한지는 ②-3 이 사본으로 실제로 돌려 본다.
  assert.ok(B.installScript({ dir: '/opt/dvcnew/da', oldDirs: [''] }).includes('\nda_rmdir_own /usr/local/libexec/dvc >/dev/null || true\n'), '옛 위치가 기본 경로면 포탈 폴더 규칙(비었을 때만 · 실패해도 계속)');
  // 반증 2차 uninstall2-3: 포탈 이름의 폴더(기본 경로)는 표지가 있어도 함께 지우고 비었으면 rmdir · 아니면 까닭
  fs.mkdirSync(`${d}/own1`); fs.writeFileSync(`${d}/own1/${B.DIR_MARK}`, 'x');
  fs.mkdirSync(`${d}/own2`); fs.writeFileSync(`${d}/own2/keep`, 'y');
  const own = (dir) => spawnSync('sh', ['-c', `${B.DA_RMDIR_FUNC}\nda_rmdir_own ${dir}`], { encoding: 'utf8' }).stdout.trim();
  assert.equal(own(`${d}/own1`), `##DU rmdir ${d}/own1`, '수정 전: 지정 설치가 남긴 표지 때문에 기본 경로 rmdir 이 말없이 실패했다');
  assert.equal(own(`${d}/own2`), `##DU keepdir ${d}/own2 notempty`);
  assert.match(B.uninstallScript({ dir: '' }), /\nda_rmdir_own \/usr\/local\/libexec\/dvc\n/);
  assert.match(B.uninstallScript({ dir: '/usr/local/libexec/dvc' }), /\nda_rmdir_own \/usr\/local\/libexec\/dvc\n/, '지정 디렉터리로 같은 곳을 골라도 포탈 폴더');
  assert.equal(U.parseUninstallOut('##DU keepdir /usr/local/libexec/dvc notempty\n', '').keepdir, 'notempty', '기본 경로의 까닭도 싣는다');
  // 제거 파일 · 옛 위치 정리 모두 같은 함수(예전엔 늘 rmdir)
  assert.match(B.uninstallScript({ dir: '/opt/dvc/da' }), /\nda_rmdir \/opt\/dvc\/da\n/);
  assert.doesNotMatch(B.uninstallScript({ dir: '/opt/dvc/da' }), /rmdir \/opt\/dvc\/da 2>/);
  const P = U.parseUninstallOut(`##DU keepdir /opt/dvc/da nomark\n##DU keepdir /etc evil\n`, '/opt/dvc/da');
  assert.equal(P.keepdir, 'nomark', '그 작업의 디렉터리 줄만');
  assert.equal(U.parseUninstallOut('##DU keepdir /etc nomark\n', '/opt/dvc/da').keepdir, null);
});

/** 설치 파일의 옛 위치 정리 구간(‘##DI step old’ ~ ‘##DI ok’ 앞) — 사본 경로로 바꿔 실제로 돌린다. */
const oldSection = (src) => { const a = src.indexOf("echo '##DI step old'"); const b = src.indexOf('echo "##DI ok"', a); assert.ok(a > 0 && b > a, '옛 위치 정리 구간'); return src.slice(a, b); };

test('②-3 반증 3차 uninstall3-5 — 옛 파일을 지우지 못해도 set -eu 설치를 끊지 않는다 · rmfail 로 알린다(사본으로 실제로)', (t) => {
  // 지울 수 없는 옛 파일 — root 면 setpriv 로 nobody(65534 — root 소유 0755 폴더 안 파일을 지우지 못한다) · root 가 아니면 폴더를 0555 로
  const s = B.installScript({ dir: '/opt/dvcnew/da', oldDirs: ['/opt/dvcold/da'] });
  const root = !!(process.getuid && process.getuid() === 0);
  if (root && spawnSync('sh', ['-c', 'command -v setpriv']).status !== 0) { t.skip('root 인데 setpriv 가 없어 지울 수 없는 파일을 흉내 내지 못함'); return; }
  // nobody 가 지나갈 수 있어야 한다 — 격리 임시 폴더(TMPDIR)의 위쪽은 0700 이라 root 일 때만 /tmp(1777) 아래에 만든다(끝나면 지운다)
  const d = root ? (() => { const x = fs.mkdtempSync('/tmp/fmun-oldrm-'); TMP.push(x); return x; })() : tmpDir('fmun-oldrm-');
  fs.chmodSync(d, 0o755);
  const old = path.join(d, 'old'); fs.mkdirSync(old, { mode: 0o755 }); fs.chmodSync(old, 0o755);
  fs.writeFileSync(`${old}/rhel_disk_audit.py`, B.programBytes(), { mode: 0o644 });
  fs.writeFileSync(`${old}/dvc-disk-audit`, B.wrapperTextFor(B.pathsFor('/opt/dvcold/da')), { mode: 0o644 });
  const f = path.join(d, 'run.sh');
  fs.writeFileSync(f, `set -eu\n${oldSection(s).split('/opt/dvcold/da').join(old)}\necho '##DI ok'\n`, { mode: 0o644 });
  for (const sh of shells) {
    let r;
    if (root) r = spawnSync('setpriv', ['--reuid=65534', '--regid=65534', '--clear-groups', sh, f], { encoding: 'utf8' });
    else { fs.chmodSync(old, 0o555); try { r = spawnSync(sh, [f], { encoding: 'utf8' }); } finally { fs.chmodSync(old, 0o755); } }
    assert.equal(r.status, 0, `${sh} 수정 전: old_rm 의 rm 실패가 함수의 끝 상태가 되어 set -e 로 여기서 끝났다(rc=1 · '##DI ok' 없음) ${r.stderr}`);
    assert.match(r.stdout, /\n##DI ok\n?$/, `${sh} 설치 파일은 끝까지 간다`);
    for (const x of ['rhel_disk_audit.py', 'dvc-disk-audit']) {
      assert.ok(r.stdout.includes(`##DI old-keep ${old}/${x} rmfail`), `${sh} 지우지 못한 옛 파일은 rmfail 로 알린다 ${x}`);
      assert.ok(fs.existsSync(`${old}/${x}`));
    }
    const pi = I.parseInstallOut(r.stdout);
    assert.equal(pi.ok, true); assert.equal(pi.oldKeep, 2, '중앙은 남긴 옛 파일 수로 센다'); assert.equal(pi.oldRm, 0);
  }
  // 남긴 까닭 낱말은 제거의 것과 같다(changed · link · rmfail — 손대지 않은 판본 · 심링크 · 지우지 못함)
  for (const k of ['changed', 'link', 'rmfail']) { assert.ok(U.UNINSTALL_KEEPS.includes(k)); assert.ok(s.includes(`##DI old-keep $1 ${k}`), k); }
});

/** 3-6 사본 돌리기: 설치 파일의 옛 위치 정리 구간을 포탈 폴더 · /usr/local/sbin 만 임시 폴더로 바꿔 set -eu 로 돌린다. */
const ownRun = (dir, oldDirs, files) => {
  const e = tmpDir('fmun-own-');
  const map = (x) => x.split(B.OWN_DIR).join(`${e}/libexec/dvc`).split('/usr/local/sbin').join(`${e}/sbin`);
  fs.mkdirSync(`${e}/libexec/dvc`, { recursive: true }); fs.mkdirSync(`${e}/sbin`);
  for (const [p, c] of files) fs.writeFileSync(map(p), c);
  const r = spawnSync('sh', ['-c', `set -eu\n${map(oldSection(B.installScript({ dir, oldDirs })))}\necho '##DI ok'`], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /##DI ok/);
  return { e, has: (p) => fs.existsSync(map(p)) };
};

test('②-4 반증 3차 uninstall3-6 — 옛 위치가 기본 경로(\'\')면 옛 두 파일과 빈 포탈 폴더까지 지운다 · 공용 /usr/local/sbin 은 두기(사본으로 실제로)', () => {
  const P0 = B.pathsFor('');
  const o = ownRun('/opt/dvcnew/da', [''], [[P0.program, B.programBytes()], [P0.wrapper, B.WRAPPER_TEXT]]);
  assert.equal(o.has(P0.program) || o.has(P0.wrapper), false);
  assert.equal(o.has(B.OWN_DIR), false, '수정 전: 기본 경로의 폴더는 rmdir 하지 않아 빈 /usr/local/libexec/dvc 가 영구히 남았다');
  assert.ok(o.has('/usr/local/sbin'), '공용 폴더는 지우지 않는다');
});

test('②-5 반증 3차 uninstall3-6 — 옛 위치가 지정 디렉터리로 고른 포탈 폴더(표지 없음)도 비었으면 지운다 · 반증 D1 겹침(새 프로그램이 그 폴더)은 notempty 로 남는다', () => {
  const P0 = B.pathsFor(''); const PO = B.pathsFor(B.OWN_DIR);
  let o = ownRun('/opt/dvcnew/da', [B.OWN_DIR], [[PO.program, B.programBytes()], [PO.wrapper, B.wrapperTextFor(PO)]]);
  assert.equal(o.has(B.OWN_DIR), false, '수정 전: da_rmdir 이라 표지가 없으면(nomark) 포탈 폴더가 남았다 — 제거 쪽(da_rmdir_own)과 달랐다');
  // 반증 D1 겹침(기본 경로 ↔ 지정 /usr/local/libexec/dvc): 방금 놓은 파일 · 폴더를 지우지 않는다(안전 — 수정 전에도 같았다)
  o = ownRun(B.OWN_DIR, [''], [[PO.program, B.programBytes()], [PO.wrapper, B.wrapperTextFor(PO)], [P0.wrapper, B.WRAPPER_TEXT]]);
  assert.ok(o.has(PO.program) && o.has(PO.wrapper) && o.has(B.OWN_DIR), '새 설치(같은 폴더)는 그대로'); assert.equal(o.has(P0.wrapper), false, '옛 실행 파일만 지움');
  o = ownRun('', [B.OWN_DIR], [[P0.program, B.programBytes()], [P0.wrapper, B.WRAPPER_TEXT], [PO.wrapper, B.wrapperTextFor(PO)]]);
  assert.ok(o.has(P0.program) && o.has(P0.wrapper) && o.has(B.OWN_DIR), '반대 방향도 새 프로그램 · 폴더는 그대로'); assert.equal(o.has(PO.wrapper), false);
  assert.ok(B.installScript({ dir: '/opt/dvcnew/da', oldDirs: ['/opt/dvcold/da'] }).includes('\nda_rmdir /opt/dvcold/da >/dev/null || true\n'), '그 밖의 지정 디렉터리는 예전처럼 표지가 있을 때만');
});

test('③ 실행 — sudo 비밀번호 · tty 면 올리지 않는다 · 인자 없는 명령 · 표지 → 역할 · 시한 산수 · 실패하면 올린 파일만 지운다', async () => {
  I._resetInstallForTest();
  const T = { id: 'fm-aaaaaaaa01', name: 'kr-db-01', host: '10.1.0.1', port: 22, username: 'dvcmon' };
  const KEYS = { keyInfo: () => ({ fingerprint: 'SHA256:focuskeyfp' }), privateKeyForConnect: () => 'FOCUS-PEM' };
  const credOk = () => ({ state: 'ok', src: 'server', acct: 'dvcadmin', key: 'kr-install', auth: { username: 'dvcadmin', privateKey: 'INSTALL-PEM', passphrase: '', fingerprint: 'SHA256:installfp' } });
  const P0 = B.pathsFor('');
  const notInst = ['##DR 1', '##DR py 3.6.8', `##DR file ${P0.program} - -`, `##DR file ${P0.wrapper} - -`, ...B.dirsToCheck(P0).all.map((dd) => `##DR dir ${dd} 0:0:755`), '##DR sudo no', '##DR end'].join('\n');
  const fake = ({ priv = 'sudo', out = `##DU step sudoers\n##DU rm ${B.SUDOERS_PATH}\n##DU step files\n##DU rm ${P0.wrapper}\n##DU rm ${P0.program}\n##DU ok\n##DU rc 0`, execThrow = null } = {}) => {
    const log = { execs: [], writes: [] };
    const connect = async (_o, fn) => fn({
      exec: async (cmd) => { log.execs.push(cmd); if (cmd === I.PRIV_COMMAND) return { stdout: `##DI priv ${priv}\n` }; if (cmd.includes('##DR 1')) return { stdout: notInst }; if (execThrow && cmd.includes('.dvc-da-uninstall.') && cmd.includes('/bin/sh')) throw execThrow; return { stdout: out }; },
      writeFile: async (p, c, m) => { log.writes.push({ p, m, c }); },
    });
    return { connect, log };
  };
  let f = fake({ priv: 'no' });
  let r = await U.uninstallOnce(T, { keys: KEYS, connect: f.connect, credOf: credOk, expect: { dir: '' } });
  assert.equal(r.uninstall.code, 'sudo-password'); assert.equal(f.log.writes.length, 0, '아무것도 올리지 않는다');
  f = fake({ priv: 'tty' });
  assert.equal((await U.uninstallOnce(T, { keys: KEYS, connect: f.connect, credOf: credOk, expect: { dir: '' } })).uninstall.code, 'sudo-tty');
  f = fake();
  r = await U.uninstallOnce(T, { keys: KEYS, connect: f.connect, credOf: credOk, expect: { dir: '', program: B.programSha() } });
  assert.equal(r.uninstall.code, 'ok', JSON.stringify(r.uninstall)); assert.deepEqual(r.uninstall.removed, { sudoers: true, wrapper: true, program: true });
  assert.equal(f.log.writes.length, 1); assert.match(f.log.writes[0].p, U.UNINSTALL_FILE_RE); assert.equal(f.log.writes[0].m, 0o600);
  assert.equal(f.log.writes[0].c, B.uninstallScript({ dir: '' }), '올린 파일은 그 디렉터리의 제거 파일 그대로');
  const cmd = f.log.execs.find((x) => x.includes('.dvc-da-uninstall.'));
  assert.match(cmd, /^sudo -n \/bin\/sh "\$HOME\/\.dvc-da-uninstall\.[0-9a-f]{16}\.sh"; echo "##DU rc \$\?"; rm -f "\$HOME\/\.dvc-da-uninstall\.[0-9a-f]{16}\.sh"$/, '인자 없음 · 같은 명령 끝에서 지움');
  // 손댄 것이 있으면 partial(남긴 까닭은 정해 둔 이름만)
  f = fake({ out: `##DU step sudoers\n##DU keep ${B.SUDOERS_PATH} changed\n##DU step files\n##DU rm ${P0.wrapper}\n##DU keep ${P0.program} weird\n##DU keep /etc/passwd changed\n##DU ok\n##DU rc 0` });
  r = await U.uninstallOnce(T, { keys: KEYS, connect: f.connect, credOf: credOk, expect: { dir: '' } });
  assert.equal(r.uninstall.code, 'partial'); assert.deepEqual(r.uninstall.kept, { sudoers: 'changed', program: 'changed' }, '모르는 까닭 · 모르는 경로는 싣지 않는다');
  // 원격 시한(124) · exec 시한 → 올린 파일만 지운다
  f = fake({ out: '##DU step sudoers\n##DU rc 124' });
  assert.equal((await U.uninstallOnce(T, { keys: KEYS, connect: f.connect, credOf: credOk, expect: { dir: '' } })).uninstall.code, 'timeout');
  f = fake({ execThrow: new Error('exec 타임아웃') });
  r = await U.uninstallOnce(T, { keys: KEYS, connect: f.connect, credOf: credOk, expect: { dir: '' } });
  assert.equal(r.uninstall.code, 'timeout'); assert.ok(f.log.execs.some((x) => /^rm -f "\$HOME\/\.dvc-da-uninstall\.[0-9a-f]{16}\.sh"$/.test(x)), '올린 파일만 지운다');
  // 판본 · 디렉터리 · 계정
  assert.equal((await U.uninstallOnce(T, { keys: KEYS, connect: f.connect, credOf: credOk, expect: { dir: '', program: 'f'.repeat(64) } })).uninstall.code, 'version');
  assert.equal((await U.uninstallOnce(T, { keys: KEYS, connect: f.connect, credOf: credOk, expect: { dir: '/tmp/x' } })).uninstall.code, 'bad-dir');
  assert.equal((await U.uninstallOnce(T, { keys: KEYS, connect: f.connect, credOf: () => ({ state: 'feature' }), expect: { dir: '' } })).uninstall.code, 'cred');
  // 시한 산수: 단계 합 ≤ 서버당 시한 · 원격 시한 + KILL 유예 < 제거 exec 시한
  assert.ok(U.UNINSTALL_BUDGET.total <= U.UNINSTALL_TIMEOUT_MS, `${U.UNINSTALL_BUDGET.total} ≤ ${U.UNINSTALL_TIMEOUT_MS}`);
  assert.ok((B.UNINSTALL_REMOTE_LIMIT_S + B.REMOTE_KILL_S) * 1000 < U.UNINSTALL_EXEC_MS);
  assert.ok(READY_TIMEOUT_MS > 0);
  // 표지 해석 — 순수
  const p = U.parseUninstallOut(`##DU rm ${B.SUDOERS_PATH}\n##DU absent ${P0.program}\n##DU keep ${P0.wrapper} link\n##DU rmdir /usr/local/libexec/dvc\n##DU fail nope\n##DU rc 3`, '');
  assert.deepEqual({ removed: p.removed, absent: p.absent, kept: p.kept, rmdir: p.rmdir, fail: p.fail, rc: p.rc }, { removed: { sudoers: true }, absent: { program: true }, kept: { wrapper: 'link' }, rmdir: true, fail: 'other', rc: 3 });
});

test('④ 중앙 — 접수 · 엣지 배달은 caps uninstall 에만 · 결과 정제 · 준비 줄로 다시 판정', async () => {
  A._resetForTest(); SET._resetForTest();
  assert.equal(SET.saveInstallDir('/opt/dvc/disk-audit', { by: 'own' }).ok, true);
  const te = { id: 'fm-eeeeeeee02', name: 'pl-db-02', host: '10.48.0.2', port: 22, username: 'dvcmon', agent: 'edge-pl' };
  const mine = new Map([[te.id, te]]);
  A.handleEdgeAudit('edge-pl', mine, { cred: { [te.id]: { state: 'ok', src: 'corp', acct: 'pl-ops', key: 'pl-common' } } }, Date.now());
  const r = A.requestUninstall(te, { by: 'own' });
  assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.dir, '/opt/dvc/disk-audit', '설치된 곳을 모르면 설정의 디렉터리');
  assert.equal(A.requestUninstall(te, { by: 'own' }).code, 'busy');
  assert.equal(A.requestInstall(te, { by: 'own' }).code, 'busy', '같은 서버의 설치와 겹치지 않는다');
  // 옛 엣지(caps 에 uninstall 없음)에는 내려보내지 않는다 — 모르는 작업 종류를 점검 실행으로 읽는다
  const old = A.handleEdgeAudit('edge-pl', mine, { caps: ['install', 'prep'], cred: { [te.id]: { state: 'ok', acct: 'pl-ops' } } }, Date.now() + 500);
  assert.equal(old.jobs.length, 0);
  const out = A.handleEdgeAudit('edge-pl', mine, { caps: ['install', 'prep', 'uninstall'], cred: { [te.id]: { state: 'ok', acct: 'pl-ops' } } }, Date.now() + 1000);
  const job = out.jobs.find((j) => j.mode === 'uninstall');
  assert.ok(job); assert.equal(job.expect.dir, '/opt/dvc/disk-audit'); assert.deepEqual(job.expect.cands, ['/opt/dvc/disk-audit']);
  assert.ok(Array.isArray(out.known), 'root 작업을 싣는 응답에는 맡은 서버 목록');
  // 결과 정제
  const c = A.cleanEdgeResult({ mode: 'uninstall', ok: true, kind: 'done', uninstall: { code: 'lost', removed: { sudoers: true, evil: true }, kept: { wrapper: 'x', program: 'link' }, acct: 'a b<' } });
  assert.equal(c.uninstall.code, 'unreachable', "'lost' 는 중앙만 적는다"); assert.deepEqual(c.uninstall.removed, { sudoers: true }); assert.deepEqual(c.uninstall.kept, { program: 'link' }); assert.equal(c.uninstall.acct, '');
  // 다시 판정 — 노드가 ok 라고 해도 준비 줄이 설치 안 됨일 때만 ok
  const P = B.pathsFor('/opt/dvc/disk-audit');
  const notInst = ['##DR 1', '##DR py 3.6.8', `##DR file ${P.program} - -`, `##DR file ${P.wrapper} - -`, ...B.dirsToCheck(P).all.map((d) => `##DR dir ${d} 0:0:755`), '##DR sudo no', '##DR end'];
  const stillInst = ['##DR 1', '##DR py 3.6.8', `##DR file ${P.program} ${B.programSha()} 0:0:644`, `##DR file ${P.wrapper} ${B.wrapperSha(P.dir)} 0:0:755`, ...B.dirsToCheck(P).all.map((d) => `##DR dir ${d} 0:0:755`), '##DR sudo ok', '##DR end'];
  A.handleEdgeAudit('edge-pl', mine, { caps: ['uninstall'], results: [{ runId: r.runId, result: { mode: 'uninstall', ok: true, kind: 'done', dir: P.dir, ready: stillInst, uninstall: { code: 'ok', step: 4, acct: 'pl-ops', removed: { sudoers: true } } } }] }, Date.now() + 3000);
  await new Promise((x) => setTimeout(x, 50));
  let rec = A.readinessOf(te.id);
  assert.equal(rec.lastUninstall.code, 'partial', '수정 전(가정): 노드의 ok 를 그대로 믿으면 남은 파일을 지웠다고 적는다'); assert.equal(rec.state, 'ready');
  const r2 = A.requestUninstall(te, { by: 'own', now: Date.now() + 4000 });
  assert.equal(r2.dir, '/opt/dvc/disk-audit');
  A.handleEdgeAudit('edge-pl', mine, { caps: ['uninstall'], cred: { [te.id]: { state: 'ok', acct: 'pl-ops' } } }, Date.now() + 5000);
  A.handleEdgeAudit('edge-pl', mine, { caps: ['uninstall'], results: [{ runId: r2.runId, result: { mode: 'uninstall', ok: true, kind: 'done', dir: P.dir, ready: notInst, uninstall: { code: 'ok', step: 4, removed: { sudoers: true, wrapper: true, program: true } } } }] }, Date.now() + 6000);
  await new Promise((x) => setTimeout(x, 50));
  rec = A.readinessOf(te.id);
  assert.equal(rec.lastUninstall.code, 'ok'); assert.equal(rec.state, 'notinstalled'); assert.equal(rec.dir, null, '설치 안 됨이면 설치된 곳을 지운다');
  // 반증 uninstall-3(재현): 파이썬이 없거나 낮아도 두 파일이 없으면 지운 것(예전엔 readyState 가 nopy 를 먼저 말해 늘 partial · 설치 위치가 남았다)
  const again = async (ready, uninstall, at) => {
    const rr = A.requestUninstall(te, { by: 'own', now: at });
    A.handleEdgeAudit('edge-pl', mine, { caps: ['uninstall'], cred: { [te.id]: { state: 'ok', acct: 'pl-ops' } } }, at + 100);
    A.handleEdgeAudit('edge-pl', mine, { caps: ['uninstall'], results: [{ runId: rr.runId, result: { mode: 'uninstall', ok: true, kind: 'done', dir: P.dir, ready, uninstall } }] }, at + 200);
    await new Promise((x) => setTimeout(x, 50));
    return A.readinessOf(te.id);
  };
  for (const [i, py] of [['##DR py -'], ['##DR py 3.4.10']].entries()) {
    rec = await again(notInst.map((l) => (l.startsWith('##DR py') ? py[0] : l)), { code: 'ok', removed: { wrapper: true, program: true } }, Date.now() + 10_000 + i * 2000);
    assert.equal(rec.lastUninstall.code, 'ok', py[0]); assert.equal(rec.state, 'notinstalled'); assert.equal(rec.dir, null);
  }
  rec = await again(notInst.filter((l) => l !== '##DR end'), { code: 'ok' }, Date.now() + 20_000);
  assert.equal(rec.lastUninstall.code, 'check', '출력이 잘렸으면 모름(partial 이라 단정하지 않는다)');
  // 반증 uninstall-4(재현): 노드의 partial(손댄 sudoers 를 둠)은 준비 줄이 없어도 그대로
  rec = await again([], { code: 'partial', kept: { sudoers: 'changed' } }, Date.now() + 30_000);
  assert.equal(rec.lastUninstall.code, 'partial'); assert.deepEqual(rec.lastUninstall.kept, { sudoers: 'changed' });
  // 반증 2차 uninstall2-1(재현): 두 파일 가운데 하나만 남아 '설치 안 됨' 으로 보여도 설치 위치를 잊지 않는다 · 제거는 설정이 아니라 그 위치를 겨눈다
  SET.saveInstallDir('/opt/dvc/other', { by: 'own' });   // 설정을 바꿨다
  const half = ['##DR 1', '##DR py 3.6.8', `##DR file ${P.program} - -`, `##DR file ${P.wrapper} ${B.wrapperSha(P.dir)} 0:0:755`, ...B.dirsToCheck(P).all.map((x) => `##DR dir ${x} 0:0:755`), '##DR sudo ok', '##DR end'];
  rec = await again(half, { code: 'partial', kept: { wrapper: 'changed' } }, Date.now() + 40_000);
  assert.equal(rec.state, 'notinstalled'); assert.equal(rec.dir, '/opt/dvc/disk-audit', '남은 파일이 있으면 설치 위치를 둔다');
  { const rq = A.requestUninstall(te, { by: 'own', now: Date.now() + 50_000 });
    assert.equal(rq.dir, '/opt/dvc/disk-audit', '수정 전: 설정의 다른 디렉터리를 겨눠 남은 규칙 · 실행 파일을 지우지 못하고 \'손댐\' 이라 알렸다');
    A.handleEdgeAudit('edge-pl', mine, { caps: ['uninstall'], cred: { [te.id]: { state: 'ok', acct: 'pl-ops' } } }, Date.now() + 50_100);   // 그 작업을 끝내 둔다(뒤 단언이 busy 를 보지 않게)
    A.handleEdgeAudit('edge-pl', mine, { caps: ['uninstall'], results: [{ runId: rq.runId, result: { mode: 'uninstall', ok: true, kind: 'done', dir: P.dir, ready: notInst, uninstall: { code: 'ok' } } }] }, Date.now() + 50_200);
    await new Promise((x) => setTimeout(x, 50)); }
  SET.saveInstallDir('/opt/dvc/disk-audit', { by: 'own' });
  // 변이 3회차(마지막 설치 위치): 설치 뒤 두 파일만 손으로 지워져 설치 위치를 잊었어도(sudoers 줄은 남음 — 그 위치의 래퍼를 가리킨다)
  //   제거는 (제거보다 새) 마지막 설치의 디렉터리를 겨눈다 — 설정을 바꿨으면 설정 쪽에서는 남은 규칙을 '손댐' 으로 본다
  { const t0 = Date.now() + 60_000;
    const ri = A.requestInstall(te, { by: 'own', now: t0 });
    assert.equal(ri.ok, true, JSON.stringify(ri));
    A.handleEdgeAudit('edge-pl', mine, { caps: ['install', 'uninstall'], cred: { [te.id]: { state: 'ok', acct: 'pl-ops' } } }, t0 + 100);
    A.handleEdgeAudit('edge-pl', mine, { caps: ['install', 'uninstall'], results: [{ runId: ri.runId, result: { mode: 'install', ok: true, kind: 'done', dir: P.dir, ready: stillInst, install: { code: 'ok', step: 7, acct: 'pl-ops' } } }] }, t0 + 200);
    await new Promise((x) => setTimeout(x, 50));
    assert.equal(A.readinessOf(te.id).lastInstall.ok, true); assert.equal(A.readinessOf(te.id).dir, P.dir);
    const sudoOnly = notInst.map((l) => (l.startsWith('##DR sudo') ? '##DR sudo ok' : l));
    const rc = A.requestAudit(te, { mode: 'check', by: 'own', now: t0 + 200_000 });
    assert.equal(rc.ok, true, JSON.stringify(rc));
    A.handleEdgeAudit('edge-pl', mine, { caps: ['install', 'uninstall'], cred: { [te.id]: { state: 'ok', acct: 'pl-ops' } } }, t0 + 200_100);
    A.handleEdgeAudit('edge-pl', mine, { caps: ['install', 'uninstall'], results: [{ runId: rc.runId, result: { mode: 'check', ok: true, kind: 'done', dir: P.dir, ready: sudoOnly } }] }, t0 + 200_200);
    await new Promise((x) => setTimeout(x, 50));
    assert.equal(A.readinessOf(te.id).dir, null, '두 파일이 없으면 설치 위치를 잊는다(전제)');
    SET.saveInstallDir('/opt/dvc/other', { by: 'own' });
    const rq = A.requestUninstall(te, { by: 'own', now: t0 + 300_000 });
    assert.equal(rq.dir, '/opt/dvc/disk-audit', '설치 위치를 잊었으면 마지막 설치의 디렉터리(설정 아님)');
    A.handleEdgeAudit('edge-pl', mine, { caps: ['uninstall'], cred: { [te.id]: { state: 'ok', acct: 'pl-ops' } } }, t0 + 300_100);
    A.handleEdgeAudit('edge-pl', mine, { caps: ['uninstall'], results: [{ runId: rq.runId, result: { mode: 'uninstall', ok: true, kind: 'done', dir: P.dir, ready: notInst, uninstall: { code: 'ok' } } }] }, t0 + 300_200);
    await new Promise((x) => setTimeout(x, 50));
    const rq2 = A.requestUninstall(te, { by: 'own', now: t0 + 400_000 });
    assert.equal(rq2.dir, '/opt/dvc/other', '제거가 마지막 설치보다 새로우면 설정의 디렉터리');
    A.handleEdgeAudit('edge-pl', mine, { caps: ['uninstall'], cred: { [te.id]: { state: 'ok', acct: 'pl-ops' } } }, t0 + 400_100);
    A.handleEdgeAudit('edge-pl', mine, { caps: ['uninstall'], results: [{ runId: rq2.runId, result: { mode: 'uninstall', ok: true, kind: 'done', dir: '/opt/dvc/other', ready: [], uninstall: { code: 'ok' } } }] }, t0 + 400_200);
    await new Promise((x) => setTimeout(x, 50));
    SET.saveInstallDir('/opt/dvc/disk-audit', { by: 'own' }); }
  // 디렉터리를 둔 까닭은 정제를 지나 기록까지
  assert.equal(A.cleanEdgeResult({ mode: 'uninstall', ok: true, kind: 'done', uninstall: { code: 'ok', keepdir: 'nomark' } }).uninstall.keepdir, 'nomark');
  assert.equal(A.cleanEdgeResult({ mode: 'uninstall', ok: true, kind: 'done', uninstall: { code: 'ok', keepdir: 'evil' } }).uninstall.keepdir, null);
  // 같은 서버로 보이는 다른 계정 항목이 있으면 거절(sudoers 하나)
  const peer = { ...te, id: 'fm-eeeeeeee03', username: 'other' };
  assert.equal(A.requestUninstall(te, { by: 'own', peers: [te, peer], now: Date.now() + 7000 }).code, 'host-shared');
  // 엣지는 caps 에 uninstall 을 싣는다 · not-mine 거절
  assert.ok(Wk.EDGE_AUDIT_CAPS.includes('uninstall'));
  SET.saveInstallDir('', { by: 'own' });
});

test('⑤ 라우트 문(관리자 · 설정 소유자 등급 · 데모 차단) · 감사 · 데모 대상 · 웹 글 1:1', async () => {
  A._resetForTest(); SET._resetForTest(); SET.saveInstallDir('', { by: 'own' });
  const express = (await import('express')).default;
  const { api } = await import('../src/routes/api.js');
  const svc = await import('../src/focusmon/service.js');
  const { auditEntriesWithAction } = await import('../src/audit.js');
  const users = { own: { username: 'own', role: 'admin', scope: null }, adm: { username: 'adm', role: 'admin', scope: null }, op: { username: 'op', role: 'operator', scope: null },
    demoOwn: { username: 'own', role: 'admin', scope: null, demoGuest: true } };
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => { req.user = users[req.headers['x-test-user'] || 'own']; next(); });
  app.use('/api', api);
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${srv.address().port}`;
  const call = async (who, body) => { const r = await fetch(`${base}/api/tools/focus-mon/audit/uninstall`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-test-user': who }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => null) }; };
  try {
    assert.equal((await call('op', { ids: ['fm-d0000000'] })).status, 403);
    const a = await call('adm', { ids: ['fm-d0000000'] }); assert.equal(a.status, 403); assert.equal(a.body.requiredOwner, true, '설정 소유자 등급 문');
    const d = await call('demoOwn', { ids: ['fm-d0000000'] }); assert.equal(d.status, 403); assert.match(String(d.body.reason), /데모 계정/);
    const ok = await call('own', { ids: ['fm-d0000000', 'fm-nope0000'] });
    assert.equal(ok.status, 200, JSON.stringify(ok.body)); assert.equal(ok.body.results.find((x) => x.id === 'fm-nope0000').code, 'not-found');
    assert.ok(ok.body.results.find((x) => x.id === 'fm-d0000000').ok, JSON.stringify(ok.body.results));
    assert.ok(auditEntriesWithAction('focus-mon.audit.uninstall').length >= 1);
    assert.equal((await call('own', { ids: [] })).status, 400);
    const g = await fetch(`${base}/api/tools/focus-mon/audit`, { headers: { 'x-test-user': 'own' } }).then((x) => x.json());
    assert.deepEqual(g.install.uninstallCodes, [...U.UNINSTALL_CODES]);
  } finally { svc.stopFocusMon(); srv.close(); }
  // 웹 글 1:1
  assert.deepEqual(Object.keys(W.UNINSTALL_CODE_TEXT).sort(), [...U.UNINSTALL_CODES].sort());
  assert.deepEqual(Object.keys(W.UNINSTALL_ROLE_TEXT).sort(), [...U.UNINSTALL_ROLES].sort());
  assert.deepEqual(Object.keys(W.UNINSTALL_KEEP_TEXT).sort(), [...U.UNINSTALL_KEEPS].sort());
  assert.deepEqual(Object.keys(W.UNINSTALL_KEEPDIR_TEXT).sort(), [...U.UNINSTALL_KEEPDIR].sort());
  assert.match(W.uninstallResultText({ code: 'ok', keepdir: 'nomark' }).sub, /설치가 만든 폴더가 아니라/);
  assert.equal(W.uninstallRowState({ ready: { state: 'notinstalled' } }, { state: 'ok' }).can, true, '반증 uninstall-6: 설치 안 됨으로 보여도 남은 실행 파일 · 규칙을 지울 길은 연다');
  const t = W.uninstallResultText({ code: 'partial', removed: { wrapper: true }, kept: { sudoers: 'changed' } });
  assert.equal(t.tone, 'warn'); assert.match(t.sub, /지움: 실행 파일/); assert.match(t.sub, /sudoers 한 줄: 포탈이 놓은 것과 달라/);
  assert.equal(W.lastActionOf({ lastInstall: { at: 1, code: 'ok' }, lastUninstall: { at: 2, code: 'ok' } }).kind, 'uninstall');
  assert.equal(W.lastActionOf({ lastInstall: { at: 3, code: 'ok' }, lastUninstall: { at: 2, code: 'ok' } }).kind, 'install');
  assert.equal(W.uninstallRowState({ ready: { state: 'notinstalled' } }, { state: 'ok' }).gone, true, '설치 안 됨으로 보이는 서버(안내 글)');
  assert.equal(W.uninstallRowState({ ready: null }, { state: 'ok' }).can, true, '모르면 막지 않는다(노드가 파일을 보고 판단)');
  assert.equal(W.uninstallRowState({ ready: { state: 'ready' }, job: { mode: 'run' } }, { state: 'ok' }).can, false);
});

/* ── 묶음 C 반증 3차(uninstall3-1 ~ 3-3) — '포탈 파일을 마지막으로 본 위치'(rec.lastDir) 하나 · 제거가 겨눌 곳은 uninstallTargetOf 하나 ── */
const R3A = '/opt/dvc/disk-audit'; const R3B = '/opt/dvc/other';
/** 통합 반증 3차(위치 목록): 가장 최근에 확인된 곳(places 의 첫 'seen' — 반증 3차의 lastDir 자리) · 한 곳의 줄. */
const seenOf = (rec) => PL.placesOf(rec).find((x) => x.how === 'seen') || null;
const placeAt = (rec, dir) => PL.placesOf(rec).find((x) => x.dir === dir) || null;
const r3Lines = (dir, { prog = true, wrap = true } = {}) => {
  const P = B.pathsFor(dir);
  return ['##DR 1', '##DR py 3.6.8', prog ? `##DR file ${P.program} ${B.programSha()} 0:0:644` : `##DR file ${P.program} - -`,
    wrap ? `##DR file ${P.wrapper} ${B.wrapperSha(P.dir)} 0:0:755` : `##DR file ${P.wrapper} - -`, ...B.dirsToCheck(P).all.map((x) => `##DR dir ${x} 0:0:755`), '##DR sudo ok', '##DR end'];
};
/** 준비 줄에서 그 디렉터리 줄만 '없음' 으로(통합 반증 4차 N4 — 두 파일과 디렉터리까지 없음). */
const r3NoDir = (lines, dir) => lines.map((l) => (l.startsWith(`##DR dir ${dir} `) ? `##DR dir ${dir} -` : l));
const R3_AGENT = 'edge-r3';
const r3T = (k) => ({ id: `fm-r3000${k}`, name: `r3-${k}`, host: `10.77.0.${k}`, port: 22, username: 'dvcmon', agent: R3_AGENT });
/** 엣지 동기화 한 번(설치 계정 보고 + 결과) — caps 에 'uninstall' 이 없으면 제거 작업을 받아 가지 않는다(옛 엣지). */
const r3Sync = (t, now, { results = [], caps = ['install', 'uninstall'] } = {}) => A.handleEdgeAudit(R3_AGENT, new Map([[t.id, t]]), { caps, cred: { [t.id]: { state: 'ok', src: 'corp', acct: 'ops', key: 'k' } }, results }, now);
const r3Done = async (t, runId, result, now) => { r3Sync(t, now, { results: [{ runId, result }] }); await new Promise((x) => setTimeout(x, 30)); };
/** 공통 전제(r3 문서): 설정 A 에서 설치 ok → 두 파일만 손으로 지워짐(sudoers 는 A 를 가리킴) → 준비 확인(rec.dir=null) → 설정을 B 로. */
async function r3Setup(t, t0) {
  SET.saveInstallDir(R3A, { by: 'own' });
  r3Sync(t, t0);
  const ri = A.requestInstall(t, { by: 'own', now: t0 + 10 });
  assert.equal(ri.ok, true, JSON.stringify(ri));
  await r3Done(t, ri.runId, { mode: 'install', ok: true, kind: 'done', dir: R3A, ready: r3Lines(R3A), install: { code: 'ok', step: 7, acct: 'ops' } }, t0 + 20);
  assert.equal(A.readinessOf(t.id).dir, R3A);
  const rc = A.requestAudit(t, { mode: 'check', by: 'own', now: t0 + 100_000 });
  assert.equal(rc.ok, true, JSON.stringify(rc));
  await r3Done(t, rc.runId, { mode: 'check', ok: true, kind: 'done', dir: R3A, ready: r3Lines(R3A, { prog: false, wrap: false }) }, t0 + 100_100);
  assert.equal(A.readinessOf(t.id).dir, null, '전제: 두 파일이 없으면 지금 준비 상태의 위치는 모름');
  SET.saveInstallDir(R3B, { by: 'own' });
}

const r3Base = Date.now() + 10 * 3600_000;

test('⑥-1 반증 3차 uninstall3-1 [1] — 첫 제거가 접속하지 못함(unreachable) → 다시 누른 제거도 마지막으로 본 곳 A(설정 B 아님)', async () => {
  A._resetForTest(); SET._resetForTest();
  const t = r3T(1); const t0 = r3Base; await r3Setup(t, t0);
  r3Sync(t, t0 + 200_000);
  const u = A.requestUninstall(t, { by: 'own', now: t0 + 200_010 });
  assert.equal(u.dir, R3A, JSON.stringify(u));
  await r3Done(t, u.runId, { mode: 'uninstall', ok: false, kind: 'not-ready', dir: R3A, ready: [], uninstall: { code: 'unreachable', step: 1 } }, t0 + 200_100);
  assert.equal(A.readinessOf(t.id).lastUninstall.code, 'unreachable');
  r3Sync(t, t0 + 300_000);
  const u2 = A.requestUninstall(t, { by: 'own', now: t0 + 300_010 });
  assert.equal(u2.dir, R3A, '수정 전: 실패한 제거가 더 새로워 마지막 설치 기억이 꺼지고 설정 B 를 겨눴다');
  assert.equal(u2.basis, 'last');
  SET.saveInstallDir('', { by: 'own' });
});

test('⑥-2 반증 3차 uninstall3-1 [1b] — 첫 제거를 엣지가 받아 가지 않음(lost) → 다시 누른 제거도 A', async () => {
  A._resetForTest(); SET._resetForTest();
  const t = r3T(2); const t0 = r3Base; await r3Setup(t, t0);
  r3Sync(t, t0 + 200_000);
  const u = A.requestUninstall(t, { by: 'own', now: t0 + 200_010 });
  assert.equal(u.dir, R3A);
  r3Sync(t, t0 + 200_020, { caps: ['install'] });   // 옛 엣지(caps 에 uninstall 없음) — 받아 가지 않는다
  const late = t0 + 200_010 + A.DELIVER_TTL_MS + 60_000;
  r3Sync(t, late);
  assert.equal(A.readinessOf(t.id).lastUninstall.code, 'lost'); assert.equal(A.readinessOf(t.id).lastUninstall.why, 'undelivered');
  const u2 = A.requestUninstall(t, { by: 'own', now: late + 10 });
  assert.equal(u2.dir, R3A, '수정 전: lost 제거(markLost 의 at=지금)도 기억을 꺼 설정 B 를 겨눴다');
  SET.saveInstallDir('', { by: 'own' });
});

test('⑥-3 반증 3차 uninstall3-1 [3] — 설정 B 로의 설치가 sudo-password 로 실패(아무것도 안 바꿈 · 마지막 설치 칸을 덮음) → 제거는 A', async () => {
  A._resetForTest(); SET._resetForTest();
  const t = r3T(3); const t0 = r3Base; await r3Setup(t, t0);
  r3Sync(t, t0 + 200_000);
  const ri = A.requestInstall(t, { by: 'own', now: t0 + 200_010 });
  assert.equal(ri.ok, true, JSON.stringify(ri));
  await r3Done(t, ri.runId, { mode: 'install', ok: false, kind: 'not-ready', dir: R3B, ready: [], install: { code: 'sudo-password', step: 2, acct: 'ops' } }, t0 + 200_100);
  assert.equal(A.readinessOf(t.id).lastInstall.code, 'sudo-password'); assert.equal(A.readinessOf(t.id).lastInstall.dir, R3B);
  r3Sync(t, t0 + 300_000);
  const u = A.requestUninstall(t, { by: 'own', now: t0 + 300_010 });
  assert.equal(u.dir, R3A, '수정 전: 실패한 설치가 마지막 설치 칸을 덮어 설정 B 를 겨눴다');
  SET.saveInstallDir('', { by: 'own' });
});

test('⑥-4 반증 3차 uninstall3-2 — 설치 A → 손 설치로 B 에서 봄 → B 의 두 파일이 없어짐 → 제거는 B(더 새 관측) · 그 곳에서 지움 확인으로만 잊는다', async () => {
  A._resetForTest(); SET._resetForTest();
  const t = r3T(4); const t0 = r3Base;
  SET.saveInstallDir(R3A, { by: 'own' });
  r3Sync(t, t0);
  const ri = A.requestInstall(t, { by: 'own', now: t0 + 10 });
  await r3Done(t, ri.runId, { mode: 'install', ok: true, kind: 'done', dir: R3A, ready: r3Lines(R3A), install: { code: 'ok', step: 7, acct: 'ops' } }, t0 + 20);
  SET.saveInstallDir(R3B, { by: 'own' });
  const c1 = A.requestAudit(t, { mode: 'check', by: 'own', now: t0 + 100_000 });
  await r3Done(t, c1.runId, { mode: 'check', ok: true, kind: 'done', dir: R3B, ready: r3Lines(R3B) }, t0 + 100_100);
  assert.equal(A.readinessOf(t.id).dir, R3B, '손 설치한 B 를 준비 확인이 찾았다');
  const c2 = A.requestAudit(t, { mode: 'check', by: 'own', now: t0 + 200_000 });
  await r3Done(t, c2.runId, { mode: 'check', ok: true, kind: 'done', dir: R3B, ready: r3Lines(R3B, { prog: false, wrap: false }) }, t0 + 200_100);
  assert.equal(A.readinessOf(t.id).dir, null);
  r3Sync(t, t0 + 300_000);
  const u = A.requestUninstall(t, { by: 'own', now: t0 + 300_010 });
  assert.equal(u.dir, R3B, '수정 전: 마지막 설치(A)가 그 뒤 준비 확인이 B 에서 본 사실보다 앞섰다');
  // 그 곳(B)에서 두 파일 없음을 확인한 제거로 잊는다 → 다음은 설정
  await r3Done(t, u.runId, { mode: 'uninstall', ok: true, kind: 'done', dir: R3B, ready: r3Lines(R3B, { prog: false, wrap: false }), uninstall: { code: 'ok', step: 4 } }, t0 + 300_100);
  assert.equal(placeAt(A.readinessOf(t.id), R3B), null, '지움 확인(gone) — 그 디렉터리의 줄을 지운다');
  // 통합 반증 3차(위치 목록): 앞서 확인된 A 는 지우지 않았다(그곳을 본 제거가 없다) — 다음 제거는 A(예전 한 칸 구조는 B 가 A 를 덮어 설정으로 갔다)
  SET.saveInstallDir(R3A, { by: 'own' });
  r3Sync(t, t0 + 400_000);
  const u2 = A.requestUninstall(t, { by: 'own', now: t0 + 400_010 });
  assert.deepEqual([u2.dir, u2.basis], [R3A, 'last']);
  SET.saveInstallDir('', { by: 'own' });
});

test('⑥-5 반증 3차 — 확인 못 한 제거(check) · 남은 파일이 있는 제거(partial)는 잊지 않는다 · 지금 위치와 같으면 근거 here', async () => {
  A._resetForTest(); SET._resetForTest();
  const t = r3T(5); const t0 = r3Base;
  SET.saveInstallDir(R3A, { by: 'own' });
  r3Sync(t, t0);
  const ri = A.requestInstall(t, { by: 'own', now: t0 + 10 });
  await r3Done(t, ri.runId, { mode: 'install', ok: true, kind: 'done', dir: R3A, ready: r3Lines(R3A), install: { code: 'ok', step: 7, acct: 'ops' } }, t0 + 20);
  SET.saveInstallDir(R3B, { by: 'own' });
  assert.deepEqual(A.uninstallTargetOf(A.readinessOf(t.id), R3B), { dir: R3A, basis: 'here', at: t0 + 20, how: 'seen', from: 'install', others: [] });
  r3Sync(t, t0 + 100_000);
  const u = A.requestUninstall(t, { by: 'own', now: t0 + 100_010 });
  assert.deepEqual([u.dir, u.basis], [R3A, 'here']);
  await r3Done(t, u.runId, { mode: 'uninstall', ok: true, kind: 'done', dir: R3A, ready: [], uninstall: { code: 'ok' } }, t0 + 100_100);
  assert.equal(A.readinessOf(t.id).lastUninstall.code, 'check'); assert.equal(seenOf(A.readinessOf(t.id)).dir, R3A, '확인 못 한 제거는 잊지 않는다');
  r3Sync(t, t0 + 200_000);
  const u2 = A.requestUninstall(t, { by: 'own', now: t0 + 200_010 });
  assert.equal(u2.dir, R3A);
  await r3Done(t, u2.runId, { mode: 'uninstall', ok: true, kind: 'done', dir: R3A, ready: r3Lines(R3A, { prog: false }), uninstall: { code: 'partial', kept: { wrapper: 'changed' } } }, t0 + 200_100);
  const rec = A.readinessOf(t.id);
  assert.equal(rec.lastUninstall.code, 'partial'); assert.deepEqual([seenOf(rec).dir, seenOf(rec).from], [R3A, 'ready'], '남은 파일을 본 곳'); assert.equal(rec.dir, R3A);
  SET.saveInstallDir('', { by: 'own' });
});

test('⑥-6 반증 3차 — 설치 결과 check(준비 줄 없음)도 설치한 곳을 기억 · 늦게 온 다른 디렉터리의 지움 확인은 더 새로 본 곳을 지우지 않는다', async () => {
  A._resetForTest(); SET._resetForTest();
  // 설치는 됐는데 준비 줄이 없다(수집 계정 로그인 거부 등 — code check) → 설치한 곳(from install)
  { const t = r3T(6); const t0 = r3Base;
    SET.saveInstallDir(R3A, { by: 'own' });
    r3Sync(t, t0);
    const ri = A.requestInstall(t, { by: 'own', now: t0 + 10 });
    await r3Done(t, ri.runId, { mode: 'install', ok: true, kind: 'done', dir: R3A, ready: [], install: { code: 'ok', step: 7, acct: 'ops' } }, t0 + 20);
    assert.equal(A.readinessOf(t.id).lastInstall.code, 'check');
    assert.deepEqual(A.readinessOf(t.id).places, [{ dir: R3A, at: t0 + 20, how: 'seen', from: 'install' }]); }
  // A 의 제거가 결과 없이 lost(no-result) → 그사이 준비 확인이 B 에서 파일을 봄 → A 의 늦은 결과(지움 확인)가 와도 B 는 잊지 않는다(그 디렉터리에서 돈 제거만 지운다)
  { const t = r3T(7); const t0 = r3Base; await r3Setup(t, t0);
    r3Sync(t, t0 + 200_000);
    const u = A.requestUninstall(t, { by: 'own', now: t0 + 200_010 });
    assert.equal(u.dir, R3A);
    const out = r3Sync(t, t0 + 200_020);
    assert.ok(out.jobs.some((j) => j.runId === u.runId), '엣지에 보냄');
    const late = t0 + 200_020 + A.SEEN_TTL_MS + 60_000;
    r3Sync(t, late);   // 진행 목록에 싣지 않음 → lost(no-result) · 늦은 결과는 기억(LOST_KEEP)
    assert.equal(A.readinessOf(t.id).lastUninstall.why, 'no-result');
    const c = A.requestAudit(t, { mode: 'check', by: 'own', now: late + 10 });
    assert.equal(c.ok, true, JSON.stringify(c));
    await r3Done(t, c.runId, { mode: 'check', ok: true, kind: 'done', dir: R3B, ready: r3Lines(R3B) }, late + 100);
    assert.equal(seenOf(A.readinessOf(t.id)).dir, R3B);
    await r3Done(t, u.runId, { mode: 'uninstall', ok: true, kind: 'done', dir: R3A, ready: r3Lines(R3A, { prog: false, wrap: false }), uninstall: { code: 'ok', step: 4 } }, late + 200);
    assert.equal(A.readinessOf(t.id).lastUninstall.code, 'ok', '늦은 결과도 반영');
    assert.deepEqual(A.readinessOf(t.id).places.map((x) => [x.dir, x.how, x.from]), [[R3B, 'seen', 'ready']], '다른 디렉터리(A)의 지움 확인은 A 의 줄만 지운다(B 는 그대로)');
    r3Sync(t, late + 300);
    assert.equal(A.requestUninstall(t, { by: 'own', now: late + 310 }).dir, R3B); }
  SET.saveInstallDir('', { by: 'own' });
});

const r3li = (at, o = {}) => ({ at, by: 'own', ok: true, code: 'ok', dir: R3A, ...o });
/** 옛 상태 파일 — places 칸이 없다(v3.80.x 까지 — 이 칸은 v3.82.0 부터). 통합 반증 3차: 새 판본 표지는 places(00006 ~ 00009 — 손으로 고친 값 검사). */
const R3_OLD_READY = {
  'fm-old00001': { at: 50, state: 'ready', dir: R3A },
  'fm-old00002': { at: 50, state: 'notinstalled', dir: null, lastInstall: r3li(30) },
  'fm-old00003': { at: 50, state: 'notinstalled', dir: null, lastInstall: r3li(30), lastUninstall: { at: 40, ok: true, code: 'ok', dir: R3A } },
  'fm-old00004': { at: 50, state: 'notinstalled', dir: null, lastInstall: r3li(30), lastUninstall: { at: 40, ok: false, code: 'unreachable', dir: R3A } },
  'fm-old00005': { at: 50, state: 'notinstalled', dir: null, lastInstall: r3li(30, { ok: false, code: 'sudo-password' }) },
  'fm-old00006': { at: 50, state: 'notinstalled', dir: null, lastInstall: r3li(30), places: [] },
  'fm-old00007': { at: 50, state: 'notinstalled', dir: null, places: [{ dir: '/tmp/evil', at: 1, how: 'seen', from: 'ready' }] },
  'fm-old00008': { at: 50, state: 'notinstalled', dir: null, places: [{ dir: R3A, at: 1, how: 'guess' }] },
  // 지금 준비 상태의 위치(rec.dir)는 파일을 못 본 확인으로도 바뀐다(python3 없음 — 첫 후보) → 파일을 본 곳이 앞선다
  'fm-old00009': { at: 50, state: 'nopy', dir: R3B, places: [{ dir: R3A, at: 20, how: 'seen', from: 'ready' }] },
  // 다른 디렉터리에서 지움 확인으로 끝난 제거는 마지막 설치 위치를 끄지 않는다
  'fm-old00010': { at: 50, state: 'notinstalled', dir: null, lastInstall: r3li(30), lastUninstall: { at: 40, ok: true, code: 'ok', dir: R3B } },
};
const r3WriteState = (ready) => { A._resetForTest(); fs.writeFileSync(path.join(DIR, 'focusmon-audit.json'), JSON.stringify({ v: 1, ready, jobs: [], lost: {} })); A._resetForTest(); };

test('⑦-1 반증 3차 — 옛 상태(places 없는 판본) 되살리기: 실패한 제거가 더 새로워도 마지막 설치 위치를 겨눈다 · 되살린 값은 다음 쓰기에 저장', () => {
  SET._resetForTest(); SET.saveInstallDir(R3B, { by: 'own' });
  r3WriteState(R3_OLD_READY);
  const t4 = { id: 'fm-old00004', name: 'old-4', host: '10.78.0.4', port: 22, username: 'dvcmon', agent: R3_AGENT };
  r3Sync(t4, Date.now());
  const u = A.requestUninstall(t4, { by: 'own' });
  assert.equal(u.dir, R3A, '수정 전: 더 새 제거(실패)가 있으면 마지막 설치 기억이 꺼져 설정 B');
  const saved = JSON.parse(fs.readFileSync(path.join(DIR, 'focusmon-audit.json'), 'utf8'));
  assert.deepEqual(saved.ready['fm-old00002'].places, [{ dir: R3A, at: 30, how: 'seen', from: 'install' }], '되살린 값을 저장(한 번만 채움)');
  assert.deepEqual(saved.ready['fm-old00006'].places, []);
  SET.saveInstallDir('', { by: 'own' });
});

test('⑦-2 반증 3차 — uninstallTargetOf(판정 코어 하나): 되살리기 규칙 · 상태 파일의 places 검사 · 근거 이름은 웹 글과 1:1', () => {
  r3WriteState(R3_OLD_READY);
  const tg = (id) => A.uninstallTargetOf(A.readinessOf(id), R3B);
  assert.deepEqual(tg('fm-old00001'), { dir: R3A, basis: 'here', at: 50, how: 'seen', from: 'ready', others: [] }, '준비 상태가 아는 위치');
  assert.deepEqual(tg('fm-old00002'), { dir: R3A, basis: 'last', at: 30, how: 'seen', from: 'install', others: [] }, '마지막 설치(ok)');
  assert.deepEqual([tg('fm-old00003').dir, tg('fm-old00003').basis], [R3B, 'settings'], '같은 곳에서 지움 확인(ok)으로 끝난 제거가 더 새로우면 잊는다');
  assert.deepEqual([tg('fm-old00004').dir, tg('fm-old00004').basis], [R3A, 'last'], '실패한 제거는 끄지 않는다');
  assert.equal(tg('fm-old00005').basis, 'settings', '실패한 설치는 위치로 쓰지 않는다');
  assert.equal(tg('fm-old00006').basis, 'settings', '새 판본의 빈 목록(모두 지움)은 다시 채우지 않는다');
  assert.equal(tg('fm-old00007').basis, 'settings', '규칙 밖 디렉터리는 없는 것으로');
  assert.equal(tg('fm-old00008').basis, 'settings', '모르는 근거는 없는 것으로');
  assert.deepEqual(tg('fm-old00009'), { dir: R3A, basis: 'last', at: 20, how: 'seen', from: 'ready', others: [{ dir: R3B, how: null }] }, '파일을 본 곳이 지금 준비 상태의 위치(파일 없음)보다 앞선다 · 그 위치는 다른 곳으로 알린다(new 12)');
  assert.deepEqual([tg('fm-old00010').dir, tg('fm-old00010').basis], [R3A, 'last'], '다른 디렉터리의 지움 확인은 끄지 않는다');
  assert.deepEqual(A.uninstallTargetOf(null, null), { dir: null, basis: null, at: null, how: null, from: null, others: [] }, '위치도 설정도 모르면 겨누지 않는다');
  assert.deepEqual(A.uninstallTargetOf({}, ''), { dir: '', basis: 'settings', at: null, how: null, from: null, others: [] }, "기본 경로('')도 설정 값");
  assert.deepEqual([...A.UNINSTALL_BASIS].sort(), Object.keys(W.UNINSTALL_BASIS_TEXT).sort(), '근거 이름 — 웹 글과 1:1');
});

test('⑦-3 반증 3차 uninstall3-3 — 행 응답의 unTarget = 접수가 겨누는 곳 · 화면 글은 그 값을 그대로(데모 대상 — 장비에 닿지 않는다)', async () => {
  SET._resetForTest(); SET.saveInstallDir(R3B, { by: 'own' });
  const DID = 'fm-d0000000';
  const R3C = '/opt/dvc/third';   // 통합 반증 6차: 남김 표지 곳 하나 — 행에 정리 대상(cleanDirs) · 표지 곳(keptDirs)을 싣는다
  r3WriteState({ [DID]: { at: 50, state: 'notinstalled', dir: null, places: [{ dir: R3A, at: 40, how: 'seen', from: 'install' }, { dir: R3C, at: 30, how: 'files', kept: true }], lastInstall: r3li(40) },
    // 10차 new10-2: 표지 곳만 있는 준비된 서버 — 화면을 여는 옛 위치는 비고(old) 정리할 곳만 있다(dirs) · 둘을 바꿔 실으면 '모두 고르기' 가 동작 중인 서버를 매번 다시 고른다(5차 new-1 고리)
    'fm-d0000001': { at: 50, state: 'ready', dir: R3B, dirBy: 'ready', places: [{ dir: R3B, at: 50, how: 'seen', from: 'install' }, { dir: R3C, at: 30, how: 'files', kept: true }] } });
  const express = (await import('express')).default;
  const { api } = await import('../src/routes/api.js');
  const svc = await import('../src/focusmon/service.js');
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => { req.user = { username: 'own', role: 'admin', scope: null }; next(); });
  app.use('/api', api);
  const srv = await new Promise((r) => { const x = app.listen(0, '127.0.0.1', () => r(x)); });
  const url = `http://127.0.0.1:${srv.address().port}`;
  try {
    const g = await fetch(`${url}/api/tools/focus-mon/audit`).then((x) => x.json());
    const row = g.rows.find((x) => x.id === DID);
    assert.ok(row, '데모 대상 행');
    assert.equal(row.ready.dir, null, '전제: 수정 전 화면은 이 값만 보고 \'모름 — 설정의 B 로 봅니다\' 라 그렸다(서버는 A 를 겨눔)');
    assert.deepEqual(row.unTarget, { dir: R3A, basis: 'last', at: 40, how: 'seen', from: 'install', others: [{ dir: R3C, how: 'files', kept: true }] }, '수정 전: 행에 제거가 겨눌 곳이 없었다');
    assert.deepEqual(row.oldDirs, [R3A], '통합 반증 3차 new 8: 화면을 여는 옛 위치(places.oldDirsOf — 표지 곳 빼고)');
    assert.deepEqual(row.cleanDirs, [R3A], '7차 new7-1: 다시 설치가 실제로 정리할 곳(접수와 같은 함수 places.cleanDirsOf) — 표지 없는 옛 위치가 있으면 표지 곳을 섞지 않는다(6차는 [A, C])');
    assert.deepEqual(row.keptDirs, [{ dir: R3C, kept: true }], '6차: 표지 곳(화면의 다시 보기 · 위치 글)');
    assert.deepEqual(row.keptWait, [{ dir: R3C, why: 'old-first' }], '9차 new9-2: 기다리는 표지 곳과 까닭 — 정리 대상과 같은 계획(화면은 이 값만 말한다)');
    const kr = g.rows.find((x) => x.id === 'fm-d0000001');
    assert.deepEqual([kr.oldDirs, kr.cleanDirs, kr.keptWait], [[], [R3C], []], '10차 new10-2: 화면을 여는 옛 위치(old)와 정리할 곳(dirs)을 따로 싣는다');
    const ks = W.installRowState(kr, { state: 'ok', acct: 'ops' }, R3B);
    assert.deepEqual([ks.can, ks.recheck, ks.act], [false, true, '남김 곳 다시 보기(다시 설치)'], '모두 고르기(can)에 들지 않는다');
    const txt = W.uninstallTargetText(row.unTarget, g.install.settings.dir, 1e12);
    assert.equal(txt.ok, true); assert.ok(txt.text.startsWith(`마지막으로 본 곳: ${R3A}(지금 설정 ${R3B} 와 다름)`), txt.text);
    const p = await fetch(`${url}/api/tools/focus-mon/audit/uninstall`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: [DID] }) }).then((x) => x.json());
    const res0 = p.results.find((x) => x.id === DID);
    assert.equal(res0.ok, true, JSON.stringify(res0)); assert.deepEqual([res0.dir, res0.basis], [row.unTarget.dir, row.unTarget.basis], '접수가 겨눈 곳 = 화면이 보인 곳');
  } finally { svc.stopFocusMon(); srv.close(); }
  SET.saveInstallDir('', { by: 'own' });
});

/* ── 묶음 C 반증 4차(uninstall4-1 · 4-2) — 위치의 근거(rec.dirBy) · 지우지 못한 sudoers 가 남은 제거는 마지막으로 본 위치를 잊지 않는다 ── */
test('⑧-1 반증 4차 uninstall4-2 — 두 파일은 없지만 sudoers 를 지우지 못한(rmfail) 제거 뒤 다시 누른 제거도 A(설정 B 아님) · 다 지운 제거로만 잊는다', async () => {
  A._resetForTest(); SET._resetForTest();
  const t = r3T(8); const t0 = r3Base; await r3Setup(t, t0);
  r3Sync(t, t0 + 200_000);
  const u = A.requestUninstall(t, { by: 'own', now: t0 + 200_010 });
  assert.deepEqual([u.dir, u.basis], [R3A, 'last'], JSON.stringify(u));
  await r3Done(t, u.runId, { mode: 'uninstall', ok: true, kind: 'done', dir: R3A, ready: r3Lines(R3A, { prog: false, wrap: false }), uninstall: { code: 'partial', step: 4, kept: { sudoers: 'rmfail' } } }, t0 + 200_100);
  const rec = A.readinessOf(t.id);
  assert.equal(rec.lastUninstall.code, 'partial'); assert.deepEqual(rec.lastUninstall.kept, { sudoers: 'rmfail' });
  assert.equal(rec.state, 'notinstalled'); assert.equal(rec.dir, null, '두 파일은 없다(준비 상태의 위치는 모름)');
  assert.equal(seenOf(rec)?.dir, R3A, '수정 전: 두 파일 없음(gone)만 보고 기억을 지웠다');
  r3Sync(t, t0 + 300_000);
  const u2 = A.requestUninstall(t, { by: 'own', now: t0 + 300_010 });
  assert.deepEqual([u2.dir, u2.basis], [R3A, 'last'], '수정 전: 설정 B 를 겨눠 A 를 가리키는 포탈 sudoers 를 손댄 것(changed)으로 남겼다');
  // 막힌 원인을 푼 뒤 같은 곳에서 다 지움 → 그때 잊는다
  await r3Done(t, u2.runId, { mode: 'uninstall', ok: true, kind: 'done', dir: R3A, ready: r3Lines(R3A, { prog: false, wrap: false }), uninstall: { code: 'ok', step: 4, removed: { sudoers: true } } }, t0 + 300_100);
  assert.equal(seenOf(A.readinessOf(t.id)), null);
  // 손댄 것(changed) · 심링크(link)는 다시 눌러도 같은 판정이라 기억을 붙잡지 않는다(규칙 경계 — rmfail 만)
  SET.saveInstallDir(R3A, { by: 'own' });
  const t2 = r3T(9); await r3Setup(t2, t0);
  r3Sync(t2, t0 + 200_000);
  const v = A.requestUninstall(t2, { by: 'own', now: t0 + 200_010 });
  await r3Done(t2, v.runId, { mode: 'uninstall', ok: true, kind: 'done', dir: R3A, ready: r3Lines(R3A, { prog: false, wrap: false }), uninstall: { code: 'partial', step: 4, kept: { sudoers: 'changed' } } }, t0 + 200_100);
  assert.equal(seenOf(A.readinessOf(t2.id)), null);
  SET.saveInstallDir('', { by: 'own' });
});

test('⑧-2 반증 4차 uninstall4-1 — 설치 안 됨을 본 서버에 설치 → 설치함 · 확인 못 함(준비 줄 없음): 행 응답이 위치의 근거(install)를 싣고 화면은 남은 파일이라 단정하지 않는다', async () => {
  A._resetForTest(); SET._resetForTest();
  SET.saveInstallDir(R3A, { by: 'own' });
  const t = r3T(10); const t0 = r3Base;
  r3Sync(t, t0);
  const c = A.requestAudit(t, { mode: 'check', by: 'own', now: t0 + 10 });
  assert.equal(c.ok, true, JSON.stringify(c));
  await r3Done(t, c.runId, { mode: 'check', ok: true, kind: 'done', dir: R3A, ready: r3Lines(R3A, { prog: false, wrap: false }) }, t0 + 20);
  assert.deepEqual([A.readinessOf(t.id).state, A.readinessOf(t.id).dir], ['notinstalled', null]);
  const ri = A.requestInstall(t, { by: 'own', now: t0 + 100_000 });
  await r3Done(t, ri.runId, { mode: 'install', ok: true, kind: 'done', dir: R3A, ready: [], install: { code: 'ok', step: 7, acct: 'ops' } }, t0 + 100_100);
  const rec = A.readinessOf(t.id);
  assert.deepEqual([rec.lastInstall.code, rec.state, rec.dir], ['check', 'notinstalled', R3A], '전제: 상태는 설치 전 확인 그대로 · 위치는 설치 결과');
  // 행 응답(데모 대상 — 장비에 닿지 않는다)
  const DID = 'fm-d0000000';
  r3WriteState({ [DID]: rec, 'fm-d0000001': { ...rec, dirBy: 'evil' } });
  const express = (await import('express')).default;
  const { api } = await import('../src/routes/api.js');
  const svc = await import('../src/focusmon/service.js');
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => { req.user = { username: 'own', role: 'admin', scope: null }; next(); });
  app.use('/api', api);
  const srv = await new Promise((r) => { const x = app.listen(0, '127.0.0.1', () => r(x)); });
  const url = `http://127.0.0.1:${srv.address().port}`;
  try {
    const g = await fetch(`${url}/api/tools/focus-mon/audit`).then((x) => x.json());
    const row = g.rows.find((x) => x.id === DID);
    assert.ok(row, '데모 대상 행');
    const s = W.installRowState(row, { state: 'ok' }, g.install.settings.dir);
    assert.equal(s.left ?? null, null, '수정 전: 남은 파일 위치로 보였다');
    const at = W.installAtText(s);
    assert.doesNotMatch(at.title, /하나만|남은 파일/, '수정 전: 두 파일 가운데 하나만 있어 동작하지 않습니다');
    assert.match(at.title, /설치 결과로 안 위치/);
    assert.deepEqual([row.ready.state, row.ready.dir, row.ready.dirBy], ['notinstalled', R3A, 'install']);
    assert.equal(g.rows.find((x) => x.id === 'fm-d0000001')?.ready?.dirBy, null, '모르는 근거 값은 싣지 않는다');
  } finally { svc.stopFocusMon(); srv.close(); }
  SET.saveInstallDir('', { by: 'own' });
});

test('⑧-3 반증 4차 uninstall4-1 — 위치의 근거(dirBy): 설치 결과 install · 준비 확인이 그 위치에서 봄 ready · 두 파일 없음 · 지움 확인은 없음(null)', async () => {
  A._resetForTest(); SET._resetForTest();
  SET.saveInstallDir(R3A, { by: 'own' });
  const t = r3T(11); const t0 = r3Base;
  const st = () => { const r = A.readinessOf(t.id); return [r.state, r.dir, r.dirBy ?? null]; };
  r3Sync(t, t0);
  const ri = A.requestInstall(t, { by: 'own', now: t0 + 10 });
  await r3Done(t, ri.runId, { mode: 'install', ok: true, kind: 'done', dir: R3A, ready: [], install: { code: 'ok', step: 7, acct: 'ops' } }, t0 + 20);
  assert.deepEqual(st(), [undefined, R3A, 'install'], '확인한 적 없는 서버에 설치 · 준비 줄 없음');
  const check = async (k, lines) => { const c = A.requestAudit(t, { mode: 'check', by: 'own', now: t0 + k * 100_000 }); assert.equal(c.ok, true, JSON.stringify(c)); await r3Done(t, c.runId, { mode: 'check', ok: true, kind: 'done', dir: R3A, ready: lines }, t0 + k * 100_000 + 100); };
  await check(1, r3Lines(R3A, { prog: false }));
  assert.deepEqual(st(), ['notinstalled', R3A, 'ready'], '두 파일 가운데 하나만 봄(남은 파일 — 근거 있음)');
  await check(2, r3Lines(R3A));
  assert.deepEqual(st(), ['ready', R3A, 'ready']);
  await check(3, r3Lines(R3A, { prog: false, wrap: false }));
  assert.deepEqual(st(), ['notinstalled', null, null], '두 파일 없음 — 위치도 근거도 없음');
  // 설치 결과(준비 줄 있음)는 준비 확인과 같다 · 그 뒤 같은 곳 지움 확인 → 없음
  const r2 = A.requestInstall(t, { by: 'own', now: t0 + 500_000 });
  await r3Done(t, r2.runId, { mode: 'install', ok: true, kind: 'done', dir: R3A, ready: r3Lines(R3A), install: { code: 'ok', step: 7, acct: 'ops' } }, t0 + 500_100);
  assert.deepEqual(st(), ['ready', R3A, 'ready']);
  r3Sync(t, t0 + 600_000);
  const u = A.requestUninstall(t, { by: 'own', now: t0 + 600_010 });
  await r3Done(t, u.runId, { mode: 'uninstall', ok: true, kind: 'done', dir: R3A, ready: r3Lines(R3A, { prog: false, wrap: false }), uninstall: { code: 'ok', step: 4 } }, t0 + 600_100);
  assert.deepEqual(st(), ['notinstalled', null, null]);
  // 파이썬이 없으면 준비 판정은 nopy(파일 판정보다 앞)라 준비 줄 반영이 위치 · 근거 ready 를 적는다 — 지움 확인(gone)이 둘 다 지운다
  const r3 = A.requestInstall(t, { by: 'own', now: t0 + 700_000 });
  await r3Done(t, r3.runId, { mode: 'install', ok: true, kind: 'done', dir: R3A, ready: r3Lines(R3A), install: { code: 'ok', step: 7, acct: 'ops' } }, t0 + 700_100);
  r3Sync(t, t0 + 800_000);
  const u2 = A.requestUninstall(t, { by: 'own', now: t0 + 800_010 });
  await r3Done(t, u2.runId, { mode: 'uninstall', ok: true, kind: 'done', dir: R3A, ready: r3Lines(R3A, { prog: false, wrap: false }).map((l) => (l.startsWith('##DR py') ? '##DR py -' : l)), uninstall: { code: 'ok', step: 4 } }, t0 + 800_100);
  assert.equal(A.readinessOf(t.id).lastUninstall.code, 'ok');
  assert.deepEqual(st(), ['notinstalled', null, null], '위치 없이 근거만 남지 않는다');
  SET.saveInstallDir('', { by: 'own' });
});

/* ── 묶음 C 통합 정리(메인) — 반증 4차 uninstall 타협 (a) · (b) 를 닫는다 ── */
test('⑧-1 옛 위치 정리에서 남긴 까닭을 까닭별로 센다(셸 낱말 = 서버 OLD_KEEP_WHY = 웹 글 1:1) · 엣지 값은 아는 까닭 · 0~10 정수만', async () => {
  const p = I.parseInstallOut(['##DI step old', '##DI old-keep /usr/local/sbin/dvc-disk-audit changed', '##DI old-keep /usr/local/libexec/dvc/dvc_disk_audit.py rmfail',
    '##DI old-keep /x/y link', '##DI old-keep /x/z weird', '##DI old-rm /x/w', '##DI ok'].join('\n'));
  assert.equal(p.oldKeep, 4); assert.equal(p.oldRm, 1);
  assert.deepEqual(p.oldKeepWhy, { changed: 1, link: 1, rmfail: 1 }, '모르는 낱말은 수에만(까닭으로 세지 않는다)');
  // 셸이 내보내는 낱말은 서버 목록 안에만
  const sh = B.installScript({ dir: '/opt/dvc/da', oldDirs: [''] });   // 옛 위치가 있어야 old_rm 이 실린다
  const words = [...sh.matchAll(/##DI old-keep \$1 ([a-z]+)/g)].map((m) => m[1]);
  assert.ok(words.length >= 3, '셸 old_rm 의 남긴 까닭 줄');
  for (const w of words) assert.ok(A.OLD_KEEP_WHY.includes(w), w);
  assert.deepEqual(Object.keys(W.OLD_KEEP_WHY_TEXT).sort(), [...A.OLD_KEEP_WHY].sort(), '웹 글 1:1');
  // 정제
  assert.equal(A.keepWhyOf(null), null); assert.equal(A.keepWhyOf([1]), null); assert.deepEqual(A.keepWhyOf({ changed: 0 }), { changed: 0, link: 0, rmfail: 0 }, '객체가 왔으면 0 이어도 수(통합 반증 2차 new 6 — 더 새 노드의 모르는 까닭뿐을 옛 노드(null)와 가른다)');
  assert.deepEqual(A.keepWhyOf({ rmfail: 2, evil: 3, __proto__: { link: 5 } }), { changed: 0, link: 0, rmfail: 2 }, '모르는 칸 · 물려받은 칸은 보지 않는다');
  assert.equal(A.keepWhyOf({ rmfail: 2, changed: 99, link: -1 }), null, '범위 밖이 섞이면 모름(통합 반증 integ-4 — 예전엔 0 으로 바꿨다)');
  assert.deepEqual(A.keepWhyOf({ link: '2' }), null, '문자열 수는 받지 않는다');
  // 엣지 결과 → 마지막 설치 칸
  const t = r3T(81); const t0 = r3Base + 40 * 3600_000;
  SET.saveInstallDir(R3A, { by: 'own' });
  r3Sync(t, t0);
  const ri = A.requestInstall(t, { by: 'own', now: t0 + 10 });
  assert.equal(ri.ok, true, JSON.stringify(ri));
  await r3Done(t, ri.runId, { mode: 'install', ok: true, kind: 'done', dir: R3A, ready: r3Lines(R3A), install: { code: 'ok', step: 7, acct: 'ops', oldKeep: 2, oldKeepWhy: { rmfail: 2, evil: 3 } } }, t0 + 20);
  const li = A.readinessOf(t.id).lastInstall;
  assert.equal(li.oldKeep, 2); assert.deepEqual(li.oldKeepWhy, { changed: 0, link: 0, rmfail: 2 });
  assert.match(W.installResultText(li).sub, /옛 파일 2개는 둠\(지우지 못함 2개 — 설치는 계속함\)/);
  assert.match(W.installResultText({ code: 'ok', oldKeep: 1 }).sub, /판본이 다름 · 심링크 · 지우지 못함 가운데/, '까닭이 없는 옛 기록은 단정하지 않는다');
  assert.match(W.installResultText({ code: 'ok', oldKeep: 3, oldKeepWhy: { changed: 1, link: 0, rmfail: 2 } }).sub, /판본이 다름 1개 · 지우지 못함 2개/);
  SET.saveInstallDir('', { by: 'own' });
});

test('⑧-2 제거는 확인 창이 본 지울 곳과 지금 겨눌 곳이 다르면 시작하지 않는다(moved) · 같거나 기대가 없으면(옛 화면) 시작 · 라우트도 같은 판정', async () => {
  const t = r3T(82); const t0 = r3Base + 50 * 3600_000;
  await r3Setup(t, t0);   // 설치 A → 두 파일 지워짐 → 설정 B — 겨눌 곳은 마지막으로 본 A
  r3Sync(t, t0 + 200_000);
  const m = A.requestUninstall(t, { by: 'own', now: t0 + 200_010, expectDir: R3B });
  assert.equal(m.ok, false); assert.equal(m.code, 'moved'); assert.equal(m.dir, R3A);
  assert.match(m.reason, /확인 창에서 본 지울 곳\(\/opt\/dvc\/other\)과 지금 겨눌 곳\(\/opt\/dvc\/disk-audit\)/);
  assert.equal(A.requestUninstall(t, { by: 'own', now: t0 + 200_020, expectDir: '' }).code, 'moved', "기본 경로('')도 하나의 기대값");
  const ok = A.requestUninstall(t, { by: 'own', now: t0 + 200_030, expectDir: R3A });
  assert.equal(ok.ok, true, JSON.stringify(ok)); assert.equal(ok.dir, R3A);
  SET.saveInstallDir('', { by: 'own' });
  // 라우트(본문 expect) — 데모 대상(설정 '' · 위치 모름 → 겨눌 곳 '')
  A._resetForTest(); SET._resetForTest(); SET.saveInstallDir('', { by: 'own' });
  const express = (await import('express')).default;
  const { api } = await import('../src/routes/api.js');
  const svc = await import('../src/focusmon/service.js');
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => { req.user = { username: 'own', role: 'admin', scope: null }; next(); });
  app.use('/api', api);
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${srv.address().port}`;
  const call = async (body) => { const r = await fetch(`${base}/api/tools/focus-mon/audit/uninstall`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => null) }; };
  try {
    const g = await fetch(`${base}/api/tools/focus-mon/audit`).then((x) => x.json());
    const row = (g.install?.rows || g.rows || []).find((x) => x.id === 'fm-d0000000');
    assert.ok(row && typeof row.unTarget?.dir === 'string', '데모 대상 행 · 화면이 보내는 값 = 행의 unTarget.dir');
    const bad = await call({ ids: ['fm-d0000000'], expect: { 'fm-d0000000': row.unTarget.dir === '/opt/dvc/zz' ? '/opt/dvc/yy' : '/opt/dvc/zz' } });
    assert.equal(bad.status, 200); assert.equal(bad.body.results[0].code, 'moved', JSON.stringify(bad.body));
    const odd = await call({ ids: ['fm-d0000000'], expect: { 'fm-d0000000': 5 } });   // 문자열이 아니면 기대 없음(옛 화면과 같게)
    assert.equal(odd.body.results[0].ok, true, JSON.stringify(odd.body));
    assert.equal(odd.body.results[0].dir, row.unTarget.dir, '겨눈 곳 = 행이 보인 곳');
  } finally { svc.stopFocusMon(); srv.close(); }
  // 화면이 연 때 본 unTarget.dir 을 보낸다(소스 스윕 — 값 고정은 ⑨-5)
  const jsx = fs.readFileSync(new URL('../../web/src/views/tools/FocusMonAuditInstall.jsx', import.meta.url), 'utf8');
  assert.match(jsx, /postJson\('\/tools\/focus-mon\/audit\/uninstall', \{ ids: \[unRow\.id\], accounts, otp: unOtp, expect \}\)/);
});

/* ── 통합 반증(integ-1 ~ 6) — 메인 통합 정리분에 대한 독립 반증의 확정 · 부분 발견 ── */
test('⑨-1 integ-2 재시작 — 앞 프로세스의 중앙 제거 · 되돌리기 작업도 그 카드 칸에 restart(디스크 점검 오류 칸이 아니다) · 되돌림 시각은 잇는다', () => {
  A._resetForTest();
  const t0 = Date.now() - 5000;
  const st = { v: 1, lost: {}, ready: { 'fm-rsun359002': { lastUnprep: { at: t0 - 9000, code: 'ok', ok: true, removed: 1, goneAt: t0 - 9000 } } }, jobs: [
    { runId: 'da-dddddddddddd', tid: 'fm-rsun359001', mode: 'uninstall', node: '', by: 'own', requestedAt: t0, state: 'running', dir: R3A },
    { runId: 'da-eeeeeeeeeeee', tid: 'fm-rsun359002', mode: 'unprep', node: '', by: 'own', requestedAt: t0, state: 'running', removeAccount: true }] };
  fs.writeFileSync(path.join(DIR, 'focusmon-audit.json'), JSON.stringify(st));
  A._resetForTest();
  const u = A.readinessOf('fm-rsun359001'); const p = A.readinessOf('fm-rsun359002');
  assert.equal(u.lastUninstall?.code, 'lost', JSON.stringify(u)); assert.equal(u.lastUninstall.why, 'restart'); assert.equal(u.lastUninstall.dir, R3A); assert.equal(u.lastError, undefined);
  assert.equal(p.lastUnprep?.code, 'lost', JSON.stringify(p)); assert.equal(p.lastUnprep.why, 'restart'); assert.equal(p.lastError, undefined);
  assert.equal(p.lastUnprep.goneAt, t0 - 9000, '결과를 모르는 되돌리기는 앞서 확인한 시각을 잇는다');
  fs.rmSync(path.join(DIR, 'focusmon-audit.json'), { force: true }); A._resetForTest();
});

test('⑨-2 통합 반증 3차(위치 목록) — 실패한 설치는 손댄 정도대로 의심 곳(files · dir · cut)에 적는다 · 확인된 곳을 덮지 않는다 · 옛 엣지는 단계 4 이상', async () => {
  A._resetForTest(); SET._resetForTest();
  const t0 = r3Base + 60 * 3600_000;
  SET.saveInstallDir(R3A, { by: 'own' });
  const failAt = async (t, now, install, extra = {}) => {
    r3Sync(t, now);
    const r = A.requestInstall(t, { by: 'own', now: now + 10 });
    assert.equal(r.ok, true, JSON.stringify(r));
    await r3Done(t, r.runId, { mode: 'install', ok: false, kind: 'done', dir: SET.installDir(), install, ...extra }, now + 20);
    return A.readinessOf(t.id);
  };
  // 옛 엣지(touched 없음) — 단계 경계: 1 · 3 은 놓지 않음 · 4 · 5 는 놓았을 수 있음(변이 '>= 3' · '>= 5' 를 잡는다)
  for (const [k, step, want] of [[91, 1, null], [92, 3, null], [93, 4, 'files'], [94, 5, 'files']]) {
    const rec = await failAt(r3T(k), t0 + k * 1000, { code: step === 1 ? 'auth' : 'script', fail: step === 1 ? null : 'other', step, acct: 'ops' });
    assert.deepEqual(placeAt(rec, R3A), want ? { dir: R3A, at: t0 + k * 1000 + 20, how: want } : null, `옛 엣지 step ${step}: ${JSON.stringify(rec.places)}`);
    assert.equal(rec.lastInstall.touched, want ?? 'no');
    assert.equal(seenOf(rec), null, '실패한 설치는 확인된 곳을 만들지 않는다(integ-6 의 덮어쓰기 대체)');
  }
  // 새 엣지 — touched 를 믿는다(단계와 어긋나도): cut(돌리기 시작한 뒤 끊김 — step 3) · dir(디렉터리만 만듦) · no(step 5 여도) · 모르는 값은 정제가 버리고 단계로
  const cut = await failAt(r3T(95), t0 + 95_000, { code: 'unreachable', step: 3, acct: 'ops', touched: 'cut' });
  assert.deepEqual(PL.placesOf(cut), [{ dir: R3A, at: t0 + 95_020, how: 'cut' }]); assert.equal(cut.lastInstall.touched, 'cut');
  assert.deepEqual(PL.placesOf(await failAt(r3T(96), t0 + 96_000, { code: 'script', fail: 'dir-owner', step: 3, acct: 'ops', touched: 'dir' })), [{ dir: R3A, at: t0 + 96_020, how: 'dir' }]);
  assert.deepEqual(PL.placesOf(await failAt(r3T(97), t0 + 97_000, { code: 'script', fail: 'dir-netfs', step: 5, acct: 'ops', touched: 'no' })), []);
  assert.deepEqual(PL.placesOf(await failAt(r3T(98), t0 + 98_000, { code: 'script', fail: 'other', step: 3, acct: 'ops', touched: 'yes!' })), [], '모르는 값 → 옛 엣지처럼 단계(3 = 놓지 않음)');
  assert.deepEqual(PL.placesOf(await failAt(r3T(99), t0 + 99_000, { code: 'script', fail: 'other', step: 4, acct: 'ops', touched: 'maybe' })), [{ dir: R3A, at: t0 + 99_020, how: 'files' }], '옛 낱말(maybe)도 모르는 값 → 단계(4 = 파일)');
  // 제거 · 다시 설치가 그곳을 본다 — 설정이 B 로 바뀌어도. 준비 확인 후보에는 의심 곳을 넣지 않는다(통합 반증 3차 new 3 — 기본 경로가 밀려났다)
  SET.saveInstallDir(R3B, { by: 'own' });
  const t94 = r3T(94);
  assert.deepEqual(A.uninstallTargetOf(A.readinessOf(t94.id), R3B), { dir: R3A, basis: 'stop', at: t0 + 94_020, how: 'files', from: null, others: [] });
  assert.deepEqual(A.dirCandidates(A.readinessOf(t94.id)), [R3B, '']);
  r3Sync(t94, t0 + 200_000);
  const ri = A.requestInstall(t94, { by: 'own', now: t0 + 200_010 });
  assert.equal(ri.ok, true, JSON.stringify(ri));
  assert.deepEqual(r3Sync(t94, t0 + 200_020).jobs.find((j) => j.runId === ri.runId)?.expect.oldDirs, [R3A], '다시 설치의 옛 위치 정리가 의심 곳을 본다');
  // 그 설치가 B 에 성공했고 옛 위치(A)에서 남긴 것이 없으면 A 는 잊는다 · 남긴 것이 있으면 그대로
  await r3Done(t94, ri.runId, { mode: 'install', ok: true, kind: 'done', dir: R3B, ready: r3Lines(R3B), install: { code: 'ok', step: 7, acct: 'ops', oldKeep: 0, touched: 'files' } }, t0 + 200_100);
  assert.deepEqual(PL.placesOf(A.readinessOf(t94.id)), [{ dir: R3B, at: t0 + 200_100, how: 'seen', from: 'install' }]);
  const t93 = r3T(93);
  r3Sync(t93, t0 + 210_000);
  const r93 = A.requestInstall(t93, { by: 'own', now: t0 + 210_010 });
  await r3Done(t93, r93.runId, { mode: 'install', ok: true, kind: 'done', dir: R3B, ready: r3Lines(R3B), install: { code: 'ok', step: 7, acct: 'ops', oldKeep: 1, oldKeepWhy: { changed: 1 }, touched: 'files' } }, t0 + 210_100);
  assert.equal(placeAt(A.readinessOf(t93.id), R3A)?.how, 'files', '옛 위치에 남긴 것(판본이 다름)이 있으면 그곳을 잊지 않는다');
  // 통합 반증 5차 new-1: 옛 노드(남긴 곳을 말하지 않음)의 남김은 모두 아니면 전무 — 옛 위치 A 에 남김 표지(다시 설치가 또 정리하지 않는다)
  assert.deepEqual(A.uninstallTargetOf(A.readinessOf(t93.id), R3B), { dir: R3B, basis: 'here', at: t0 + 210_100, how: 'seen', from: 'install', others: [{ dir: R3A, how: 'files', kept: true }] }, '확인된 곳이 먼저 · 의심 곳은 함께 알린다(남김 표지와 함께)');
  // 실패한 설치가 남은 노드의 결과를 보낸 설치(노드 실패 · 준비 줄 없음)는 잊지 않는다 — 옛 위치를 지우는 것은 노드가 'ok' 로 끝낸 설치만
  const t95 = r3T(95);
  r3Sync(t95, t0 + 220_000);
  const r95 = A.requestInstall(t95, { by: 'own', now: t0 + 220_010 });
  await r3Done(t95, r95.runId, { mode: 'install', ok: false, kind: 'done', dir: R3B, install: { code: 'script', fail: 'other', step: 3, acct: 'ops', oldKeep: 0, touched: 'no' } }, t0 + 220_100);
  assert.equal(placeAt(A.readinessOf(t95.id), R3A)?.how, 'cut', '실패한 설치의 oldKeep 0 은 옛 위치를 정리했다는 뜻이 아니다');
  SET.saveInstallDir('', { by: 'own' });
});

test('⑨-2b 통합 반증 3차 — 확인된 곳을 덮지 않는다 · 제거가 한 곳씩 비운다 · 준비 확인 · 결과를 못 받은 설치 · 상태 파일 검사', async () => {
  A._resetForTest(); SET._resetForTest();
  const t0 = r3Base + 70 * 3600_000;
  // r3 전제: A 에 설치 ok(확인된 곳 A) → 두 파일 손으로 지워짐(준비 확인은 확인된 곳을 지우지 않는다 — 포탈 sudoers 가 남았을 수 있다) → 설정 B
  const t = r3T(81); await r3Setup(t, t0);
  assert.deepEqual(PL.placesOf(A.readinessOf(t.id)), [{ dir: R3A, at: t0 + 20, how: 'seen', from: 'install' }], '준비 확인의 두 파일 없음은 확인된 곳을 지우지 않는다');
  r3Sync(t, t0 + 300_000);
  const rf = A.requestInstall(t, { by: 'own', now: t0 + 300_010 });
  await r3Done(t, rf.runId, { mode: 'install', ok: false, kind: 'done', dir: R3B, install: { code: 'script', fail: 'sudoers', step: 5, acct: 'ops', touched: 'files' } }, t0 + 300_100);
  let rec = A.readinessOf(t.id);
  assert.equal(seenOf(rec)?.dir, R3A, '수정 전(integ-6): 실패한 B 설치가 확인된 위치 A 를 덮었다');
  assert.deepEqual(A.uninstallTargetOf(rec, R3B), { dir: R3A, basis: 'last', at: t0 + 20, how: 'seen', from: 'install', others: [{ dir: R3B, how: 'files' }] });
  // 실패한 다시 설치(A — 확인된 곳)는 확인된 곳을 의심으로 낮추지 않는다 · 본 시각도 그대로
  SET.saveInstallDir(R3A, { by: 'own' });
  r3Sync(t, t0 + 350_000);
  const rf2 = A.requestInstall(t, { by: 'own', now: t0 + 350_010 });
  await r3Done(t, rf2.runId, { mode: 'install', ok: false, kind: 'done', dir: R3A, install: { code: 'script', fail: 'other', step: 4, acct: 'ops', touched: 'files' } }, t0 + 350_100);
  assert.deepEqual(placeAt(A.readinessOf(t.id), R3A), { dir: R3A, at: t0 + 20, how: 'seen', from: 'install' });
  SET.saveInstallDir(R3B, { by: 'own' });
  // A 를 지움(두 파일 없음 · 지우지 못한 것 없음) → 다음 제거는 의심 곳 B → B 도 지움 → 목록이 빈다
  r3Sync(t, t0 + 400_000);
  const u1 = A.requestUninstall(t, { by: 'own', now: t0 + 400_010, expectDir: R3A });
  assert.equal(u1.ok, true, JSON.stringify(u1));
  await r3Done(t, u1.runId, { mode: 'uninstall', ok: true, kind: 'done', dir: R3A, ready: r3Lines(R3A, { prog: false, wrap: false }), uninstall: { code: 'ok', step: 4, removed: { sudoers: true } } }, t0 + 400_100);
  rec = A.readinessOf(t.id);
  assert.equal(placeAt(rec, R3A), null); assert.deepEqual(A.uninstallTargetOf(rec, R3B), { dir: R3B, basis: 'stop', at: t0 + 300_100, how: 'files', from: null, others: [] });
  r3Sync(t, t0 + 500_000);
  const u2 = A.requestUninstall(t, { by: 'own', now: t0 + 500_010 });
  assert.equal(u2.dir, R3B); assert.equal(u2.basis, 'stop');
  await r3Done(t, u2.runId, { mode: 'uninstall', ok: true, kind: 'done', dir: R3B, ready: r3Lines(R3B, { prog: false, wrap: false }), uninstall: { code: 'ok', step: 4, removed: { program: true, wrapper: true } } }, t0 + 500_100);
  assert.deepEqual(PL.placesOf(A.readinessOf(t.id)), [], '두 파일 없음을 확인한 제거는 그곳의 줄을 지운다');
  assert.equal(A.uninstallTargetOf(A.readinessOf(t.id), R3B).basis, 'settings');
  // 준비 확인이 의심 곳을 보면(그곳이 후보일 때 — 설정 · 기본 경로) 풀린다 — 파일이 있으면 확인된 곳으로 · 두 파일과 그 디렉터리까지 없음을 끝까지 봤으면 지움
  //   (통합 반증 4차 N4: 두 파일만 없고 디렉터리가 남았으면 둔다 — 'cut' · 'dir' 이 기억하려던 빈 폴더 · 표지)
  for (const [k, ready, want] of [[82, r3Lines(R3A), 'seen'], [83, r3Lines(R3A, { prog: false, wrap: false }), 'cut'], [87, r3NoDir(r3Lines(R3A, { prog: false, wrap: false }), R3A), null]]) {
    const tk = r3T(k); SET.saveInstallDir(R3A, { by: 'own' });
    r3Sync(tk, t0 + k * 10_000);
    const r = A.requestInstall(tk, { by: 'own', now: t0 + k * 10_000 + 10 });
    await r3Done(tk, r.runId, { mode: 'install', ok: false, kind: 'done', dir: R3A, install: { code: 'timeout', step: 3, acct: 'ops', touched: 'cut' } }, t0 + k * 10_000 + 20);
    assert.deepEqual(A.dirCandidates(A.readinessOf(tk.id)), [R3A, '']);
    const c = A.requestAudit(tk, { mode: 'check', by: 'own', now: t0 + k * 10_000 + 100_000 });
    assert.equal(c.ok, true, JSON.stringify(c));
    await r3Done(tk, c.runId, { mode: 'check', ok: true, kind: 'done', dir: R3A, ready }, t0 + k * 10_000 + 100_100);
    const exp = want === 'seen' ? [{ dir: R3A, at: t0 + k * 10_000 + 100_100, how: 'seen', from: 'ready' }] : want === 'cut' ? [{ dir: R3A, at: t0 + k * 10_000 + 20, how: 'cut' }] : [];
    assert.deepEqual(PL.placesOf(A.readinessOf(tk.id)), exp, `준비 확인이 본 의심 곳(${k}: ${want}) — 수정 전(4차 N4): 두 파일만 없어도 지웠다`);
  }
  // 준비 줄이 잘렸으면(끝 표지 없음) 지우지 않는다
  { const tk = r3T(86); SET.saveInstallDir(R3A, { by: 'own' });
    r3Sync(tk, t0 + 860_000);
    const r = A.requestInstall(tk, { by: 'own', now: t0 + 860_010 });
    await r3Done(tk, r.runId, { mode: 'install', ok: false, kind: 'done', dir: R3A, install: { code: 'timeout', step: 3, acct: 'ops', touched: 'cut' } }, t0 + 860_020);
    const c = A.requestAudit(tk, { mode: 'check', by: 'own', now: t0 + 870_000 });
    await r3Done(tk, c.runId, { mode: 'check', ok: true, kind: 'done', dir: R3A, ready: r3Lines(R3A, { prog: false, wrap: false }).slice(0, -1) }, t0 + 870_100);
    assert.equal(placeAt(A.readinessOf(tk.id), R3A)?.how, 'cut', '잘린 준비 줄은 없음의 증거가 아니다'); }
  // 결과를 못 받은 설치 — 배달된 뒤 끊김(no-result)은 'lost'(그 작업의 runId) · 배달 안 됨은 아무것도 적지 않는다
  SET.saveInstallDir(R3A, { by: 'own' });
  const tl = r3T(84); r3Sync(tl, t0 + 900_000);
  const rl = A.requestInstall(tl, { by: 'own', now: t0 + 900_010 });
  assert.equal(r3Sync(tl, t0 + 900_020).jobs.some((j) => j.runId === rl.runId), true, '배달됨');
  A.sweep(t0 + 900_020 + A.SEEN_TTL_MS + 60_000);
  assert.equal(A.readinessOf(tl.id).lastInstall.code, 'lost'); assert.equal(A.readinessOf(tl.id).lastInstall.why, 'no-result'); assert.equal(A.readinessOf(tl.id).lastInstall.touched, null);
  assert.deepEqual(PL.placesOf(A.readinessOf(tl.id)), [{ dir: R3A, at: t0 + 900_020 + A.SEEN_TTL_MS + 60_000, how: 'lost', runIds: [rl.runId] }]);
  const tu = r3T(85); r3Sync(tu, t0 + 950_000);
  A.requestInstall(tu, { by: 'own', now: t0 + 950_010 });
  A.sweep(t0 + 950_010 + A.DELIVER_TTL_MS + 60_000);
  assert.equal(A.readinessOf(tu.id).lastInstall.why, 'undelivered'); assert.deepEqual(PL.placesOf(A.readinessOf(tu.id)), [], '받아 가지 않은 설치는 아무것도 놓지 않았다');
  // 상태 파일의 places 검사(손으로 고친 값) — 규칙 밖 디렉터리 · 배열 아님 · 모르는 근거 · 겹친 곳(앞 줄) · 시각 · from · runIds 는 근거에 맞을 때만(글자만 · 겹침 없이 · 40자 · 상한 LOST_IDS_MAX)
  assert.deepEqual(PL.placesOf({ places: [{ dir: 'relative/x', how: 'seen', at: 1 }] }), []); assert.deepEqual(PL.placesOf({ places: '/opt/dvc/a' }), []);
  assert.deepEqual(PL.placesOf({ places: [{ dir: R3A, how: 'maybe', at: 1 }, null, 'x'] }), []);
  assert.deepEqual(PL.placesOf({ places: [{ dir: R3A, how: 'seen', at: 'x', from: 'zzz', runIds: ['r'] }, { dir: R3A, how: 'files', at: 9 }, { dir: R3B, how: 'files', at: 2, from: 'install', runIds: ['r'] }, { dir: '', how: 'lost', at: 3, runIds: ['da-1', 'da-1', 7, '', 'x'.repeat(50), 'da-2', 'da-3', 'da-4'] }] }),
    [{ dir: R3A, at: 0, how: 'seen', from: null }, { dir: R3B, at: 2, how: 'files' }, { dir: '', at: 3, how: 'lost', runIds: ['da-1', 'x'.repeat(40), 'da-2', 'da-3'] }]);
  assert.equal(PL.LOST_IDS_MAX, 4);
  assert.deepEqual(PL.placesOf({ places: [{ dir: R3A, how: 'lost', at: 1, runId: 'da-1' }, { dir: R3B, how: 'lost', at: 1, runIds: 'da-1' }] }), [{ dir: R3A, at: 1, how: 'lost' }, { dir: R3B, at: 1, how: 'lost' }], '옛 한 칸(runId) · 배열 아님은 작업 없는 lost(늦은 결과가 거두지 못한다 — 제거 · 다시 설치가 비운다)');
  assert.equal(PL.placesOf({ places: Array.from({ length: 20 }, (_, i) => ({ dir: `/opt/dvc/p${i}`, how: 'files', at: i })) }).length, PL.PLACES_MAX);
  SET.saveInstallDir('', { by: 'own' });
});

test('⑨-2c 통합 반증 3차 각 경우 — 늦게 온 결과 · 두 번 연속 실패 · 준비 확인 후보 · 접속 준비 + 점검 · 제거의 못 지운 것 · 준비 안 됨 · 목록 규칙', async () => {
  A._resetForTest(); SET._resetForTest();
  const t0 = r3Base + 80 * 3600_000;
  const R3C = '/opt/dvc/third';
  const lostInstall = (t, now) => {   // 배달된 뒤 결과 없음 → lost(no-result)
    r3Sync(t, now);
    const r = A.requestInstall(t, { by: 'own', now: now + 10 });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r3Sync(t, now + 20).jobs.some((j) => j.runId === r.runId), true);
    A.sweep(now + 20 + A.SEEN_TTL_MS + 60_000);
    return r.runId;
  };
  // (new 1) 결과를 못 받아 적은 줄은 늦게 온 실제 결과로 갈음한다 — 아무것도 놓지 않았으면(touched no) 지우고 · 파일 단계면 files · 성공이면 확인된 곳
  SET.saveInstallDir(R3A, { by: 'own' });
  for (const [k, install, want] of [
    [61, { code: 'auth', step: 1, acct: 'ops', touched: 'no' }, null],
    [62, { code: 'script', fail: 'other', step: 4, acct: 'ops', touched: 'files' }, 'files'],
    [63, { code: 'ok', step: 7, acct: 'ops', touched: 'files' }, 'seen'],
  ]) {
    const tk = r3T(k); const base = t0 + k * 1_000_000;
    const runId = lostInstall(tk, base);
    assert.equal(placeAt(A.readinessOf(tk.id), R3A)?.how, 'lost');
    await r3Done(tk, runId, { mode: 'install', ok: install.code === 'ok', kind: install.code === 'ok' ? 'done' : 'not-ready', dir: R3A, ready: install.code === 'ok' ? r3Lines(R3A) : [], install }, base + A.SEEN_TTL_MS + 120_000);
    assert.equal(placeAt(A.readinessOf(tk.id), R3A)?.how ?? null, want, `늦게 온 결과 ${install.code}: ${JSON.stringify(A.readinessOf(tk.id).places)}`);
    assert.equal(PL.placesOf(A.readinessOf(tk.id)).some((x) => x.how === 'lost'), false);
  }
  // (new 2) 두 번 연속 실패한 B(앞 근거가 세면 그대로) 뒤 C 의 결과 없는 설치 — 두 곳 다 남는다(한 칸이면 C 가 B 를 덮었다)
  { const tk = r3T(64); const base = t0 + 64_000_000;
    SET.saveInstallDir(R3B, { by: 'own' });
    for (const [i, touched] of [[0, 'files'], [1, 'dir']]) {
      r3Sync(tk, base + i * 1000);
      const r = A.requestInstall(tk, { by: 'own', now: base + i * 1000 + 10 });
      await r3Done(tk, r.runId, { mode: 'install', ok: false, kind: 'done', dir: R3B, install: { code: 'script', fail: 'other', step: 4, acct: 'ops', touched } }, base + i * 1000 + 20);
    }
    assert.deepEqual(PL.placesOf(A.readinessOf(tk.id)), [{ dir: R3B, at: base + 20, how: 'files' }], '약한 새 근거(dir)는 센 앞 근거(files)를 낮추지 않는다');
    SET.saveInstallDir(R3C, { by: 'own' });
    const runId = lostInstall(tk, base + 100_000);
    const rec = A.readinessOf(tk.id);
    assert.deepEqual(PL.placesOf(rec).map((x) => [x.dir, x.how]), [[R3C, 'lost'], [R3B, 'files']]);
    assert.deepEqual(placeAt(rec, R3C).runIds, [runId]);
    assert.deepEqual(A.uninstallTargetOf(rec, R3C), { dir: R3C, basis: 'stop', at: base + 100_020 + A.SEEN_TTL_MS + 60_000, how: 'lost', from: null, others: [{ dir: R3B, how: 'files' }] });
    assert.deepEqual(A.oldDirsOf(rec, R3C), [R3B]); assert.deepEqual(A.oldDirsOf(rec, R3A), [R3C, R3B]); }
  // (new 3) 준비 확인 후보는 확인된 곳 → 설정 → 기본 경로 — 의심 곳이 여럿이어도 기본 경로가 밀려나지 않는다 · 준비 확인이 A 를 봐도 의심 곳 B 는 그대로
  { const tk = r3T(65); const base = t0 + 65_000_000;
    SET.saveInstallDir(R3A, { by: 'own' });
    r3Sync(tk, base);
    const ri = A.requestInstall(tk, { by: 'own', now: base + 10 });
    await r3Done(tk, ri.runId, { mode: 'install', ok: true, kind: 'done', dir: R3A, ready: r3Lines(R3A), install: { code: 'ok', step: 7, acct: 'ops', touched: 'files' } }, base + 20);
    SET.saveInstallDir(R3B, { by: 'own' });
    r3Sync(tk, base + 1000);
    const rb = A.requestInstall(tk, { by: 'own', now: base + 1010 });
    await r3Done(tk, rb.runId, { mode: 'install', ok: false, kind: 'done', dir: R3B, install: { code: 'script', fail: 'sudoers', step: 5, acct: 'ops', touched: 'files' } }, base + 1020);
    SET.saveInstallDir(R3C, { by: 'own' });
    assert.deepEqual(A.dirCandidates(A.readinessOf(tk.id)), [R3A, R3C, ''], '수정 전: [A, B, C] — 기본 경로가 빠졌다');
    const c = A.requestAudit(tk, { mode: 'check', by: 'own', now: base + 200_000 });
    await r3Done(tk, c.runId, { mode: 'check', ok: true, kind: 'done', dir: R3A, ready: r3Lines(R3A) }, base + 200_100);
    const rec = A.readinessOf(tk.id);
    assert.equal(placeAt(rec, R3B)?.how, 'files');
    assert.deepEqual(A.uninstallTargetOf(rec, R3C), { dir: R3A, basis: 'here', at: base + 200_100, how: 'seen', from: 'ready', others: [{ dir: R3B, how: 'files' }] });
    const many = { dir: null, places: [{ dir: '/opt/dvc/p1', how: 'files', at: 3 }, { dir: '/opt/dvc/p2', how: 'cut', at: 2 }, { dir: '/opt/dvc/p3', how: 'lost', at: 1, runIds: ['da-x'] }] };
    assert.deepEqual(A.dirCandidates(many), [R3C, '']);
    assert.deepEqual(A.dirCandidates({ ...many, places: [...many.places, { dir: R3B, how: 'seen', at: 0, from: 'ready' }] }), [R3B, R3C, '']); }
  // (new 4) 접속 준비 + 디스크 점검 — 옛 위치 정리는 설치와 같은 함수(확인된 곳 · 의심 곳) · 결과를 못 받으면 'lost' · 늦게 온 결과가 갈음한다
  { const tp = r3T(66); const base = t0 + 66_000_000;
    const pSync = (now, results = []) => A.handleEdgeAudit(R3_AGENT, new Map([[tp.id, tp]]), { caps: ['install', 'prep', 'uninstall'], cred: { [tp.id]: { state: 'ok', src: 'corp', acct: 'ops', key: 'k' } }, credPrep: { [tp.id]: { state: 'ok', src: 'corp', acct: 'ops', key: 'k' } }, results }, now);
    SET.saveInstallDir(R3A, { by: 'own' });
    pSync(base);
    const ri = A.requestInstall(tp, { by: 'own', now: base + 10 });
    pSync(base + 20, [{ runId: ri.runId, result: { mode: 'install', ok: true, kind: 'done', dir: R3A, ready: r3Lines(R3A), install: { code: 'ok', step: 7, acct: 'ops', touched: 'files' } } }]);
    await new Promise((x) => setTimeout(x, 30));
    SET.saveInstallDir(R3B, { by: 'own' });
    pSync(base + 1000);
    const rb = A.requestInstall(tp, { by: 'own', now: base + 1010 });
    pSync(base + 1020, [{ runId: rb.runId, result: { mode: 'install', ok: false, kind: 'done', dir: R3B, install: { code: 'script', fail: 'other', step: 3, acct: 'ops', touched: 'dir' } } }]);
    await new Promise((x) => setTimeout(x, 30));
    SET.saveInstallDir(R3C, { by: 'own' });
    pSync(base + 2000);
    const rp = A.requestPrep(tp, { by: 'own', withAudit: true, now: base + 2010 });
    assert.equal(rp.ok, true, JSON.stringify(rp));
    assert.deepEqual(pSync(base + 2020).jobs.find((j) => j.runId === rp.runId)?.expect.oldDirs, [R3A, R3B], '수정 전: [rec.dir] 만 — 의심 곳 B 를 정리하지 않았다');
    A.sweep(base + 2020 + A.SEEN_TTL_MS + 60_000);
    assert.equal(A.readinessOf(tp.id).lastPrep?.code, 'lost');
    assert.deepEqual(placeAt(A.readinessOf(tp.id), R3C), { dir: R3C, at: base + 2020 + A.SEEN_TTL_MS + 60_000, how: 'lost', runIds: [rp.runId] }, '수정 전: 접속 준비 갈래는 적지 않았다');
    pSync(base + 2020 + A.SEEN_TTL_MS + 120_000, [{ runId: rp.runId, result: { mode: 'prep', ok: false, kind: 'done', dir: R3C, ready: [], prep: { code: 'ok', step: 7 }, login: { ok: true, kind: 'ok' },
      install: { code: 'script', fail: 'dir-netfs', step: 3, acct: 'ops', touched: 'no' } } }]);
    await new Promise((x) => setTimeout(x, 30));
    assert.equal(placeAt(A.readinessOf(tp.id), R3C), null, '늦게 온 결과(놓지 않음)가 lost 줄을 거둔다');
    assert.deepEqual(PL.placesOf(A.readinessOf(tp.id)).map((x) => [x.dir, x.how]), [[R3B, 'dir'], [R3A, 'seen']]);
    // 함께가 아닌 접속 준비는 아무것도 적지 않는다
    pSync(base + 3_000_000);
    const rq = A.requestPrep(tp, { by: 'own', now: base + 3_000_010 });
    assert.equal(rq.ok, true, JSON.stringify(rq));
    pSync(base + 3_000_020);
    A.sweep(base + 3_000_020 + A.SEEN_TTL_MS + 60_000);
    assert.equal(placeAt(A.readinessOf(tp.id), R3C), null, '디스크 점검을 함께 하지 않은 준비는 그 디렉터리에 아무것도 하지 않는다'); }
  // (new 5 · 변이 M9) 제거의 준비 줄은 준비 확인 갈래가 지우지 않는다 — 두 파일이 없어도 지우지 못한 것(rmfail)이 남았으면 그 곳(의심 곳 포함)을 잊지 않는다
  { const tk = r3T(67); const base = t0 + 67_000_000;
    SET.saveInstallDir(R3B, { by: 'own' });
    r3Sync(tk, base);
    const rb = A.requestInstall(tk, { by: 'own', now: base + 10 });
    await r3Done(tk, rb.runId, { mode: 'install', ok: false, kind: 'done', dir: R3B, install: { code: 'script', fail: 'sudoers', step: 5, acct: 'ops', touched: 'files' } }, base + 20);
    r3Sync(tk, base + 1000);
    const u = A.requestUninstall(tk, { by: 'own', now: base + 1010 });
    assert.equal(u.dir, R3B); assert.equal(u.basis, 'stop');
    await r3Done(tk, u.runId, { mode: 'uninstall', ok: true, kind: 'done', dir: R3B, ready: r3Lines(R3B, { prog: false, wrap: false }), uninstall: { code: 'partial', step: 4, removed: { program: true, wrapper: true }, kept: { sudoers: 'rmfail' } } }, base + 1100);
    assert.equal(A.readinessOf(tk.id).lastUninstall.code, 'partial');
    assert.equal(placeAt(A.readinessOf(tk.id), R3B)?.how, 'files', '지우지 못한 sudoers 가 그곳을 가리킬 수 있다');
    // 준비 줄 없이 온 제거(확인 못 함 — check)도 잊지 않는다
    r3Sync(tk, base + 2000);
    const u2 = A.requestUninstall(tk, { by: 'own', now: base + 2010 });
    await r3Done(tk, u2.runId, { mode: 'uninstall', ok: true, kind: 'done', dir: R3B, ready: [], uninstall: { code: 'ok', step: 4, removed: { sudoers: true } } }, base + 2100);
    assert.equal(A.readinessOf(tk.id).lastUninstall.code, 'check'); assert.equal(placeAt(A.readinessOf(tk.id), R3B)?.how, 'files'); }
  // (new 9) 노드는 끝냈는데 중앙 다시 판정이 '준비 안 됨' — 같은 곳에 한 줄(확인된 곳)뿐 · 엣지 판과 무관
  for (const [k, touched] of [[68, 'files'], [69, undefined]]) {
    const tk = r3T(k); const base = t0 + k * 1_000_000;
    SET.saveInstallDir(R3A, { by: 'own' });
    r3Sync(tk, base);
    const r = A.requestInstall(tk, { by: 'own', now: base + 10 });
    const ready = r3Lines(R3A).map((l) => (l === '##DR sudo ok' ? '##DR sudo no' : l));
    await r3Done(tk, r.runId, { mode: 'install', ok: true, kind: 'done', dir: R3A, ready, install: { code: 'ok', step: 7, acct: 'ops', ...(touched ? { touched } : {}) } }, base + 20);
    const rec = A.readinessOf(tk.id);
    assert.equal(rec.lastInstall.code, 'not-ready'); assert.equal(rec.state, 'nosudo');
    assert.deepEqual(PL.placesOf(rec), [{ dir: R3A, at: base + 20, how: 'seen', from: 'ready' }], `엣지 touched ${touched}`);
  }
  // 옛 엣지(touched 없음)가 끝까지 한 설치인데 준비 줄이 잘려 파일 줄을 못 봤다 — 단계 7 은 파일을 놓았다(수정 전: 4 · 5 만 — 아무 곳에도 적지 않았다)
  { const tk = r3T(70); const base = t0 + 70_000_000;
    r3Sync(tk, base);
    const r = A.requestInstall(tk, { by: 'own', now: base + 10 });
    await r3Done(tk, r.runId, { mode: 'install', ok: true, kind: 'done', dir: R3A, ready: ['##DR 1', '##DR py 3.6.8'], install: { code: 'ok', step: 7, acct: 'ops' } }, base + 20);
    const rec = A.readinessOf(tk.id);
    assert.equal(rec.lastInstall.code, 'not-ready', JSON.stringify(rec.lastInstall));
    assert.deepEqual(PL.placesOf(rec), [{ dir: R3A, at: base + 20, how: 'files' }]); }
  // 목록 규칙(places.js) — 센 근거를 남긴다 · 같은 근거는 새 줄 · 넘치면 가장 약한 의심 줄(같으면 가장 오래된 — 통합 반증 4차 N2) · 의심 줄만 지우기 · lost 거두기는 그 작업만
  { const rec = {};
    PL.notePlace(rec, { dir: R3A, how: 'seen', at: 1, from: 'install' });
    PL.notePlace(rec, { dir: R3A, how: 'files', at: 2 });
    assert.deepEqual(PL.placesOf(rec), [{ dir: R3A, at: 1, how: 'seen', from: 'install' }]);
    PL.notePlace(rec, { dir: R3A, how: 'seen', at: 3, from: 'ready' });
    assert.deepEqual(PL.placesOf(rec), [{ dir: R3A, at: 3, how: 'seen', from: 'ready' }]);
    PL.notePlace(rec, { dir: R3B, how: 'lost', at: 4, runId: 'da-aaaaaaaaaaaa' });
    PL.notePlace(rec, { dir: R3B, how: 'cut', at: 5 });
    assert.deepEqual(PL.placesOf(rec).map((x) => [x.dir, x.how]), [[R3B, 'cut'], [R3A, 'seen']]);
    for (let i = 0; i < 5; i++) PL.notePlace(rec, { dir: `/opt/dvc/q${i}`, how: 'lost', at: 10 + i, runId: `da-00000000000${i}` });
    assert.deepEqual(PL.placesOf(rec).map((x) => x.dir), ['/opt/dvc/q4', '/opt/dvc/q3', '/opt/dvc/q2', '/opt/dvc/q1', R3B, R3A], '넘치면 가장 약한 의심 줄(lost) 가운데 가장 오래된 q0 — 더 센 B(cut) · 확인된 곳 A 는 남긴다');
    PL.dropLost(rec, 'da-000000000002');
    assert.deepEqual(PL.placesOf(rec).map((x) => x.dir), ['/opt/dvc/q4', '/opt/dvc/q3', '/opt/dvc/q1', R3B, R3A]);
    PL.forgetDoubt(rec, R3A); PL.forgetDoubt(rec, '/opt/dvc/q4');
    assert.deepEqual(PL.placesOf(rec).map((x) => x.dir), ['/opt/dvc/q3', '/opt/dvc/q1', R3B, R3A], '의심 줄만 지운다');
    PL.forgetPlace(rec, R3A);
    assert.equal(placeAt(rec, R3A), null);
    const all = {};
    for (let i = 0; i < 8; i++) PL.notePlace(all, { dir: `/opt/dvc/s${i}`, how: 'seen', at: i, from: 'ready' });
    assert.deepEqual(PL.placesOf(all).map((x) => x.at), [7, 6, 5, 4, 3, 2], '모두 확인된 곳이면 가장 오래된 줄부터');
    assert.deepEqual(PL.placesOf(PL.notePlace({}, { dir: 'rel/x', how: 'seen', at: 1 })), [], '규칙 밖 디렉터리는 적지 않는다');
    assert.deepEqual(PL.placesOf(PL.notePlace({}, { dir: R3A, how: 'maybe', at: 1 })), []); }
  // 옛 위치(다시 설치 · 접속 준비 + 점검) — 준비 상태의 위치 → 확인된 곳 → 의심 곳 · 새 디렉터리 빼고 · 상한 3 · 디렉터리를 모르면 빈 목록
  { const rec = { dir: '/opt/dvc/h', places: [{ dir: '/opt/dvc/d1', how: 'files', at: 9 }, { dir: '/opt/dvc/s1', how: 'seen', at: 8, from: 'ready' }, { dir: '/opt/dvc/s2', how: 'seen', at: 7, from: 'install' }, { dir: '/opt/dvc/d2', how: 'cut', at: 6 }] };
    assert.deepEqual(A.oldDirsOf(rec, '/opt/dvc/new'), ['/opt/dvc/h', '/opt/dvc/s1', '/opt/dvc/s2']);
    assert.deepEqual(A.oldDirsOf(rec, '/opt/dvc/s1'), ['/opt/dvc/h', '/opt/dvc/s2', '/opt/dvc/d1']);
    assert.deepEqual(A.oldDirsOf({ dir: null, places: rec.places }, '/opt/dvc/h'), ['/opt/dvc/s1', '/opt/dvc/s2', '/opt/dvc/d1']);
    assert.deepEqual(A.oldDirsOf(rec, null), []); assert.deepEqual(A.oldDirsOf(null, R3A), []);
    assert.equal(PL.OLD_DIRS_MAX, 3); }
  // 근거 낱말 = 웹 글 1:1
  assert.deepEqual(Object.keys(W.PLACE_HOW_TEXT).sort(), [...PL.PLACE_HOW].sort());
  SET.saveInstallDir('', { by: 'own' });
});

test('⑨-2d 통합 반증 4차 N1 ~ N7 — 늦은 결과는 어느 결과든 그 작업의 lost 를 거둔다 · 버림 순서 · 거듭된 lost · 디렉터리가 남은 의심 곳 · 노드 check 의 옛 위치 · 다른 곳의 제거 · 옛 상태 옮김', async () => {
  A._resetForTest(); SET._resetForTest();
  const t0 = r3Base + 90 * 3600_000;
  const cr = { state: 'ok', src: 'corp', acct: 'ops', key: 'k' };
  // N6 — 준비 상태의 위치(A — 준비됨 · 목록 밖: 상한 버림 · 옛 중앙 · 손으로 고친 상태)와 다른 곳(B)을 비운 제거는 A 의 위치 · 상태를 지우지 않는다(준비 줄 갈래 · 제거 갈래 둘 다)
  { const t6 = r3T(78); const base = t0 + 78_000_000;
    SET.saveInstallDir('', { by: 'own' });
    const t6x = r3T(89);
    r3WriteState({ [t6.id]: { at: 50, state: 'ready', dir: R3A, dirBy: 'ready', places: [{ dir: R3B, how: 'seen', from: 'install', at: 60 }] },
      [t6x.id]: { at: 50, state: 'ready', dir: '/tmp/evil', dirBy: 'ready', places: [{ dir: R3B, how: 'seen', from: 'install', at: 60 }] } });
    assert.deepEqual(A.uninstallTargetOf(A.readinessOf(t6.id), ''), { dir: R3B, basis: 'last', at: 60, how: 'seen', from: 'install', others: [{ dir: R3A, how: null }] });
    r3Sync(t6, base);
    const u = A.requestUninstall(t6, { by: 'own', now: base + 10, expectDir: R3B });
    assert.equal(u.ok, true, JSON.stringify(u)); assert.equal(u.dir, R3B);
    await r3Done(t6, u.runId, { mode: 'uninstall', ok: true, kind: 'done', dir: R3B, ready: r3Lines(R3B, { prog: false, wrap: false }), uninstall: { code: 'ok', step: 4, removed: { program: true, wrapper: true, sudoers: true } } }, base + 100);
    let rec = A.readinessOf(t6.id);
    assert.equal(rec.lastUninstall.code, 'ok'); assert.equal(placeAt(rec, R3B), null);
    assert.deepEqual([rec.dir, rec.state, rec.dirBy, rec.at], [R3A, 'ready', 'ready', 50], '수정 전(N6): 다른 곳 B 를 비운 제거가 동작 중인 A 의 위치 · 상태를 지웠다');
    assert.deepEqual(A.uninstallTargetOf(rec, ''), { dir: R3A, basis: 'here', at: 50, how: null, from: null, others: [] }, "확인 창의 약속('이 제거가 이곳을 비우면 다음 제거가 남은 곳을 봅니다')대로");
    // 같은 곳(A)을 비운 제거는 그대로 지운다
    r3Sync(t6, base + 1000);
    const u2 = A.requestUninstall(t6, { by: 'own', now: base + 1010, expectDir: R3A });
    assert.equal(u2.ok, true, JSON.stringify(u2));
    await r3Done(t6, u2.runId, { mode: 'uninstall', ok: true, kind: 'done', dir: R3A, ready: r3Lines(R3A, { prog: false, wrap: false }), uninstall: { code: 'ok', step: 4, removed: { program: true, wrapper: true, sudoers: true } } }, base + 1100);
    rec = A.readinessOf(t6.id);
    assert.deepEqual([rec.dir, rec.state, PL.placesOf(rec)], [null, 'notinstalled', []]);
    // 규칙 밖 위치(손으로 고친 상태 — /tmp 아래)는 '다른 곳' 이 아니라 모르는 위치 — 제거의 준비 줄이 상태를 새로 적는다(변이 N6c)
    r3Sync(t6x, base + 2000);
    const ux = A.requestUninstall(t6x, { by: 'own', now: base + 2010, expectDir: R3B });
    assert.equal(ux.ok, true, JSON.stringify(ux));
    await r3Done(t6x, ux.runId, { mode: 'uninstall', ok: true, kind: 'done', dir: R3B, ready: r3Lines(R3B, { prog: false, wrap: false }), uninstall: { code: 'ok', step: 4, removed: { program: true, wrapper: true, sudoers: true } } }, base + 2100);
    rec = A.readinessOf(t6x.id);
    assert.deepEqual([rec.dir, rec.state, rec.at, PL.placesOf(rec)], [null, 'notinstalled', base + 2100, []]); }
  // N1 — 접속 준비 + 디스크 점검이 배달된 뒤 결과 없음(lost 줄) → 늦게 온 결과가 설치 칸 없이 끝남(인증 실패 · 점검 건너뜀) → 그 줄을 거둔다
  { const tp = r3T(71); const base = t0 + 71_000_000;
    const pSync = (now, results = []) => A.handleEdgeAudit(R3_AGENT, new Map([[tp.id, tp]]), { caps: ['install', 'prep', 'uninstall'], cred: { [tp.id]: cr }, credPrep: { [tp.id]: cr }, results }, now);
    SET.saveInstallDir(R3A, { by: 'own' });
    pSync(base);
    const rp = A.requestPrep(tp, { by: 'own', withAudit: true, now: base + 10 });
    assert.equal(rp.ok, true, JSON.stringify(rp));
    assert.equal(pSync(base + 20).jobs.some((j) => j.runId === rp.runId), true, '배달됨');
    A.sweep(base + 20 + A.SEEN_TTL_MS + 60_000);
    assert.deepEqual(placeAt(A.readinessOf(tp.id), R3A)?.runIds, [rp.runId]);
    pSync(base + 20 + A.SEEN_TTL_MS + 120_000, [{ runId: rp.runId, result: { mode: 'prep', ok: false, kind: 'done', dir: R3A, ready: [], prep: { code: 'auth', step: 1 }, auditSkip: 'login' } }]);
    await new Promise((x) => setTimeout(x, 30));
    assert.equal(A.readinessOf(tp.id).lastPrep?.code, 'auth', '늦게 온 결과를 반영함');
    assert.equal(placeAt(A.readinessOf(tp.id), R3A), null, '수정 전(N1): 설치 칸 없이 끝난 결과는 lost 줄을 거두지 않았다'); }
  // N2 — 넘치면 의심 줄 가운데 가장 약한 근거(방금 적은 줄 포함 · 같으면 가장 오래된) · 확인된 줄은 의심 줄이 없을 때만
  { const all = {};
    for (let i = 0; i < 6; i++) PL.notePlace(all, { dir: `/opt/dvc/s${i}`, how: 'seen', at: i, from: 'ready' });
    PL.notePlace(all, { dir: '/opt/dvc/n', how: 'lost', at: 100, runId: 'da-nnnnnnnnnnnn' });
    assert.deepEqual(PL.placesOf(all).map((x) => x.dir), [5, 4, 3, 2, 1, 0].map((i) => `/opt/dvc/s${i}`), '수정 전(N2): 새 줄을 빼고 골라 확인된 곳 s0 이 밀려났다');
    const mix = {};
    PL.notePlace(mix, { dir: '/opt/dvc/f', how: 'files', at: 1 });
    for (let i = 0; i < 5; i++) PL.notePlace(mix, { dir: `/opt/dvc/l${i}`, how: 'lost', at: 10 + i, runId: `da-l${i}` });
    PL.notePlace(mix, { dir: '/opt/dvc/ln', how: 'lost', at: 20, runId: 'da-ln' });
    assert.deepEqual(PL.placesOf(mix).map((x) => x.dir), ['/opt/dvc/ln', '/opt/dvc/l4', '/opt/dvc/l3', '/opt/dvc/l2', '/opt/dvc/l1', '/opt/dvc/f'], '수정 전: 가장 오래된 의심 줄(f — 파일을 놓았을 수 있다)을 버렸다');
    const fl = {};
    PL.notePlace(fl, { dir: R3A, how: 'seen', at: 1, from: 'install' });
    for (let i = 0; i < 5; i++) PL.notePlace(fl, { dir: `/opt/dvc/f${i}`, how: 'files', at: 10 + i });
    PL.notePlace(fl, { dir: '/opt/dvc/ln', how: 'lost', at: 20, runId: 'da-ln' });
    assert.deepEqual(PL.placesOf(fl).map((x) => x.dir), ['/opt/dvc/f4', '/opt/dvc/f3', '/opt/dvc/f2', '/opt/dvc/f1', '/opt/dvc/f0', R3A], '방금 적은 줄이 가장 약하면 그 줄을 버린다'); }
  // N3 — 같은 곳의 lost 가 거듭되면 runIds 를 모두 든다 · 뒤 작업의 늦은 '놓지 않음' 결과는 앞 작업의 의심을 지우지 않는다
  { const tk = r3T(72); const base = t0 + 72_000_000;
    SET.saveInstallDir(R3A, { by: 'own' });
    const lostAt = (now) => {
      r3Sync(tk, now);
      const r = A.requestInstall(tk, { by: 'own', now: now + 10 });
      assert.equal(r.ok, true, JSON.stringify(r));
      assert.equal(r3Sync(tk, now + 20).jobs.some((j) => j.runId === r.runId), true);
      A.sweep(now + 20 + A.SEEN_TTL_MS + 60_000);
      return r.runId;
    };
    const j1 = lostAt(base);
    const b2 = base + A.SEEN_TTL_MS + 120_000;
    const j2 = lostAt(b2);
    assert.deepEqual(placeAt(A.readinessOf(tk.id), R3A)?.runIds, [j2, j1], '수정 전(N3): 한 칸(runId)이라 뒤 작업이 앞 작업을 덮었다');
    const no = { mode: 'install', ok: false, kind: 'not-ready', dir: R3A, ready: [], install: { code: 'auth', step: 1, acct: 'ops', touched: 'no' } };
    const late = b2 + A.SEEN_TTL_MS + 300_000;
    await r3Done(tk, j2, no, late);
    assert.deepEqual(placeAt(A.readinessOf(tk.id), R3A), { dir: R3A, at: b2 + 20 + A.SEEN_TTL_MS + 60_000, how: 'lost', runIds: [j1] }, '앞 작업(j1)의 결과는 아직 모른다');
    await r3Done(tk, j1, no, late + 1000);
    assert.equal(placeAt(A.readinessOf(tk.id), R3A), null, '모든 작업의 결과가 오면 거둔다'); }
  // N4 — 디렉터리만 만들다 멈춘 곳(dir): 준비 확인이 두 파일 없음을 봐도 그 디렉터리가 남았으면 둔다 · 디렉터리까지 없으면 지운다(지정 디렉터리 · 기본 경로)
  for (const [k, sdir, how] of [[73, R3A, 'keep'], [74, R3A, 'gone'], [75, '', 'keep'], [76, '', 'gone'], [80, R3A, 'noline']]) {
    const gone = how === 'gone';
    const tk = r3T(k); const base = t0 + k * 1_000_000;
    SET.saveInstallDir(sdir, { by: 'own' });
    r3Sync(tk, base);
    const r = A.requestInstall(tk, { by: 'own', now: base + 10 });
    assert.equal(r.ok, true, JSON.stringify(r));
    await r3Done(tk, r.runId, { mode: 'install', ok: false, kind: 'done', dir: sdir, install: { code: 'script', fail: 'dir-owner', step: 3, acct: 'ops', touched: 'dir' } }, base + 20);
    assert.deepEqual(PL.placesOf(A.readinessOf(tk.id)), [{ dir: sdir, at: base + 20, how: 'dir' }]);
    const c = A.requestAudit(tk, { mode: 'check', by: 'own', now: base + 100_000 });
    assert.equal(c.ok, true, JSON.stringify(c));
    const lines = r3Lines(sdir, { prog: false, wrap: false });
    const need = B.dirsToCheck(B.pathsFor(sdir)).need[0];
    const ready = gone ? r3NoDir(lines, need) : how === 'noline' ? lines.filter((l) => !l.startsWith(`##DR dir ${need} `)) : lines;
    await r3Done(tk, c.runId, { mode: 'check', ok: true, kind: 'done', dir: sdir, ready }, base + 100_100);
    assert.deepEqual(PL.placesOf(A.readinessOf(tk.id)), gone ? [] : [{ dir: sdir, at: base + 20, how: 'dir' }], `${k} ${need} ${how} — 수정 전(N4): 두 파일만 없어도 지웠다 · 디렉터리 줄이 없으면 없음의 증거가 아니다(변이 N4b)`);
  }
  // N5 — 노드 결과 check(설치 파일은 끝냈고 확인만 못 함) · 옛 위치에 남긴 것 0 → 넘겨받은 옛 위치(의심 곳 포함)를 잊는다 · 남긴 것이 있으면 둔다
  for (const [k, keep, node] of [[77, 0, 'check'], [79, 1, 'check'], [88, 0, 'ok']]) {
    const tk = r3T(k); const base = t0 + k * 1_000_000;
    SET.saveInstallDir(R3A, { by: 'own' });
    r3Sync(tk, base);
    const rf = A.requestInstall(tk, { by: 'own', now: base + 10 });
    await r3Done(tk, rf.runId, { mode: 'install', ok: false, kind: 'done', dir: R3A, install: { code: 'script', fail: 'sudoers', step: 5, acct: 'ops', touched: 'files' } }, base + 20);
    SET.saveInstallDir(R3B, { by: 'own' });
    r3Sync(tk, base + 1000);
    const ri = A.requestInstall(tk, { by: 'own', now: base + 1010 });
    assert.equal(ri.ok, true, JSON.stringify(ri));
    assert.deepEqual(r3Sync(tk, base + 1020).jobs.find((j) => j.runId === ri.runId)?.expect.oldDirs, [R3A]);
    const ready = node === 'ok' ? r3Lines(R3B).map((l) => (l === '##DR sudo ok' ? '##DR sudo no' : l)) : [];
    await r3Done(tk, ri.runId, { mode: 'install', ok: true, kind: 'done', dir: R3B, ready, install: { code: node, step: 7, acct: 'ops', oldKeep: keep, ...(keep ? { oldKeepWhy: { changed: keep } } : {}), touched: 'files' } }, base + 1100);
    const rec = A.readinessOf(tk.id);
    assert.equal(rec.lastInstall.code, node === 'ok' ? 'not-ready' : 'check');
    assert.deepEqual(PL.placesOf(rec), [{ dir: R3B, at: base + 1100, how: 'seen', from: node === 'ok' ? 'ready' : 'install' }, ...(keep ? [{ dir: R3A, at: base + 20, how: 'files', kept: true, keptAt: base + 1100 }] : [])],
      keep ? '옛 위치에 남긴 것이 있으면 둔다' : node === 'ok' ? '노드 ok · 중앙 다시 판정 준비 안 됨 — 설치 파일은 끝났다(변이 N5c)' : '수정 전(N5): 노드 ok 만 — check 는 옛 위치 A 를 남겼다');
  }
  // N7 — places 없는 상태 파일 옮김: 실패한 마지막 설치(단계 4 이상 = files) · 결과 없는 설치(lost — 배달 안 됨 빼고)도 넣는다 · 그 뒤 같은 곳의 지움 확인이면 넣지 않는다
  const mig = (rec) => PL.placesOf(PL.migratePlaces(rec));
  assert.deepEqual(mig({ at: 50, state: 'notinstalled', dir: null, lastInstall: r3li(30, { ok: false, code: 'script', step: 5 }) }), [{ dir: R3A, at: 30, how: 'files' }], '수정 전(N7): 실패한 설치는 넣지 않았다');
  assert.deepEqual(mig({ at: 50, state: 'notinstalled', dir: null, lastInstall: r3li(30, { ok: false, code: 'script', step: 3 }) }), [], '단계 3 = 놓지 않음');
  assert.deepEqual(mig({ at: 50, state: 'notinstalled', dir: null, lastInstall: r3li(30, { ok: false, code: 'lost', why: 'no-result' }) }), [{ dir: R3A, at: 30, how: 'lost' }], '수정 전: 결과 없는 설치는 넣지 않았다');
  assert.deepEqual(mig({ at: 50, state: 'notinstalled', dir: null, lastInstall: r3li(30, { ok: false, code: 'lost', why: 'undelivered' }) }), [], '받아 가지 않은 설치');
  assert.deepEqual(mig({ at: 50, state: 'ready', dir: R3B, lastInstall: r3li(30, { ok: false, code: 'script', step: 4 }) }), [{ dir: R3B, at: 50, how: 'seen', from: 'ready' }, { dir: R3A, at: 30, how: 'files' }], '준비 상태의 위치가 맨 앞 · 실패한 설치의 곳도 함께(수정 전: 준비 상태의 위치만)');
  assert.deepEqual(mig({ at: 50, state: 'ready', dir: R3B, lastInstall: r3li(30) }), [{ dir: R3B, at: 50, how: 'seen', from: 'ready' }], '성공한 설치는 지금 위치를 알면 넣지 않는다(예전 그대로)');
  assert.deepEqual(mig({ at: 50, state: 'notinstalled', dir: null, lastInstall: r3li(30, { ok: false, code: 'script', step: 5 }), lastUninstall: { at: 40, ok: true, code: 'ok', dir: R3A } }), [], '그 뒤 같은 곳의 지움 확인');
  assert.deepEqual(mig({ at: 50, dir: null, places: [], lastInstall: r3li(30, { ok: false, code: 'script', step: 5 }) }), [], '이미 옮긴 판(빈 목록)은 다시 채우지 않는다');
  SET.saveInstallDir('', { by: 'own' });
});

test('⑨-2e 통합 반증 5차 new-1 — 옛 위치 정리는 디렉터리마다(남긴 곳은 남김 표지 · 화면을 다시 열지 않는다) · 옛 노드는 모두 아니면 전무(6차 — 남겼을 수 있음)', async () => {
  A._resetForTest(); SET._resetForTest();
  const t0 = r3Base + 100 * 3600_000;
  const R3C = '/opt/dvc/third';
  // 전제: 확인된 곳 A · 의심 곳 C(파일을 놓다 멈춤) · 지금 위치는 모름 → 설정 B 로 다시 설치하면 A · C 둘 다 정리 대상
  const st = (k) => ({ at: 50, state: 'notinstalled', dir: null, places: [{ dir: R3A, how: 'seen', from: 'install', at: 40 }, { dir: R3C, how: 'files', at: 30 }] });
  const ts = [30, 31, 32, 33, 34].map((k) => r3T(k));
  r3WriteState(Object.fromEntries(ts.map((t, i) => [t.id, st(i)])));
  SET.saveInstallDir(R3B, { by: 'own' });
  const install = async (t, k, ins) => {
    const base = t0 + k * 1_000_000;
    r3Sync(t, base);
    const ri = A.requestInstall(t, { by: 'own', now: base + 10 });
    assert.equal(ri.ok, true, JSON.stringify(ri));
    assert.deepEqual(r3Sync(t, base + 20).jobs.find((j) => j.runId === ri.runId)?.expect.oldDirs, [R3A, R3C], `${k} 옛 위치 둘 다 정리 대상`);
    await r3Done(t, ri.runId, { mode: 'install', ok: true, kind: 'done', dir: R3B, ready: r3Lines(R3B), install: { code: 'ok', step: 7, acct: 'ops', touched: 'files', ...ins } }, base + 100);
    return { rec: A.readinessOf(t.id), base };
  };
  // ① 새 노드: C 에만 남김 → A 는 잊고 C 에 남김 표지(수정 전: 남김 1 이면 둘 다 그대로 — 다시 설치가 A · C 를 또 정리하라고 열었다)
  let { rec, base } = await install(ts[0], 30, { oldKeep: 1, oldKeepWhy: { changed: 1 }, oldKeepDirs: [R3C] });
  assert.deepEqual(PL.placesOf(rec), [{ dir: R3B, at: base + 100, how: 'seen', from: 'install' }, { dir: R3C, at: 30, how: 'files', kept: true, keptAt: base + 100 }], '디렉터리마다 — 남긴 곳만 표지(7차: 정한 시각 keptAt)');
  assert.deepEqual(PL.oldDirsOf(rec, R3B), [], '남김 표지 곳은 화면을 여는 옛 위치가 아니다(다시 설치해도 또 남긴다 — 고리)');
  assert.deepEqual(PL.cleanDirsOf(rec, R3B), [R3C], '6차 new6-2: 다시 설치가 실제로 정리할 곳에는 맨 뒤에 든다');
  // 다음 다시 설치는 C 를 다시 보고(정리 대상 끝) · 노드가 또 남겼다고 하면 표지 그대로
  r3Sync(ts[0], base + 1000);
  const again = A.requestInstall(ts[0], { by: 'own', now: base + 1010 });
  assert.equal(again.ok, true, JSON.stringify(again));
  assert.deepEqual(r3Sync(ts[0], base + 1020).jobs.find((j) => j.runId === again.runId)?.expect.oldDirs, [R3C], '6차: 표지 곳을 다시 본다(수정 전 [] — 손으로 정리해도 풀 길이 없었다)');
  await r3Done(ts[0], again.runId, { mode: 'install', ok: true, kind: 'done', dir: R3B, ready: r3Lines(R3B), install: { code: 'ok', step: 7, acct: 'ops', touched: 'files', oldKeep: 1, oldKeepDirs: [R3C] } }, base + 1100);
  rec = A.readinessOf(ts[0].id);
  assert.equal(placeAt(rec, R3C)?.kept, true, '또 남김 — 표지 그대로');
  // 제거: 확인된 곳 B 가 먼저 · C 는 다른 곳(남김 표지와 함께) → B 를 비우면 다음 제거는 C(남김 표지 · 근거 stop)
  assert.deepEqual(A.uninstallTargetOf(rec, R3B), { dir: R3B, basis: 'here', at: base + 1100, how: 'seen', from: 'install', others: [{ dir: R3C, how: 'files', kept: true }] });
  const txt = W.uninstallTargetText(A.uninstallTargetOf(rec, R3B), R3B, base + 2000);
  assert.ok(txt.text.includes('포탈 판과 다른 파일 남김'), txt.text);
  const u = A.requestUninstall(ts[0], { by: 'own', now: base + 2010, expectDir: R3B });
  assert.equal(u.ok, true, JSON.stringify(u));
  await r3Done(ts[0], u.runId, { mode: 'uninstall', ok: true, kind: 'done', dir: R3B, ready: r3Lines(R3B, { prog: false, wrap: false }), uninstall: { code: 'ok', step: 4, removed: { program: true, wrapper: true, sudoers: true } } }, base + 2100);
  rec = A.readinessOf(ts[0].id);
  const tgt = A.uninstallTargetOf(rec, R3B);
  assert.deepEqual([tgt.dir, tgt.basis, tgt.how, tgt.kept], [R3C, 'stop', 'files', true], '남은 곳이 남김 표지 곳뿐이면 그곳을 겨눈다');
  const tt = W.uninstallTargetText(tgt, R3B, base + 2200);
  assert.ok(tt.ok && tt.text.includes(W.KEPT_TEXT), tt.text);
  // ② 옛 노드(남긴 곳을 말하지 않음 — oldKeepDirs 없음): 남김 1 → 둘 다 남김 표지 · 남김 0 → 둘 다 잊음
  ({ rec } = await install(ts[1], 31, { oldKeep: 1, oldKeepWhy: { link: 1 } }));
  assert.deepEqual(PL.placesOf(rec).map((x) => [x.dir, x.kept ?? false]), [[R3B, false], [R3A, 'maybe'], [R3C, 'maybe']], '옛 노드는 어디에 남겼는지 모른다 — 모두 남겼을 수 있음(6차 new6-3 — 수정 전 true: 깨끗한 곳도 단정)');
  ({ rec } = await install(ts[2], 32, { oldKeep: 0 }));
  assert.deepEqual(PL.placesOf(rec).map((x) => x.dir), [R3B], '옛 노드 · 남김 0 → 모두 잊음');
  // ③ 새 노드인데 남긴 수와 곳이 어긋남(빈 목록 · 남김 1) · 작업의 옛 위치가 아닌 곳을 말함 → 모두 표지(어디에 남겼는지 모른다)
  ({ rec } = await install(ts[3], 33, { oldKeep: 1, oldKeepDirs: [] }));
  assert.deepEqual(PL.placesOf(rec).map((x) => [x.dir, x.kept ?? false]), [[R3B, false], [R3A, 'maybe'], [R3C, 'maybe']], '빈 목록 + 남김 1');
  ({ rec } = await install(ts[4], 34, { oldKeep: 1, oldKeepDirs: ['/opt/evil'] }));
  assert.deepEqual(PL.placesOf(rec).map((x) => [x.dir, x.kept ?? false]), [[R3B, false], [R3A, 'maybe'], [R3C, 'maybe']], '작업의 옛 위치가 아닌 곳은 믿지 않는다');
  assert.equal(placeAt(rec, '/opt/evil'), null);
  SET.saveInstallDir('', { by: 'own' });
});

test('⑨-2e-2 남김 표지 규칙(places) — 준비 확인은 표지를 지우지 않는다 · 그곳에서 포탈이 다시 한 일(설치 · 실패 · 결과 없음)은 지운다 · 정제', () => {
  const R3C = '/opt/dvc/third';
  const mk = () => ({ places: [{ dir: R3B, how: 'seen', from: 'install', at: 50 }, { dir: R3C, how: 'files', at: 30, kept: true }] });
  let rec = PL.notePlace(mk(), { dir: R3C, how: 'seen', from: 'ready', at: 60 });
  assert.deepEqual(placeAt(rec, R3C), { dir: R3C, how: 'seen', from: 'ready', at: 60, kept: true }, '준비 확인이 그곳에서 파일을 봐도 남김 표지는 그대로(또 정리하면 또 남긴다)');
  rec = PL.notePlace(mk(), { dir: R3C, how: 'seen', from: 'install', at: 60 });
  assert.equal(placeAt(rec, R3C).kept, undefined, '그곳에 다시 설치 — 표지를 지운다');
  rec = PL.notePlace(mk(), { dir: R3C, how: 'cut', at: 60 });
  assert.deepEqual(placeAt(rec, R3C), { dir: R3C, how: 'files', at: 30 }, '그곳의 설치가 끊김 — 센 근거는 남기고 표지는 지운다');
  rec = PL.notePlace(mk(), { dir: R3C, how: 'lost', at: 60, runId: 'da-0123456789ab' });
  assert.equal(placeAt(rec, R3C).kept, undefined, '그곳의 설치 결과를 못 받음 — 표지를 지운다');
  rec = PL.markKept({ places: [] }, R3A, 70);
  assert.deepEqual(PL.placesOf(rec), [{ dir: R3A, how: 'files', at: 70, kept: true, keptAt: 70 }], '목록에 없던 곳은 파일 곳으로 적고 표지');
  assert.deepEqual(PL.placesOf({ places: [{ dir: R3A, how: 'files', at: 1, kept: 'yes' }] }), [{ dir: R3A, how: 'files', at: 1 }], '표지는 참 · maybe 일 때만');
  assert.deepEqual(PL.placesOf({ places: [{ dir: R3A, how: 'files', at: 1, kept: 'maybe' }] }), [{ dir: R3A, how: 'files', at: 1, kept: 'maybe' }], '6차: 남겼을 수 있음');
  assert.deepEqual(PL.markKept({ places: [] }, '/tmp/evil', 1).places, [], '규칙 밖 디렉터리는 적지 않는다');
  // 제거 겨눔: 남김 표지 곳은 표지 없는 곳(더 약한 근거라도) · 준비 상태의 위치 뒤(변이 K8 — 표지 곳뿐인 경우만 보던 시험이 놓쳤다)
  assert.deepEqual(PL.uninstallTargetOf({ dir: null, places: [{ dir: R3C, how: 'seen', from: 'ready', at: 90, kept: true }, { dir: R3B, how: 'files', at: 50 }] }, R3A),
    { dir: R3B, basis: 'stop', at: 50, how: 'files', from: null, others: [{ dir: R3C, how: 'seen', kept: true }] });
  assert.deepEqual(PL.uninstallTargetOf({ dir: R3A, at: 70, places: [{ dir: R3C, how: 'files', at: 90, kept: true }] }, R3B),
    { dir: R3A, basis: 'here', at: 70, how: null, from: null, others: [{ dir: R3C, how: 'files', kept: true }] }, '준비 상태의 위치가 표지 곳보다 앞 · 표지 곳은 다른 곳으로 알린다');
  // 정제: 엣지가 보낸 남긴 곳 — 글자 · 규칙 안 · 중복 없이 · 상한 3 · 없으면 null(옛 엣지)
  const ce = (v) => A.cleanEdgeResult({ mode: 'install', kind: 'done', install: { code: 'ok', step: 7, ...v } }).install.oldKeepDirs;
  assert.equal(ce({}), null);
  assert.deepEqual(ce({ oldKeepDirs: [R3A, R3A, 7, '/tmp/x;rm', '', R3B, R3C, '/opt/dvc/four'] }), [R3A, '', R3B]);
});

test('⑨-2e-3 노드 — 설치 출력의 남긴 파일 경로로 옛 위치마다 남김을 알린다(parseInstallOut keepPaths · installOnce oldKeepDirs)', async () => {
  const R3C = '/opt/dvc/third';
  const PA = B.pathsFor(R3A); const PC = B.pathsFor(R3C); const PD = B.pathsFor('');
  const p = I.parseInstallOut(`##DI step old\n##DI old-keep ${PC.program} changed\n##DI old-keep ${PC.program} changed\n##DI old-rm ${PA.program}\n##DI old-keep ${PD.wrapper} rmfail\n##DI ok\n##DI rc 0`);
  assert.deepEqual([p.oldKeep, p.oldRm, p.keepPaths], [3, 1, [PC.program, PD.wrapper]]);
  const many = I.parseInstallOut(Array.from({ length: 12 }, (_, i) => `##DI old-keep /opt/dvc/k${i}/dvc-disk-audit changed`).join('\n'));
  assert.deepEqual([many.oldKeep, many.keepPaths.length], [12, 10], '경로는 상한 10(수는 그대로 센다)');
  I._resetInstallForTest();
  const out = `##DI step dir\n##DI step files\n##DI step sudoers\n##DI step old\n##DI old-rm ${PA.program}\n##DI old-rm ${PA.wrapper}\n##DI old-keep ${PC.wrapper} link\n##DI old-keep ${PD.program} changed\n##DI ok\n##DI rc 0`;
  const connect = async (o, fn) => fn({ exec: async (cmd) => (cmd === I.PRIV_COMMAND ? { stdout: '##DI priv root\n', code: 0 } : cmd.includes('##DR 1') ? { stdout: r3Lines(R3B).join('\n'), code: 0 } : { stdout: out, code: 0 }), writeFile: async () => {} });
  const cred = () => ({ state: 'ok', src: 'server', acct: 'root', key: 'k', auth: { username: 'root', privateKey: 'P', fingerprint: 'fp-r5e3' } });
  const r = await I.installOnce(r3T(35), { keys: {}, connect, credOf: cred, expect: { dir: R3B, oldDirs: [R3A, R3C, null], program: B.programSha() } });
  assert.ok(['ok', 'check'].includes(r.install.code), JSON.stringify(r.install));
  assert.deepEqual(r.install.oldKeepDirs, [R3C, ''], '남긴 파일이 있는 옛 위치만(기본 경로는 빈 글자)');
  assert.equal(r.install.oldKeep, 2);
});

test('⑨-2e-4 통합 반증 5차 new-3 · new-4 — places 없는 상태 파일의 lost 보관함 작업은 그 runId 로 옮긴다(늦게 온 결과가 거둔다) · new-5 설치 예외는 모름 결과', async () => {
  A._resetForTest(); SET._resetForTest();
  const t0 = r3Base + 110 * 3600_000;
  const ids = ['da-00000000e301', 'da-00000000e302', 'da-00000000e303', 'da-00000000e304', 'da-00000000e305'];
  const t1 = r3T(36); const t2 = r3T(37); const t3 = r3T(38); const t4 = r3T(39); const t5 = r3T(40); const t6 = r3T(42);
  const L = t0 + 50;
  const li = { at: L, by: 'own', ok: false, code: 'lost', why: 'no-result', node: R3_AGENT, dir: R3A, step: 0 };
  const lp = { at: L, by: 'own', ok: false, code: 'lost', why: 'no-result', node: R3_AGENT, audit: 'unknown', step: 0 };
  const lost = (id, tid, mode, o = {}) => [id, { runId: id, tid, mode, node: R3_AGENT, by: 'own', requestedAt: L - 100, startedAt: L - 90, lostAt: L, dir: R3A, oldDirs: [], ...(mode === 'prep' ? { audit: true, auditWhy: null, from: false, age: 'never' } : {}), ...o }];
  A._resetForTest();
  fs.writeFileSync(path.join(DIR, 'focusmon-audit.json'), JSON.stringify({ v: 1, jobs: [], ready: {
    [t1.id]: { at: 10, state: 'notinstalled', dir: null, lastInstall: li },
    [t2.id]: { at: 10, state: 'notinstalled', dir: null, lastPrep: lp },
    [t3.id]: { at: 10, state: 'notinstalled', dir: null, lastPrep: { ...lp, why: 'undelivered' } },
    [t4.id]: { at: 10, state: 'notinstalled', dir: null, lastInstall: li, lastUninstall: { at: L + 10, ok: true, code: 'ok', dir: R3A } },
    [t5.id]: { at: 10, state: 'notinstalled', dir: null, lastPrep: { ...lp, at: L - 1 } },
    [t6.id]: { at: 10, state: 'notinstalled', dir: null, places: [], lastInstall: li },
  }, lost: Object.fromEntries([lost(ids[0], t1.id, 'install'), lost(ids[1], t2.id, 'prep'), lost(ids[2], t3.id, 'prep'), lost(ids[3], t4.id, 'install'), lost(ids[4], t5.id, 'prep'), lost('da-00000000e306', t6.id, 'install')]) }));
  A._resetForTest();
  assert.deepEqual(PL.placesOf(A.readinessOf(t1.id)), [{ dir: R3A, at: L, how: 'lost', runIds: [ids[0]] }], 'new-3: 옛 설치 lost 에 runId(수정 전: runId 없음 — 늦은 결과가 거두지 못했다)');
  assert.deepEqual(PL.placesOf(A.readinessOf(t2.id)), [{ dir: R3A, at: L, how: 'lost', runIds: [ids[1]] }], 'new-4: 옛 접속 준비 + 점검 lost(수정 전: 디렉터리를 몰라 적지 않았다)');
  assert.deepEqual(PL.placesOf(A.readinessOf(t3.id)), [], '배달 안 됨은 아무것도 놓지 않았다');
  assert.deepEqual(PL.placesOf(A.readinessOf(t4.id)), [], '그 뒤 같은 곳의 지움 확인');
  assert.deepEqual(PL.placesOf(A.readinessOf(t5.id)), [{ dir: R3A, at: L, how: 'lost', runIds: [ids[4]] }], '6차 new6-5: 마지막 기록과 맞지 않아도 돌기 시작한 작업(startedAt)은 옮긴다(수정 전 [] — 앞 작업이 놓았을 수 있는 곳을 잊었다)');
  assert.deepEqual(PL.placesOf(A.readinessOf(t6.id)), [], '이미 옮긴 판(places 있음)은 다시 채우지 않는다');
  // 늦게 온 결과(놓지 않음)가 그 줄을 거둔다
  await r3Done(t1, ids[0], { mode: 'install', ok: false, kind: 'not-ready', dir: R3A, ready: [], install: { code: 'unreachable', step: 1, touched: 'no' } }, L + 1000);
  assert.deepEqual(PL.placesOf(A.readinessOf(t1.id)), [], '늦게 온 결과 — 손대지 않았다');
  // new-5: 접속 준비 뒤 설치가 예외로 끝나면 install 칸이 모름 결과(끝까지 돌지 못함 · 손댐 끊김) — 예전엔 install 없이 'cred'
  const PR = await import('../src/focusmon/audit/prep.js');
  const connect = async (o, fn) => fn({ exec: async (cmd) => (cmd === PR.PREP_PRIV_COMMAND ? { stdout: '##DI priv root\n##DP conn 10.48.0.5 51515 10.77.0.41 22\n' }
    : { stdout: '##DP step sshd\n##DP step acct\n##DP exists\n##DP step key\n##DP added\n##DP ok\n##DP rc 0' }), writeFile: async () => {} });
  const KEYS = { keyInfo: () => ({ usable: true, fingerprint: 'SHA256:f', publicKey: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMAk2Lxi5YNyB4sH7jV4nJGJiWlU4HAy6+YojtTxQLC3 dvc-focusmon@n' }) };
  let calls = 0;
  // 준비 키(기능 표시 있음) · 설치 계정 확인(withAuth false)은 그대로 · installOnce 의 계정 조회(기능 표시 없음)만 던진다 — 설치가 예외로 끝나는 길
  const credAll = (t, o) => { calls += 1; if (o.withAuth === true && o.feature === undefined) throw new Error('boom');
    return { state: 'ok', src: 'server', acct: 'root', key: 'k', keyId: 'K1', auth: { username: 'root', privateKey: 'P', fingerprint: 'fp-r5e4' } }; };
  const rp = await PR.prepOnce(r3T(41), { keys: KEYS, connect, credOf: credAll, test: async () => ({ ok: true, kind: 'ok' }), expect: { audit: true, dir: R3A } });
  assert.equal(rp.prep.code, 'ok', JSON.stringify(rp.prep));
  assert.ok(calls >= 2, `설치 계정 확인 + 설치 실행 — ${calls}`);
  assert.equal(rp.auditSkip, null, '수정 전: cred(사실과 다른 까닭)');
  assert.deepEqual([rp.install?.code, rp.install?.touched, rp.dir], ['script-other', 'cut', R3A]);
});

test('⑨-2f 통합 반증 6차 — 남김 표지의 두 역할을 가름(정리 대상 cleanDirsOf · 화면 oldDirsOf) · 직접 관측 · 남겼을 수 있음 · here 표지 · 앞선 lost · 겨눔 순서', async () => {
  A._resetForTest(); SET._resetForTest();
  const R3C = '/opt/dvc/third'; const R3D = '/opt/dvc/d4';
  // new6-1: lost 줄에 남김 표지(노드가 그곳 파일 경로를 말함 — 직접 관측) → 'files' 로 올리고 runIds 를 지운다 — 늦게 온 '놓지 않음' 결과가 표지 곳을 지우지 못한다
  let rec = { places: [{ dir: R3B, how: 'seen', from: 'install', at: 50 }, { dir: R3A, how: 'lost', at: 40, runIds: ['da-0000000000a1'] }] };
  PL.markKept(rec, R3A, 60);
  assert.deepEqual(placeAt(rec, R3A), { dir: R3A, how: 'files', at: 60, kept: true, keptAt: 60 }, '수정 전: lost + runIds 그대로');
  PL.dropLost(rec, 'da-0000000000a1');
  assert.equal(placeAt(rec, R3A)?.kept, true, '늦게 온 결과가 표지 곳을 지우지 못한다(수정 전: 목록에서 사라짐)');
  rec = { places: [{ dir: R3A, how: 'seen', from: 'install', at: 40 }] };
  PL.markKept(rec, R3A, 60);
  assert.deepEqual(placeAt(rec, R3A), { dir: R3A, how: 'seen', from: 'install', at: 40, kept: true, keptAt: 60 }, '센 근거는 그대로(표지를 정한 시각은 keptAt)');
  // 남겼을 수 있음(sure=false)은 근거를 바꾸지 않는다(직접 본 것이 아니다) · maybe → 확실한 결과로 true
  rec = { places: [{ dir: R3A, how: 'lost', at: 40, runIds: ['da-0000000000a2'] }] };
  PL.markKept(rec, R3A, 60, false);
  assert.deepEqual(placeAt(rec, R3A), { dir: R3A, how: 'lost', at: 40, runIds: ['da-0000000000a2'], kept: 'maybe', keptAt: 60 });
  PL.markKept(rec, R3A, 70, true);
  assert.deepEqual(placeAt(rec, R3A), { dir: R3A, how: 'files', at: 70, kept: true, keptAt: 70 });
  // 7차 new7-1 S11: 가장 최근 결과가 어디에 남겼는지 가를 수 없으면 앞선 true 도 maybe(그 사이 손으로 정리했을 수 있다 — 6차는 true 를 그대로 두어
  //   깨끗이 지운 곳에도 '남김' 이라 단정했다) · 근거는 그대로
  PL.markKept(rec, R3A, 80, false);
  assert.deepEqual(placeAt(rec, R3A), { dir: R3A, how: 'files', at: 70, kept: 'maybe', keptAt: 80 }, '수정 전: true 그대로');
  assert.deepEqual(PL.markKept({ places: [] }, R3A, 90, false).places, [{ dir: R3A, how: 'files', at: 90, kept: 'maybe', keptAt: 90 }]);
  assert.deepEqual(PL.markKept({ places: [] }, R3A, 'x').places, [{ dir: R3A, how: 'files', at: 0, kept: true }], '시각을 모르면 keptAt 을 적지 않는다(0 — 지어내지 않음)');
  // 준비 확인은 표지 값 · 정한 시각을 그대로 잇는다 — maybe 를 true 로 올리지 않는다(변이 R3 — 살아남음)
  rec = PL.notePlace({ places: [{ dir: R3A, how: 'files', at: 30, kept: 'maybe', keptAt: 30 }] }, { dir: R3A, how: 'seen', from: 'ready', at: 60 });
  assert.deepEqual(placeAt(rec, R3A), { dir: R3A, how: 'seen', from: 'ready', at: 60, kept: 'maybe', keptAt: 30 });
  // 7차 new7-4: 그곳에 포탈이 다시 설치해 확인하면 maybe 도 지운다(정한 시각과 함께)
  rec = PL.notePlace({ places: [{ dir: R3A, how: 'files', at: 30, kept: 'maybe', keptAt: 30 }] }, { dir: R3A, how: 'seen', from: 'install', at: 60 });
  assert.deepEqual(placeAt(rec, R3A), { dir: R3A, how: 'seen', from: 'install', at: 60 });
  rec = PL.notePlace({ places: [{ dir: R3A, how: 'files', at: 30, kept: true, keptAt: 30 }] }, { dir: R3A, how: 'cut', at: 60 });
  assert.deepEqual(placeAt(rec, R3A), { dir: R3A, how: 'files', at: 30 }, '센 근거는 남기고 표지 · 정한 시각은 지운다');
  assert.deepEqual(PL.placesOf({ places: [{ dir: R3A, how: 'files', at: 1, keptAt: 5 }] }), [{ dir: R3A, how: 'files', at: 1 }], '표지 없는 정한 시각은 버린다');
  assert.deepEqual(PL.placesOf({ places: [{ dir: R3A, how: 'files', at: 1, kept: true, keptAt: -5 }, { dir: R3B, how: 'files', at: 1, kept: 'maybe', keptAt: 'x' }] }),
    [{ dir: R3A, how: 'files', at: 1, kept: true }, { dir: R3B, how: 'files', at: 1, kept: 'maybe' }], '규칙 밖 정한 시각은 버린다');
  // 정리 대상 · 화면 · 표지 목록 — 화면에는 표지 곳이 없다 · 정리 대상은 표지 없는 옛 위치가 없을 때만 표지 곳(7차 new7-1 — 섞지 않음) · 설정을 못 읽으면 빈 목록
  rec = { dir: R3B, places: [{ dir: R3A, how: 'seen', from: 'install', at: 90, kept: true }, { dir: R3C, how: 'files', at: 80 }, { dir: R3D, how: 'cut', at: 70, kept: 'maybe' }] };
  assert.deepEqual(PL.oldDirsOf(rec, ''), [R3B, R3C]);
  assert.deepEqual(PL.cleanDirsOf(rec, ''), [R3B, R3C], '수정 전(6차): [B, C, A] — 표지 곳을 섞었다');
  assert.deepEqual(PL.cleanDirsOf(rec, R3B), [R3C], '수정 전: [C, A, D]');
  assert.deepEqual(PL.cleanDirsOf(rec, R3A), [R3B, R3C], '새 디렉터리는 빼고');
  assert.deepEqual(PL.cleanDirsOf(rec, null), []);
  // 표지 없는 옛 위치가 없을 때 — 표지 곳만 · 가장 오래 다시 보지 않은 곳부터(keptAt · 없으면 0 · 같으면 목록 순서) · 상한 3 · 새 디렉터리는 빼고
  const kr = { dir: R3B, places: [{ dir: R3B, how: 'seen', from: 'install', at: 99 }, { dir: R3A, how: 'seen', from: 'install', at: 90, kept: true, keptAt: 300 },
    { dir: R3C, how: 'files', at: 80, kept: 'maybe', keptAt: 100 }, { dir: R3D, how: 'cut', at: 70, kept: true, keptAt: 200 }, { dir: '/opt/dvc/e5', how: 'files', at: 60, kept: true }] };
  assert.deepEqual(PL.oldDirsOf(kr, R3B), []);
  assert.deepEqual(PL.cleanDirsOf(kr, R3B), ['/opt/dvc/e5', R3C, R3D], '수정 전(6차): 목록 순서 [A, C, D] — 넷째 곳은 영영 다시 보지 않았다');
  assert.deepEqual(PL.cleanDirsOf(kr, '/opt/dvc/e5'), [R3B], '새 디렉터리가 다른 곳이면 준비 상태의 위치 B 가 표지 없는 옛 위치 — 표지 곳은 섞지 않는다');
  assert.deepEqual(PL.cleanDirsOf({ dir: null, places: kr.places.slice(1) }, '/opt/dvc/e5'), [R3C, R3D, R3A], '새 디렉터리는 빼고');
  assert.deepEqual(PL.cleanDirsOf({ places: [{ dir: R3A, how: 'files', at: 9, kept: true }, { dir: R3C, how: 'files', at: 8, kept: true }] }, R3B), [R3A, R3C], 'keptAt 이 같으면(옛 상태 — 없음) 목록 순서');
  // 8차 new8-1: 새로 정한 keptAt 은 늘 앞선 표지들보다 뒤 — 미래 값(시계가 뒤로 감 · 손으로 고침)인 곳도 차례가 돈다(수정 전: 그곳은 영영 넷째)
  const fut = { dir: R3B, places: [{ dir: R3B, how: 'seen', from: 'install', at: 99 },
    { dir: R3A, how: 'files', at: 9, kept: true, keptAt: 9e12 }, { dir: R3C, how: 'files', at: 8, kept: true, keptAt: 100 }, { dir: R3D, how: 'files', at: 7, kept: true, keptAt: 200 }, { dir: '/opt/dvc/e5', how: 'files', at: 6, kept: true, keptAt: 300 }] };
  assert.deepEqual(PL.cleanDirsOf(fut, R3B), [R3C, R3D, '/opt/dvc/e5']);
  for (const d of [R3C, R3D, '/opt/dvc/e5']) PL.markKept(fut, d, 1000);
  assert.deepEqual(PL.placesOf(fut).filter((x) => x.kept).map((x) => [x.dir, x.keptAt]), [[R3A, 9e12], [R3C, 9e12 + 1], [R3D, 9e12 + 2], ['/opt/dvc/e5', 9e12 + 3]], '수정 전: 1000 · 1000 · 1000');
  assert.deepEqual(PL.cleanDirsOf(fut, R3B), [R3A, R3C, R3D], '수정 전: [C, D, e5] 그대로 — A 는 다시 보지 못했다');
  assert.equal(PL.placesOf(PL.markKept({ places: [{ dir: R3A, how: 'files', at: 1, kept: true, keptAt: 50 }] }, R3A, 70)).find((x) => x.dir === R3A).keptAt, 70, '앞선 값보다 크면 그 시각 그대로');
  // 8차 new8-2: 떠나는 준비 상태의 위치(rec.dir)는 표지가 있어도 이번에 정리한다(옮김 — 동작 중인 설치를 두고 가지 않는다) · 그곳이 새 디렉터리면 빼고
  const live = { dir: R3A, places: [{ dir: R3A, how: 'seen', from: 'ready', at: 90, kept: true, keptAt: 50 }, { dir: R3D, how: 'cut', at: 70 }, { dir: R3C, how: 'files', at: 60, kept: true, keptAt: 40 }] };
  assert.deepEqual(PL.cleanDirsOf(live, R3B), [R3A, R3D], '수정 전(7차): [D] — 옮긴 뒤 A 의 설치가 남았다');
  assert.deepEqual(PL.oldDirsOf(live, R3B), [R3A, R3D], '화면도 같은 목록(옮김 행 — 다시 열지 않음과 무관: 옮긴 뒤 rec.dir 가 바뀐다)');
  assert.deepEqual(PL.cleanDirsOf(live, R3A), [R3D], '그곳이 새 디렉터리면 빼고 · 표지 곳 C 는 섞지 않는다');
  assert.deepEqual(PL.cleanDirsOf({ ...live, places: live.places.filter((x) => x.dir !== R3D) }, R3A), [R3C], '표지 없는 옛 위치가 없으면 표지 곳');
  // 9차 new9-2 ①: 섞음은 표지 없는 곳만 센다 — 떠나는 표지 곳 A 와 다른 표지 곳 C 는 한 작업에(수정 전 8차: [A] — A 하나로 '섞음' 이라 C 가 한 차례 밀렸다)
  const lk = { ...live, places: live.places.filter((x) => x.dir !== R3D) };
  assert.deepEqual(PL.cleanDirsOf(lk, R3B), [R3A, R3C], '수정 전(8차): [A]');
  assert.deepEqual(PL.cleanPlanOf(lk, R3B), { old: [R3A], dirs: [R3A, R3C], wait: [] });
  // 9차: 정리 계획 하나 — 기다리는 표지 곳과 까닭(old-first · cap)을 정리 대상과 같은 함수가 정한다(화면이 다시 짜 맞추지 않는다)
  assert.deepEqual(PL.cleanPlanOf(live, R3B), { old: [R3A, R3D], dirs: [R3A, R3D], wait: [{ dir: R3C, why: 'old-first' }] }, '떠나는 표지 곳 A + 표지 없는 D — C 는 표지 없는 옛 위치 먼저');
  const x4 = { dir: R3B, places: [{ dir: R3B, how: 'seen', from: 'ready', at: 90 }, { dir: R3A, how: 'files', at: 80, kept: true, keptAt: 5 }, { dir: R3C, how: 'files', at: 70, kept: true, keptAt: 6 }] };
  assert.deepEqual(PL.cleanPlanOf(x4, R3A), { old: [R3B], dirs: [R3B], wait: [{ dir: R3C, why: 'old-first' }] }, '설치 디렉터리인 표지 곳 A 는 기다림에도 없다(설치가 그곳에 놓으며 푼다)');
  const cap = { dir: R3B, places: [{ dir: R3B, how: 'seen', from: 'ready', at: 90 }, ...[R3A, R3C, R3D, '/opt/dvc/e5'].map((d, i) => ({ dir: d, how: 'files', at: 80 - i, kept: true, keptAt: 10 + i }))] };
  assert.deepEqual(PL.cleanPlanOf(cap, R3B), { old: [], dirs: [R3A, R3C, R3D], wait: [{ dir: '/opt/dvc/e5', why: 'cap' }] });
  const capLive = { dir: R3A, places: [{ dir: R3A, how: 'seen', from: 'ready', at: 90, kept: true, keptAt: 99 }, ...[R3C, R3D, '/opt/dvc/e5'].map((d, i) => ({ dir: d, how: 'files', at: 80 - i, kept: true, keptAt: 10 + i }))] };
  assert.deepEqual(PL.cleanPlanOf(capLive, R3B), { old: [R3A], dirs: [R3A, R3C, R3D], wait: [{ dir: '/opt/dvc/e5', why: 'cap' }] }, '떠나는 표지 곳이 한 칸을 쓴다 — 나머지는 상한');
  assert.deepEqual(PL.cleanPlanOf(cap, null), { old: [], dirs: [], wait: [] });
  assert.deepEqual(PL.cleanPlanOf(null, R3B), { old: [], dirs: [], wait: [] });
  assert.deepEqual([...PL.KEPT_WAIT].sort(), Object.keys(W.KEPT_WAIT_TEXT).sort(), '기다림 까닭 — 웹 글과 1:1');
  // 9차 new9-2 ②③(서버 계획 → 화면 글): 확인 창 · 위치 글의 까닭이 서버 계획과 같다
  const rowP = (rec, sd, extra = {}) => { const pl = PL.cleanPlanOf(rec, sd); return { id: 'fm-x', ready: { state: extra.state || 'ready', dir: rec.dir, dirBy: 'ready' }, job: null, oldDirs: pl.old, cleanDirs: pl.dirs, keptWait: pl.wait, keptDirs: PL.keptDirsOf(rec) }; };
  const okc = { state: 'ok', acct: 'ops' };
  const x2 = rowP(lk, R3B, { state: 'version' });
  assert.ok(!W.movesText(x2).includes('이번에 다시 보지 않습니다'), W.movesText(x2));
  const x2t = W.installAtText(W.installRowState(x2, okc, R3B)).title;
  assert.ok(x2t.includes('다음 다시 설치가 다시 보고') && !x2t.includes('뒤 차례') && !x2t.includes('다시 보지 않습니다'), x2t);
  const x4r = rowP(x4, R3A);
  assert.ok(W.movesText(x4r).endsWith('남김 표지 곳 /opt/dvc/third 는 이번에 다시 보지 않습니다(표지 없는 옛 위치를 먼저 정리)'), W.movesText(x4r));
  assert.ok(W.installAtText(W.installRowState(x4r, okc, R3A)).title.includes(`나머지는 뒤 차례(${W.KEPT_WAIT_TEXT['old-first']})`), '수정 전(8차): 가장 오래 다시 보지 않은 곳부터 — 서버 까닭과 달랐다');
  const capr = rowP(cap, R3B);
  assert.ok(W.movesText(capr).endsWith(`남김 표지 곳 /opt/dvc/e5 는 이번에 다시 보지 않습니다(${W.KEPT_WAIT_TEXT.cap})`), W.movesText(capr));
  assert.ok(W.installAtText(W.installRowState(capr, okc, R3B)).title.includes(`나머지는 뒤 차례(${W.KEPT_WAIT_TEXT.cap})`));
  const ofr = rowP(live, R3B);
  assert.ok(W.movesText(ofr).endsWith(`남김 표지 곳 /opt/dvc/third 는 이번에 다시 보지 않습니다(${W.KEPT_WAIT_TEXT['old-first']})`), W.movesText(ofr));
  // 9차 new9-1: keptAt 은 안전한 정수만 — 넘는 값(손으로 고친 상태)은 읽지 않고, 새 값이 넘으면 표지 곳의 차례를 다시 매긴다(수정 전: 2^53 위에서 +1 이 같은 값 → 회전이 멈춤)
  const ka = (v) => PL.placesOf({ places: [{ dir: R3A, how: 'files', at: 1, kept: true, keptAt: v }] })[0].keptAt;
  assert.deepEqual([ka(1e16), ka(2 ** 53), ka(Number.MAX_VALUE), ka(Number.MAX_SAFE_INTEGER), ka(1.5), ka(7)], [undefined, undefined, undefined, Number.MAX_SAFE_INTEGER, undefined, 7]);
  const rot = (first) => {
    const rec = { dir: R3B, places: [{ dir: R3B, how: 'seen', from: 'install', at: 1 }, { dir: '/opt/dvc/p', how: 'files', at: 2, kept: true, keptAt: first },
      ...['/opt/dvc/q', '/opt/dvc/r', '/opt/dvc/s'].map((d, i) => ({ dir: d, how: 'files', at: 3, kept: true, keptAt: i + 1 }))] };
    const seen = [];
    for (let k = 0; k < 3; k++) { const ds = PL.cleanDirsOf(rec, R3B); seen.push(ds.map((d) => d.slice(-1)).join('')); for (const d of ds) PL.markKept(rec, d, 1000 + k); }
    return { seen, ks: PL.placesOf(rec).filter((x) => x.kept).map((x) => x.keptAt) };
  };
  const r1 = rot(1e16);
  assert.deepEqual(r1.seen, ['pqr', 'spq', 'rsp'], '수정 전(8차): pqr · pqr · pqr — s 가 굶었다');
  const r2 = rot(Number.MAX_SAFE_INTEGER);
  assert.deepEqual(r2.seen, ['qrs', 'pqr', 'spq'], '수정 전(8차): qrs · pqr · pqr');
  assert.ok(r2.ks.every((v) => Number.isSafeInteger(v)) && new Set(r2.ks).size === 4, JSON.stringify(r2.ks));
  const rn = PL.markKept({ places: [{ dir: R3A, how: 'files', at: 1, kept: true, keptAt: Number.MAX_SAFE_INTEGER }, { dir: R3C, how: 'files', at: 1, kept: 'maybe', keptAt: 5 }, { dir: R3D, how: 'cut', at: 1 }] }, R3D, 70, false);
  assert.deepEqual(PL.placesOf(rn).map((x) => [x.dir, x.kept ?? null, x.keptAt ?? null]), [[R3A, true, 2], [R3C, 'maybe', 1], [R3D, 'maybe', 3]], '지금 순서 그대로 1, 2 · 새 곳은 그 뒤 · 표지 없는 줄은 그대로');
  assert.equal(PL.placesOf(PL.markKept({ places: [{ dir: R3A, how: 'files', at: 1, kept: true, keptAt: 50 }] }, R3A, NaN)).find((x) => x.dir === R3A).keptAt, 50, '시각이 없으면 차례를 바꾸지 않는다');
  const ro = PL.markKept({ places: [{ dir: R3A, how: 'files', at: 1, kept: true, keptAt: Number.MAX_SAFE_INTEGER }, { dir: R3C, how: 'files', at: 1, kept: true, keptAt: 5 }, { dir: R3D, how: 'files', at: 1, kept: true, keptAt: 7 }] }, R3D, 70);
  assert.deepEqual(PL.placesOf(ro).map((x) => [x.dir, x.keptAt]), [[R3A, 2], [R3C, 1], [R3D, 3]], '이미 표지 곳인 곳을 다시 달 때도 다른 곳 1 … k · 이 곳 k + 1(빈 차례 없음 — 변이 N5)');
  const rx = PL.markKept({ places: [{ dir: '/opt/dvc/e5', how: 'cut', at: 1 }, { dir: R3A, how: 'files', at: 1, kept: true, keptAt: Number.MAX_SAFE_INTEGER }, { dir: R3C, how: 'files', at: 1, kept: true, keptAt: 5 }] }, R3D, 70);
  assert.deepEqual(PL.placesOf(rx).map((x) => [x.dir, x.keptAt ?? null]), [[R3D, 3], ['/opt/dvc/e5', null], [R3A, 2], [R3C, 1]], '표지 없는 줄은 차례를 차지하지 않는다(10차 변이 P12)');
  // 10차 new10-1(서버 계획 → 위치 글): 표지 없는 옛 위치가 상한보다 많으면 한 번의 다시 설치로 다 정리하지 못한다 — 몇 번째가 볼지 단정하지 않는다(수정 전: '그 뒤의 다시 설치가 다시 봅니다')
  const y3 = { dir: '/opt/dvc/x0', state: 'version', places: [{ dir: '/opt/dvc/x0', how: 'seen', from: 'ready', at: 90 }, ...['/opt/dvc/d1', '/opt/dvc/d2', '/opt/dvc/d3'].map((d, i) => ({ dir: d, how: 'cut', at: 80 - i })), { dir: R3C, how: 'files', at: 50, kept: true, keptAt: 5 }] };
  assert.deepEqual(PL.cleanPlanOf(y3, R3B), { old: ['/opt/dvc/x0', '/opt/dvc/d1', '/opt/dvc/d2'], dirs: ['/opt/dvc/x0', '/opt/dvc/d1', '/opt/dvc/d2'], wait: [{ dir: R3C, why: 'old-first' }] });
  const y3t = W.installAtText(W.installRowState(rowP(y3, R3B, { state: 'version' }), okc, R3B)).title;
  assert.ok(y3t.includes('다시 보지 않습니다(표지 없는 옛 위치를 먼저 정리) — 표지 없는 옛 위치를 다 정리한 뒤부터 차례대로 다시 봅니다') && !y3t.includes('그 뒤의 다시 설치'), y3t);
  // 11차 new11-1(서버 계획 → 위치 글): 표지 곳이 상한보다 많으면 표지 없는 옛 위치를 다 정리한 다음 다시 설치도 셋만 본다 — '다음 한 번' 을 단정하지 않는다
  //   (수정 전: '표지 없는 옛 위치를 다 정리한 뒤의 다시 설치가 다시 봅니다' — 넷째 표지 곳은 그 다시 설치에서도 기다린다)
  const z1k = ['/opt/dvc/c1', '/opt/dvc/c2', '/opt/dvc/c3', '/opt/dvc/c4'].map((d, i) => ({ dir: d, how: 'files', at: 50 - i, kept: true, keptAt: 10 + i }));
  const z1 = { dir: '/opt/dvc/x0', state: 'version', places: [{ dir: '/opt/dvc/x0', how: 'seen', from: 'ready', at: 90 }, ...z1k] };
  assert.deepEqual(PL.cleanPlanOf(z1, R3B).wait.map((w) => w.why), ['old-first', 'old-first', 'old-first', 'old-first']);
  const z1t = W.installAtText(W.installRowState(rowP(z1, R3B, { state: 'version' }), okc, R3B)).title;
  assert.ok(z1t.includes('(표지 없는 옛 위치를 먼저 정리) — 표지 없는 옛 위치를 다 정리한 뒤부터 차례대로 다시 봅니다') && !z1t.includes('뒤의 다시 설치가'), z1t);
  const z1n = PL.cleanPlanOf({ dir: R3B, state: 'ready', places: [{ dir: R3B, how: 'seen', from: 'install', at: 95 }, ...z1k] }, R3B);   // 옛 위치를 정리한 다음(설치가 R3B 로 옮김)
  assert.deepEqual([z1n.dirs, z1n.wait], [['/opt/dvc/c1', '/opt/dvc/c2', '/opt/dvc/c3'], [{ dir: '/opt/dvc/c4', why: 'cap' }]], '그 다음 다시 설치도 넷째는 기다린다 — 그래서 차례대로');
  // 10차 suspect10-1: 6줄 상한은 표지 곳의 근거를 'files' 아래로 보지 않는다 — 근거가 약한 표지 곳(maybe + cut)이 밀려나 남긴 파일을 잊었다
  const full = () => ({ places: [{ dir: R3B, how: 'seen', from: 'install', at: 90 }, { dir: R3C, how: 'cut', at: 80, kept: 'maybe', keptAt: 5 }, { dir: '/opt/dvc/e5', how: 'dir', at: 70 },
    { dir: '/opt/dvc/f6', how: 'dir', at: 60 }, { dir: R3A, how: 'files', at: 50, kept: true, keptAt: 6 }, { dir: '/opt/dvc/h8', how: 'dir', at: 40 }] });
  assert.deepEqual(PL.placesOf(PL.notePlace(full(), { dir: '/opt/dvc/i9', how: 'cut', at: 100 })).map((x) => x.dir), [R3B, R3C, '/opt/dvc/e5', '/opt/dvc/f6', R3A, '/opt/dvc/h8'], '수정 전: 표지 곳 C 가 빠졌다(이제 가장 약한 줄은 새 의심 줄 i9 — 방금 적은 줄도 후보 · 4차 N2)');
  assert.deepEqual(PL.placesOf(PL.markKept(full(), '/opt/dvc/j0', 100)).map((x) => [x.dir, x.kept ?? null]), [['/opt/dvc/j0', true], [R3B, null], [R3C, 'maybe'], ['/opt/dvc/e5', null], ['/opt/dvc/f6', null], [R3A, true]], '수정 전: C 가 빠졌다 · 이제 가장 약한 근거(dir) 가운데 가장 오래된 h8');
  const allKept = { places: [R3A, R3B, R3C, R3D, '/opt/dvc/e5', '/opt/dvc/f6'].map((d, i) => ({ dir: d, how: i < 2 ? 'cut' : 'files', at: 90 - i, kept: true, keptAt: i + 1 })) };
  assert.deepEqual(PL.placesOf(PL.notePlace(allKept, { dir: '/opt/dvc/g7', how: 'files', at: 100 })).map((x) => x.dir), ['/opt/dvc/g7', R3A, R3B, R3C, R3D, '/opt/dvc/e5'], '표지를 죽지 않게 하지는 않는다 — 모두 files 힘이면 가장 오래된 f6(새 files 의심 줄 g7 은 포탈 sudoers 가 가리킬 수 있는 곳)');
  assert.deepEqual(PL.keptDirsOf(rec), [{ dir: R3A, kept: true }, { dir: R3D, kept: 'maybe' }]);
  assert.deepEqual(PL.keptDirsOf(null), []);
  // new6-6(변이 P8 · P9 — 살아남음): 겨눔 순서를 고정
  assert.deepEqual(PL.uninstallTargetOf({ dir: null, places: [{ dir: R3A, how: 'seen', from: 'ready', at: 90, kept: true }, { dir: R3B, how: 'seen', from: 'install', at: 50 }] }, R3C),
    { dir: R3B, basis: 'last', at: 50, how: 'seen', from: 'install', others: [{ dir: R3A, how: 'seen', kept: true }] }, '표지 곳이 가장 최근 확인된 곳이어도 뒤');
  assert.deepEqual(PL.uninstallTargetOf({ dir: R3D, at: 77, places: [{ dir: R3A, how: 'files', at: 90, kept: 'maybe' }] }, R3B),
    { dir: R3D, basis: 'here', at: 77, how: null, from: null, others: [{ dir: R3A, how: 'files', kept: 'maybe' }] }, '목록 밖의 준비 상태의 위치가 표지 곳보다 앞');
  assert.deepEqual(PL.uninstallTargetOf({ places: [{ dir: R3A, how: 'seen', from: 'ready', at: 90, kept: true }] }, R3B),
    { dir: R3A, basis: 'last', at: 90, how: 'seen', from: 'ready', others: [], kept: true }, '표지 곳뿐이면 그곳(표지를 싣고)');
  // new6-4: 준비 상태의 위치 자체가 표지 곳이면 here 로 서되 표지를 싣는다 — 확인 창이 '손으로 정리' 를 말한다
  const here = PL.uninstallTargetOf({ dir: R3A, at: 70, places: [{ dir: R3A, how: 'seen', from: 'ready', at: 70, kept: true }] }, R3B);
  assert.deepEqual(here, { dir: R3A, basis: 'here', at: 70, how: null, from: null, others: [], kept: true }, '수정 전: kept 없음');
  assert.ok(W.uninstallTargetText(here, R3B).text.includes(W.KEPT_TEXT));
  const mb = W.uninstallTargetText(PL.uninstallTargetOf({ places: [{ dir: R3A, how: 'files', at: 9, kept: 'maybe' }, { dir: R3B, how: 'seen', from: 'install', at: 8 }] }, R3B), R3B);
  assert.ok(mb.text.includes('포탈 판과 다른 파일 남겼을 수 있음'), mb.text);
  assert.ok(W.uninstallTargetText(PL.uninstallTargetOf({ places: [{ dir: R3A, how: 'files', at: 9, kept: 'maybe' }] }, R3B), R3B).text.includes(W.KEPT_MAYBE_TEXT));
  // new6-5: 마지막 기록과 맞지 않는 보관 작업은 돌기 시작한 것(startedAt)만 · 그 뒤 같은 곳 지움 확인이면 넣지 않음 · 점검 없는 접속 준비는 아니다
  rec = { lastInstall: { at: 100, ok: false, code: 'lost', why: 'no-result' }, lastUninstall: { at: 45, ok: true, code: 'ok', dir: R3B } };
  const ml = (o) => A.migrateLost(rec, { tid: 'x', mode: 'install', node: 'n', requestedAt: 1, ...o });
  ml({ runId: 'da-0000000000b1', dir: R3A, lostAt: 50, startedAt: null });
  assert.deepEqual(PL.placesOf(rec), [], '돌기 시작하지 않았다(배달 안 됨) — 아무것도 놓지 않았다');
  ml({ runId: 'da-0000000000b2', dir: R3C, lostAt: 60, startedAt: 55 });
  ml({ runId: 'da-0000000000b3', dir: R3B, lostAt: 40, startedAt: 35 });
  ml({ runId: 'da-0000000000b4', dir: R3D, lostAt: 61, startedAt: 56, mode: 'prep', audit: false });
  assert.deepEqual(PL.placesOf(rec), [{ dir: R3C, at: 60, how: 'lost', runIds: ['da-0000000000b2'] }], '앞선 작업 C 는 옮김 · B 는 그 뒤 지움 확인 · 점검 없는 준비는 파일을 놓지 않는다');

  // 흐름(new6-2): 준비된 서버 + 표지 곳 → 화면은 '남김 곳 다시 보기' 만(모두 고르기 · 옛 위치 정리 아님) → 다시 설치가 표지 곳을 다시 보고 남긴 것 없으면 잊는다
  const cred = { state: 'ok', acct: 'ops' };
  const rowOf = (t) => { const rd = A.readinessOf(t.id); return { id: t.id, ready: { state: rd.state, dir: rd.dir, dirBy: rd.dirBy }, oldDirs: PL.oldDirsOf(rd, R3B), cleanDirs: PL.cleanDirsOf(rd, R3B), keptDirs: PL.keptDirsOf(rd), job: null }; };
  const ta = r3T(50); const tb = r3T(51);
  r3WriteState({
    [ta.id]: { at: 50, state: 'ready', dir: R3B, dirBy: 'ready', places: [{ dir: R3B, how: 'seen', from: 'install', at: 50 }, { dir: R3A, how: 'seen', from: 'install', at: 40, kept: true }] },
    [tb.id]: { at: 50, state: 'ready', dir: R3B, dirBy: 'ready', places: [{ dir: R3B, how: 'seen', from: 'install', at: 50 }, { dir: R3A, how: 'seen', from: 'install', at: 40, kept: 'maybe' }, { dir: R3C, how: 'files', at: 30, kept: 'maybe' }] },
  });
  SET.saveInstallDir(R3B, { by: 'own' });
  const sa = W.installRowState(rowOf(ta), cred, R3B);
  assert.deepEqual([sa.settled, sa.can, sa.recheck, sa.canRecheck, sa.moves, sa.act], [true, false, true, true, false, '남김 곳 다시 보기(다시 설치)'], '모두 고르기(can)에는 들지 않는다');
  assert.equal(W.skipReason(rowOf(ta), cred, R3B, null), null, '그 행을 직접 고르면 건너뛰지 않는다');
  const t0 = r3Base + 120 * 3600_000;
  const reinstall = async (t, k, ins) => {
    const base = t0 + k * 1_000_000;
    r3Sync(t, base);
    const ri = A.requestInstall(t, { by: 'own', now: base + 10 });
    assert.equal(ri.ok, true, JSON.stringify(ri));
    const olds = r3Sync(t, base + 20).jobs.find((j) => j.runId === ri.runId)?.expect.oldDirs;
    await r3Done(t, ri.runId, { mode: 'install', ok: true, kind: 'done', dir: R3B, ready: r3Lines(R3B), install: { code: 'ok', step: 7, acct: 'ops', touched: 'files', ...ins } }, base + 100);
    return { olds, rec: A.readinessOf(t.id) };
  };
  let out = await reinstall(ta, 1, { oldKeep: 0, oldKeepDirs: [] });
  assert.deepEqual(out.olds, [R3A], '수정 전 [] — 표지 곳을 다시 보지 않아 손으로 정리해도 풀 길이 없었다');
  assert.deepEqual(PL.placesOf(out.rec).map((x) => x.dir), [R3B], '손으로 정리됨 — 표지 곳을 잊는다');
  assert.equal(W.installRowState(rowOf(ta), cred, R3B).recheck, false);
  // new6-3: 남겼을 수 있음 곳은 다음 다시 설치가 디렉터리마다 다시 판정한다
  out = await reinstall(tb, 2, { oldKeep: 1, oldKeepDirs: [R3C] });
  assert.deepEqual(out.olds, [R3A, R3C]);
  assert.deepEqual(PL.placesOf(out.rec).map((x) => [x.dir, x.kept ?? false]), [[R3B, false], [R3C, true]], 'A 는 깨끗 — 잊음 · C 는 남김 확인 — true');
  // 접속 준비 + 디스크 점검도 같은 함수(표지 곳 맨 뒤 — 수정 전 [])
  const tp = r3T(52);
  r3WriteState({ [tp.id]: { at: 50, state: 'ready', dir: R3B, dirBy: 'ready', places: [{ dir: R3B, how: 'seen', from: 'install', at: 50 }, { dir: R3A, how: 'seen', from: 'install', at: 40, kept: true }] } });
  const pSync = (now) => A.handleEdgeAudit(R3_AGENT, new Map([[tp.id, tp]]), { caps: ['install', 'prep', 'uninstall'], cred: { [tp.id]: { state: 'ok', src: 'corp', acct: 'ops', key: 'k' } }, credPrep: { [tp.id]: { state: 'ok', src: 'corp', acct: 'ops', key: 'k' } }, results: [] }, now);
  pSync(t0 + 5_000_000);
  const rp = A.requestPrep(tp, { by: 'own', withAudit: true, now: t0 + 5_000_010 });
  assert.equal(rp.ok, true, JSON.stringify(rp));
  assert.deepEqual(pSync(t0 + 5_000_020).jobs.find((j) => j.runId === rp.runId)?.expect.oldDirs, [R3A]);
  // 7차 new7-1(흐름): 표지 없는 옛 위치 A 와 표지 곳 C 가 함께 있으면 작업은 A 만 정리 — 옛 노드의 '남김 1' 은 A 하나의 결과(옛 위치 하나 → true)이고
  //   C 의 표지 · 정한 시각은 그대로(수정 전: 작업이 A · C 둘 다 정리 → 어디에 남겼는지 모름 → 깨끗이 지운 A 까지 maybe)
  const tc = r3T(54); const te = r3T(55);
  r3WriteState({
    [tc.id]: { at: 50, state: 'ready', dir: R3B, dirBy: 'ready', places: [{ dir: R3B, how: 'seen', from: 'install', at: 50 }, { dir: R3A, how: 'cut', at: 45 }, { dir: R3C, how: 'files', at: 30, kept: true, keptAt: 10 }] },
    [te.id]: { at: 50, state: 'ready', dir: R3B, dirBy: 'ready', places: [{ dir: R3B, how: 'seen', from: 'install', at: 50 },
      { dir: R3A, how: 'files', at: 40, kept: true, keptAt: 400 }, { dir: R3C, how: 'files', at: 39, kept: true, keptAt: 300 }, { dir: R3D, how: 'files', at: 38, kept: true, keptAt: 200 }, { dir: '/opt/dvc/e5', how: 'files', at: 37, kept: true, keptAt: 100 }] },
  });
  out = await reinstall(tc, 3, { oldKeep: 1, oldKeepWhy: { changed: 1 } });
  assert.deepEqual(out.olds, [R3A], '수정 전: [A, C]');
  assert.deepEqual(PL.placesOf(out.rec).map((x) => [x.dir, x.kept ?? false, x.keptAt ?? null]), [[R3B, false, null], [R3A, true, t0 + 3_000_100], [R3C, true, 10]], '수정 전: A · C 둘 다 maybe');
  // 7차 new7-2(흐름): 표지 곳이 넷 — 다시 보기는 가장 오래 다시 보지 않은 셋 → 노드가 셋 다 또 남겼다고 하면 그 셋의 정한 시각이 새로워져 다음 다시 보기는 넷째부터
  out = await reinstall(te, 4, { oldKeep: 3, oldKeepDirs: ['/opt/dvc/e5', R3D, R3C] });
  assert.deepEqual(out.olds, ['/opt/dvc/e5', R3D, R3C], '수정 전: 목록 순서 [A, C, D] — 늘 같은 셋');
  assert.deepEqual(W.installRowState(rowOf(te), cred, R3B).recheck, true, '표지 곳이 남아 다시 보기 단추가 그대로');
  out = await reinstall(te, 5, { oldKeep: 0, oldKeepDirs: [] });
  assert.deepEqual(out.olds, [R3A, '/opt/dvc/e5', R3D], '앞에서 다시 보지 않은 A 가 먼저 · 한 결과에서 단 셋은 단 순서대로 커진다(8차 new8-1 — e5 · D · C)');
  assert.deepEqual(PL.placesOf(out.rec).map((x) => [x.dir, x.kept ?? false, x.keptAt ?? null]), [[R3B, false, null], [R3C, true, t0 + 4_000_100 + 2]], '깨끗이 지운 셋을 잊음 · 이번에 다시 보지 않은 C 는 남는다');
  // 8차 new8-2(흐름): 동작 중인 설치 A 가 표지 곳이고 의심 곳 D 가 있는 서버를 B 로 옮기면 작업이 A 도 정리한다(수정 전 7차: [D] — 옮긴 뒤 A 의 설치가 남아 다시 보기를 한 번 더 눌러야 했다)
  const tm = r3T(56);
  r3WriteState({ [tm.id]: { at: 50, state: 'ready', dir: R3A, dirBy: 'ready', places: [{ dir: R3A, how: 'seen', from: 'ready', at: 50, kept: true, keptAt: 10 }, { dir: R3D, how: 'cut', at: 45 }] } });
  const sm = W.installRowState(rowOf(tm), cred, R3B);
  assert.deepEqual([sm.old, sm.atKept, sm.act, sm.reach], [true, true, '새 디렉터리로 옮김', [R3A]], '화면: 옮김 · 이번 작업이 그곳을 정리한다');
  out = await reinstall(tm, 6, { oldKeep: 0, oldKeepDirs: [] });
  assert.deepEqual(out.olds, [R3A, R3D], '수정 전: [D]');
  assert.deepEqual(PL.placesOf(out.rec).map((x) => x.dir), [R3B], '옮긴 곳만 남는다');
  SET.saveInstallDir('', { by: 'own' });
});

test('⑨-3 integ-3 설정 값이 규칙 밖이면 — 보존본을 찾게 하지 않는다 · 화면에서 다시 저장해 고칠 수 있다', () => {
  const f = path.join(DIR, SET.SETTINGS_FILE);
  fs.writeFileSync(f, JSON.stringify({ v: 1, dir: '/tmp/x' }));
  SET._resetForTest();
  assert.equal(SET.installDir(), null, '모름(기본 경로로 지어내지 않는다)');
  assert.equal(SET.installSettingsError().invalid, true);
  const note = SET.installSettingsNote();
  assert.match(note, /읽혔지만 디렉터리 값이 규칙에 맞지 않습니다/); assert.doesNotMatch(note, /손상 보존본/);
  A._resetForTest();
  const t = r3T(92);
  const rq = A.requestInstall(t, { by: 'own' });
  assert.equal(rq.code, 'settings-unreadable'); assert.doesNotMatch(rq.reason, /손상 보존본/); assert.match(rq.reason, /다시 저장/);
  // 통합 반증 2차 new 7: 앞머리도 '읽지 못했습니다' 가 아니다(뒤의 '읽혔지만' 과 어긋났다)
  assert.match(rq.reason, /^설치 디렉터리 설정 값을 쓸 수 없습니다 — 설치하지 않습니다\. /); assert.doesNotMatch(rq.reason, /읽지 못/);
  const ru = A.requestUninstall(t, { by: 'own' });
  assert.equal(ru.code, 'settings-unreadable'); assert.doesNotMatch(ru.reason, /손상 보존본/); assert.doesNotMatch(ru.reason, /읽지 못/);
  assert.equal(SET.installSettingsView().errorInvalid, true);
  const sv = SET.saveInstallDir(R3A, { by: 'own' });
  assert.equal(sv.ok, true, JSON.stringify(sv)); assert.equal(sv.prev, null, '이전 값은 기본 경로가 아니다(규칙 밖)');
  assert.equal(SET.installSettingsError(), null); assert.equal(SET.installDir(), R3A);
  // 통합 반증 2차 new 8(재현): 저장기가 쓴 꼴이 아니면(dir 없음 · 글자 아님 · 배열 · null) 기본 경로로 읽지 않는다 — 같은 '규칙 밖' 갈래
  for (const raw of [JSON.stringify({ v: 1, dir: 123 }), JSON.stringify({ v: 1 }), JSON.stringify({ dir: null }), '[]', 'null', '{}']) {
    fs.writeFileSync(f, raw); SET._resetForTest();
    assert.equal(SET.installDir(), null, `${raw}: 수정 전에는 기본 경로('')로 읽었다`); assert.equal(SET.installSettingsError()?.invalid, true, raw);
    assert.equal(SET.installSettingsHead(), '설치 디렉터리 설정 값을 쓸 수 없습니다');
  }
  assert.equal(fs.readdirSync(DIR).some((x) => x.startsWith(`${SET.SETTINGS_FILE}.corrupt`)), false, '규칙 밖 · 꼴 밖은 보존본을 만들지 않는다');
  // 손상(JSON 아님)은 예전처럼 저장 거절 · 보존본 안내 · 앞머리 '읽지 못했습니다'
  fs.writeFileSync(f, '{bad'); SET._resetForTest();
  assert.equal(SET.saveInstallDir(R3A, { by: 'own' }).code, 'settings-unreadable');
  assert.match(SET.installSettingsNote(), /손상 보존본/); assert.equal(SET.installSettingsHead(), '설치 디렉터리 설정을 읽지 못했습니다');
  for (const x of fs.readdirSync(DIR)) if (x.startsWith(`${SET.SETTINGS_FILE}.corrupt`)) fs.rmSync(path.join(DIR, x), { force: true });
  fs.rmSync(f, { force: true }); SET._resetForTest(); SET.saveInstallDir('', { by: 'own' });
  // 화면: 규칙 밖이면 저장 단추를 열고 배너가 다시 저장을 말한다(소스 스윕)
  const jsx = fs.readFileSync(new URL('../../web/src/views/tools/FocusMonAuditInstall.jsx', import.meta.url), 'utf8');
  assert.match(jsx, /\(!!ins\.settings\?\.error && !ins\.settings\?\.errorInvalid\)\} onClick=\{save\}>저장/);
  assert.match(jsx, /: ins\.settings\.errorInvalid \? '파일은 읽혔지만 디렉터리 값이 규칙에 맞지 않습니다\(파일은 그대로 · 손상 아님\)/);
  assert.match(jsx, /<div className="fm-ban w">\{ins\.settings\.errorInvalid \? '설치 디렉터리 설정 값을 쓸 수 없습니다' : '설치 디렉터리 설정을 읽지 못했습니다'\}\(\{ins\.settings\.error\}\)/, '배너 앞머리도 까닭별로');
  const route = fs.readFileSync(new URL('../src/routes/api/focusMonAudit.js', import.meta.url), 'utf8');
  assert.match(route, /detail: `\$\{installSettingsHead\(e\)\}\(focusmon-audit-settings\.json\) — \$\{installSettingsNote\(e\)\}\.`/, '503 상세도');
});

test('⑨-4 integ-4 까닭별 수 — 범위 밖 · 글자는 모름(전체 null) · 합이 모자라면 나머지는 까닭 모름 · 넘치면 단정하지 않는다', () => {
  assert.equal(A.keepWhyOf({ rmfail: 11 }), null); assert.equal(A.keepWhyOf({ rmfail: 1, link: 1.5 }), null); assert.equal(A.keepWhyOf({ rmfail: 1, changed: '1' }), null);
  assert.deepEqual(A.keepWhyOf({ rmfail: 1 }), { changed: 0, link: 0, rmfail: 1 }, '없는 칸은 0');
  assert.match(W.installResultText({ code: 'ok', oldKeep: 2, oldKeepWhy: { changed: 1, link: 0, rmfail: 0 } }).sub, /옛 파일 2개는 둠\(판본이 다름 1개 · 까닭 모름 1개 — 설치는 계속함\)/);
  assert.match(W.installResultText({ code: 'ok', oldKeep: 1, oldKeepWhy: { changed: 1, link: 1, rmfail: 0 } }).sub, /판본이 다름 · 심링크 · 지우지 못함 가운데/);
  const p = I.parseInstallOut('##DI old-keep /a changed\n##DI old-keep /b busy\n##DI ok');
  assert.equal(p.oldKeep, 2); assert.deepEqual(p.oldKeepWhy, { changed: 1, link: 0, rmfail: 0 });
});

test('⑨-5 integ-1 제거 확인 창은 연 때 본 지울 곳을 보낸다 · 다시 읽은 값이 다르면 시작 단추를 잠근다', () => {
  assert.equal(W.uninstallTargetDrift({ dir: R3A }, { dir: R3A }), null);
  assert.equal(W.uninstallTargetDrift({ dir: '' }, { dir: '' }), null, '기본 경로');
  assert.equal(W.uninstallTargetDrift(null, { dir: R3A }), null, '연 때 값이 없으면 비교하지 않는다');
  assert.match(W.uninstallTargetDrift({ dir: R3A }, { dir: R3B }), /창을 연 뒤 지울 곳이 바뀌었습니다\(지금은 .*other/);
  assert.match(W.uninstallTargetDrift({ dir: R3A }, { dir: null }), /지금은 모름/);
  const jsx = fs.readFileSync(new URL('../../web/src/views/tools/FocusMonAuditInstall.jsx', import.meta.url), 'utf8');
  assert.match(jsx, /setUnPick\(\{ id: r\.id, target: r\.unTarget \|\| null \}\)/, '연 때 값을 고정');
  assert.match(jsx, /const unAt = unRow \? uninstallTargetText\(unPick\.target, dir, now\) : null;/, '보이는 글도 연 때 값');
  assert.match(jsx, /const expect = typeof unPick\.target\?\.dir === 'string' \? \{ \[unRow\.id\]: unPick\.target\.dir \} : \{\};/, '보내는 값도 연 때 값');
  assert.match(jsx, /disabled=\{busy \|\| unNeedPick \|\| !unAt\.ok \|\| !!unDrift\}/);
});
